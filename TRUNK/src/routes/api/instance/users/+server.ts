import sql from 'mssql';
import { error, json, type Cookies } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { GetPool } from '$lib/server/db';
import { getActiveInstanceId, getSessionAccessTokenByCookie } from '$lib/server/auth';
import { requireInstanceRole } from '$lib/server/instance-access';
import { searchTenantUsers } from '$lib/server/graph';
import { publishInstanceChange } from '$lib/server/change-events';

type ActorContext = {
	instanceId: number;
	roleName: 'Member' | 'Maintainer' | 'Manager';
};

async function getActorContext(userOid: string, cookies: Cookies, requestedId: string | null | undefined): Promise<ActorContext> {
	const instanceId = requestedId == null ? await getActiveInstanceId(cookies) : Number(requestedId);
	if (requestedId != null && (!Number.isInteger(instanceId) || !instanceId || instanceId < 1 || instanceId > 2147483647)) {
		throw error(400, 'A valid instanceId is required');
	}
	if (!instanceId) throw error(400, 'No active instance selected');
	const roleName = (await requireInstanceRole({
		userOid,
		instanceId,
		minimumRole: 'Member',
		message: 'You do not have access to this instance'
	})) as ActorContext['roleName'];
	return { instanceId, roleName };
}

export const GET: RequestHandler = async ({ locals, cookies, url }) => {
	const user = locals.user;
	if (!user) throw error(401, 'Unauthorized');

	const { instanceId } = await getActorContext(user.id, cookies, url?.searchParams.get('instanceId'));
	const q = url.searchParams.get('q')?.trim() ?? '';

	if (q) {
		const token = await getSessionAccessTokenByCookie(cookies);
		const users = await searchTenantUsers(token, q, 20);
		return json({
			users: users.map((item) => ({
				userOid: item.id,
				displayName: item.displayName ?? item.userPrincipalName ?? item.id,
				email: item.mail ?? item.userPrincipalName ?? null
			}))
		});
	}

	const pool = await GetPool();
	const result = await pool.request().input('instanceId', instanceId).query(`
		WITH RankedRoles AS (
			SELECT
				hu.UserOid,
				r.RoleName,
				hu.GrantedAt,
				ROW_NUMBER() OVER (
					PARTITION BY hu.UserOid
					ORDER BY CASE r.RoleName WHEN 'Manager' THEN 3 WHEN 'Maintainer' THEN 2 ELSE 1 END DESC, hu.GrantedAt DESC
				) AS RoleRank
			FROM dbo.InstanceUsers hu
			INNER JOIN dbo.Roles r ON r.RoleId = hu.RoleId
			WHERE hu.InstanceId = @instanceId
		)
		SELECT
			rr.UserOid,
			COALESCE(NULLIF(LTRIM(RTRIM(u.DisplayName)), ''), NULLIF(LTRIM(RTRIM(u.FullName)), ''), rr.UserOid) AS DisplayName,
			u.Email,
			rr.RoleName
		FROM RankedRoles rr
		INNER JOIN dbo.Users u ON u.UserOid = rr.UserOid
		INNER JOIN dbo.InstanceUsers cu ON cu.InstanceId = @instanceId AND cu.UserOid = rr.UserOid
		WHERE rr.RoleRank = 1
		ORDER BY DisplayName;
	`);

	return json({
		instanceId,
		users: (result.recordset ?? []).map((row) => ({
			userOid: String(row.UserOid),
			displayName: String(row.DisplayName),
			email: row.Email ? String(row.Email) : null,
			roleName: row.RoleName,
			canAcknowledgeAlarms: false,
			canReceiveNotifications: false,
			isActive: true
		}))
	}, { headers: { 'cache-control': 'private, no-store' } });
};

