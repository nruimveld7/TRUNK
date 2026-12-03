import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { readBody } from '$lib/server/portal';
import { verifyPersonalFile } from '$lib/server/file-servers';
import { personalApplicationInput, positiveId, storedFileLink } from '$lib/server/portal-validation';
import { readableCatalogHasUrl, savePersonalLink, shortcutOwner } from '$lib/server/portal-shortcuts';

export const POST: RequestHandler = async (event) => {
	const oid = shortcutOwner(event);
	const scope = event.url.searchParams.get('instanceId');
	const input = personalApplicationInput(await readBody(event.request));
	const file = storedFileLink(input.url);
	// A matching catalog card is offered as a pin instead, so skip the file check.
	if (file && !(await readableCatalogHasUrl(oid, input.url))) await verifyPersonalFile(oid, file);
	const result = await savePersonalLink(oid, input, scope ? positiveId(scope) : null);
	if (result.matches) return json({ matches: result.matches }, { status: 409 });
	return json(result.saved, { status: 201 });
};
