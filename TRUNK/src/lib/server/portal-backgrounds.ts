import { createHash, randomUUID } from 'node:crypto';
import mssql from 'mssql';
import {
	backgroundIntegration,
	htmlBackgroundIntegrations,
	integrationSuffix,
	type PortalBackgroundUpdate
} from '$lib/portal';
import { GetPool } from './db';
import { sanitizeBackgroundHtml } from './portal-html';
import { resourceGet, ResourceHttpError } from './portal-network';
import { imageType } from './portal-validation';

export async function fetchBackground(endpoint: string, fetchPng: boolean) {
	const suffix = integrationSuffix[backgroundIntegration(endpoint)];
	const prefix = endpoint.slice(0, -suffix.length);
	for (const format of htmlBackgroundIntegrations) {
		try {
			const html = await resourceGet(prefix + integrationSuffix[format], format);
			if (html.type === 'text/html')
				return { data: Buffer.from(sanitizeBackgroundHtml(html.data)), type: 'text/html' };
		} catch (error) {
			if (error instanceof ResourceHttpError && error.statusCode === 429) throw error;
			// Continue to the next filename when the response cannot be used.
		}
	}
	if (!fetchPng) return undefined;
	try {
		const png = await resourceGet(prefix + integrationSuffix.background, 'background');
		if (png.type === 'image/png' && imageType(png.data) === 'image/png')
			return { data: png.data, type: 'image/png' };
	} catch (error) {
		if (error instanceof ResourceHttpError && error.statusCode === 429) throw error;
		// Keep the last good background if no usable format is available.
	}
	return { data: null, type: null };
}

type Viewer = {
	ids: Set<number>;
	seen: Map<number, string>;
	send: (updates: PortalBackgroundUpdate[]) => void;
};

type BackgroundRow = PortalBackgroundUpdate & {
	publisherKey: Buffer;
	endpoint: string;
	seconds: number | null;
	lastStarted: Date | null;
	leaseUntil: Date | null;
	retryAt: Date | null;
	dbNow: Date;
};

type Refresh = {
	key: Buffer;
	cardId: number;
	endpoint: string;
	seconds: number;
	pngSeconds: number;
	started: number;
	blocked: number;
};

const viewers = new Set<Viewer>();
const queued = new Map<number, number>();
const active = new Set<string>();
const backgroundSlots = 4;
let timer: ReturnType<typeof setTimeout> | undefined;
let scanning = false;
let nextCacheCleanup = 0;

export function watchBackgrounds(ids: number[], send: Viewer['send']) {
	const viewer: Viewer = { ids: new Set(ids), seen: new Map(), send };
	viewers.add(viewer);
	if (!timer) scheduleScan(0);
	return () => {
		viewers.delete(viewer);
	};
}

export function requestBackgroundRefresh(id: number) {
	if (queued.size >= 400 || queued.has(id)) return;
	queued.set(id, Date.now() + 20_000);
	if (!timer) scheduleScan(0);
}

function scheduleScan(delay: number) {
	if (scanning || (!viewers.size && !queued.size)) return;
	if (timer) {
		if (delay) return;
		clearTimeout(timer);
	}
	timer = setTimeout(() => {
		timer = undefined;
		scanning = true;
		void scan()
			.catch((error: unknown) => console.warn('Background refresh scan failed', error))
			.finally(() => {
				scanning = false;
				scheduleScan(250);
			});
	}, delay);
	timer.unref();
}

function updateViewers(rows: Map<number, BackgroundRow>) {
	for (const viewer of viewers) {
		const updates: PortalBackgroundUpdate[] = [];
		for (const id of viewer.ids) {
			const row = rows.get(id);
			if (!row) continue;
			const { version, backgroundType, backgroundHash } = row;
			const signature = JSON.stringify([version, backgroundType, backgroundHash]);
			if (viewer.seen.get(id) === signature) continue;
			viewer.seen.set(id, signature);
			updates.push({ id, version, backgroundType, backgroundHash });
		}
		if (updates.length) viewer.send(updates);
	}
}

