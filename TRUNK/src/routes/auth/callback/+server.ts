import type { RequestHandler } from './$types';
import { isHttpError } from '@sveltejs/kit';
import { finishLogin } from '$lib/server/auth';
import { withProxyPrefix } from '$lib/server/proxyPath';

function classifyAuthFailure(message: string): string {
	if (message.includes('Invalid state')) return 'invalid_state';
	if (message.includes('Missing auth state')) return 'missing_auth_state';
	if (message.includes('Invalid nonce')) return 'invalid_nonce';
	if (message.includes('OIDC error')) return 'oidc_error';
	return 'callback_failed';
}

function isRedirectLike(err: unknown): err is { status: number; location: string } {
	return (
		typeof err === 'object' &&
		err !== null &&
		'status' in err &&
		typeof err.status === 'number' &&
		'location' in err &&
		typeof err.location === 'string'
	);
}

export const GET: RequestHandler = async (event) => {
	try {
		const { returnToPath } = await finishLogin(event);
		return new Response(null, {
			status: 302,
			headers: {
				location: returnToPath ?? withProxyPrefix(event, '/'),
				'cache-control': 'no-store'
			}
		});
	} catch (err) {
		if (isRedirectLike(err)) {
			throw err;
		}

		const status = isHttpError(err) ? err.status : 503;
		const bodyMessage =
			isHttpError(err) && typeof err.body === 'object' && err.body && 'message' in err.body
				? String((err.body as { message?: string }).message ?? '')
				: err instanceof Error
					? err.message
					: 'callback_failed';
		const reason = classifyAuthFailure(bodyMessage || 'callback_failed');
		console.error('[auth] callback failed', {
			status,
			reason,
			message: bodyMessage
		});
		const params = new URLSearchParams({
			reason,
			status: String(status)
		});
		return new Response(null, {
			status: 302,
			headers: {
				location: `${withProxyPrefix(event, '/auth/error')}?${params.toString()}`,
				'cache-control': 'no-store'
			}
		});
	}
};
