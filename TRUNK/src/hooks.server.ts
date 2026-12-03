import type { Handle } from '@sveltejs/kit';
import { error, redirect } from '@sveltejs/kit';
import { readSession } from '$lib/server/auth';
import { shouldTryAutomaticSignIn } from '$lib/server/passive-sso';
import { getAccessState, hasConfiguredInstances } from '$lib/server/access';
import { withProxyPrefix } from '$lib/server/proxyPath';

const PUBLIC_PATHS = [
    '/healthz',
	'/auth/login',
	'/auth/try-sso',
	'/auth/callback',
	'/auth/error',
	'/auth/logout',
	'/auth/frontchannel-logout',
	'/favicon.ico'
];
const UNAUTHORIZED_PATH = '/unauthorized';
const SETUP_PATH = '/setup';
const DEV_API_PATH_PREFIX = '/api/dev/';
const INTERNAL_JOBS_PATH_PREFIX = '/api/internal/jobs/';
const BASE_PATH = normalizeBasePath(process.env.KIT_BASE_PATH ?? '/TRUNK');

function normalizeBasePath(value: string): string {
	if (!value || value === '/') return '';
	return value.startsWith('/') ? value.replace(/\/+$/, '') : `/${value.replace(/\/+$/, '')}`;
}

function stripBasePath(pathname: string): string {
	if (!BASE_PATH) return pathname;
	if (pathname === BASE_PATH) return '/';
	return pathname.startsWith(`${BASE_PATH}/`) ? pathname.slice(BASE_PATH.length) : pathname;
}

export const handle: Handle = async ({ event, resolve }) => {
	const pathname = stripBasePath(event.url.pathname);
    // The copied nginx configuration supplies these trusted headers in dev as well as prod.
    const forwardedProto=event.request.headers.get('x-forwarded-proto');
    const forwardedHost=event.request.headers.get('x-forwarded-host');
    const requestOrigin=forwardedHost && forwardedProto==='https' ? new URL(`https://${forwardedHost}`).origin : event.url.origin;
    if (!['GET','HEAD','OPTIONS'].includes(event.request.method) && event.request.headers.get('origin')!==requestOrigin) throw error(403,'Cross-origin request rejected');
	const isPortalPage = pathname === '/' || /^\/portals(?:\/[^/]+)?\/?$/.test(pathname);
	const isDevApiPath = pathname.startsWith(DEV_API_PATH_PREFIX);
	const isInternalJobsPath = pathname.startsWith(INTERNAL_JOBS_PATH_PREFIX);

	if (PUBLIC_PATHS.some((p) => pathname.startsWith(p)) || isInternalJobsPath) {
		return resolve(event);
	}

	const session = await readSession(event);
	if (!session) {
		if (!(await hasConfiguredInstances())) {
			const returnTo = `${event.url.pathname}${event.url.search}`;
			throw redirect(
				302,
				`${withProxyPrefix(event, '/auth/login')}?returnTo=${encodeURIComponent(returnTo)}`
			);
		}
		// Guest access is limited to the viewer and its navigation endpoints.
		const isViewerRead =
			(isPortalPage && event.request.method === 'HEAD') ||
			(event.request.method === 'GET' &&
				(isPortalPage ||
					pathname === '/api/instances/memberships' ||
					pathname === '/api/portal' ||
					/^\/api\/instances\/\d+\/directory-image$/.test(pathname) ||
					(pathname === '/api/instance/events' && event.url.searchParams.has('portal')) ||
					/^\/api\/portal\/icons\/[a-z][a-z0-9-]{0,63}$/.test(pathname) ||
					/^\/api\/portal\/applications\/\d+\/(?:image|background-html)$/.test(pathname) ||
					pathname === '/api/instance/navigation/page' ||
					pathname === '/api/instance/root-item' ||
					pathname === '/api/instance/root-item/image' ||
					/^\/api\/instance\/items\/\d+\/image$/.test(pathname)));
		const isViewerSelection =
			event.request.method === 'POST' &&
			(pathname === '/api/instances/active' ||
				/^\/api\/instance\/navigation\/links\/\d+$/.test(pathname));
		if (isViewerRead || isViewerSelection) {
			if (isPortalPage && shouldTryAutomaticSignIn(event)) {
				const returnTo = `${event.url.pathname}${event.url.search}`;
				throw redirect(
					302,
					`${withProxyPrefix(event, '/auth/try-sso')}?returnTo=${encodeURIComponent(returnTo)}`
				);
			}
			return resolve(event);
		}
		throw error(403, 'Sign in with member access to use this feature');
	}

	// Signed-in users can manage shortcuts even after their last catalog is removed.
	const isShortcutPath = /^\/api\/portal\/(?:shortcuts|pins|order|personal-applications(?:\/\d+)?)$/.test(pathname);
	if (isShortcutPath || pathname === '/api/instances/memberships' ||
		(pathname === '/api/instance/events' && event.url.searchParams.has('portal'))) {
		event.locals.user = session.user;
		return resolve(event);
	}
	const access = await getAccessState(session.user.id);
	const canOpenShortcutsOnly = !access.hasInstances && isPortalPage && access.hasSavedShortcuts;
	if (!isDevApiPath && !canOpenShortcutsOnly) {
		if (access.isBootstrap && !access.hasInstances && pathname !== SETUP_PATH) {
			throw redirect(302, withProxyPrefix(event, SETUP_PATH));
		}
		if (!access.isBootstrap && !access.hasInstances) {
			if (pathname !== UNAUTHORIZED_PATH) {
				throw redirect(302, withProxyPrefix(event, UNAUTHORIZED_PATH));
			}
		} else if (pathname === UNAUTHORIZED_PATH) {
			throw redirect(302, withProxyPrefix(event, '/'));
		}
		if (pathname === SETUP_PATH && !access.isBootstrap) {
			throw redirect(302, withProxyPrefix(event, '/'));
		}
	}

	event.locals.user = session.user;
	return resolve(event);
};
