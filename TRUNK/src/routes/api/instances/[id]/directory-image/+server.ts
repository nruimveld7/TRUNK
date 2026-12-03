import { error, json } from '@sveltejs/kit';
import sql from 'mssql';
import { GetPool } from '$lib/server/db';
import { requireInstanceRole } from '$lib/server/instance-access';
import { positiveId, readUploadedImage } from '$lib/server/portal-validation';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals, params }) => {
	const instanceId = positiveId(params.id);
	const pool = await GetPool();
	const result = await pool.request().input('instanceId', sql.Int, instanceId)
		.input('userOid', sql.NVarChar(64), locals.user?.id ?? null).query(`
		SELECT i.DirectoryImageData, i.DirectoryImageType
		FROM dbo.Instances i
		JOIN dbo.PortalReadableInstances(@userOid) readable ON readable.InstanceId = i.InstanceId
		WHERE i.InstanceId = @instanceId AND i.DirectoryImageVersion IS NOT NULL;
	`);
	const image = result.recordset[0];
	if (!image) error(404, 'Directory image not found');
	return new Response(new Uint8Array(image.DirectoryImageData), {
		headers: {
			'content-type': image.DirectoryImageType,
			'cache-control': 'private, no-store',
			'x-content-type-options': 'nosniff',
			'content-security-policy': "default-src 'none'; sandbox"
		}
	});
};

const saveImage: RequestHandler = async ({ locals, params, request }) => {
	const user = locals.user;
	if (!user) error(401, 'Sign in to manage the directory image');
	const instanceId = positiveId(params.id);
	await requireInstanceRole({ userOid: user.id, instanceId, minimumRole: 'Manager' });
	const upload = request.method === 'PUT' ? await readUploadedImage(request) : null;

	const pool = await GetPool();
	const result = await pool.request()
		.input('instanceId', sql.Int, instanceId)
		.input('data', sql.VarBinary(sql.MAX), upload?.data ?? null)
		.input('type', sql.VarChar(16), upload?.type ?? null).query(`
		UPDATE dbo.Instances
		SET DirectoryImageData = @data,
		    DirectoryImageType = @type,
		    DirectoryImageName = NULL,
		    UpdatedAt = DATEADD(millisecond, 1, CASE WHEN SYSUTCDATETIME() > COALESCE(UpdatedAt, CreatedAt)
		        THEN SYSUTCDATETIME() ELSE COALESCE(UpdatedAt, CreatedAt) END),
		    DirectoryImageVersion = CASE WHEN @type IS NOT NULL THEN NEWID() END
		OUTPUT INSERTED.DirectoryImageVersion AS version
		WHERE InstanceId = @instanceId;
	`);
	const image = result.recordset[0];
	if (!image) error(404, 'Web Portal not found');
	return json(image);
};

export const PUT = saveImage;
export const DELETE = saveImage;
