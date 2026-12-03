import { error, json } from '@sveltejs/kit';
import { randomUUID } from 'node:crypto';
import mssql from 'mssql';
import type { RequestHandler } from './$types';
import { portalAccess, readBody } from '$lib/server/portal';
import { text } from '$lib/server/portal-validation';
import { sanitizeSvg } from '$lib/server/portal-svg';
import { GetPool } from '$lib/server/db';
export const POST: RequestHandler = async (event) => {
	await portalAccess(event, 'Maintainer');
	const body = await readBody(event.request, 131072),
		name = text(body.name, 80, 'icon name'),
		svg = sanitizeSvg(body.svg);
	const id = `svg-${randomUUID()}`,
		pool = await GetPool();
	await pool
		.request()
		.input('id', id)
		.input('name', name)
		.input('svg', mssql.NVarChar(mssql.MAX), svg)
		.input('oid', event.locals.user!.id)
		.query(
			`
 SET XACT_ABORT ON; BEGIN TRANSACTION;
 IF (SELECT COUNT(*) FROM dbo.PortalIcons WITH(UPDLOCK,HOLDLOCK) WHERE IsBuiltIn=0)>=256 THROW 50001,'Icon registry full',1;
 INSERT dbo.PortalIcons(IconKey,Name,Svg,CreatedBy) VALUES(@id,@name,@svg,@oid);
 COMMIT;`
		)
		.catch((e) => {
			if (e.number === 2627 || e.number === 2601)
				error(409, 'An icon with that name already exists');
			if (e.number === 50001) error(409, 'The shared registry is limited to 256 custom icons');
			throw e;
		});
	return json({ id, name, builtIn: false }, { status: 201 });
};
