import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';

vi.mock('$lib/server/auth', () => ({ readSession: vi.fn() }));
vi.mock('$lib/server/access', () => ({ getAccessState: vi.fn(), hasConfiguredInstances: vi.fn() }));
import { readSession } from '$lib/server/auth';
import { getAccessState, hasConfiguredInstances } from '$lib/server/access';
import { handle } from './hooks.server';

function event(path: string, method = 'GET') {
	return {
		url: new URL(`https://example.com/TRUNK${path}`),
		request: new Request(`https://example.com/TRUNK${path}`, { method, headers: { origin: 'https://example.com' } }),
		locals: {},
		cookies: { get: vi.fn() }
	} as unknown as RequestEvent;
}

async function request(path: string, method = 'GET') {
	const resolve = vi.fn(async () => new Response('viewer'));
	const result = await handle({ event: event(path, method), resolve });
	return { result, resolve };
}

describe('guest viewer boundary', () => {
	beforeEach(() => {
		vi.mocked(readSession).mockReset();
		vi.mocked(readSession).mockResolvedValue(null);
		vi.mocked(hasConfiguredInstances).mockReset();
		vi.mocked(hasConfiguredInstances).mockResolvedValue(true);
		vi.mocked(getAccessState).mockReset();
	});

	it.each([
		'/',
		'/?TRUNKID=7',
		'/portals',
		'/portals/operations',
		'/api/instances/memberships',
		'/api/instance/navigation/page',
		'/api/instance/root-item',
		'/api/instance/items/7/image'
	])('allows guest viewing of %s without a login redirect', async (path) => {
		const { result } = await request(path);
		expect(result.status).toBe(200);
	});

	it('starts automatic sign-in only for a guest HTML navigation to the viewer', async () => {
		const navigation = event('/?TRUNKID=7');
		navigation.request.headers.set('accept', 'text/html');
		navigation.request.headers.set('sec-fetch-dest', 'document');
		navigation.request.headers.set('x-forwarded-prefix', '/TRUNK');
		const resolve = vi.fn(async () => new Response('viewer'));
		await expect(handle({ event: navigation, resolve })).rejects.toMatchObject({
			status: 302,
			location: '/TRUNK/auth/try-sso?returnTo=%2FTRUNK%2F%3FTRUNKID%3D7'
		});
		expect(resolve).not.toHaveBeenCalled();

		const polling = event('/api/instances/memberships');
		polling.request.headers.set('accept', 'text/html');
		await expect(handle({ event: polling, resolve })).resolves.toMatchObject({ status: 200 });
	});

	it.each(['/api/instances/active', '/api/instance/navigation/links/7'])(
		'allows guest navigation via %s',
		async (path) => {
			const { result } = await request(path, 'POST');
			expect(result.status).toBe(200);
		}
	);

	it.each([
		['/api/instance/navigation/items/7/alerts', 'POST'],
		['/api/instance/navigation/items/7/alerts', 'PATCH'],
		['/api/instance/navigation/items/7/installation-date', 'PATCH'],
		['/api/instance/navigation/page', 'PATCH'],
		['/api/instance/navigation/links/7', 'DELETE'],
		['/api/instances', 'POST'],
		['/api/portal/shortcuts', 'GET'],
		['/api/portal/personal-applications', 'POST'],
		['/api/portal/pins', 'PUT'],
		['/api/instance/users', 'GET'],
		['/api/dev/debug', 'GET'],
		['/api/warehouse/item?itemId=7', 'GET'],
		['/api/instance/navigation/items/7/alert-history', 'GET']
	])('rejects guest %s %s before reaching an endpoint', async (path, method) => {
		await expect(request(path, method)).rejects.toMatchObject({ status: 403 });
	});

	it('lets signed-in users without memberships browse', async () => {
		vi.mocked(readSession).mockResolvedValue({ user: { id: 'user-oid' } } as Awaited<
			ReturnType<typeof readSession>
		>);
		vi.mocked(getAccessState).mockResolvedValue({
			isBootstrap: false,
			hasInstances: true,
			hasAccess: false
		} as Awaited<ReturnType<typeof getAccessState>>);
		const { result } = await request('/');
		expect(result.status).toBe(200);
	});
});