async function scan() {
	const now = Date.now();
	for (const [id, expires] of queued) if (expires <= now) queued.delete(id);
	const ids = new Set(queued.keys());
	const watched = new Set<number>();
	for (const viewer of viewers) for (const id of viewer.ids) watched.add(id);
	for (const id of watched) ids.add(id);
	if (!ids.size) return;

	const pool = await GetPool();
	if (now >= nextCacheCleanup) {
		await pool.request().query(`
 DELETE TOP (100) b FROM dbo.PortalBackgrounds b
 WHERE b.LastStartedAt<DATEADD(day,-1,SYSUTCDATETIME())
  AND (b.LeaseUntil IS NULL OR b.LeaseUntil<=SYSUTCDATETIME())
  AND NOT EXISTS(SELECT 1 FROM dbo.PortalApplications a WHERE a.BackgroundPublisherKey=b.PublisherKey AND a.BackgroundMode='api');
 `);
		nextCacheCleanup = now + 3_600_000;
	}
	const { recordset } = await pool
		.request()
		.input('ids', mssql.NVarChar(mssql.MAX), JSON.stringify([...ids])).query<BackgroundRow>(`
 SELECT a.ApplicationId AS id,CONVERT(varchar(18),CONVERT(binary(8),a.Version),1) AS version,
  a.BackgroundPublisherKey AS publisherKey,a.BackgroundPath AS endpoint,a.BackgroundRefreshSeconds AS seconds,
  b.LastStartedAt AS lastStarted,b.LeaseUntil AS leaseUntil,b.RetryAt AS retryAt,SYSUTCDATETIME() AS dbNow,
  b.ContentType AS backgroundType,b.ContentHash AS backgroundHash
 FROM OPENJSON(@ids) WITH (id int '$') j
 JOIN dbo.PortalApplications a ON a.ApplicationId=j.id
 LEFT JOIN dbo.PortalBackgrounds b ON b.PublisherKey=a.BackgroundPublisherKey
 WHERE a.BackgroundMode='api' AND a.BackgroundPublisherKey IS NOT NULL;
 `);
	const rows = new Map(recordset.map((row) => [row.id, row]));
	updateViewers(rows);

	const refreshes = new Map<string, Refresh>();
	for (const row of recordset) {
		const key = row.publisherKey.toString('hex');
		const minimum = watched.has(row.id) ? 1 : 60;
		const seconds = Math.max(minimum, row.seconds ?? 60);
		const pngSeconds = Math.max(minimum, row.seconds ?? 900);
		const existing = refreshes.get(key);
		if (existing) {
			existing.seconds = Math.min(existing.seconds, seconds);
			existing.pngSeconds = Math.min(existing.pngSeconds, pngSeconds);
		} else {
			refreshes.set(key, {
				key: row.publisherKey,
				cardId: row.id,
				endpoint: row.endpoint,
				seconds,
				pngSeconds,
				started: row.lastStarted?.getTime() ?? 0,
				blocked: Math.max(row.leaseUntil?.getTime() ?? 0, row.retryAt?.getTime() ?? 0)
			});
		}
	}

	const dbNow = recordset[0]?.dbNow.getTime() ?? now;
	const due = [...refreshes.values()]
		.filter((job) => job.blocked <= dbNow && job.started + job.seconds * 1000 <= dbNow)
		.sort((a, b) => a.started - b.started);
	const dueKeys = new Set(due.map((job) => job.key.toString('hex')));
	for (const id of ids) {
		const row = rows.get(id);
		if (!row || !dueKeys.has(row.publisherKey.toString('hex'))) queued.delete(id);
	}

	for (const job of due) {
		if (active.size >= backgroundSlots) break;
		const key = job.key.toString('hex');
		if (active.has(key)) continue;
		active.add(key);
		let completed = false;
		void refresh(job)
			.then((claimed) => {
				completed = claimed;
				if (claimed) {
					for (const row of recordset) {
						if (row.publisherKey.equals(job.key)) queued.delete(row.id);
					}
				}
			})
			.catch((error: unknown) => console.warn('Background refresh failed', error))
			.finally(() => {
				active.delete(key);
				scheduleScan(completed ? 0 : 250);
			});
	}
}

