import type { RequestHandler } from './$types';
import { portalAccess, readBody } from '$lib/server/portal';
import { testServerRequest } from '$lib/server/file-server-admin';

export const POST: RequestHandler = async (event) => {
	const instanceId = await portalAccess(event, 'Maintainer');
	return testServerRequest(instanceId, await readBody(event.request));
};
