import { error, json } from '@sveltejs/kit';
import mssql from 'mssql';
import type { RequestHandler } from './$types';
import { portalAccess } from '$lib/server/portal';
import { positiveId, readUploadedImage, versionToken } from '$lib/server/portal-validation';
import { GetPool } from '$lib/server/db';
import { requestBackgroundRefresh } from '$lib/server/portal-backgrounds';
export const GET: RequestHandler = async (event) => {
	const instanceId = await portalAccess(event),
		id = positiveId(event.params.id),
		pool = await GetPool();
	const result = await pool.request().input('instanceId', instanceId).input('id', id).query(`
 SELECT a.BackgroundMode,a.ImageData,a.ImageType,r.Data,r.ContentType FROM dbo.PortalApplications a
 LEFT JOIN dbo.PortalBackgrounds r ON r.PublisherKey=a.BackgroundPublisherKey AND a.BackgroundMode='api'
 WHERE a.InstanceId=@instanceId AND a.ApplicationId=@id;`);
	const a = result.recordset[0];
	if (!a) error(404, 'Application not found');
	if (a.BackgroundMode === 'api') requestBackgroundRefresh(id);
	const data =
		a.BackgroundMode === 'image' ? a.ImageData : a.BackgroundMode === 'api' ? a.Data : null;
	const type = a.BackgroundMode === 'image' ? a.ImageType : a.ContentType;
	if (!data || !['image/png', 'image/jpeg', 'image/webp'].includes(type))
		return new Response(null, { status: 204, headers: { 'cache-control': 'private, no-store' } });
	return new Response(new Uint8Array(data), {
		headers: {
			'content-type': type,
			'cache-control': 'private, no-store',
			'x-content-type-options': 'nosniff',
			'content-security-policy': "default-src 'none'; sandbox"
		}
	});
};
export const PUT: RequestHandler = async (event) => {
	const instanceId = await portalAccess(event, 'Maintainer'),
		id = positiveId(event.params.id),
		version = versionToken(event.url.searchParams.get('version'));
	const { data, type } = await readUploadedImage(event.request);
	const pool = await GetPool();
	const r = await pool
		.request()
		.input('instanceId', instanceId)
		.input('id', id)
		.input('version', version)
		.input('data', mssql.VarBinary(mssql.MAX), data)
		.input('type', type).query(`
 UPDATE dbo.PortalApplications SET ImageData=@data,ImageType=@type
 OUTPUT CONVERT(varchar(18),CONVERT(binary(8),INSERTED.Version),1) AS version
 WHERE InstanceId=@instanceId AND ApplicationId=@id AND CONVERT(varchar(18),CONVERT(binary(8),Version),1)=@version;`);
	if (!r.recordset[0]) error(409, 'Card changed or was removed. Reload and try again.');
	return json(r.recordset[0]);
};
export const DELETE: RequestHandler = async (event) => {
	const instanceId = await portalAccess(event, 'Maintainer'),
		id = positiveId(event.params.id),
		version = versionToken(event.url.searchParams.get('version')),
		pool = await GetPool();
	const r = await pool
		.request()
		.input('instanceId', instanceId)
		.input('id', id)
		.input('version', version)
		.query(
			`UPDATE dbo.PortalApplications SET ImageData=NULL,ImageType=NULL OUTPUT CONVERT(varchar(18),CONVERT(binary(8),INSERTED.Version),1) AS version WHERE InstanceId=@instanceId AND ApplicationId=@id AND CONVERT(varchar(18),CONVERT(binary(8),Version),1)=@version;`
		);
	if (!r.recordset[0]) error(409, 'Card changed or was removed');
	return json(r.recordset[0]);
};
