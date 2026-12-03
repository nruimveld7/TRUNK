import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { portalAccess, readBody } from '$lib/server/portal';
import { reorderApplications } from '$lib/server/portal-order';
import { shortcutOwner } from '$lib/server/portal-shortcuts';
import { pinnedCardId, positiveId } from '$lib/server/portal-validation';

export const PUT: RequestHandler = async (event) => {
	const oid = shortcutOwner(event);
	const { list, previous, order } = await readBody(event.request, 1024 * 1024);
	if (list !== 'catalog' && list !== 'pinned' && list !== 'personal')
		error(400, 'Invalid application list');
	const instanceId = list === 'catalog' ? await portalAccess(event, 'Maintainer') : null;
	if (
		!Array.isArray(previous) ||
		!Array.isArray(order) ||
		previous.length < 2 ||
		previous.length !== order.length
	)
		error(400, 'Invalid application order');

	const parseId = list === 'pinned' ? pinnedCardId : positiveId;
	const before = previous.map(parseId);
	const after = order.map(parseId);
	const shown = new Set(before);
	if (
		shown.size !== before.length ||
		new Set(after).size !== after.length ||
		after.some((id) => !shown.has(id))
	)
		error(400, 'Invalid application order');

	await reorderApplications(list, oid, instanceId, before, after);
	return json({ ok: true });
};
