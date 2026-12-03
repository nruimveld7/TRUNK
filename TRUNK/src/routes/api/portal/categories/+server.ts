import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { portalAccess, readBody } from '$lib/server/portal';
import { categoryInput } from '$lib/server/portal-validation';
import { GetPool } from '$lib/server/db';
export const POST: RequestHandler = async (event) => {
	const instanceId = await portalAccess(event, 'Maintainer'),
		c = categoryInput(await readBody(event.request));
	const pool = await GetPool();
	const r = await pool
		.request()
		.input('instanceId', instanceId)
		.input('name', c.name)
		.input('icon', c.icon)
		.query(
			`INSERT dbo.PortalCategories(InstanceId,Name,Icon) OUTPUT INSERTED.CategoryId AS id VALUES(@instanceId,@name,@icon);`
		)
		.catch((e) => {
			if (e.number === 547) error(400, 'Choose an icon from the registry');
			if (e.number === 2627 || e.number === 2601) error(409, 'Category name already exists');
			throw e;
		});
	return json(r.recordset[0], { status: 201 });
};
