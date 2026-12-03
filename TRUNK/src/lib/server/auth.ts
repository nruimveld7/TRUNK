import type { Cookies, RequestEvent } from '@sveltejs/kit';
import { error } from '@sveltejs/kit';
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { SignJWT, base64url, createRemoteJWKSet, importPKCS8, jwtVerify } from 'jose';
import { env } from '$env/dynamic/private';
import { GetPool } from '$lib/server/db';
import {
	SESSION_COOKIE,
	VIEW_INSTANCE_COOKIE,
	AUTH_STATE_COOKIE,
	AUTH_NONCE_COOKIE,
	AUTH_VERIFIER_COOKIE,
	AUTH_PENDING_COOKIE,
	AUTH_COOKIE_PATH,
	COOKIE_SECURE
} from '$lib/server/auth-cookies';

export type Session = {
	user: {
		id: string;
		email?: string;
		name?: string;
		givenName?: string;
		surname?: string;
	};
};

type OidcDiscovery = {
	issuer: string;
	authorization_endpoint: string;
	token_endpoint: string;
	jwks_uri: string;
};

type PendingAuthAttempt = {
	state: string;
	nonce: string;
	codeVerifier: string;
	createdAtMs: number;
	returnToPath?: string | null;
	passiveProof?: string;
};

const AUTH_STATE_MAX_AGE_SEC = 5 * 60;
const AUTH_PENDING_MAX_ENTRIES = 5;
const SESSION_CLEANUP_INTERVAL_MS = 15 * 60 * 1000;

let discoveryPromise: Promise<OidcDiscovery> | null = null;
let lastSessionCleanupAt = 0;

function requireEnv(name: string): string {
	const value = env[name];
	if (!value) {
		throw error(500, `Missing required env var: ${name}`);
	}
	return value;
}

function parseOidList(value: string | undefined): Set<string> {
	if (!value) return new Set();
	const tokens = value
		.split(/[,;\s]+/)
		.map((t) => t.trim())
		.filter(Boolean);
	return new Set(tokens);
}

async function getDiscovery(): Promise<OidcDiscovery> {
	if (!discoveryPromise) {
		const tenantId = requireEnv('ENTRA_TENANT_ID');
		const discoveryUrl = `https://login.microsoftonline.com/${tenantId}/v2.0/.well-known/openid-configuration`;
		discoveryPromise = fetch(discoveryUrl)
			.then(async (res) => {
				if (!res.ok) {
					throw error(500, `OIDC discovery failed: ${res.status}`);
				}
				return res.json() as Promise<OidcDiscovery>;
			})
			.catch((err) => {
				discoveryPromise = null;
				throw err;
			});
	}
	return discoveryPromise;
}

function base64urlFromBuffer(buf: Buffer): string {
	return base64url.encode(buf);
}

function newRandom(size = 32): string {
	return base64urlFromBuffer(randomBytes(size));
}

function pkceChallenge(verifier: string): string {
	const digest = createHash('sha256').update(verifier).digest();
	return base64urlFromBuffer(digest);
}

function firstForwardedValue(value: string | null): string | null {
	if (!value) return null;
	const first = value.split(',')[0]?.trim();
	return first || null;
}

function resolveRequestOrigin(url: URL, headers?: Headers): string {
	if (!headers) return url.origin;
	const forwardedProto = firstForwardedValue(headers.get('x-forwarded-proto'));
	const forwardedHost = firstForwardedValue(headers.get('x-forwarded-host'));
	const host = forwardedHost ?? firstForwardedValue(headers.get('host'));
	const proto = forwardedProto && /^(https?)$/i.test(forwardedProto) ? forwardedProto : null;
	if (proto && host) {
		return `${proto}://${host}`;
	}
	return url.origin;
}