describe('application first use', () => {
	beforeEach(() => {
		vi.mocked(readSession).mockReset();
		vi.mocked(readSession).mockResolvedValue(null);
		vi.mocked(hasConfiguredInstances).mockReset();
		vi.mocked(hasConfiguredInstances).mockResolvedValue(false);
		vi.mocked(getAccessState).mockReset();
		vi.mocked(getAccessState).mockResolvedValue({
			isBootstrap: false,
			hasInstances: false,
			hasAccess: false
		} as Awaited<ReturnType<typeof getAccessState>>);
	});

	it('sends guests to sign-in and preserves their requested URL', async () => {
		await expect(request('/?TRUNKID=7')).rejects.toMatchObject({
			status: 302,
			location: '/auth/login?returnTo=%2FTRUNK%2F%3FTRUNKID%3D7'
		});
	});

	it('keeps existing shortcuts reachable after the last portal is removed', async () => {
		vi.mocked(readSession).mockResolvedValue({ user: { id: 'user-oid' } });
		vi.mocked(getAccessState).mockResolvedValue({
			isBootstrap: false, hasInstances: false, hasSavedShortcuts: true, hasAccess: false
		} as Awaited<ReturnType<typeof getAccessState>>);
		for (const path of ['/', '/api/portal/shortcuts', '/api/instances/memberships']) {
			const { result } = await request(path);
			expect(result.status).toBe(200);
		}
	});

	it('preserves the proxy prefix on the sign-in redirect', async () => {
		const initialEvent = event('/');
		initialEvent.request.headers.set('x-forwarded-prefix', '/TRUNK');
		await expect(handle({ event: initialEvent, resolve: vi.fn() })).rejects.toMatchObject({
			status: 302,
			location: '/TRUNK/auth/login?returnTo=%2FTRUNK%2F'
		});
	});

	it.each([
		'/auth/login',
		'/auth/try-sso',
		'/auth/callback',
		'/auth/error',
		'/auth/logout',
		'/auth/frontchannel-logout',
		'/api/internal/jobs/run'
	])('keeps %s reachable during initial setup', async (path) => {
		const { result } = await request(path);
		expect(result.status).toBe(200);
		expect(hasConfiguredInstances).not.toHaveBeenCalled();
	});

	it.each(['/', '/setup'])(
		'sends a signed-in non-bootstrap user from %s to Access Pending',
		async (path) => {
			vi.mocked(readSession).mockResolvedValue({ user: { id: 'user-oid' } });
			await expect(request(path)).rejects.toMatchObject({
				status: 302,
				location: '/unauthorized'
			});
		}
	);

	it('renders Access Pending with the signed-in identity without a redirect loop', async () => {
		vi.mocked(readSession).mockResolvedValue({ user: { id: 'user-oid' } });
		const pendingEvent = event('/unauthorized');
		const resolve = vi.fn(async (resolvedEvent: RequestEvent) => {
			expect(resolvedEvent.locals.user?.id).toBe('user-oid');
			return new Response('pending');
		});
		const result = await handle({ event: pendingEvent, resolve });
		expect(result.status).toBe(200);
	});

	it.each(['/', '/unauthorized'])('sends a bootstrap manager from %s to setup', async (path) => {
		vi.mocked(readSession).mockResolvedValue({ user: { id: 'bootstrap-oid' } });
		vi.mocked(getAccessState).mockResolvedValue({
			isBootstrap: true,
			hasInstances: false,
			hasAccess: true
		} as Awaited<ReturnType<typeof getAccessState>>);
		await expect(request(path)).rejects.toMatchObject({ status: 302, location: '/setup' });
		const { result } = await request('/setup');
		expect(result.status).toBe(200);
	});

	it('returns pending users to the viewer once an TRUNK has been created', async () => {
		vi.mocked(readSession).mockResolvedValue({ user: { id: 'user-oid' } });
		vi.mocked(getAccessState).mockResolvedValue({
			isBootstrap: false,
			hasInstances: true,
			hasAccess: false
		} as Awaited<ReturnType<typeof getAccessState>>);
		await expect(request('/unauthorized')).rejects.toMatchObject({ status: 302, location: '/' });
		const { result } = await request('/');
		expect(result.status).toBe(200);
	});
});
