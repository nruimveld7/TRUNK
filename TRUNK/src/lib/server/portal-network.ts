import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import http from 'node:http';
import https from 'node:https';
import type { IntegrationKind } from '$lib/portal';
import { integrationEndpoint } from './portal-validation';
const resourceFormats = {
	status: { type: 'application/json', limit: 64 * 1024 },
	statusPhp: { type: 'application/json', limit: 64 * 1024 },
	background: { type: 'image/png', limit: 3 * 1024 * 1024 },
	backgroundHtml: { type: 'text/html', limit: 64 * 1024 },
	backgroundPhp: { type: 'text/html', limit: 64 * 1024 }
};
export class ResourceHttpError extends Error {
	constructor(readonly statusCode: number | undefined) {
		super('Resource returned non-200');
	}
}
const denied = new BlockList();
for (const [ip, prefix] of [
	['0.0.0.0', 8],
	['10.0.0.0', 8],
	['100.64.0.0', 10],
	['127.0.0.0', 8],
	['169.254.0.0', 16],
	['168.63.129.16', 32],
	['172.16.0.0', 12],
	['192.0.0.0', 24],
	['192.0.2.0', 24],
	['192.88.99.0', 24],
	['192.168.0.0', 16],
	['198.18.0.0', 15],
	['198.51.100.0', 24],
	['203.0.113.0', 24],
	['224.0.0.0', 3]
] as const)
	denied.addSubnet(ip, prefix, 'ipv4');
const forbiddenPrivate6 = new BlockList();
forbiddenPrivate6.addAddress('fd00:ec2::254', 'ipv6');
const privateNet = new BlockList();
privateNet.addSubnet('10.0.0.0', 8, 'ipv4');
privateNet.addSubnet('172.16.0.0', 12, 'ipv4');
privateNet.addSubnet('192.168.0.0', 16, 'ipv4');
privateNet.addSubnet('fc00::', 7, 'ipv6');
export function isPrivateAddress(address: string) {
	return isIP(address) === 4
		? privateNet.check(address, 'ipv4')
		: isIP(address) === 6 &&
				privateNet.check(address, 'ipv6') &&
				!forbiddenPrivate6.check(address, 'ipv6');
}
const global6 = new BlockList();
global6.addSubnet('2000::', 3, 'ipv6');
const denied6 = new BlockList();
denied6.addSubnet('2001::', 23, 'ipv6');
denied6.addSubnet('2002::', 16, 'ipv6');
denied6.addSubnet('2001:db8::', 32, 'ipv6');
denied6.addSubnet('3fff::', 20, 'ipv6');
export function isPublicAddress(address: string) {
	const family = isIP(address);
	return family === 4
		? !denied.check(address, 'ipv4')
		: family === 6 && global6.check(address, 'ipv6') && !denied6.check(address, 'ipv6');
}
// Validate every answer, then pin the selected address to the actual socket (DNS rebinding safe).
export async function resourceGet(
	endpoint: string,
	kind: IntegrationKind
): Promise<{ data: Buffer; type: string }> {
	const url = integrationEndpoint(endpoint, kind);
	const { limit, type } = resourceFormats[kind];
	const hostname = url.hostname.replace(/^\[|\]$/g, '');
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), 5000);
	try {
		const answers = await Promise.race([
			lookup(hostname, { all: true }),
			new Promise<never>((_, reject) =>
				controller.signal.addEventListener('abort', () => reject(new Error('DNS timeout')), {
					once: true
				})
			)
		]);
		if (
			!answers.length ||
			answers.some((a) => !isPublicAddress(a.address) && !isPrivateAddress(a.address))
		)
			throw new Error('Resource address is not authorized');
		// Cloud metadata, link-local and loopback are prohibited.
		if (
			answers.some(
				(a) =>
					a.address === '::1' ||
					a.address.startsWith('fe80:') ||
					a.address.startsWith('169.254.') ||
					a.address.startsWith('127.') ||
					a.address === '0.0.0.0' ||
					a.address.startsWith('::ffff:')
			)
		)
			throw new Error('Forbidden resource address');
		const selected = answers[0];
		return await new Promise((resolve, reject) => {
			const req = (url.protocol === 'https:' ? https : http).request(
				url,
				{
					method: 'GET',
					family: selected.family,
					agent: false,
					signal: controller.signal,
					headers: {
						Accept: type,
						'User-Agent': 'TRUNK-resource/1'
					},
					lookup: (_host, _options, callback) => callback(null, selected.address, selected.family)
				},
				(res) => {
					if (res.statusCode !== 200) {
						res.destroy();
						reject(new ResourceHttpError(res.statusCode));
						return;
					}
					let size = 0;
					const parts: Buffer[] = [];
					res.on('data', (chunk: Buffer) => {
						size += chunk.length;
						if (size > limit) {
							res.destroy(new Error('Resource too large'));
							return;
						}
						parts.push(chunk);
					});
					res.on('error', reject);
					res.on('end', () =>
						resolve({
							data: Buffer.concat(parts),
							type: String(res.headers['content-type'] ?? '')
								.split(';')[0]
								.trim()
						})
					);
				}
			);
			req.on('error', reject);
			req.end();
		});
	} finally {
		clearTimeout(timer);
	}
}