function resolveRedirectUri(url: URL, headers?: Headers): string {
	const origin = resolveRequestOrigin(url, headers);
	const configured = env.ENTRA_REDIRECT_URI?.trim();
	const forceConfigured = (env.ENTRA_REDIRECT_URI_FORCE ?? '').trim().toLowerCase() === 'true';
	if (configured && forceConfigured) {
		return configured;
	}
	if (configured) {
		try {
			const parsed = new URL(configured);
			return new URL(`${parsed.pathname}${parsed.search}`, origin).toString();
		} catch {
			// Ignore invalid configured URI and fall back to request-derived callback.
		}
	}
	return new URL('/auth/callback', origin).toString();
}

export async function getAuthorizeUrl(url: URL, headers?: Headers, passive = false) {
	const clientId = requireEnv('ENTRA_CLIENT_ID');
	const redirectUri = resolveRedirectUri(url, headers);
	const { authorization_endpoint } = await getDiscovery();

	const state = newRandom(32);
	const nonce = newRandom(32);
	const codeVerifier = newRandom(64);
	const codeChallenge = pkceChallenge(codeVerifier);

	const params = new URLSearchParams({
		client_id: clientId,
		response_type: 'code',
		redirect_uri: redirectUri,
		response_mode: 'query',
		scope: 'openid profile email offline_access User.ReadBasic.All',
		state,
		nonce,
		code_challenge: codeChallenge,
		code_challenge_method: 'S256'
	});

	if (passive) params.set('prompt', 'none');

	const authorizeUrl = `${authorization_endpoint}?${params.toString()}`;

	return {
		authorizeUrl,
		state,
		nonce,
		codeVerifier
	};
}

function authCookieOptions(maxAge: number) {
	return {
		httpOnly: true,
		secure: COOKIE_SECURE,
		sameSite: 'lax' as const,
		path: AUTH_COOKIE_PATH,
		maxAge
	};
}

function parsePendingAuthAttempts(raw: string | undefined): PendingAuthAttempt[] {
	if (!raw) return [];
	try {
		const parsed = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		const cutoff = Date.now() - AUTH_STATE_MAX_AGE_SEC * 1000;
		return parsed
			.filter((entry): entry is PendingAuthAttempt => {
				if (!entry || typeof entry !== 'object') return false;
				return (
					typeof entry.state === 'string' &&
					typeof entry.nonce === 'string' &&
					typeof entry.codeVerifier === 'string' &&
					typeof entry.createdAtMs === 'number' &&
					(entry.returnToPath === undefined ||
						entry.returnToPath === null ||
						typeof entry.returnToPath === 'string') &&
					entry.createdAtMs >= cutoff
				);
			})
			.slice(-AUTH_PENDING_MAX_ENTRIES);
	} catch {
		return [];
	}
}

function writePendingAuthAttempts(
	cookies: RequestEvent['cookies'],
	attempts: PendingAuthAttempt[]
) {
	if (!attempts.length) {
		cookies.delete(AUTH_PENDING_COOKIE, authCookieOptions(0));
		return;
	}
	cookies.set(
		AUTH_PENDING_COOKIE,
		JSON.stringify(attempts),
		authCookieOptions(AUTH_STATE_MAX_AGE_SEC)
	);
}

// Bind passive mode and its destination to server-issued state. The HttpOnly
// cookie carries this across workers without requiring a new database table.
function passiveProof(attempt: PendingAuthAttempt): string {
	return createHmac('sha256', requireEnv('APP_SESSION_SECRET'))
		.update(
			JSON.stringify([
				attempt.state,
				attempt.nonce,
				attempt.codeVerifier,
				attempt.createdAtMs,
				attempt.returnToPath ?? null
			])
		)
		.digest('base64url');
}

