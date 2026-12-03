import { error, type RequestEvent } from '@sveltejs/kit';
import { GetPool } from './db';
import { requireInstanceReadAccess, requireInstanceRole } from './instance-access';
import { positiveId } from './portal-validation';
import { requestBackgroundRefresh } from './portal-backgrounds';
import { refreshStatusResource } from './portal-resources';
import { normalizeReportedStatus, type Catalog, type PortalApp } from '$lib/portal';
export async function portalAccess(event: RequestEvent, minimum?: 'Member' | 'Maintainer') {
	const instanceId = positiveId(event.url.searchParams.get('instanceId'));
	if (minimum) {
		if (!event.locals.user) error(401, 'Sign in required');
		await requireInstanceRole({ userOid: event.locals.user.id, instanceId, minimumRole: minimum });
	} else await requireInstanceReadAccess({ userOid: event.locals.user?.id, instanceId });
	return instanceId;
}
export async function readCatalog(instanceId: number): Promise<Catalog> {
	const pool = await GetPool();
	const result = await pool.request().input('instanceId', instanceId).query(`
 SELECT CategoryId AS id,Name AS name,Icon AS icon FROM dbo.PortalCategories WHERE InstanceId=@instanceId ORDER BY CategoryId;
 SELECT ${portalAppColumns}
 FROM dbo.PortalApplications a LEFT JOIN dbo.PortalResources r ON r.ApplicationId=a.ApplicationId AND r.Kind='status'
 LEFT JOIN dbo.PortalBackgrounds b ON b.PublisherKey=a.BackgroundPublisherKey AND a.BackgroundMode='api'
 LEFT JOIN dbo.PortalApplicationOrder o ON o.ApplicationId=a.ApplicationId
 WHERE a.InstanceId=@instanceId ORDER BY COALESCE(-o.Position,a.ApplicationId),a.ApplicationId;
 SELECT IconKey AS id,Name AS name,IsBuiltIn AS builtIn FROM dbo.PortalIcons ORDER BY IsBuiltIn DESC,Name;
 `);
	const sets = result.recordsets as unknown as [
		Catalog['categories'],
		PortalRow[],
		Catalog['icons']
	];
	return { categories: sets[0], applications: sets[1].map(portalAppFromRow), icons: sets[2] };
}

export const portalAppColumns = `a.ApplicationId AS id,a.Name AS name,a.Description AS description,a.DestinationUrl AS url,
 a.CategoryId AS categoryId,a.Color AS color,a.FileType AS fileType,a.BackgroundMode AS bgMode,a.StatusEnabled AS statusApi,
 a.StatusPath AS statusPath,a.BackgroundPath AS backgroundPath,a.BackgroundRefreshSeconds AS backgroundRefreshSeconds,CONVERT(varchar(18),CONVERT(binary(8),a.Version),1) AS version,
 b.ContentType AS backgroundType,
 CASE a.BackgroundMode WHEN 'image' THEN CONVERT(char(64),HASHBYTES('SHA2_256',a.ImageData),2) WHEN 'api' THEN b.ContentHash END AS backgroundHash,
 CAST(CASE WHEN a.ImageData IS NULL THEN 0 ELSE 1 END AS bit) AS hasImage,r.Data AS StatusData`;

export type PortalRow = Omit<PortalApp, 'status'> & { StatusData: Buffer | null };
export function portalAppFromRow({ StatusData, ...a }: PortalRow): PortalApp {
	let status: PortalApp['status'] = {
		status: 'checking',
		message: 'Awaiting status',
		updatedAt: null
	};
	if (StatusData)
		try {
			const cached = JSON.parse(StatusData.toString());
			const value = normalizeReportedStatus(cached?.status);
			if (value) status = { ...cached, status: value };
		} catch {
			/* invalid cache falls back */
		}
	if (a.statusApi) refreshStatusResource(a.id);
	if (a.bgMode === 'api') requestBackgroundRefresh(a.id);
	return { ...a, statusApi: Boolean(a.statusApi), hasImage: Boolean(a.hasImage), status };
}
export async function readBody(request: Request, maxBytes = 16384) {
	if (Number(request.headers.get('content-length')) > maxBytes) error(413, 'Request too large');
	const reader = request.body?.getReader();
	if (!reader) error(400, 'Request body required');
	const parts: Uint8Array[] = [];
	let size = 0;
	while (true) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.length;
		if (size > maxBytes) {
			await reader.cancel();
			error(413, 'Request too large');
		}
		parts.push(value);
	}
	const raw = Buffer.concat(parts).toString('utf8');
	let body;
	try {
		body = JSON.parse(raw);
	} catch {
		error(400, 'Invalid JSON');
	}
	if (!body || typeof body !== 'object' || Array.isArray(body)) error(400, 'Invalid request');
	return body as Record<string, unknown>;
}
