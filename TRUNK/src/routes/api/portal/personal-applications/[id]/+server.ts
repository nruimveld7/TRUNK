import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { readBody } from '$lib/server/portal';
import { verifyPersonalFile } from '$lib/server/file-servers';
import { personalApplicationInput, positiveId, storedFileLink, versionToken } from '$lib/server/portal-validation';
import { deletePersonalLink, personalLinkUrl, readableCatalogHasUrl, savePersonalLink, shortcutOwner } from '$lib/server/portal-shortcuts';

export const PATCH: RequestHandler = async (event) => {
	const oid = shortcutOwner(event);
	const scope = event.url.searchParams.get('instanceId');
	const body = await readBody(event.request);
	const id = positiveId(event.params.id);
	const input = personalApplicationInput(body);
	const file = storedFileLink(input.url);
	if (
		file &&
		(await personalLinkUrl(oid, id)) !== input.url &&
		!(await readableCatalogHasUrl(oid, input.url))
	)
		await verifyPersonalFile(oid, file);
	const result = await savePersonalLink(oid, input, scope ? positiveId(scope) : null, {
		id,
		version: versionToken(body.version)
	});
	if (result.matches) return json({ matches: result.matches }, { status: 409 });
	return json(result.saved);
};

export const DELETE: RequestHandler = async (event) => {
	const oid = shortcutOwner(event);
	await deletePersonalLink(
		oid,
		positiveId(event.params.id),
		versionToken(event.url.searchParams.get('version'))
	);
	return json({ ok: true });
};