export function setAuthState(
	cookies: RequestEvent['cookies'],
	data: {
		state: string;
		nonce: string;
		codeVerifier: string;
		returnToPath?: string | null;
		passive?: boolean;
	}
) {
	const cookieOpts = authCookieOptions(AUTH_STATE_MAX_AGE_SEC);
	const attempt: PendingAuthAttempt = {
		state: data.state,
		nonce: data.nonce,
		codeVerifier: data.codeVerifier,
		createdAtMs: Date.now(),
		returnToPath: data.returnToPath ?? null
	};
	if (data.passive) attempt.passiveProof = passiveProof(attempt);
	const pending = parsePendingAuthAttempts(cookies.get(AUTH_PENDING_COOKIE))
		.filter((entry) => entry.state !== data.state)
		.concat(attempt)
		.slice(-AUTH_PENDING_MAX_ENTRIES);
	writePendingAuthAttempts(cookies, pending);

	cookies.set(AUTH_STATE_COOKIE, data.state, cookieOpts);
	cookies.set(AUTH_NONCE_COOKIE, data.nonce, cookieOpts);
	cookies.set(AUTH_VERIFIER_COOKIE, data.codeVerifier, cookieOpts);
}

function consumeAuthState(
	cookies: RequestEvent['cookies'],
	returnedState: string
):
	| {
			status: 'ok';
			nonce: string;
			codeVerifier: string;
			returnToPath: string | null;
			passive: boolean;
	  }
	| { status: 'missing' | 'invalid' } {
	const pending = parsePendingAuthAttempts(cookies.get(AUTH_PENDING_COOKIE));
	if (pending.length) {
		const index = pending.findIndex((entry) => entry.state === returnedState);
		if (index === -1) {
			writePendingAuthAttempts(cookies, pending);
			return { status: 'invalid' };
		}
		const [matched] = pending.splice(index, 1);
		writePendingAuthAttempts(cookies, pending);
		if (matched.passiveProof !== undefined) {
			const expected = Buffer.from(passiveProof(matched));
			const actual = Buffer.from(String(matched.passiveProof));
			if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
				return { status: 'invalid' };
			}
		}
		// Do not let the legacy fallback reuse an already consumed transaction.
		if (cookies.get(AUTH_STATE_COOKIE) === returnedState) {
			cookies.delete(AUTH_STATE_COOKIE, authCookieOptions(0));
			cookies.delete(AUTH_NONCE_COOKIE, authCookieOptions(0));
			cookies.delete(AUTH_VERIFIER_COOKIE, authCookieOptions(0));
		}
		return {
			passive: matched.passiveProof !== undefined,
			status: 'ok',
			nonce: matched.nonce,
			codeVerifier: matched.codeVerifier,
			returnToPath: matched.returnToPath ?? null
		};
	}

	const savedState = cookies.get(AUTH_STATE_COOKIE);
	const savedNonce = cookies.get(AUTH_NONCE_COOKIE);
	const codeVerifier = cookies.get(AUTH_VERIFIER_COOKIE);
	if (!savedState || !savedNonce || !codeVerifier) {
		return { status: 'missing' };
	}
	if (returnedState !== savedState) {
		return { status: 'invalid' };
	}

	const clearOpts = authCookieOptions(0);
	cookies.set(AUTH_STATE_COOKIE, '', clearOpts);
	cookies.set(AUTH_NONCE_COOKIE, '', clearOpts);
	cookies.set(AUTH_VERIFIER_COOKIE, '', clearOpts);

	return { status: 'ok', nonce: savedNonce, codeVerifier, returnToPath: null, passive: false };
}

async function createClientAssertion(tokenEndpoint: string): Promise<string> {
	const clientId = requireEnv('ENTRA_CLIENT_ID');
	const keyPath = requireEnv('ENTRA_CLIENT_CERT_PRIVATE_KEY_PATH');
	const certPath = requireEnv('ENTRA_CLIENT_CERT_PUBLIC_CERT_PATH');
	const privateKeyPem = await readFile(keyPath, 'utf8');
	const certPem = await readFile(certPath, 'utf8');

	const privateKey = await importPKCS8(privateKeyPem, 'RS256');
	const now = Math.floor(Date.now() / 1000);
	const { x5t, x5tS256 } = certThumbprints(certPem);

	return new SignJWT({})
		.setProtectedHeader({
			alg: 'RS256',
			typ: 'JWT',
			x5t,
			'x5t#S256': x5tS256
		})
		.setIssuer(clientId)
		.setSubject(clientId)
		.setAudience(tokenEndpoint)
		.setJti(newRandom(16))
		.setIssuedAt(now)
		.setExpirationTime(now + 5 * 60)
		.sign(privateKey);
}

