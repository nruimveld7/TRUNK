import { isDuplicatePortalEndpoint } from '$lib/server/portal-endpoint';
import { imageType, readUploadBytes } from '$lib/server/portal-validation';
import sql from 'mssql';
import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { GetPool } from '$lib/server/db';
import { requireInstanceRole } from '$lib/server/instance-access';
import { publishInstanceChange } from '$lib/server/change-events';
import { isPortalEndpoint } from '$lib/utils/portal-path';
import { normalizeStoredTheme } from '$lib/utils/theme';

function parseInstanceId(value: unknown): number {
	if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0)
		throw error(400, 'instanceId is required');
	return value;
}

function parseInstanceName(value: unknown): string {
	if (typeof value !== 'string') throw error(400, 'instanceName is required');
	const trimmed = value.trim();
	if (!trimmed || trimmed.length > 200) throw error(400, 'instanceName must be 1-200 chars');
	return trimmed;
}

export const GET: RequestHandler = async ({ locals, url }) => {
	const user = locals.user;
	if (!user) throw error(401, 'Unauthorized');
	const instanceId = parseInstanceId(Number(url.searchParams.get('instanceId')));
	await requireInstanceRole({ userOid: user.id, instanceId, minimumRole: 'Manager' });
	const pool = await GetPool();
	const result = await pool.request().input('instanceId', instanceId).query(`
		SELECT Name, Endpoint, IsActive, IsPublic, PlaceholderThemeJson,
			COALESCE(UpdatedAt, CreatedAt) AS VersionAt
		FROM dbo.Instances WHERE InstanceId = @instanceId;
	`);
	const instance = result.recordset?.[0];
	if (!instance) throw error(404, 'TRUNK not found');
	return json(
		{
			instanceId,
			instanceName: instance.Name,
			endpoint: instance.Endpoint,
			isActive: Boolean(instance.IsActive),
			placeholderTheme: JSON.parse(instance.PlaceholderThemeJson),
			options: { isPublic: Boolean(instance.IsPublic) },
			versionAt: new Date(instance.VersionAt).toISOString()
		},
		{ headers: { 'cache-control': 'private, no-store' } }
	);
};

