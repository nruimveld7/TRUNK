import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { readBody } from '$lib/server/portal';
import { destination, pinnedCardId, positiveId } from '$lib/server/portal-validation';
import { setCatalogPin, setDirectoryPin, shortcutOwner } from '$lib/server/portal-shortcuts';

export const PUT: RequestHandler = async (event) => {
	const oid = shortcutOwner(event);
	const body = await readBody(event.request);
	if (typeof body.pinned !== 'boolean') error(400, 'pinned must be boolean');
	const id = pinnedCardId(body.id);
	const beforeId = body.beforeId == null ? body.beforeId : pinnedCardId(body.beforeId);
	if (id < 0) {
		await setDirectoryPin(oid, id, body.pinned, beforeId);
	} else {
		await setCatalogPin(
			oid,
			positiveId(event.url.searchParams.get('instanceId')),
			id,
			body.pinned,
			body.url === undefined ? undefined : destination(body.url),
			beforeId
		);
	}
	return json({ ok: true });
};