function certThumbprints(pem: string): { x5t: string; x5tS256: string } {
	const der = pemToDer(pem);
	const sha1 = createHash('sha1').update(der).digest();
	const sha256 = createHash('sha256').update(der).digest();
	return {
		x5t: base64url.encode(sha1),
		x5tS256: base64url.encode(sha256)
	};
}

function pemToDer(pem: string): Buffer {
	const cleaned = pem
		.replace(/-----BEGIN CERTIFICATE-----/g, '')
		.replace(/-----END CERTIFICATE-----/g, '')
		.replace(/\s+/g, '');
	return Buffer.from(cleaned, 'base64');
}

type TokenResponse = {
	id_token?: string;
	access_token: string;
	refresh_token?: string;
	expires_in: number;
	token_type?: string;
	scope?: string;
};

type SessionRow = {
	UserOid: string;
	Email: string | null;
	Name: string | null;
	AccessToken: string;
	RefreshToken: string | null;
	ExpiresAt: Date | string | null;
};

async function exchangeCodeForTokens(params: {
	code: string;
	codeVerifier: string;
	redirectUri: string;
}): Promise<TokenResponse> {
	const clientId = requireEnv('ENTRA_CLIENT_ID');
	const { token_endpoint } = await getDiscovery();

	const clientAssertion = await createClientAssertion(token_endpoint);

	const body = new URLSearchParams({
		grant_type: 'authorization_code',
		client_id: clientId,
		code: params.code,
		redirect_uri: params.redirectUri,
		code_verifier: params.codeVerifier,
		client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
		client_assertion: clientAssertion
	});

	const res = await fetch(token_endpoint, {
		method: 'POST',
		headers: { 'content-type': 'application/x-www-form-urlencoded' },
		body
	});

	if (!res.ok) {
		const text = await res.text();
		throw error(500, `Token exchange failed: ${res.status} ${text}`);
	}

	return res.json() as Promise<TokenResponse>;
}

async function refreshTokens(refreshToken: string): Promise<TokenResponse> {
	const clientId = requireEnv('ENTRA_CLIENT_ID');
	const { token_endpoint } = await getDiscovery();

	const clientAssertion = await createClientAssertion(token_endpoint);

	const body = new URLSearchParams({
		grant_type: 'refresh_token',
		client_id: clientId,
		refresh_token: refreshToken,
		scope: 'openid profile email offline_access User.ReadBasic.All',
		client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
		client_assertion: clientAssertion
	});

	const res = await fetch(token_endpoint, {
		method: 'POST',
		headers: { 'content-type': 'application/x-www-form-urlencoded' },
		body
	});

	if (!res.ok) {
		const text = await res.text();
		throw error(401, `Token refresh failed: ${res.status} ${text}`);
	}

	return res.json() as Promise<TokenResponse>;
}

async function verifyIdToken(params: {
	idToken: string;
	nonce: string;
}): Promise<Record<string, unknown>> {
	const clientId = requireEnv('ENTRA_CLIENT_ID');
	const { issuer, jwks_uri } = await getDiscovery();
	const jwks = createRemoteJWKSet(new URL(jwks_uri));

	const { payload } = await jwtVerify(params.idToken, jwks, {
		issuer,
		audience: clientId
	});

	if (payload.nonce !== params.nonce) {
		throw error(401, 'Invalid nonce');
	}

	return payload as Record<string, unknown>;
}

