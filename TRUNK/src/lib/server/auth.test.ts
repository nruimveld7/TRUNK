import { generateKeyPairSync } from 'node:crypto';
import type { RequestEvent } from '@sveltejs/kit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { query, readFileMock } = vi.hoisted(() => ({ query: vi.fn(), readFileMock: vi.fn() }));
vi.mock('node:fs/promises', () => ({ readFile: readFileMock }));
vi.mock('$env/dynamic/private', () => ({
	env: {
		NODE_ENV: 'production',
		ENTRA_TENANT_ID: 'test-tenant',
		ENTRA_CLIENT_ID: 'test-client',
		ENTRA_CLIENT_CERT_PRIVATE_KEY_PATH: 'test-key',
		ENTRA_CLIENT_CERT_PUBLIC_CERT_PATH: 'test-cert'
	}
}));
vi.mock('$lib/server/db', () => ({
	GetPool: async () => ({
		request: () => ({
			input() {
				return this;
			},
			query
		})
	})
}));
import { readSession } from './auth';

const sessionRow = {
	UserOid: 'user-oid',
	Name: 'Test User',
	Email: 'user@example.com',
	AccessToken: 'access-token',
	RefreshToken: 'refresh-token',
	ExpiresAt: new Date(Date.now() + 60_000)
};
let storedSession:
	| typeof sessionRow
	| (Omit<typeof sessionRow, 'RefreshToken'> & { RefreshToken: null });

function event(token: string | undefined = 'session-id') {
	return {
		url: new URL('https://example.com/TRUNK/api/instances/memberships'),
		cookies: { get: vi.fn(() => token), set: vi.fn() }
	} as unknown as RequestEvent;
}

describe('Entra-backed browser sessions', () => {
	beforeEach(() => {
		storedSession = { ...sessionRow, ExpiresAt: new Date(Date.now() + 60_000) };
		query.mockReset();
		query.mockImplementation(async (sql: string) => ({
			recordset: sql.includes('AS UserSessionsObjectId')
				? [{ UserSessionsObjectId: 1 }]
				: sql.includes('SELECT TOP (1) UserOid')
					? [storedSession]
					: []
		}));
	});
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it('converts a valid existing cookie to a browser-session cookie without a fixed cutoff', async () => {
		const request = event();
		await expect(readSession(request)).resolves.toMatchObject({ user: { id: 'user-oid' } });
		expect(request.cookies.set).toHaveBeenCalledWith('trunk_session', 'session-id', {
			httpOnly: true,
			secure: true,
			sameSite: 'lax',
			path: '/TRUNK'
		});
	});

	it('renews expired access tokens through Entra before preserving the session', async () => {
		storedSession = { ...sessionRow, ExpiresAt: new Date(0) };
		const { privateKey, publicKey } = generateKeyPairSync('rsa', {
			modulusLength: 2048,
			privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
			publicKeyEncoding: { type: 'spki', format: 'pem' }
		});
		readFileMock.mockImplementation(async (path: string) =>
			path === 'test-key' ? privateKey : publicKey
		);
		const fetchMock = vi.fn(async (url: string) =>
			Response.json(
				url.includes('.well-known')
					? { token_endpoint: 'https://example.com/token' }
					: { access_token: 'renewed-access', refresh_token: 'renewed-refresh', expires_in: 3600 }
			)
		);
		vi.stubGlobal('fetch', fetchMock);
		const request = event();
		await expect(readSession(request)).resolves.toMatchObject({ user: { id: 'user-oid' } });
		expect(fetchMock).toHaveBeenCalledWith(
			'https://example.com/token',
			expect.objectContaining({
				method: 'POST',
				body: expect.any(URLSearchParams)
			})
		);
		expect(query).toHaveBeenCalledWith(expect.stringContaining('SET AccessToken = @accessToken'));
		expect(request.cookies.set).toHaveBeenCalled();
	});

	it('does not renew the browser session when an expired token cannot be refreshed', async () => {
		storedSession = { ...sessionRow, ExpiresAt: new Date(0), RefreshToken: null };
		const request = event();
		await expect(readSession(request)).resolves.toBeNull();
		expect(request.cookies.set).not.toHaveBeenCalled();
	});
});
