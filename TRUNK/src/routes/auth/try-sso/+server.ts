import type { RequestHandler } from './$types';
import { AUTH_COOKIE_PATH } from '$lib/server/auth-cookies';
import { tryAutomaticSignIn } from '$lib/server/passive-sso';
import { withProxyPrefix } from '$lib/server/proxyPath';

export const GET: RequestHandler = async (event) => {
	const fallback = withProxyPrefix(event, '/');
	// Automatic sign-in only returns to the viewer, preserving its query string.
	let returnToPath = fallback;
	try {
		const destination = new URL(event.url.searchParams.get('returnTo') ?? fallback, event.url);
		const viewerPath = `${AUTH_COOKIE_PATH === '/' ? '' : AUTH_COOKIE_PATH}/`;
		if (destination.origin === event.url.origin && destination.pathname === viewerPath) {
			returnToPath = `${destination.pathname}${destination.search}`;
		}
	} catch {
		/* Use the viewer when the supplied destination is invalid. */
	}
	const response = await tryAutomaticSignIn(event, returnToPath);
	return (
		response ??
		new Response(null, {
			status: 302,
			headers: { location: returnToPath, 'cache-control': 'no-store' }
		})
	);
};