async function ensureSessionTable() {
	const pool = await GetPool();
	const result = await pool
		.request()
		.query(`SELECT OBJECT_ID('dbo.UserSessions', 'U') AS UserSessionsObjectId;`);
	const tableExists = Boolean(result.recordset?.[0]?.UserSessionsObjectId);
	if (!tableExists) {
		throw error(500, 'Missing dbo.UserSessions table. Apply db/schema.sql before running the app.');
	}
	await pool.request().query(`
		IF COL_LENGTH('dbo.UserSessions', 'EntraSessionId') IS NULL
		BEGIN
			ALTER TABLE dbo.UserSessions ADD EntraSessionId nvarchar(255) NULL;
		END
		IF COL_LENGTH('dbo.UserSessions', 'ActiveInstanceId') IS NULL
		BEGIN
			ALTER TABLE dbo.UserSessions ADD ActiveInstanceId int NULL;
		END
		IF NOT EXISTS (
			SELECT 1
			FROM sys.foreign_keys
			WHERE name = 'FK_UserSessions_ActiveInstance'
			  AND parent_object_id = OBJECT_ID('dbo.UserSessions')
		)
		AND OBJECT_ID('dbo.Instances', 'U') IS NOT NULL
		BEGIN
			ALTER TABLE dbo.UserSessions WITH CHECK
			ADD CONSTRAINT FK_UserSessions_ActiveInstance FOREIGN KEY (ActiveInstanceId) REFERENCES dbo.Instances(InstanceId);
		END
	`);
}

async function cleanupSessions() {
	const now = Date.now();
	if (now - lastSessionCleanupAt < SESSION_CLEANUP_INTERVAL_MS) {
		return;
	}
	lastSessionCleanupAt = now;
	const pool = await GetPool();
	await pool
		.request()
		.query('DELETE FROM dbo.UserSessions WHERE ExpiresAt < DATEADD(day, -30, SYSUTCDATETIME());');
}

function isExpired(expiresAt: Date | string | null): boolean {
	if (!expiresAt) return true;
	const parsed = new Date(expiresAt).getTime();
	if (Number.isNaN(parsed)) return true;
	return parsed < Date.now();
}

async function refreshSessionIfExpired(
	pool: Awaited<ReturnType<typeof GetPool>>,
	sessionId: string,
	row: SessionRow
): Promise<SessionRow | null> {
	if (!isExpired(row.ExpiresAt)) return row;
	if (!row.RefreshToken) return null;

	const refreshed = await refreshTokens(row.RefreshToken);
	if (
		!refreshed.access_token ||
		!Number.isFinite(refreshed.expires_in) ||
		refreshed.expires_in <= 0
	) {
		return null;
	}

	const nextRefreshToken = refreshed.refresh_token ?? row.RefreshToken;
	const nextExpiresAt = new Date(Date.now() + refreshed.expires_in * 1000);

	await pool
		.request()
		.input('sessionId', sessionId)
		.input('accessToken', refreshed.access_token)
		.input('refreshToken', nextRefreshToken)
		.input('expiresAt', nextExpiresAt)
		.query(
			`UPDATE dbo.UserSessions
			 SET AccessToken = @accessToken,
				 RefreshToken = @refreshToken,
				 ExpiresAt = @expiresAt
			 WHERE SessionId = @sessionId;`
		);

	return {
		...row,
		AccessToken: refreshed.access_token,
		RefreshToken: nextRefreshToken,
		ExpiresAt: nextExpiresAt
	};
}

async function upsertUserProfile(user: Session['user']) {
	const pool = await GetPool();
	await pool
		.request()
		.input('userOid', user.id)
		.input('fullName', user.name ?? null)
		.input('displayName', user.name ?? null)
		.input('entraFirstName', user.givenName ?? null)
		.input('entraLastName', user.surname ?? null)
		.input('email', user.email ?? null)
		.query(
			`MERGE dbo.Users AS target
			 USING (SELECT @userOid AS UserOid) AS source
			 ON target.UserOid = source.UserOid
			 WHEN MATCHED THEN
			   UPDATE SET FullName = @fullName,
						  EntraFirstName = COALESCE(@entraFirstName, target.EntraFirstName),
						  EntraLastName = COALESCE(@entraLastName, target.EntraLastName),
						  DisplayName = CASE
							 WHEN NULLIF(LTRIM(RTRIM(target.DisplayName)), '') IS NULL
							 THEN @displayName
							 ELSE target.DisplayName
						  END,
						  Email = @email,
						  UpdatedAt = SYSUTCDATETIME()
			 WHEN NOT MATCHED THEN
			   INSERT (UserOid, FullName, DisplayName, EntraFirstName, EntraLastName, Email)
			   VALUES (@userOid, @fullName, @displayName, @entraFirstName, @entraLastName, @email);`
		);
}

