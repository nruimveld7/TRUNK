import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { portalAccess, readBody } from '$lib/server/portal';
import { categoryInput, positiveId } from '$lib/server/portal-validation';
import { GetPool } from '$lib/server/db';
export const PATCH: RequestHandler = async (event) => {
	const instanceId = await portalAccess(event, 'Maintainer'),
		id = positiveId(event.params.id),
		c = categoryInput(await readBody(event.request));
	const pool = await GetPool();
	const r = await pool
		.request()
		.input('instanceId', instanceId)
		.input('id', id)
		.input('name', c.name)
		.input('icon', c.icon)
		.query(
			`UPDATE dbo.PortalCategories SET Name=@name,Icon=@icon WHERE InstanceId=@instanceId AND CategoryId=@id;`
		)
		.catch((e) => {
			if (e.number === 547) error(400, 'Choose an icon from the registry');
			if (e.number === 2627 || e.number === 2601) error(409, 'Category name already exists');
			throw e;
		});
	if (!r.rowsAffected[0]) error(404, 'Category not found');
	return json({ ok: true });
};
export const DELETE: RequestHandler = async (event) => {
	const instanceId = await portalAccess(event, 'Maintainer'),
		id = positiveId(event.params.id);
	const pool = await GetPool();
	const r = await pool
		.request()
		.input('instanceId', instanceId)
		.input('id', id)
		.query(
			`
 SET XACT_ABORT ON; BEGIN TRANSACTION;
 IF EXISTS(SELECT 1 FROM dbo.PortalApplications WITH(UPDLOCK,HOLDLOCK) WHERE InstanceId=@instanceId AND CategoryId=@id) THROW 50001,'Category in use',1;
 DELETE dbo.PortalCategories WHERE InstanceId=@instanceId AND CategoryId=@id;
 COMMIT;`
		)
		.catch((e) => {
			if (e.number === 50001 || e.number === 547)
				error(409, 'Move or remove applications before deleting this category');
			throw e;
		});
	if (!r.rowsAffected[0]) error(404, 'Category not found');
	return json({ ok: true });
};
