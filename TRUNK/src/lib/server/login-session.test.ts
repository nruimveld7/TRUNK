import { generateKeyPairSync } from 'node:crypto';
import type { Cookies, RequestEvent } from '@sveltejs/kit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { query, input, verify, readFileMock } = vi.hoisted(() => ({
	query: vi.fn(),
	input: vi.fn(),
	verify: vi.fn(),
	readFileMock: vi.fn()
}));
vi.mock('node:fs/promises', () => ({ readFile: readFileMock }));
vi.mock('jose', async (importOriginal) => ({
	...(await importOriginal<typeof import('jose')>()),
	jwtVerify: verify
}));
vi.mock('$env/dynamic/private', () => ({
	env: {
		NODE_ENV: 'production',
		ENTRA_TENANT_ID: 'test-tenant',
		ENTRA_CLIENT_ID: 'test-client',
		APP_SESSION_SECRET: 'test-session-secret',
		ENTRA_CLIENT_CERT_PRIVATE_KEY_PATH: 'test-key',
		ENTRA_CLIENT_CERT_PUBLIC_CERT_PATH: 'test-cert'
	}
}));
vi.mock('$lib/server/db', () => ({
	GetPool: async () => ({
		request: () => ({
			input(name: string, value: unknown) {
				input(name, value);
				return this;
			},
			query
		})
	})
}));
import { getAuthorizeUrl, finishLogin, setAuthState } from './auth';
import { GET as callback } from '../../routes/auth/callback/+server';

describe('sign-in provider session persistence', () => {
	beforeEach(() => {
		query.mockReset().mockResolvedValue({ recordset: [{ UserSessionsObjectId: 1 }] });
		input.mockReset();
		verify.mockReset();
		const { privateKey, publicKey } = generateKeyPairSync('rsa', {
			modulusLength: 2048,
			privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
			publicKeyEncoding: { type: 'spki', format: 'pem' }
		});
		readFileMock.mockImplementation(async (path: string) =>
			path === 'test-key' ? privateKey : publicKey
		);
		vi.stubGlobal(
			'fetch',
			vi.fn(async (url: string) =>
				Response.json(
					url.includes('.well-known')
						? {
								issuer: 'https://login.microsoftonline.com/test-tenant/v2.0',
								authorization_endpoint: 'https://example.test/authorize',
								token_endpoint: 'https://example.test/token',
								jwks_uri: 'https://example.test/keys'
							}
						: { id_token: 'test-id-token', access_token: 'test-access-token', expires_in: 3600 }
				)
			)
		);
	});
	afterEach(() => vi.unstubAllGlobals());

	function event(passive = false) {
		const values = new Map<string, string>();
		const cookies = {
			get: (name: string) => values.get(name),
			set: (name: string, value: string) => values.set(name, value),
			delete: (name: string) => values.delete(name)
		} as unknown as Cookies;
		setAuthState(cookies, {
			state: 'test-state',
			nonce: 'test-nonce',
			codeVerifier: 'test-verifier',
			returnToPath: '/TRUNK/?TRUNKID=7',
			passive
		});
		return {
			setHeaders: vi.fn(),
			cookies,
			url: new URL('https://example.test/TRUNK/auth/callback?code=test-code&state=test-state'),
			request: new Request('https://example.test/TRUNK/auth/callback')
		} as unknown as RequestEvent;
	}

	it.each(['test-provider-session', undefined])(
		'persists the verified sid or NULL when absent (%s)',
		async (sid) => {
			verify.mockResolvedValue({ payload: { oid: 'test-user', nonce: 'test-nonce', sid } });
			await finishLogin(event());
			expect(verify).toHaveBeenCalledWith('test-id-token', expect.any(Function), {
				issuer: 'https://login.microsoftonline.com/test-tenant/v2.0',
				audience: 'test-client'
			});
			expect(input).toHaveBeenCalledWith('entraSessionId', sid ?? null);
			expect(query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO dbo.UserSessions'));
		}
	);

	it('does not create a session when ID-token verification fails', async () => {
		verify.mockRejectedValue(new Error('Invalid token'));
		await expect(finishLogin(event())).rejects.toThrow('Invalid token');
		expect(input).not.toHaveBeenCalledWith('entraSessionId', expect.anything());
		expect(query).not.toHaveBeenCalledWith(expect.stringContaining('INSERT INTO dbo.UserSessions'));
	});
	it('uses prompt=none only for passive authorization', async () => {
		for (const passive of [false, true]) {
			const { authorizeUrl } = await getAuthorizeUrl(
				new URL('https://example.test/TRUNK/'),
				undefined,
				passive
			);
			const params = new URL(authorizeUrl).searchParams;
			expect(params.get('prompt')).toBe(passive ? 'none' : null);
			expect(params.get('code_challenge_method')).toBe('S256');
		}
	});

	it.each([
		'login_required',
		'interaction_required',
		'account_selection_required',
		'consent_required'
	])('quietly returns passive %s to the original guest destination', async (reason) => {
		const request = event(true);
		request.url.search = `?error=${reason}&state=test-state`;
		const response = await callback(request as Parameters<typeof callback>[0]);
		expect(response.status).toBe(302);
		expect(response.headers.get('location')).toBe('/TRUNK/?TRUNKID=7');
		expect(response.headers.get('cache-control')).toBe('no-store');
		expect(query).not.toHaveBeenCalled();
	});

	it('creates the normal verified session after passive success', async () => {
		verify.mockResolvedValue({ payload: { oid: 'test-user', nonce: 'test-nonce' } });
		await expect(finishLogin(event(true))).resolves.toMatchObject({
			session: { user: { id: 'test-user' } },
			returnToPath: '/TRUNK/?TRUNKID=7'
		});
	});

	it('keeps interactive and unexpected passive errors visible', async () => {
		for (const [passive, reason] of [
			[false, 'login_required'],
			[true, 'server_error']
		] as const) {
			const request = event(passive);
			request.url.search = `?error=${reason}&state=test-state`;
			await expect(finishLogin(request)).rejects.toMatchObject({
				status: 401,
				body: { message: `OIDC error: ${reason}` }
			});
		}
	});

	it('validates state on passive errors and consumes attempts once', async () => {
		const request = event(true);
		request.url.search = '?error=login_required&state=forged-state';
		await expect(finishLogin(request)).rejects.toMatchObject({
			status: 401,
			body: { message: 'Invalid state' }
		});
		request.url.search = '?error=login_required&state=test-state';
		await expect(finishLogin(request)).resolves.toMatchObject({ session: null });
		await expect(finishLogin(request)).rejects.toMatchObject({
			status: 401,
			body: { message: 'Missing auth state' }
		});
	});

	it('rejects tampering with the passive return destination', async () => {
		const request = event(true);
		const pending = JSON.parse(request.cookies.get('trunk_oidc_pending_auth')!);
		pending[0].returnToPath = '//attacker.test';
		request.cookies.set('trunk_oidc_pending_auth', JSON.stringify(pending), { path: '/TRUNK' });
		request.url.search = '?error=login_required&state=test-state';
		await expect(finishLogin(request)).rejects.toMatchObject({
			status: 401,
			body: { message: 'Invalid state' }
		});
	});
});