async function ensureBootstrapManager(user: Session['user']) {
	const allowed = parseOidList(env.BOOTSTRAP_MANAGER_OIDS);
	if (!allowed.has(user.id)) return;
	const pool = await GetPool();
	if (env.NODE_ENV !== 'production') {
		const overrideResult = await pool
			.request()
			.input('userOid', user.id)
			.query(
				`SELECT TOP (1) IsActive, DeletedBy
				 FROM dbo.BootstrapManagers
				 WHERE UserOid = @userOid;`
			);
		const overrideRow = overrideResult.recordset?.[0];
		const isDevDisabled =
			overrideRow?.IsActive === false &&
			String(overrideRow?.DeletedBy ?? '')
				.trim()
				.toLowerCase() === 'dev_console_disabled';
		if (isDevDisabled) {
			return;
		}
	}
	await pool
		.request()
		.input('userOid', user.id)
		.query(
			`MERGE dbo.BootstrapManagers AS target
			 USING (SELECT @userOid AS UserOid) AS source
			 ON target.UserOid = source.UserOid
			 WHEN MATCHED THEN
			   UPDATE SET IsActive = 1,
						  DeletedAt = NULL,
						  DeletedBy = NULL
			 WHEN NOT MATCHED THEN
			   INSERT (UserOid)
			   VALUES (@userOid);`
		);
}

async function createSessionRecord(params: {
	user: Session['user'];
	accessToken: string;
	refreshToken?: string;
	expiresAt: Date;
	entraSessionId?: string;
}): Promise<string> {
	await ensureSessionTable();
	await cleanupSessions();
	const pool = await GetPool();
	const sessionId = randomUUID();
	await pool
		.request()
		.input('sessionId', sessionId)
		.input('userOid', params.user.id)
		.input('email', params.user.email ?? null)
		.input('name', params.user.name ?? null)
		.input('accessToken', params.accessToken)
		.input('refreshToken', params.refreshToken ?? null)
		.input('expiresAt', params.expiresAt)
		.input('entraSessionId', params.entraSessionId ?? null)
		.query(
			`INSERT INTO dbo.UserSessions
			 (SessionId, UserOid, Email, Name, AccessToken, RefreshToken, ExpiresAt, EntraSessionId)
			 VALUES (@sessionId, @userOid, @email, @name, @accessToken, @refreshToken, @expiresAt, @entraSessionId);`
		);
	return sessionId;
}

function setSessionCookie(cookies: Cookies, token: string) {
	cookies.set(SESSION_COOKIE, token, {
		httpOnly: true,
		secure: COOKIE_SECURE,
		sameSite: 'lax',
		path: AUTH_COOKIE_PATH
	});
}

