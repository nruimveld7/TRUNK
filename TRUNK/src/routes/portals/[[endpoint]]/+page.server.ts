import { setActiveInstanceForSession } from '$lib/server/auth';
import { getPortalView } from '$lib/server/portal-view';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, cookies, params, setHeaders }) => {
	setHeaders({ 'cache-control': 'private, no-store' });
	const user = locals.user;
	const view = await getPortalView(user?.id ?? null);
	const endpoint = params.endpoint ?? null;
	const portal = endpoint === null
		? undefined
		: view.instanceMemberships.find((membership) => membership.Endpoint === endpoint);

	if (portal) await setActiveInstanceForSession(cookies, portal.InstanceId);

	return {
		...view,
		endpoint,
		instance: portal ? { InstanceId: portal.InstanceId, Name: portal.Name } : null,
		userRole: portal?.RoleName ?? null,
		currentUserOid: user?.id ?? null,
		currentUserName: user?.name ?? null,
		currentUserEmail: user?.email ?? null
	};
};