export const POST: RequestHandler = async ({ locals, cookies, url, request }) => {
	const user = locals.user;
	if (!user) throw error(401, 'Unauthorized');

	const ctx = await getActorContext(user.id, cookies, url?.searchParams.get('instanceId'));
	if (!(ctx.roleName === 'Maintainer' || ctx.roleName === 'Manager')) {
		throw error(403, 'Only maintainers or managers can add users');
	}

	const body = await request.json().catch(() => null);
	if (body?.instanceId !== undefined && body.instanceId !== ctx.instanceId) {
		throw error(409, 'The active Web Portal changed. Refresh the user list and try again.');
	}
	const targetUserOid = String(body?.targetUserOid ?? '').trim();
	const displayName = String(body?.displayName ?? '').trim();
	const email =
		typeof body?.email === 'string' && body.email.trim().length > 0 ? body.email.trim() : null;
	const roleName = String(body?.roleName ?? '').trim();
	if (!targetUserOid) throw error(400, 'targetUserOid is required');
	if (!['Member', 'Maintainer', 'Manager'].includes(roleName)) throw error(400, 'roleName is invalid');
	if (roleName === 'Manager' && ctx.roleName !== 'Manager') throw error(403, 'Only managers can assign manager role');

	const pool = new sql.Transaction(await GetPool());
    await pool.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    try {
    const actor=await pool.request().input('actorOid',user.id).input('instanceId',ctx.instanceId).query(`
      SELECT CASE WHEN EXISTS(SELECT 1 FROM dbo.BootstrapManagers WITH(UPDLOCK,HOLDLOCK) WHERE UserOid=@actorOid AND IsActive=1 AND DeletedAt IS NULL)
        THEN 'Manager' ELSE COALESCE((SELECT TOP(1) r.RoleName FROM dbo.InstanceUsers iu WITH(UPDLOCK,HOLDLOCK) JOIN dbo.Roles r ON r.RoleId=iu.RoleId WHERE iu.InstanceId=@instanceId AND iu.UserOid=@actorOid),'Guest') END AS RoleName;
    `);
    if(!['Maintainer','Manager'].includes(actor.recordset[0]?.RoleName)) throw error(403,'Only maintainers or managers can administer users');
    ctx.roleName=actor.recordset[0].RoleName;
    if(roleName==='Manager' && ctx.roleName!=='Manager') throw error(403,'Only managers can assign manager role');

    const existing = await pool.request().input('instanceId',ctx.instanceId).input('targetUserOid',targetUserOid).query(`
        SELECT r.RoleName FROM dbo.InstanceUsers iu WITH(UPDLOCK,HOLDLOCK) JOIN dbo.Roles r ON r.RoleId=iu.RoleId WHERE iu.InstanceId=@instanceId AND iu.UserOid=@targetUserOid;
    `);
    if (existing.recordset[0]?.RoleName === 'Manager' && ctx.roleName !== 'Manager') throw error(403,'Only managers can modify managers');
    if (existing.recordset[0]?.RoleName === 'Manager' && roleName !== 'Manager') {
      const count=await pool.request().input('instanceId',ctx.instanceId).query(`SELECT COUNT(*) AS Total FROM dbo.InstanceUsers iu WITH(UPDLOCK,HOLDLOCK) JOIN dbo.Roles r ON r.RoleId=iu.RoleId WHERE iu.InstanceId=@instanceId AND r.RoleName='Manager'`);
      if(count.recordset[0].Total<=1) throw error(409,'At least one Manager is required for the instance');
    }
	const normalizedDisplayName = displayName || email || targetUserOid;

	await pool
		.request()
		.input('targetUserOid', targetUserOid)
		.input('displayName', normalizedDisplayName)
		.input('fullName', normalizedDisplayName)
		.input('email', email)
		.query(`
		MERGE dbo.Users AS target
		USING (SELECT @targetUserOid AS UserOid) AS source
		ON target.UserOid = source.UserOid
		WHEN NOT MATCHED THEN
			INSERT (UserOid, DisplayName, FullName, Email)
			VALUES (@targetUserOid, @displayName, @fullName, @email)
		WHEN MATCHED THEN
			UPDATE SET
				DisplayName = CASE
					WHEN NULLIF(LTRIM(RTRIM(target.DisplayName)), '') IS NULL OR target.DisplayName = @targetUserOid
						THEN @displayName
					ELSE target.DisplayName
				END,
				FullName = CASE
					WHEN NULLIF(LTRIM(RTRIM(target.FullName)), '') IS NULL OR target.FullName = @targetUserOid
						THEN @fullName
					ELSE target.FullName
				END,
				Email = COALESCE(NULLIF(@email, ''), target.Email),
				UpdatedAt = SYSUTCDATETIME();
	`);

	const roleResult = await pool.request().input('roleName', roleName).query(`SELECT TOP (1) RoleId FROM dbo.Roles WHERE RoleName = @roleName;`);
	const roleId = roleResult.recordset?.[0]?.RoleId;
	if (!roleId) throw error(400, 'role not found');

	await pool
		.request()
		.input('instanceId', ctx.instanceId)
		.input('targetUserOid', targetUserOid)
		.input('roleId', roleId)
		.input('actorUserOid', user.id)
		.query(`
			MERGE dbo.InstanceUsers AS target
			USING (SELECT @instanceId AS InstanceId, @targetUserOid AS UserOid) AS source
			ON target.InstanceId = source.InstanceId
			AND target.UserOid = source.UserOid
			WHEN MATCHED THEN
				UPDATE SET
					RoleId = @roleId
			WHEN NOT MATCHED THEN
				INSERT (InstanceId, UserOid, RoleId, GrantedBy)
				VALUES (@instanceId, @targetUserOid, @roleId, @actorUserOid);
		`);

    await pool.commit();
    } catch(err) {try{await pool.rollback();}catch{}throw err;}

	publishInstanceChange({
		instanceId: ctx.instanceId,
		scope: 'access',
		changeType: 'instance-user-upserted',
		actorUserOid: user.id
	});

	return json({ ok: true });
};