export async function finishLogin(
	event: RequestEvent
): Promise<{ session: Session | null; returnToPath: string | null }> {
	const code = event.url.searchParams.get('code');
	const state = event.url.searchParams.get('state');
	const errorParam = event.url.searchParams.get('error');

	if (!state || (!code && !errorParam)) {
		throw error(400, 'Missing code or state');
	}

	const authState = consumeAuthState(event.cookies, state);
	if (authState.status === 'missing') {
		throw error(401, 'Missing auth state');
	}
	if (authState.status === 'invalid') {
		throw error(401, 'Invalid state');
	}
	if (authState.status !== 'ok') {
		throw error(401, 'Invalid authentication state');
	}

	if (errorParam) {
		if (
			authState.passive &&
			new Set([
				'login_required',
				'interaction_required',
				'account_selection_required',
				'consent_required'
			]).has(errorParam)
		) {
			return { session: null, returnToPath: authState.returnToPath };
		}
		throw error(401, `OIDC error: ${errorParam}`);
	}
	if (!code) throw error(400, 'Missing code');

	const redirectUri = resolveRedirectUri(event.url, event.request.headers);
	const tokens = await exchangeCodeForTokens({
		code,
		codeVerifier: authState.codeVerifier,
		redirectUri
	});
	if (!tokens.id_token) {
		throw error(500, 'Missing id_token in token response');
	}

	const claims = await verifyIdToken({ idToken: tokens.id_token, nonce: authState.nonce });

	const id = (claims.oid || claims.sub) as string | undefined;
	if (!id) {
		throw error(401, 'Missing oid/sub in id_token');
	}
	const givenName = (claims.given_name as string | undefined) ?? undefined;
	const surname = (claims.family_name as string | undefined) ?? undefined;
	const fallbackName = [givenName, surname].filter(Boolean).join(' ').trim();
	const resolvedName = (claims.name as string | undefined)?.trim() || fallbackName || undefined;

	const user: Session['user'] = {
		id,
		email: (claims.email || claims.preferred_username || claims.upn) as string | undefined,
		name: resolvedName,
		givenName,
		surname
	};

	if (!tokens.access_token) {
		throw error(500, 'Missing access_token in token response');
	}

	const session: Session = { user };
	const expiresAt = new Date(Date.now() + tokens.expires_in * 1000);
	await upsertUserProfile(user);
	await ensureBootstrapManager(user);
	const sessionId = await createSessionRecord({
		user,
		accessToken: tokens.access_token,
		refreshToken: tokens.refresh_token,
		entraSessionId:
			typeof claims.sid === 'string' && claims.sid.length <= 255 ? claims.sid : undefined,
		expiresAt
	});
	setSessionCookie(event.cookies, sessionId);

	return { session, returnToPath: authState.returnToPath ?? null };
}

export async function readSession(event: RequestEvent): Promise<Session | null> {
	const token = event.cookies.get(SESSION_COOKIE);
	if (!token) return null;

	try {
		await ensureSessionTable();
		const pool = await GetPool();
		const result = await pool
			.request()
			.input('sessionId', token)
			.query(
				`SELECT TOP (1) UserOid, Email, Name, AccessToken, RefreshToken, ExpiresAt
				 FROM dbo.UserSessions
				 WHERE SessionId = @sessionId;`
			);
		const sessionRow = result.recordset[0] as SessionRow | undefined;
		if (!sessionRow) return null;
		const row = await refreshSessionIfExpired(pool, token, sessionRow);
		if (!row) {
			return null;
		}
		const session = {
			user: {
				id: row.UserOid,
				email: row.Email ?? undefined,
				name: row.Name ?? undefined
			}
		};
		await upsertUserProfile(session.user);
		await ensureBootstrapManager(session.user);
		await cleanupSessions();
		// Keep the browser session tied to Entra token renewal rather than a local
		// eight-hour cutoff. Also migrate cookies issued before this change.
		setSessionCookie(event.cookies, token);
		return session;
	} catch (err) {
		console.error('[auth] readSession failed', {
			path: event.url.pathname,
			error: err instanceof Error ? err.message : String(err)
		});
		return null;
	}
}

export async function getSessionAccessToken(event: RequestEvent): Promise<string> {
	return getSessionAccessTokenByCookie(event.cookies);
}

export async function getSessionAccessTokenByCookie(
	cookies: RequestEvent['cookies']
): Promise<string> {
	const token = cookies.get(SESSION_COOKIE);
	if (!token) {
		throw error(401, 'Missing session');
	}
	await ensureSessionTable();
	const pool = await GetPool();
	const result = await pool
		.request()
		.input('sessionId', token)
		.query(
			`SELECT TOP (1) UserOid, Email, Name, AccessToken, RefreshToken, ExpiresAt
			 FROM dbo.UserSessions
			 WHERE SessionId = @sessionId;`
		);
	const sessionRow = result.recordset[0] as SessionRow | undefined;
	if (!sessionRow) {
		throw error(401, 'Invalid session');
	}
	const row = await refreshSessionIfExpired(pool, token, sessionRow);
	if (!row) {
		throw error(401, 'Session expired');
	}
	await cleanupSessions();
	return row.AccessToken;
}