async function refresh(job: Refresh) {
	const pool = await GetPool();
	const token = randomUUID();
	const origin = createHash('sha256').update(new URL(job.endpoint).origin).digest();
	const claim = await pool
		.request()
		.input('key', mssql.VarBinary(32), job.key)
		.input('cardId', mssql.Int, job.cardId)
		.input('origin', mssql.VarBinary(32), origin)
		.input('token', mssql.UniqueIdentifier, token)
		.input('seconds', mssql.Int, job.seconds)
		.input('pngSeconds', mssql.Int, job.pngSeconds).query<{ FetchPng: boolean }>(`
 SET XACT_ABORT ON;
 BEGIN TRANSACTION;
 DECLARE @lock int;
 EXEC @lock=sys.sp_getapplock @Resource='PortalBackgroundRefresh',@LockMode='Exclusive',@LockOwner='Transaction',@LockTimeout=1000;
 IF @lock>=0
 BEGIN
  DECLARE @now datetime2=SYSUTCDATETIME();
  -- Admission is shared across all TRUNK processes. The lease is only a crash recovery deadline.
  IF (SELECT COUNT(*) FROM dbo.PortalBackgrounds WHERE LeaseUntil>@now)<4
   AND (SELECT COUNT(*) FROM dbo.PortalBackgrounds WHERE Origin=@origin AND LeaseUntil>@now)<2
   AND (SELECT COUNT(*) FROM dbo.PortalBackgrounds WHERE LastStartedAt>DATEADD(second,-1,@now))<12
   AND (SELECT COUNT(*) FROM dbo.PortalBackgrounds WHERE Origin=@origin AND LastStartedAt>DATEADD(second,-1,@now))<4
   AND EXISTS(SELECT 1 FROM dbo.PortalApplications WHERE ApplicationId=@cardId AND BackgroundPublisherKey=@key AND BackgroundMode='api')
  BEGIN
   IF NOT EXISTS(SELECT 1 FROM dbo.PortalBackgrounds WHERE PublisherKey=@key)
    INSERT dbo.PortalBackgrounds(PublisherKey,Origin) VALUES(@key,@origin);

   UPDATE dbo.PortalBackgrounds SET Origin=@origin,LastStartedAt=@now,LeaseToken=@token,LeaseUntil=DATEADD(second,60,@now)
    OUTPUT CAST(CASE WHEN INSERTED.PngCheckedAt IS NULL OR INSERTED.ContentType='text/html'
     OR DATEADD(second,@pngSeconds,INSERTED.PngCheckedAt)<=@now THEN 1 ELSE 0 END AS bit) AS FetchPng
    WHERE PublisherKey=@key AND (LeaseUntil IS NULL OR LeaseUntil<=@now) AND (RetryAt IS NULL OR RetryAt<=@now)
     AND (LastStartedAt IS NULL OR DATEADD(second,@seconds,LastStartedAt)<=@now);
  END;
 END;
 COMMIT;
 `);
	const lease = claim.recordset?.[0];
	if (!lease) return false;

	let resource: Awaited<ReturnType<typeof fetchBackground>>;
	let rateLimited = false;
	try {
		resource = await fetchBackground(job.endpoint, lease.FetchPng);
	} catch (error) {
		rateLimited = error instanceof ResourceHttpError && error.statusCode === 429;
		resource = { data: null, type: null };
	}
	const data = resource?.data ?? null;
	const failed = resource !== undefined && !data;
	const hash = data ? createHash('sha256').update(data).digest('hex').toUpperCase() : null;
	await pool
		.request()
		.input('key', mssql.VarBinary(32), job.key)
		.input('token', mssql.UniqueIdentifier, token)
		.input('data', mssql.VarBinary(mssql.MAX), data)
		.input('type', mssql.VarChar(40), resource?.type ?? null)
		.input('hash', mssql.Char(64), hash)
		.input('failed', mssql.Bit, failed)
		.input('rateLimited', mssql.Bit, rateLimited)
		.input(
			'pngChecked',
			mssql.Bit,
			lease.FetchPng && resource?.type !== 'text/html' && !rateLimited
		).query(`
 DECLARE @now datetime2=SYSUTCDATETIME();
 UPDATE dbo.PortalBackgrounds SET LeaseUntil=NULL,LeaseToken=NULL,
  PngCheckedAt=CASE WHEN @pngChecked=1 THEN @now ELSE PngCheckedAt END,
  Failures=CASE WHEN @failed=0 THEN 0 WHEN Failures<6 THEN Failures+1 ELSE Failures END,
  RetryAt=CASE WHEN @rateLimited=1 THEN DATEADD(second,30*POWER(2,Failures),@now)
   WHEN @failed=1 THEN DATEADD(second,5*POWER(2,Failures),@now) END,
  Data=CASE WHEN @hash IS NOT NULL AND (ContentHash IS NULL OR ContentHash<>@hash) THEN @data ELSE Data END,
  ContentType=COALESCE(@type,ContentType),ContentHash=COALESCE(@hash,ContentHash)
 WHERE PublisherKey=@key AND LeaseToken=@token;
 `);
	return true;
}
