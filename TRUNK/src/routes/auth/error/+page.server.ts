import type { PageServerLoad } from './$types';
import { withProxyPrefix } from '$lib/server/proxyPath';

type AuthErrorContent = {
	title: string;
	description: string;
	helpText: string;
};

const FALLBACK_CONTENT: AuthErrorContent = {
	title: 'Sign-In Could Not Be Completed',
	description: 'We could not complete the login callback for this session.',
	helpText: 'Try signing in again. If this keeps happening, close other tabs and retry.'
};

const CONTENT_BY_REASON: Record<string, AuthErrorContent> = {
	invalid_state: {
		title: 'Sign-In Attempt Expired',
		description:
			'Your sign-in response no longer matches the active login request for this browser.',
		helpText: 'Try signing in again with a fresh login attempt.'
	},
	missing_auth_state: {
		title: 'Sign-In Session Was Not Found',
		description: 'The login state is missing or expired.',
		helpText: 'Try signing in again with a fresh login attempt.'
	},
	invalid_nonce: {
		title: 'Sign-In Verification Failed',
		description: 'The identity check failed for this login response.',
		helpText: 'Try signing in again with a fresh login attempt.'
	},
	oidc_error: {
		title: 'Identity Provider Returned An Error',
		description: 'Microsoft Entra returned an error while processing your sign-in.',
		helpText: 'Try signing in again with a fresh login attempt.'
	},
	callback_failed: FALLBACK_CONTENT
};

export const load: PageServerLoad = async (event) => {
	const { url } = event;
	const reason = url.searchParams.get('reason') ?? 'callback_failed';
	const status = url.searchParams.get('status') ?? '401';
	const content = CONTENT_BY_REASON[reason] ?? FALLBACK_CONTENT;

	return {
		reason,
		status,
		retryHref: withProxyPrefix(event, '/auth/login'),
		...content
	};
};
