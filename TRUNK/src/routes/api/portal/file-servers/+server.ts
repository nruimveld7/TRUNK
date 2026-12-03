import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { portalAccess, readBody } from '$lib/server/portal';
import { listFileServers, saveServerRequest } from '$lib/server/file-server-admin';

export const GET: RequestHandler = async (event) => {
	const instanceId = await portalAccess(event, 'Maintainer');
	return json(await listFileServers(instanceId), { headers: { 'cache-control': 'no-store' } });
};

export const POST: RequestHandler = async (event) => {
	const instanceId = await portalAccess(event, 'Maintainer');
	return saveServerRequest(instanceId, event.locals.user!.id, await readBody(event.request), null);
};
