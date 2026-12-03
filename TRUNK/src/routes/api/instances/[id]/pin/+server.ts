import { error, json } from '@sveltejs/kit';
import { setDirectoryPin } from '$lib/server/portal-shortcuts';
import { positiveId } from '$lib/server/portal-validation';
import type { RequestHandler } from './$types';

export const PUT: RequestHandler = async ({ locals, params, request }) => {
	const user = locals.user;
	if (!user) error(401, 'Sign in to pin Web Portals');
	const instanceId = positiveId(params.id);
	const body = await request.json().catch(() => null);
	if (typeof body?.pinned !== 'boolean') error(400, 'pinned must be a boolean');

	await setDirectoryPin(user.id, -instanceId, body.pinned);
	return json({ pinned: body.pinned });
};
