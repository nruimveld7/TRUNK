import { error } from '@sveltejs/kit';
import {
	backgroundIntegration,
	backgroundRefreshIntervals,
	integrationSuffix,
	normalizeReportedStatus,
	statusIntegration,
	type IntegrationKind
} from '$lib/portal';
import { inferFileType, isFileType, looksLikeFileLink, parseFileLink } from '$lib/file-links';
export function positiveId(value: unknown): number {
	const n = Number(value);
	if (!Number.isSafeInteger(n) || n < 1 || n > 2147483647) error(400, 'Invalid identifier');
	return n;
}
export function pinnedCardId(value: unknown): number {
	const id = Number(value);
	positiveId(Math.abs(id));
	return id;
}
export function text(value: unknown, max: number, label: string, required = true): string {
	if (typeof value !== 'string' || value.trim().length > max || (required && !value.trim()))
		error(400, `Invalid ${label}`);
	return value.trim();
}
export function destination(value: unknown): string {
	const raw = text(value, 2048, 'destination URL');
	let u: URL;
	try {
		u = new URL(raw);
	} catch {
		error(400, 'Use an absolute HTTP or HTTPS destination URL');
	}
	if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password)
		error(400, 'Use an HTTP or HTTPS URL without credentials');
	if (u.href.length > 2048) error(400, 'Invalid destination URL');
	return u.href;
}
/** A card destination: an HTTP(S) URL, or a network file link stored in canonical UNC form. */
export function linkDestination(value: unknown): string {
	const raw = text(value, 2048, 'destination URL');
	if (!looksLikeFileLink(raw)) return destination(raw);
	const link = parseFileLink(raw);
	if ('error' in link) error(400, link.error);
	return link.unc;
}
/** The parsed file link for a stored destination, or null for web links. */
export function storedFileLink(url: string) {
	if (!looksLikeFileLink(url)) return null;
	const link = parseFileLink(url);
	return 'error' in link ? null : link;
}
function cardFileType(url: string, value: unknown) {
	const link = storedFileLink(url);
	if (!link) return null;
	return isFileType(value) ? value : inferFileType(link.path);
}
export function integrationEndpoint(value: unknown, kind: IntegrationKind): URL {
	const raw = text(value, 2048, `${kind} endpoint URL`);
	const suffix = integrationSuffix[kind];
	if (!/^https?:\/\/[^/]/i.test(raw) || /[?#\\]/.test(raw))
		error(400, 'Use a full HTTP or HTTPS endpoint URL without a query or fragment');
	const url = new URL(destination(raw));
	if (!url.pathname.endsWith(suffix))
		error(400, `The ${kind} endpoint URL must end with ${suffix}`);
	return url;
}
function savedIntegration(value: unknown, kind: IntegrationKind, enabled: boolean) {
	return !enabled && (value === undefined || value === '')
		? ''
		: integrationEndpoint(value, kind).href;
}
export function categoryInput(body: Record<string, unknown>) {
	const name = text(body.name, 80, 'category name');
	if (typeof body.icon !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(body.icon))
		error(400, 'Invalid category icon');
	return { name, icon: String(body.icon) };
}
export function personalApplicationInput(body: Record<string, unknown>) {
	const name = text(body.name, 48, 'name');
	const url = linkDestination(body.url);
	if (typeof body.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(body.color))
		error(400, 'Use a six-digit hexadecimal background color');
	// Personal file links show either the file type artwork or the solid color.
	const fileType = body.fileType == null ? null : cardFileType(url, body.fileType);
	return { name, url, color: body.color, fileType };
}
export function appInput(body: Record<string, unknown>) {
	const url = linkDestination(body.url);
	const isFile = storedFileLink(url) !== null;
	if (
		typeof body.statusApi !== 'boolean' ||
		!['color', 'image', 'api', ...(isFile ? ['file'] : [])].includes(String(body.bgMode)) ||
		!/^#[0-9a-f]{6}$/i.test(String(body.color))
	)
		error(400, 'Invalid card customization');
	const backgroundKind = backgroundIntegration(
		typeof body.backgroundPath === 'string' ? body.backgroundPath.trim() : undefined
	);
	const statusKind = statusIntegration(
		typeof body.statusPath === 'string' ? body.statusPath.trim() : undefined
	);
	const backgroundRefreshSeconds = backgroundRefreshIntervals.find(
		(seconds) => seconds === body.backgroundRefreshSeconds
	);
	if (body.backgroundRefreshSeconds != null && backgroundRefreshSeconds === undefined)
		error(400, 'Invalid background refresh interval');
	return {
		name: text(body.name, 48, 'name'),
		description: text(body.description, 300, 'description', false),
		url,
		categoryId: positiveId(body.categoryId),
		color: String(body.color),
		bgMode: String(body.bgMode),
		statusApi: body.statusApi,
		// File cards check the file itself instead of a status endpoint.
		statusPath: isFile ? '' : savedIntegration(body.statusPath, statusKind, body.statusApi),
		backgroundPath: savedIntegration(body.backgroundPath, backgroundKind, body.bgMode === 'api'),
		backgroundRefreshSeconds: backgroundRefreshSeconds ?? null,
		fileType: body.bgMode === 'file' ? cardFileType(url, body.fileType) : null
	};
}
export async function readUploadBytes(request: Request, maxSize: number, sizeMessage: string) {
	if (Number(request.headers.get('content-length')) > maxSize) error(413, sizeMessage);
	const reader = request.body?.getReader();
	if (!reader) error(400, 'Image is required');

	const parts: Uint8Array[] = [];
	let size = 0;
	while (true) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.length;
		if (size > maxSize) {
			await reader.cancel();
			error(413, sizeMessage);
		}
		parts.push(value);
	}
	return Buffer.concat(parts, size);
}

export async function readUploadedImage(request: Request) {
	const data = await readUploadBytes(request, 3 * 1024 * 1024, 'Image exceeds 3 MB');
	return { data, type: imageType(data) };
}

export function imageType(data: Buffer): string {
	if (data.length > 3 * 1024 * 1024 || data.length < 12)
		error(400, 'Image must be PNG, JPEG or WebP, up to 3 MB');
	if (data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])))
		return 'image/png';
	if (data[0] === 255 && data[1] === 216 && data[2] === 255) return 'image/jpeg';
	if (data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP')
		return 'image/webp';
	error(400, 'Image must be PNG, JPEG or WebP');
}
export function parseStatus(data: Buffer) {
	const body = JSON.parse(data.toString('utf8'));
	const status = normalizeReportedStatus(body?.status);
	if (
		!status ||
		status === 'missing' ||
		typeof body.message !== 'string' ||
		body.message.length > 500 ||
		typeof body.updatedAt !== 'string' ||
		!Number.isFinite(Date.parse(body.updatedAt))
	)
		throw new Error('Invalid status response');
	return {
		status,
		message: body.message as string,
		updatedAt: new Date(body.updatedAt).toISOString()
	};
}

export function versionToken(value: unknown): string {
	if (typeof value !== 'string' || !/^0x[0-9a-f]{16}$/i.test(value))
		error(400, 'Invalid card version');
	return value.toUpperCase().replace(/^0X/, '0x');
}
