import { beforeEach, describe, expect, it, vi } from 'vitest';

const { runtimeEnv } = vi.hoisted(() => ({ runtimeEnv: { NODE_ENV: 'production' } }));
vi.mock('$env/dynamic/private', () => ({ env: runtimeEnv }));
vi.mock('$app/paths', () => ({ base: '/TRUNK' }));

beforeEach(() => vi.resetModules());

describe('application and environment cookie isolation', () => {
	it.each([
		['production', 'trunk', true],
		['development', 'trunk_dev', false]
	])('uses an independent cookie namespace in %s', async (mode, prefix, secure) => {
		runtimeEnv.NODE_ENV = String(mode);
		const cookies = await import('./auth-cookies');
		expect(cookies.SESSION_COOKIE).toBe(`${prefix}_session`);
		expect(cookies.VIEW_INSTANCE_COOKIE).toBe(`${prefix}_view_instance`);
		expect(cookies.AUTH_STATE_COOKIE).toBe(`${prefix}_oidc_state`);
		expect(cookies.AUTH_NONCE_COOKIE).toBe(`${prefix}_oidc_nonce`);
		expect(cookies.AUTH_VERIFIER_COOKIE).toBe(`${prefix}_oidc_verifier`);
		expect(cookies.AUTH_PENDING_COOKIE).toBe(`${prefix}_oidc_pending_auth`);
		expect(cookies.SSO_ATTEMPT_COOKIE).toBe(`${prefix}_sso_attempt`);
		expect(cookies.AUTH_COOKIE_PATH).toBe('/TRUNK');
		expect(cookies.COOKIE_SECURE).toBe(secure);
	});
});
