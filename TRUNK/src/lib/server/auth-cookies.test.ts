import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Cookies, RequestEvent } from '@sveltejs/kit';

const { query, runtimeEnv, basePath } = vi.hoisted(() => ({
	query: vi.fn(),
	runtimeEnv: {
		NODE_ENV: 'production',
		ENTRA_TENANT_ID: 'test-tenant',
		ENTRA_CLIENT_ID: 'test-client'
	},
	basePath: { base: '/TRUNK' }
}));
vi.mock('$env/dynamic/private', () => ({ env: runtimeEnv }));
vi.mock('$app/paths', () => basePath);
vi.mock('$lib/server/db', () => ({
	GetPool: vi.fn(async () => ({
		request: () => ({
			input() {
				return this;
			},
			query
		})
	}))
}));
import { GetPool } from '$lib/server/db';
import { clearSession, clearFrontChannelSession, readSession, setAuthState } from './auth';
import { GET as callback } from '../../routes/auth/callback/+server';
import { GET as frontChannelLogout } from '../../routes/auth/frontchannel-logout/+server';
import { GET as login } from '../../routes/auth/login/+server';
import { GET as logout } from '../../routes/auth/logout/+server';

function jar() {
	const values = new Map([
		['app_session', 'trunk-session'],
		['oidc_state', 'trunk-state'],
		...['birch', 'birch_dev', 'elm', 'elm_dev'].flatMap((prefix) =>
			['session', 'oidc_state', 'oidc_nonce', 'oidc_verifier', 'oidc_pending_auth', 'sso_attempt'].map(
				(suffix) => [`${prefix}_${suffix}`, 'neighbor-fixture'] as [string, string]
			)
		)
	]);
	return {
		values,
		get: vi.fn((name: string) => values.get(name)),
		set: vi.fn((name: string, value: string) => {
			expect(name.startsWith('trunk_')).toBe(true);
			return values.set(name, value);
		}),
		delete: vi.fn((name: string) => {
			expect(name.startsWith('trunk_')).toBe(true);
			return values.delete(name);
		})
	};
}

