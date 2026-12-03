import { base } from '$app/paths';
import { redirect } from '@sveltejs/kit';
import { getPortalView } from '$lib/server/portal-view';
import { portalDirectoryPath, portalPath } from '$lib/utils/portal-path';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url, setHeaders }) => {
	setHeaders({ 'cache-control': 'private, no-store' });
	const { instanceMemberships } = await getPortalView(locals.user?.id ?? null);
	const legacyId = url.searchParams.get('TRUNKID') ?? url.searchParams.get('trunkId');
	const portal = legacyId === null
		? instanceMemberships.find((membership) => membership.IsDefault)
		: instanceMemberships.find((membership) => membership.InstanceId === Number(legacyId));

	redirect(302, `${base}${portal ? portalPath(portal.Endpoint) : portalDirectoryPath}`);
};
