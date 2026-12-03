import mssql from 'mssql';
import { GetPool } from './db';
import { resourceGet, ResourceHttpError } from './portal-network';
import { integrationEndpoint, parseStatus } from './portal-validation';
import {
	integrationSuffix,
	statusIntegration,
	statusIntegrations
} from '$lib/portal';
import { publishInstanceChange } from './change-events';
import { requestBackgroundRefresh } from './portal-backgrounds';
import {
	catalogFileServer,
	checkFile,
	FileServerError,
	withStoredServer
} from './file-servers';
import { parseFileLink } from '$lib/file-links';
// Database leases enforce refresh intervals across processes and concurrent readers.
// Reads return cached content immediately; bounded background work performs refreshes.
const pending = new Set<string>();
const queue: Array<{ id: number; key: string; fromSave: boolean }> = [];
let active = 0;
export function refreshStatusResource(id: number, savedVersion?: string) {
	const key = `${id}:${savedVersion ?? ''}`;
	if (pending.has(key)) return;
	if (pending.size >= 400) {
		const routineJob = savedVersion ? queue.findLastIndex((job) => !job.fromSave) : -1;
		if (routineJob < 0) return;
		pending.delete(queue.splice(routineJob, 1)[0].key);
	}
	pending.add(key);
	const job = { id, key, fromSave: Boolean(savedVersion) };
	if (savedVersion) queue.unshift(job);
	else queue.push(job);
	drain();
}

export function refreshSavedCard(
	instanceId: number,
	saved: { id: number; version: string },
	card: { statusApi: boolean; bgMode: string }
) {
	publishInstanceChange({ instanceId, scope: 'portal', changeType: 'card-saved' });
	if (card.statusApi) refreshStatusResource(saved.id, saved.version);
	if (card.bgMode === 'api') requestBackgroundRefresh(saved.id);
}
function drain() {
	while (active < 4 && queue.length) {
		const job = queue.shift()!;
		active++;
		void updateStatus(job.id)
			.catch((e) =>
				console.warn(
					'Portal resource refresh failed',
					job.id,
					'status',
					e instanceof Error ? e.message : 'error'
				)
			)
			.finally(() => {
				pending.delete(job.key);
				active--;
				drain();
			});
	}
}
export async function fetchStatus(endpoint: string) {
	const type = 'application/json';
	try {
		const kind = statusIntegration(endpoint);
		const url = integrationEndpoint(endpoint, kind);
		const prefix = url.href.slice(0, -integrationSuffix[kind].length);
		for (const format of statusIntegrations) {
			try {
				const result = await resourceGet(prefix + integrationSuffix[format], format);
				if (result.type === type)
					return { data: Buffer.from(JSON.stringify(parseStatus(result.data))), type };
				break;
			} catch (error) {
				if (
					format === 'statusPhp' &&
					error instanceof ResourceHttpError &&
					(error.statusCode === 404 || error.statusCode === 410)
				)
					continue;
				throw error;
			}
		}
	} catch {
		// Unreachable publishers and invalid responses both show Offline.
	}
	const status = { status: 'offline', message: 'Status unavailable', updatedAt: null };
	return { data: Buffer.from(JSON.stringify(status)), type };
}

