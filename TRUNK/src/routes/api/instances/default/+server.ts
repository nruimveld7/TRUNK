import sql from 'mssql';
import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { GetPool } from '$lib/server/db';
import { requireInstanceReadAccess } from '$lib/server/instance-access';

export const POST: RequestHandler = async ({ locals, request }) => {
	const user = locals.user;
	if (!user) throw error(401, 'Unauthorized');

	const body = await request.json().catch(() => null);
	const instanceId: unknown = body?.instanceId;
	if (instanceId !== null) {
		if (typeof instanceId !== 'number' || !Number.isInteger(instanceId) || instanceId <= 0 || instanceId > 2147483647) {
			throw error(400, 'A valid instanceId is required');
		}
		await requireInstanceReadAccess({ userOid: user.id, instanceId });
	}

	const pool = await GetPool();
	await pool.request().input('userOid', user.id).input('defaultInstanceId', sql.Int, instanceId).query(`
		UPDATE dbo.Users
		SET DefaultInstanceId = @defaultInstanceId,
			UpdatedAt = SYSUTCDATETIME()
		WHERE UserOid = @userOid;
	`);

	return json({ ok: true, defaultInstanceId: instanceId });
};
