import { error, json } from '@sveltejs/kit';
import { base } from '$app/paths';
import type { RequestHandler } from './$types';
import { portalAccess, readBody } from '$lib/server/portal';
import { positiveId } from '$lib/server/portal-validation';
import { shortcutOwner } from '$lib/server/portal-shortcuts';
import { issueCatalogTicket, issuePersonalTicket, ticketFailure } from '$lib/server/file-downloads';

// Downloads always require sign-in, including file cards on public portals.
export const POST: RequestHandler = async (event) => {
	const oid = shortcutOwner(event);
	const body = await readBody(event.request);
	const id = positiveId(body.id);
	try {
		let token: string;
		if (body.source === 'catalog') {
			const instanceId = await portalAccess(event);
			token = await issueCatalogTicket(oid, instanceId, id);
		} else if (body.source === 'personal') token = await issuePersonalTicket(oid, id);
		else error(400, 'Invalid download source');
		return json({ url: `${base}/api/files/download/${token}` });
	} catch (cause) {
		const failure = ticketFailure(cause);
		if (failure) return json(failure.body, { status: failure.status });
		throw cause;
	}
};