async function updateStatus(id: number) {
	const pool = await GetPool();
	const lease = await pool.request().input('id', id).query(`
  SET XACT_ABORT ON; BEGIN TRANSACTION;
  DECLARE @instanceId int, @statusPath nvarchar(2048), @url nvarchar(2048);
  -- Take the application lock before touching its resources, as card edits do.
  SELECT @instanceId=InstanceId,@statusPath=StatusPath,@url=DestinationUrl
   FROM dbo.PortalApplications WITH (UPDLOCK) WHERE ApplicationId=@id AND StatusEnabled=1;
  -- File cards check their file every 15 minutes; web status endpoints every minute.
  DECLARE @interval int=CASE WHEN @statusPath=N'' AND @url LIKE N'\\\\%' THEN 900 ELSE 60 END;
  IF @instanceId IS NOT NULL
  BEGIN
   IF NOT EXISTS(SELECT 1 FROM dbo.PortalResources WHERE ApplicationId=@id AND Kind='status')
    INSERT dbo.PortalResources(ApplicationId,Kind) VALUES(@id,'status');
   UPDATE dbo.PortalResources SET NextFetchAt=DATEADD(second,@interval,SYSUTCDATETIME())
    OUTPUT @instanceId AS InstanceId,@statusPath AS StatusPath,@url AS Url,
     CONVERT(varchar(33),INSERTED.NextFetchAt,126) AS Lease
    WHERE ApplicationId=@id AND Kind='status' AND NextFetchAt<=SYSUTCDATETIME();
  END;
  COMMIT;
 `);
	const app = lease.recordset?.[0];
	if (!app) return;
	const resource = app.StatusPath
		? await fetchStatus(app.StatusPath)
		: await fileStatus(app.InstanceId, app.Url);
	const result = await pool
		.request()
		.input('id', id)
		.input('lease', app.Lease)
		.input('data', mssql.VarBinary(mssql.MAX), resource.data)
		.input('type', resource.type).query(`
  UPDATE r SET Data=@data,ContentType=@type,CheckedAt=SYSUTCDATETIME()
  OUTPUT CASE WHEN ISNULL(INSERTED.Data,0x)<>ISNULL(DELETED.Data,0x)
   OR ISNULL(INSERTED.ContentType,'')<>ISNULL(DELETED.ContentType,'') THEN 1 ELSE 0 END AS Changed
  FROM dbo.PortalResources r
  WHERE r.ApplicationId=@id AND r.Kind='status' AND r.NextFetchAt=CONVERT(datetime2,@lease,126);
 `);
	if (result.recordset[0]?.Changed)
		publishInstanceChange({
			instanceId: app.InstanceId,
			scope: 'portal',
			changeType: 'resource-updated'
		});
}

// File cards: the Status API reports whether the linked file still exists.
function fileStatusData(problem: FileServerError | null) {
	const status = !problem
		? { status: 'operational', message: 'File available' }
		: problem.isFileProblem
			? { status: 'missing', message: problem.message }
			: { status: 'offline', message: problem.message };
	return Buffer.from(JSON.stringify({ ...status, updatedAt: new Date().toISOString() }));
}

async function fileStatus(instanceId: number, url: string) {
	const type = 'application/json';
	const link = parseFileLink(url);
	if ('error' in link)
		return { data: fileStatusData(new FileServerError('missing', link.error)), type };
	try {
		const server = await catalogFileServer(instanceId, link);
		await withStoredServer(server, (session, settings) => checkFile(session, settings, link));
		return { data: fileStatusData(null), type };
	} catch (cause) {
		const problem =
			cause instanceof FileServerError
				? cause
				: new FileServerError('error', `Couldn't check the file on ${link.host}.`);
		return { data: fileStatusData(problem), type };
	}
}

/** Updates a file card's cached status after a click found the file present or missing. */
export function storeFileStatus(id: number, instanceId: number, problem: FileServerError | null) {
	if (problem && !problem.isFileProblem && problem.code === 'config') return;
	void GetPool()
		.then((pool) =>
			pool
				.request()
				.input('id', id)
				.input('data', mssql.VarBinary(mssql.MAX), fileStatusData(problem)).query(`
  UPDATE r SET Data=@data,ContentType='application/json',CheckedAt=SYSUTCDATETIME()
  OUTPUT CASE WHEN JSON_VALUE(CONVERT(nvarchar(max),CONVERT(varchar(max),DELETED.Data)),'$.status')
   =JSON_VALUE(CONVERT(nvarchar(max),CONVERT(varchar(max),INSERTED.Data)),'$.status') THEN 0 ELSE 1 END AS Changed
  FROM dbo.PortalResources r WHERE r.ApplicationId=@id AND r.Kind='status'`)
		)
		.then((result) => {
			if (result.recordset[0]?.Changed)
				publishInstanceChange({ instanceId, scope: 'portal', changeType: 'resource-updated' });
		})
		.catch(() => undefined);
}
