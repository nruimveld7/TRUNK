import { afterAll, beforeAll, describe, it, expect } from 'vitest';
import { createServer, type Server } from 'node:http';
import { networkInterfaces } from 'node:os';
import { resourceGet, isPrivateAddress } from './portal-network';
import { fetchStatus } from './portal-resources';
import { fetchBackground } from './portal-backgrounds';
import { parseStatus, imageType } from './portal-validation';
let server: Server,
	origin: string,
	hits = 0;
const png = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
	'base64'
);
beforeAll(async () => {
	const address = Object.values(networkInterfaces())
		.flat()
		.find((a) => a?.family === 'IPv4' && !a.internal && isPrivateAddress(a.address))?.address;
	if (!address)
		throw new Error('Network resource integration tests require a private network interface');
	server = createServer((req, res) => {
		hits++;
		if (req.url === '/dynamic/trunk-status.php') {
			res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
			res.end(JSON.stringify({ status: 'degraded', message: 'Mismatch', updatedAt: '2026-11-25' }));
			return;
		}
		if (req.url === '/failed/trunk-status.php') {
			res.writeHead(503);
			res.end();
			return;
		}
		if (req.url === '/invalid/trunk-status.php') {
			res.writeHead(200, { 'content-type': 'application/json' });
			res.end('{}');
			return;
		}
		if (req.url?.endsWith('/trunk-status.php')) {
			res.writeHead(req.url.startsWith('/removed/') ? 410 : 404);
			res.end();
			return;
		}
		if (req.url === '/redirect/trunk-status.json') {
			res.writeHead(302, { location: '/trunk-status.json' });
			res.end();
			return;
		}
		if (req.url === '/large/trunk-status.json') {
			res.writeHead(200, { 'content-type': 'application/json' });
			res.end('a'.repeat(65537));
			return;
		}
		if (req.url === '/slow/trunk-status.json') return;
		if (req.url?.endsWith('/trunk-bg.png')) {
			res.writeHead(200, { 'content-type': 'image/png' });
			res.end(png);
			return;
		}
		if (req.url === '/trunk-bg.html') {
			res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
			res.end('<strong>72</strong>');
			return;
		}
		if (req.url === '/invalid/trunk-bg.html') {
			res.writeHead(200, { 'content-type': 'text/html' });
			res.end(' ');
			return;
		}
		if (req.url?.endsWith('/trunk-bg.html')) {
			res.writeHead(404);
			res.end();
			return;
		}
		if (req.url === '/trunk-bg.php' || req.url === '/php/trunk-bg.php') {
			res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
			res.end('<strong>81</strong><script>discard this</script>');
			return;
		}
		if (req.url === '/invalid/trunk-bg.php') {
			res.writeHead(200, { 'content-type': 'text/html' });
			res.end('<?php echo "source"; ?>');
			return;
		}
		if (req.url?.endsWith('/trunk-bg.php')) {
			res.writeHead(404);
			res.end();
			return;
		}
		res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
		res.end(
			JSON.stringify({ status: 'operational', message: 'OK', updatedAt: '2026-11-02T12:00:00Z' })
		);
	});
	await new Promise<void>((resolve) => server.listen(0, address, resolve));
	const port = (server.address() as { port: number }).port;
	origin = `http://${address}:${port}`;
});
afterAll(async () => {
	if (!server) return;
	server.closeAllConnections();
	await new Promise<void>((resolve) => server.close(() => resolve()));
});
describe.sequential('backend resource HTTP integration', () => {
	it('blocks disallowed paths and loopback before sending a request', async () => {
		const before = hits;
		await expect(resourceGet(origin + '/status', 'status')).rejects.toMatchObject({ status: 400 });
		await expect(resourceGet(origin + '/report.php', 'backgroundPhp')).rejects.toMatchObject({
			status: 400
		});
		const loopback = new URL(origin);
		loopback.hostname = '127.0.0.1';
		await expect(resourceGet(loopback.origin + '/trunk-status.json', 'status')).rejects.toThrow(
			'not authorized'
		);
		expect(hits).toBe(before);
	});
	it('fetches status and PNG bytes from a private publisher', async () => {
		const status = await resourceGet(origin + '/trunk-status.json', 'status');
		expect(status.type).toBe('application/json');
		expect(parseStatus(status.data).status).toBe('operational');
		const background = await resourceGet(origin + '/trunk-bg.png', 'background');
		expect(imageType(background.data)).toBe('image/png');
		expect(background.data).toEqual(png);
	});
	it('prefers the PHP status endpoint for a card configured with JSON', async () => {
		const before = hits;
		const status = await fetchStatus(origin + '/dynamic/trunk-status.json');
		expect(parseStatus(status.data).status).toBe('degraded');
		expect(hits).toBe(before + 1);
	});
	it('tries JSON when the PHP endpoint is missing or gone', async () => {
		for (const directory of ['/missing', '/removed']) {
			const before = hits;
			const status = await fetchStatus(origin + directory + '/trunk-status.php');
			expect(parseStatus(status.data).status).toBe('operational');
			expect(hits).toBe(before + 2);
		}
	});
	it('keeps failed or invalid PHP status responses Offline even if JSON is available', async () => {
		for (const directory of ['/failed', '/invalid']) {
			const before = hits;
			const status = await fetchStatus(origin + directory + '/trunk-status.json');
			expect(JSON.parse(status.data.toString()).status).toBe('offline');
			expect(hits).toBe(before + 1);
		}
	});
	it('prefers HTML even for a saved PNG endpoint', async () => {
		const before = hits;
		const background = await fetchBackground(origin + '/trunk-bg.png', true);
		expect(background?.type).toBe('text/html');
		expect(background?.data?.toString()).toContain('<strong>72</strong>');
		expect(hits).toBe(before + 1);
	});
	it('uses sanitized PHP-generated HTML before PNG, including on PHP-configured cards', async () => {
		const before = hits;
		const background = await fetchBackground(origin + '/php/trunk-bg.php', true);
		expect(background?.type).toBe('text/html');
		expect(background?.data?.toString()).toContain('<strong>81</strong>');
		expect(background?.data?.toString()).not.toContain('<script>');
		expect(hits).toBe(before + 2);
	});
	it('falls back to PNG when both HTML endpoints are missing or invalid', async () => {
		for (const directory of ['/missing', '/invalid']) {
			const before = hits;
			await expect(fetchBackground(origin + directory + '/trunk-bg.html', true)).resolves.toEqual({
				type: 'image/png',
				data: png
			});
			expect(hits).toBe(before + 3);
		}
	});
	it('keeps the PNG cache when only the HTML check is due', async () => {
		const before = hits;
		await expect(fetchBackground(origin + '/missing/trunk-bg.png', false)).resolves.toBeUndefined();
		expect(hits).toBe(before + 2);
	});
	it('rejects redirects without following them and bounds response bytes', async () => {
		const before = hits;
		await expect(resourceGet(origin + '/redirect/trunk-status.json', 'status')).rejects.toThrow(
			'non-200'
		);
		expect(hits).toBe(before + 1);
		await expect(resourceGet(origin + '/large/trunk-status.json', 'status')).rejects.toThrow(
			'too large'
		);
	});
	it('aborts slow upstream responses after five seconds', async () => {
		await expect(resourceGet(origin + '/slow/trunk-status.json', 'status')).rejects.toThrow();
	}, 7000);
});