export async function getActiveInstanceId(
	cookies: RequestEvent['cookies']
): Promise<number | null> {
	const token = cookies.get(SESSION_COOKIE);
	const selected = Number(cookies.get(VIEW_INSTANCE_COOKIE));
	const fallback = Number.isInteger(selected) && selected > 0 ? selected : null;
	if (!token) return fallback;
	await ensureSessionTable();
	const pool = await GetPool();
	const result = await pool
		.request()
		.input('sessionId', token)
		.query(
			`SELECT TOP (1) ActiveInstanceId
			 FROM dbo.UserSessions
			 WHERE SessionId = @sessionId;`
		);
	const row = result.recordset?.[0];
	return row?.ActiveInstanceId ?? fallback;
}

export async function setActiveInstanceForSession(
	cookies: RequestEvent['cookies'],
	instanceId: number
): Promise<void> {
	cookies.set(VIEW_INSTANCE_COOKIE, String(instanceId), {
		path: '/',
		httpOnly: true,
		secure: COOKIE_SECURE,
		sameSite: 'lax'
	});
	const token = cookies.get(SESSION_COOKIE);
	if (!token) return;
	await ensureSessionTable();
	const pool = await GetPool();
	await pool
		.request()
		.input('sessionId', token)
		.input('instanceId', instanceId)
		.query(
			`UPDATE dbo.UserSessions
			 SET ActiveInstanceId = @instanceId
			 WHERE SessionId = @sessionId;`
		);
}

export async function clearSession(cookies: RequestEvent['cookies']): Promise<void> {
	const token = cookies.get(SESSION_COOKIE);
	if (token) {
		await ensureSessionTable();
		const pool = await GetPool();
		await pool
			.request()
			.input('sessionId', token)
			.query('DELETE FROM dbo.UserSessions WHERE SessionId = @sessionId;');
	}

	clearAuthCookies(cookies);
}

function clearAuthCookies(cookies: Cookies) {
	cookies.set(SESSION_COOKIE, '', {
		httpOnly: true,
		secure: COOKIE_SECURE,
		sameSite: 'lax',
		path: AUTH_COOKIE_PATH,
		maxAge: 0
	});

	const clearOpts = authCookieOptions(0);
	cookies.set(AUTH_STATE_COOKIE, '', clearOpts);
	cookies.set(AUTH_NONCE_COOKIE, '', clearOpts);
	cookies.set(AUTH_VERIFIER_COOKIE, '', clearOpts);
	cookies.set(AUTH_PENDING_COOKIE, '', clearOpts);
}

// Microsoft calls this endpoint without redirecting the user back through login.
// The verified ID token's sid permits session invalidation even if iframe cookies are blocked.
export async function clearFrontChannelSession(
	event: Pick<RequestEvent, 'url' | 'cookies'>
): Promise<void> {
	const sid = event.url.searchParams.get('sid');
	const issuer = event.url.searchParams.get('iss');
	if (sid !== null || issuer !== null) {
		if (!sid || sid.length > 255) throw error(400, 'Invalid logout session');
		// Entra may send sid alone. Sessions in this app belong to the configured
		// tenant; an explicitly supplied issuer must still match its discovery.
		const discovery = await getDiscovery();
		if (issuer !== null && issuer !== discovery.issuer) throw error(400, 'Invalid logout issuer');
		await ensureSessionTable();
		const pool = await GetPool();
		const result = await pool.request().input('entraSessionId', sid).query(`
			DELETE FROM dbo.UserSessions OUTPUT DELETED.SessionId WHERE EntraSessionId = @entraSessionId;
		`);
		const token = event.cookies.get(SESSION_COOKIE);
		if (
			!token ||
			result.recordset?.some(
				(row: { SessionId: string }) => String(row.SessionId).toLowerCase() === token.toLowerCase()
			)
		) {
			clearAuthCookies(event.cookies);
		}
		return;
	}
	await clearSession(event.cookies);
}
