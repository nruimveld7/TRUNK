import type { Cookies, RequestEvent } from '@sveltejs/kit';
import { getAuthorizeUrl, setAuthState } from './auth';
import { AUTH_COOKIE_PATH, COOKIE_SECURE, SSO_ATTEMPT_COOKIE } from './auth-cookies';

const COOLDOWN_SECONDS = 5 * 60;
const HTTPS_HANDOFF_PARAM = 'https';
const cookieOptions = {
	httpOnly: true,
	secure: COOKIE_SECURE,
	sameSite: 'lax' as const,
	path: AUTH_COOKIE_PATH
};

export function redirectToHttpsForAuth(url: URL): Response | undefined {
	// The outer proxy can forward a browser's HTTP request over HTTPS.
	if (
		!COOKIE_SECURE ||
		(url.protocol === 'https:' && url.searchParams.get(HTTPS_HANDOFF_PARAM) === '1')
	) {
		return;
	}
	const secureUrl = new URL(url);
	secureUrl.protocol = 'https:';
	secureUrl.searchParams.set(HTTPS_HANDOFF_PARAM, '1');
	return new Response(null, {
		status: 302,
		headers: { location: secureUrl.href, 'cache-control': 'no-store' }
	});
}

export function suppressAutomaticSignIn(cookies: Cookies) {
	// Browser-session suppression respects an explicit sign-out until Sign In is clicked.
	cookies.set(SSO_ATTEMPT_COOKIE, 'signed_out', cookieOptions);
}

export function resetAutomaticSignIn(cookies: Cookies) {
	cookies.delete(SSO_ATTEMPT_COOKIE, { path: AUTH_COOKIE_PATH });
}

export function shouldTryAutomaticSignIn(event: RequestEvent): boolean {
	const headers = event.request.headers;
	return (
		event.request.method === 'GET' &&
		!event.isDataRequest &&
		!event.isSubRequest &&
		Boolean(headers.get('accept')?.includes('text/html')) &&
		(!headers.has('sec-fetch-dest') || headers.get('sec-fetch-dest') === 'document') &&
		headers.get('purpose') !== 'prefetch' &&
		!headers.get('sec-purpose')?.includes('prefetch') &&
		!headers.has('x-sveltekit-preload') &&
		!event.cookies.get(SSO_ATTEMPT_COOKIE)
	);
}

export async function tryAutomaticSignIn(
	event: RequestEvent,
	returnToPath = `${event.url.pathname}${event.url.search}`
): Promise<Response | undefined> {
	if (!shouldTryAutomaticSignIn(event)) return;
	const httpsRedirect = redirectToHttpsForAuth(event.url);
	if (httpsRedirect) return httpsRedirect;

	const headers = event.request.headers;
	// Set before starting the round-trip; the callback must not trigger another attempt.
	event.cookies.set(SSO_ATTEMPT_COOKIE, 'attempted', {
		...cookieOptions,
		maxAge: COOLDOWN_SECONDS
	});
	let authorizeUrl: string;
	try {
		const auth = await getAuthorizeUrl(event.url, headers, true);
		setAuthState(event.cookies, {
			...auth,
			passive: true,
			returnToPath
		});
		authorizeUrl = auth.authorizeUrl;
	} catch {
		// A provider/configuration outage must not prevent public viewing.
		console.error('[auth] automatic sign-in could not start');
		return;
	}
	return new Response(null, {
		status: 302,
		headers: { location: authorizeUrl, 'cache-control': 'no-store' }
	});
}
