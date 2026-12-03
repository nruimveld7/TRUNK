import type { Cookies, RequestEvent } from '@sveltejs/kit';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$env/dynamic/private', () => ({ env: { NODE_ENV: 'production' } }));
vi.mock('$app/paths', () => ({ base: '/TRUNK' }));
vi.mock('./auth', () => ({ getAuthorizeUrl: vi.fn(), setAuthState: vi.fn() }));
import { getAuthorizeUrl, setAuthState } from './auth';
import { tryAutomaticSignIn, resetAutomaticSignIn, suppressAutomaticSignIn } from './passive-sso';
import { GET as passiveLogin } from '../../routes/auth/try-sso/+server';

function event() {
	const values = new Map<string, string>();
	const url = new URL('https://example.test/TRUNK/auth/try-sso?https=1');
	url.searchParams.set('returnTo', '/TRUNK/?TRUNKID=7');
	return {
		url,
		request: new Request(url, {
			headers: {
				accept: 'text/html',
				'sec-fetch-dest': 'document',
				'x-forwarded-prefix': '/TRUNK'
			}
		}),
		cookies: {
			get: vi.fn((key: string) => values.get(key)),
			set: vi.fn((key: string, value: string) => values.set(key, value)),
			delete: vi.fn((key: string) => values.delete(key))
		} as unknown as Cookies,
		setHeaders: vi.fn(),
		isDataRequest: false,
		isSubRequest: false
	} as unknown as RequestEvent;
}

describe('automatic sign-in', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(getAuthorizeUrl).mockResolvedValue({
			authorizeUrl: 'https://example.test/authorize?prompt=none',
			state: 'state',
			nonce: 'nonce',
			codeVerifier: 'verifier'
		});
	});

	it('starts a top-level passive attempt with a cooldown and original destination', async () => {
		const request = event();
		const response = await passiveLogin(request as Parameters<typeof passiveLogin>[0]);
		expect(response?.status).toBe(302);
		expect(response?.headers.get('location')).toBe('https://example.test/authorize?prompt=none');
		expect(response?.headers.get('cache-control')).toBe('no-store');
		expect(getAuthorizeUrl).toHaveBeenCalledWith(request.url, request.request.headers, true);
		expect(setAuthState).toHaveBeenCalledWith(
			request.cookies,
			expect.objectContaining({ passive: true, returnToPath: '/TRUNK/?TRUNKID=7' })
		);
		expect(request.cookies.set).toHaveBeenCalledWith(
			'trunk_sso_attempt',
			'attempted',
			expect.objectContaining({
				maxAge: 300,
				path: '/TRUNK',
				httpOnly: true,
				sameSite: 'lax',
				secure: true
			})
		);
		vi.mocked(getAuthorizeUrl).mockClear();
		await tryAutomaticSignIn(request);
		expect(getAuthorizeUrl).not.toHaveBeenCalled();
	});

	it('hands off to HTTPS before setting automatic sign-in cookies', async () => {
		const request = event();
		request.url.searchParams.delete('https');
		const handoff = await passiveLogin(request as Parameters<typeof passiveLogin>[0]);
		expect(handoff.status).toBe(302);
		const location = new URL(handoff.headers.get('location')!);
		expect(location.protocol).toBe('https:');
		expect(location.searchParams.get('returnTo')).toBe('/TRUNK/?TRUNKID=7');
		expect(location.searchParams.get('https')).toBe('1');
		expect(request.cookies.set).not.toHaveBeenCalled();
		expect(getAuthorizeUrl).not.toHaveBeenCalled();
	});

	it.each(['api', 'image', 'iframe', 'prefetch', 'svelte-preload', 'data', 'subrequest', 'post'])(
		'skips %s requests',
		async (kind) => {
			const request = event();
			if (kind === 'api') request.request.headers.set('accept', 'application/json');
			if (kind === 'image' || kind === 'iframe')
				request.request.headers.set('sec-fetch-dest', kind);
			if (kind === 'prefetch') request.request.headers.set('sec-purpose', 'prefetch');
			if (kind === 'svelte-preload') request.request.headers.set('x-sveltekit-preload', 'true');
			if (kind === 'data') request.isDataRequest = true;
			if (kind === 'subrequest') request.isSubRequest = true;
			if (kind === 'post')
				request.request = new Request(request.url, {
					method: 'POST',
					headers: { accept: 'text/html' }
				});
			await tryAutomaticSignIn(request);
			expect(getAuthorizeUrl).not.toHaveBeenCalled();
		}
	);

	it('suppresses automatic login after logout until explicit Sign In', async () => {
		const request = event();
		suppressAutomaticSignIn(request.cookies);
		await tryAutomaticSignIn(request);
		expect(getAuthorizeUrl).not.toHaveBeenCalled();
		expect(request.cookies.set).toHaveBeenCalledWith(
			'trunk_sso_attempt',
			'signed_out',
			expect.not.objectContaining({ maxAge: expect.anything() })
		);
		resetAutomaticSignIn(request.cookies);
		await expect(tryAutomaticSignIn(request)).resolves.toMatchObject({ status: 302 });
	});

	it('keeps guest access available during a discovery outage', async () => {
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});
		vi.mocked(getAuthorizeUrl).mockRejectedValueOnce(new Error('provider unavailable'));
		const request = event();
		const response = await passiveLogin(request as Parameters<typeof passiveLogin>[0]);
		expect(response.headers.get('location')).toBe('/TRUNK/?TRUNKID=7');
		expect(request.cookies.get('trunk_sso_attempt')).toBe('attempted');
		expect(setAuthState).not.toHaveBeenCalled();
		log.mockRestore();
	});
	it.each(['/TRUNK/?TRUNKID=7', '//attacker.test/TRUNK/', '/TRUNK/auth/login', '/OrgChart/'])(
		'limits automatic return destinations to the viewer: %s',
		async (destination) => {
			const request = event();
			request.url.searchParams.set('returnTo', destination);
			const response = await passiveLogin(request as Parameters<typeof passiveLogin>[0]);
			expect(response.status).toBe(302);
			expect(setAuthState).toHaveBeenCalledWith(
				request.cookies,
				expect.objectContaining({
					returnToPath: destination === '/TRUNK/?TRUNKID=7' ? destination : '/TRUNK/'
				})
			);
		}
	);
});
