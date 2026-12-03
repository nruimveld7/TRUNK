import { error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getActiveInstanceId } from '$lib/server/auth';
import { requireInstanceRole } from '$lib/server/instance-access';
import { subscribeToInstanceChanges } from '$lib/server/change-events';
import { portalAccess } from '$lib/server/portal';
import { GetPool } from '$lib/server/db';
import mssql from 'mssql';
import { watchBackgrounds } from '$lib/server/portal-backgrounds';

export const GET: RequestHandler = async (event) => {
	const { locals, cookies, url } = event;
	const portal = url.searchParams.has('portal');
	const user = locals.user;
	if (!user && (!portal || !url.searchParams.has('instanceId'))) error(401, 'Unauthorized');
	const instanceId = portal
		? url.searchParams.has('instanceId')
			? await portalAccess(event)
			: null
		: await getActiveInstanceId(cookies);

	const watchedInstances = new Set<number>();
	if (instanceId) watchedInstances.add(instanceId);
	if (!portal) {
		if (!instanceId) error(400, 'No active Web Portal selected');
		await requireInstanceRole({
			userOid: user!.id,
			instanceId,
			minimumRole: 'Member',
			message: 'You do not have access to this Web Portal'
		});
	} else if (user) {
		const pool = await GetPool();
		const { recordset } = await pool.request().input('oid', user.id).query(`
			SELECT DISTINCT a.InstanceId
			FROM dbo.PortalSavedLinks s
			JOIN dbo.PortalApplications a ON a.ApplicationId=s.PreferredApplicationId
			JOIN dbo.PortalReadableInstances(@oid) i ON i.InstanceId=a.InstanceId
			WHERE s.UserOid=@oid
			UNION
			SELECT p.InstanceId FROM dbo.PortalDirectoryPins p
			JOIN dbo.PortalReadableInstances(@oid) i ON i.InstanceId=p.InstanceId
			WHERE p.UserOid=@oid;
		`);
		for (const row of recordset) watchedInstances.add(row.InstanceId);
	}

	const requestedBackgrounds = portal ? url.searchParams.get('backgrounds') : null;
	let backgroundIds: number[] = [];
	if (requestedBackgrounds) {
		const ids = requestedBackgrounds.split(',').map(Number);
		if (ids.length > 400 || ids.some((id) => !Number.isInteger(id) || id < 1 || id > 2147483647))
			error(400, 'Invalid background subscriptions');
		const pool = await GetPool();
		const { recordset } = await pool
			.request()
			.input('oid', mssql.NVarChar(64), user?.id ?? null)
			.input('instanceId', mssql.Int, instanceId)
			.input('ids', mssql.NVarChar(mssql.MAX), JSON.stringify([...new Set(ids)])).query<{ id: number }>(`
 SELECT a.ApplicationId AS id
 FROM OPENJSON(@ids) WITH (id int '$') j JOIN dbo.PortalApplications a ON a.ApplicationId=j.id
 WHERE a.BackgroundMode='api' AND (
  a.InstanceId=@instanceId OR (
   EXISTS (SELECT 1 FROM dbo.PortalSavedLinks s WHERE s.UserOid=@oid AND s.PreferredApplicationId=a.ApplicationId)
   AND EXISTS (SELECT 1 FROM dbo.PortalReadableInstances(@oid) i WHERE i.InstanceId=a.InstanceId)
  )
 );
 `);
		backgroundIds = recordset.map((row) => row.id);
	}

	const encoder = new TextEncoder();
	let keepAliveTimer: ReturnType<typeof setInterval> | null = null;
	let backgroundExpiry: ReturnType<typeof setTimeout> | null = null;
	const unsubscribers: Array<() => void> = [];
	function cleanup() {
		if (keepAliveTimer) clearInterval(keepAliveTimer);
		if (backgroundExpiry) clearTimeout(backgroundExpiry);
		for (const unsubscribe of unsubscribers.splice(0)) unsubscribe();
	}

	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			function enqueue(message: string) {
				try {
					controller.enqueue(encoder.encode(message));
					return true;
				} catch {
					cleanup();
					return false;
				}
			}

			enqueue(`event: ready\ndata: ${JSON.stringify({ instanceId })}\n\n`);
			if (backgroundIds.length) {
				unsubscribers.push(
					watchBackgrounds(backgroundIds, (updates) => {
						enqueue(`event: background-change\ndata: ${JSON.stringify(updates)}\n\n`);
					})
				);
				// Reauthorize subscriptions periodically, including changes made in other processes.
				backgroundExpiry = setTimeout(() => {
					cleanup();
					controller.close();
				}, 120_000);
			}
			for (const id of watchedInstances) {
				unsubscribers.push(
					subscribeToInstanceChanges({
						instanceId: id,
						send(event) {
							if (!portal) {
								if (event.scope !== 'portal')
									enqueue(
										`id: ${event.id}\nevent: instance-change\ndata: ${JSON.stringify(event)}\n\n`
									);
							} else if (event.scope === 'portal') {
								enqueue('event: portal-change\ndata: {}\n\n');
							} else {
								// Recheck read access before sending any further portal events.
								const sent = enqueue('event: instance-change\ndata: {}\n\n');
								cleanup();
								if (sent) controller.close();
							}
						}
					})
				);
			}
			keepAliveTimer = setInterval(() => enqueue(': keep-alive\n\n'), 25_000);
		},
		cancel() {
			cleanup();
		}
	});

	return new Response(stream, {
		headers: {
			'content-type': 'text/event-stream',
			'cache-control': 'no-store',
			connection: 'keep-alive',
			'x-accel-buffering': 'no'
		}
	});
};
