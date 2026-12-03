import type { RequestEvent } from '@sveltejs/kit';

function normalizePrefix(raw: string | null): string {
	if (!raw) return '';
	const first = raw.split(',')[0]?.trim() ?? '';
	if (!first || first === '/') return '';
	const withLeadingSlash = first.startsWith('/') ? first : `/${first}`;
	return withLeadingSlash.replace(/\/+$/, '');
}

export function getProxyPrefix(event: Pick<RequestEvent, 'request'>): string {
	return normalizePrefix(event.request.headers.get('x-forwarded-prefix'));
}

export function withProxyPrefix(
	event: Pick<RequestEvent, 'request'>,
	path: string
): string {
	const prefix = getProxyPrefix(event);
	const normalizedPath = path.startsWith('/') ? path : `/${path}`;
	return prefix ? `${prefix}${normalizedPath}` : normalizedPath;
}