export const POST: RequestHandler = async ({ locals, request }) => {
	const user = locals.user;
	if (!user) throw error(401, 'Unauthorized');
	const contentType = request.headers.get('content-type') ?? '';
	const form = contentType.startsWith('multipart/form-data')
		? await new Response(new Uint8Array(await readUploadBytes(
			request, 3 * 1024 * 1024 + 64 * 1024, 'Portal settings and image exceed the upload limit'
		)), { headers: { 'content-type': contentType } }).formData().catch(() => {
			throw error(400, 'Invalid portal settings upload');
		})
		: null;
	const body = await (form
		? Promise.resolve(String(form.get('settings') ?? '')).then(JSON.parse)
		: request.json()
	).catch(() => null);
	const instanceId = parseInstanceId(body?.instanceId);
	const instanceName = parseInstanceName(body?.instanceName);
	const endpoint = typeof body?.endpoint === 'string' ? body.endpoint.trim().toLowerCase() : null;
	if (body?.endpoint !== undefined && (endpoint === null || !isPortalEndpoint(endpoint))) {
		throw error(400, 'Use 1–63 letters, numbers, or hyphens for the endpoint, starting and ending with a letter or number.');
	}
	const placeholderThemeJson = JSON.stringify(normalizeStoredTheme(body?.placeholderTheme));
	if (
		body?.options !== undefined &&
		(!body.options ||
			typeof body.options !== 'object' ||
			Array.isArray(body.options) ||
			typeof body.options.isPublic !== 'boolean')
	)
		throw error(400, 'options.isPublic must be a boolean');
	const expected = body?.expectedVersionAt;
	if (
		typeof expected !== 'string' ||
		!expected.trim() ||
		Number.isNaN(new Date(expected).getTime())
	) {
		throw error(400, 'expectedVersionAt is required and must be a valid timestamp');
	}
	await requireInstanceRole({
		userOid: user.id,
		instanceId,
		minimumRole: 'Manager',
		message: 'Only TRUNK managers can update customization'
	});
	const file = form?.get('directoryImage');
	if (form && (!(file instanceof File) || !file.name || file.size === 0)) {
		throw error(400, 'Choose a directory image');
	}
	const data = file instanceof File ? Buffer.from(await file.arrayBuffer()) : null;
	const type = data ? imageType(data) : null;
	const filename = file instanceof File
		? file.name.split(/[\\/]/).pop()?.replace(/[\x00-\x1f\x7f]/g, '').slice(0, 255) || 'Directory image'
		: null;

	const pool = await GetPool();
	const result = await pool
		.request()
		.input('instanceId', instanceId)
		.input('instanceName', instanceName)
		.input('endpoint', sql.VarChar(63), endpoint)
		.input('placeholderThemeJson', placeholderThemeJson)
		.input('isPublic', sql.Bit, body.options?.isPublic ?? null)
		.input('changeImage', sql.Bit, Boolean(data || body.removeDirectoryImage === true))
		.input('imageData', sql.VarBinary(sql.MAX), data)
		.input('imageType', sql.VarChar(16), type)
		.input('imageName', sql.NVarChar(255), filename)
		.input('userOid', user.id)
		// JS Date and the existing membership DTO carry millisecond precision.
		.input('expectedVersionAt', new Date(expected).toISOString().slice(0, 23)).query(`
			UPDATE dbo.Instances
			SET Name = @instanceName,
				Endpoint = COALESCE(@endpoint, Endpoint),
				PlaceholderThemeJson = @placeholderThemeJson,
				IsPublic = COALESCE(@isPublic, IsPublic),
				DirectoryImageData = CASE WHEN @changeImage = 1 THEN @imageData ELSE DirectoryImageData END,
				DirectoryImageType = CASE WHEN @changeImage = 1 THEN @imageType ELSE DirectoryImageType END,
				DirectoryImageName = CASE WHEN @changeImage = 1 THEN @imageName ELSE DirectoryImageName END,
				DirectoryImageVersion = CASE WHEN @changeImage = 0 THEN DirectoryImageVersion
					WHEN @imageType IS NOT NULL THEN NEWID() END,
				UpdatedAt = DATEADD(millisecond, 1, CASE
					WHEN SYSUTCDATETIME() > COALESCE(UpdatedAt, CreatedAt) THEN SYSUTCDATETIME()
					ELSE COALESCE(UpdatedAt, CreatedAt) END),
				UpdatedBy = @userOid
			OUTPUT INSERTED.InstanceId, INSERTED.Endpoint, INSERTED.IsPublic, INSERTED.IsActive,
				INSERTED.DirectoryImageName, INSERTED.DirectoryImageVersion, INSERTED.UpdatedAt AS VersionAt
			WHERE InstanceId = @instanceId
			  AND CONVERT(varchar(23), COALESCE(UpdatedAt, CreatedAt), 126) = @expectedVersionAt;
		`).catch((cause: unknown) => {
			if (isDuplicatePortalEndpoint(cause)) {
				throw error(409, 'This endpoint is already assigned to another Web Portal.');
			}
			throw cause;
		});
	const updated = result.recordset?.[0];
	if (!updated) {
		const exists = await pool
			.request()
			.input('instanceId', instanceId)
			.query('SELECT InstanceId FROM dbo.Instances WHERE InstanceId = @instanceId;');
		if (!exists.recordset?.[0]) throw error(404, 'TRUNK not found');
		return json(
			{
				code: 'CHART_CONCURRENT_MODIFICATION',
				message: 'This TRUNK changed while you were editing. Review the latest values and retry.'
			},
			{ status: 409 }
		);
	}
	publishInstanceChange({
		instanceId,
		scope: 'instance',
		changeType: 'instance-customization-updated',
		actorUserOid: user.id
	});
	return json({
		ok: true,
		instanceId: updated.InstanceId,
		instanceName,
		endpoint: updated.Endpoint,
		directoryImageName: updated.DirectoryImageName,
		directoryImageVersion: updated.DirectoryImageVersion,
		isActive: Boolean(updated.IsActive),
		placeholderTheme: JSON.parse(placeholderThemeJson),
		options: { isPublic: Boolean(updated.IsPublic) },
		versionAt: new Date(updated.VersionAt).toISOString()
	});
};
