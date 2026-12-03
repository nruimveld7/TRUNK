import type { RequestHandler } from './$types';
import { redirectToHttpsForAuth, resetAutomaticSignIn } from '$lib/server/passive-sso';
import { getAuthorizeUrl, setAuthState } from '$lib/server/auth';

function normalizeReturnToPath(raw: string | null): string | null {
	if (!raw) return null;
	const trimmed = raw.trim();
	if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return null;
	try {
		const parsed = new URL(trimmed, 'http://local');
		return `${parsed.pathname}${parsed.search}${parsed.hash}`;
	} catch {
		return null;
	}
}

export const GET: RequestHandler = async ({ cookies, url, request }) => {
	const httpsRedirect = redirectToHttpsForAuth(url);
	if (httpsRedirect) return httpsRedirect;

	resetAutomaticSignIn(cookies);
	const { authorizeUrl, state, nonce, codeVerifier } = await getAuthorizeUrl(url, request.headers);
	const returnToPath = normalizeReturnToPath(url.searchParams.get('returnTo'));

	setAuthState(cookies, { state, nonce, codeVerifier, returnToPath });

	return new Response(null, {
		status: 302,
		headers: { location: authorizeUrl, 'cache-control': 'no-store' }
	});
};
