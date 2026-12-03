import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { portalAccess, readBody } from '$lib/server/portal';
import { positiveId, versionToken } from '$lib/server/portal-validation';
import { deleteServer, saveServerRequest } from '$lib/server/file-server-admin';

export const PATCH: RequestHandler = async (event) => {
	const instanceId = await portalAccess(event, 'Maintainer');
	return saveServerRequest(
		instanceId,
		event.locals.user!.id,
		await readBody(event.request),
		positiveId(event.params.id)
	);
};

export const DELETE: RequestHandler = async (event) => {
	const instanceId = await portalAccess(event, 'Maintainer');
	await deleteServer(
		instanceId,
		positiveId(event.params.id),
		versionToken(event.url.searchParams.get('version'))
	);
	return json({ ok: true });
};
