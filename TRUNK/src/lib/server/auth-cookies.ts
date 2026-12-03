import { base } from '$app/paths';
import { env } from '$env/dynamic/private';

// App sessions are independent; Entra provides the shared Microsoft SSO session.
// Development and production can share a host on different ports, so separate them too.
const prefix = env.NODE_ENV === 'production' ? 'trunk' : 'trunk_dev';
export const SESSION_COOKIE = `${prefix}_session`;
export const VIEW_INSTANCE_COOKIE = `${prefix}_view_instance`;
export const AUTH_STATE_COOKIE = `${prefix}_oidc_state`;
export const AUTH_NONCE_COOKIE = `${prefix}_oidc_nonce`;
export const AUTH_VERIFIER_COOKIE = `${prefix}_oidc_verifier`;
export const SSO_ATTEMPT_COOKIE = `${prefix}_sso_attempt`;
export const AUTH_PENDING_COOKIE = `${prefix}_oidc_pending_auth`;
export const AUTH_COOKIE_PATH = base || '/';
export const COOKIE_SECURE = env.NODE_ENV === 'production';
