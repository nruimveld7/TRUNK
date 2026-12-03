import type { RequestHandler } from './$types';
import { env } from '$env/dynamic/private';
import { suppressAutomaticSignIn } from '$lib/server/passive-sso';
import { clearSession } from '$lib/server/auth';
import { withProxyPrefix } from '$lib/server/proxyPath';

function firstForwardedValue(value: string | null): string | null {
	if (!value) return null;
	const first = value.split(',')[0]?.trim();
	return first || null;
}

function resolveRequestOrigin(url: URL, headers: Headers): string {
	const forwardedProto = firstForwardedValue(headers.get('x-forwarded-proto'));
	const forwardedHost = firstForwardedValue(headers.get('x-forwarded-host'));
	const host = forwardedHost ?? firstForwardedValue(headers.get('host'));
	const proto = forwardedProto && /^(https?)$/i.test(forwardedProto) ? forwardedProto : null;
	if (proto && host) return `${proto}://${host}`;
	return url.origin;
}

export const GET: RequestHandler = async (event) => {
	await clearSession(event.cookies);
	suppressAutomaticSignIn(event.cookies);

	const defaultReturnTo = withProxyPrefix(event, '/');
	const returnToParam = event.url.searchParams.get('returnTo')?.trim() ?? '';
	const isAppRelativeReturnTo = returnToParam.startsWith('/') && !returnToParam.startsWith('//');
	const returnToPath = isAppRelativeReturnTo ? returnToParam : defaultReturnTo;
	const origin = resolveRequestOrigin(event.url, event.request.headers);
	const postLogoutRedirectUri = new URL(returnToPath, origin).toString();

	const tenantId = env.ENTRA_TENANT_ID?.trim();
	const location = tenantId
		? (() => {
				const logoutUrl = new URL(
					`https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/logout`
				);
				logoutUrl.searchParams.set('post_logout_redirect_uri', postLogoutRedirectUri);
				return logoutUrl.toString();
			})()
		: returnToPath;

	const response = new Response(null, {
		status: 302,
		headers: {
			location,
			'cache-control': 'no-store'
		}
	});

	return response;
};