describe('TRUNK sessions coexist with BIRCH and Microsoft SSO', () => {
	beforeEach(() => {
		vi.mocked(GetPool).mockClear();
		query.mockReset();
		vi.stubGlobal(
			'fetch',
			vi.fn(
				async () =>
					new Response(
						JSON.stringify({
							issuer: 'https://login.microsoftonline.com/test-tenant/v2.0',
							authorization_endpoint: 'https://login.microsoftonline.com/test-tenant/authorize'
						})
					)
			)
		);
	});
	afterEach(() => vi.unstubAllGlobals());

	it('sends the browser to HTTPS before writing Secure sign-in cookies behind a TLS proxy', async () => {
		const cookies = jar();
		cookies.values.set('trunk_sso_attempt', 'signed_out');
		const path = '/TRUNK/auth/login?returnTo=%2FTRUNK%2F%3FTRUNKID%3D7';
		const url = new URL(`http://example.test${path}`);
		const secureUrl = new URL(`https://example.test${path}&https=1`);
		const handoff = await login({ cookies, request: new Request(url), url } as unknown as Parameters<
			typeof login
		>[0]);
		expect(handoff.status).toBe(302);
		expect(handoff.headers.get('location')).toBe(secureUrl.href);
		expect(handoff.headers.get('cache-control')).toBe('no-store');
		expect(cookies.set).not.toHaveBeenCalled();
		expect(cookies.delete).not.toHaveBeenCalled();

		const response = await login({
			cookies,
			request: new Request(secureUrl),
			url: secureUrl
		} as unknown as Parameters<typeof login>[0]);
		expect(response.status).toBe(302);
		const authorizeUrl = new URL(response.headers.get('location')!);
		expect(authorizeUrl.origin + authorizeUrl.pathname).toBe(
			'https://login.microsoftonline.com/test-tenant/authorize'
		);
		expect(authorizeUrl.searchParams.get('prompt')).toBeNull();
		expect(response.headers.get('cache-control')).toBe('no-store');
		expect(cookies.values.has('trunk_sso_attempt')).toBe(false);
		expect(cookies.values.get('elm_sso_attempt')).toBe('neighbor-fixture');
		expect(cookies.set).toHaveBeenCalledWith(
			'trunk_oidc_pending_auth',
			expect.stringContaining('"returnToPath":"/TRUNK/?TRUNKID=7"'),
			expect.objectContaining({ path: '/TRUNK', secure: true })
		);
	});

	it.each([
		['code=received-code&state=unknown', 'missing_auth_state', 401],
		['error=consent_required', 'callback_failed', 400]
	])(
		'still shows an authentication error for an unusable callback (%s)',
		async (params, reason, status) => {
			const url = new URL(`https://example.test/TRUNK/auth/callback?${params}`);
			const response = await callback({
				cookies: jar(),
				url,
				request: new Request(url, { headers: { 'x-forwarded-prefix': '/TRUNK' } })
			} as unknown as Parameters<typeof callback>[0]);
			expect(response.status).toBe(302);
			expect(response.headers.get('location')).toBe(
				`/TRUNK/auth/error?reason=${reason}&status=${status}`
			);
			expect(response.headers.get('cache-control')).toBe('no-store');
		}
	);

	it('keeps pending sign-in state in TRUNK-only cookies', () => {
		const cookies = jar();
		setAuthState(cookies as unknown as Cookies, {
			state: 'trunk-state-new',
			nonce: 'nonce',
			codeVerifier: 'verifier'
		});
		expect(cookies.values.get('oidc_state')).toBe('trunk-state');
		expect(cookies.values.get('app_session')).toBe('trunk-session');
		expect(cookies.set.mock.calls.map(([name]) => name)).toEqual([
			'trunk_oidc_pending_auth',
			'trunk_oidc_state',
			'trunk_oidc_nonce',
			'trunk_oidc_verifier'
		]);
		for (const call of vi.mocked(cookies.set).mock.calls as unknown as Array<
			[string, string, Record<string, unknown>]
		>) {
			expect(call[2]).toMatchObject({
				path: '/TRUNK',
				httpOnly: true,
				secure: true,
				sameSite: 'lax'
			});
		}
	});

	it('never treats TRUNK’s legacy root cookie as a TRUNK session', async () => {
		await expect(readSession({ cookies: jar() } as unknown as RequestEvent)).resolves.toBeNull();
		expect(GetPool).not.toHaveBeenCalled();
	});

	it('clears only TRUNK cookies and preserves Microsoft-wide logout', async () => {
		const cookies = jar();
		const response = await logout({
			cookies,
			url: new URL('https://example.test/TRUNK/auth/logout'),
			request: new Request('https://example.test/TRUNK/auth/logout', {
				headers: { 'x-forwarded-prefix': '/TRUNK' }
			})
		} as unknown as Parameters<typeof logout>[0]);
		expect(response.status).toBe(302);
		const location = new URL(response.headers.get('location')!);
		expect(location.origin + location.pathname).toBe(
			'https://login.microsoftonline.com/test-tenant/oauth2/v2.0/logout'
		);
		expect(location.searchParams.get('post_logout_redirect_uri')).toBe(
			'https://example.test/TRUNK/'
		);
		expect(cookies.values.get('app_session')).toBe('trunk-session');
		expect(cookies.values.get('oidc_state')).toBe('trunk-state');
		expect(cookies.set.mock.calls.every(([name]) => name.startsWith('trunk_'))).toBe(true);
		expect(cookies.set).toHaveBeenCalledWith(
			'trunk_session',
			'',
			expect.objectContaining({ path: '/TRUNK', maxAge: 0 })
		);
		expect(response.headers.get('set-cookie')).toBeNull();
		expect(cookies.values.get('trunk_sso_attempt')).toBe('signed_out');
		expect(cookies.values.get('elm_sso_attempt')).toBe('neighbor-fixture');
		expect(response.headers.get('cache-control')).toBe('no-store');
	});

	it('clears only the selected TRUNK database session', async () => {
		const cookies = jar();
		cookies.values.set('trunk_session', 'trunk-token');
		query.mockResolvedValue({ recordset: [{ UserSessionsObjectId: 1 }] });
		await clearSession(cookies as unknown as Cookies);
		expect(cookies.get.mock.calls.some(([name]) => name === 'app_session')).toBe(false);
		expect(query).toHaveBeenCalledWith(
			'DELETE FROM dbo.UserSessions WHERE SessionId = @sessionId;'
		);
	});
	it('handles Microsoft notifications without redirecting back into logout', async () => {
		const cookies = jar();
		const response = await frontChannelLogout({
			cookies,
			url: new URL('https://example.test/TRUNK/auth/frontchannel-logout')
		} as unknown as Parameters<typeof frontChannelLogout>[0]);
		expect(response.status).toBe(200);
		expect(response.headers.get('location')).toBeNull();
		expect(response.headers.get('cache-control')).toBe('no-store');
		expect(cookies.values.get('app_session')).toBe('trunk-session');
	});

	it('invalidates only the notified Entra session even when browser cookies are absent', async () => {
		query.mockResolvedValue({ recordset: [{ UserSessionsObjectId: 1 }] });
		await clearFrontChannelSession({
			cookies: jar() as unknown as Cookies,
			url: new URL(
				'https://example.test/TRUNK/auth/frontchannel-logout?sid=provider-session&iss=https%3A%2F%2Flogin.microsoftonline.com%2Ftest-tenant%2Fv2.0'
			)
		});
		expect(query).toHaveBeenCalledWith(
			expect.stringContaining('WHERE EntraSessionId = @entraSessionId')
		);
	});

	it('accepts a sid-only notification without browser cookies and returns 200/no-store', async () => {
		const cookies = jar();
		query.mockResolvedValue({ recordset: [{ UserSessionsObjectId: 1 }] });
		const response = await frontChannelLogout({
			cookies,
			url: new URL('https://example.test/TRUNK/auth/frontchannel-logout?sid=provider-session')
		} as unknown as Parameters<typeof frontChannelLogout>[0]);
		expect(response.status).toBe(200);
		expect(response.headers.get('cache-control')).toBe('no-store');
		expect(response.headers.get('location')).toBeNull();
		expect(query).toHaveBeenCalledWith(
			expect.stringContaining('WHERE EntraSessionId = @entraSessionId')
		);
	});

	it.each([
		'?sid=',
		`?sid=${'x'.repeat(256)}`,
		'?iss=https://invalid.test',
		'?sid=x&iss=',
		'?sid=x&iss=https://invalid.test'
	])('rejects invalid logout notifications %s', async (params) => {
		await expect(
			clearFrontChannelSession({
				cookies: jar() as unknown as Cookies,
				url: new URL('https://example.test/TRUNK/auth/frontchannel-logout' + params)
			})
		).rejects.toMatchObject({ status: 400 });
		expect(GetPool).not.toHaveBeenCalled();
	});

	it.each(['', '&iss=https%3A%2F%2Flogin.microsoftonline.com%2Ftest-tenant%2Fv2.0'])(
		'preserves a different account’s browser session with issuer suffix %s',
		async (issuer) => {
			const cookies = jar();
			cookies.values.set('trunk_session', 'other-account-session');
			query.mockResolvedValue({
				recordset: [{ UserSessionsObjectId: 1, SessionId: 'notified-account-session' }]
			});
			await clearFrontChannelSession({
				cookies: cookies as unknown as Cookies,
				url: new URL(
					'https://example.test/TRUNK/auth/frontchannel-logout?sid=provider-session' + issuer
				)
			});
			expect(cookies.values.get('trunk_session')).toBe('other-account-session');
			expect(cookies.set).not.toHaveBeenCalled();
		}
	);
});
