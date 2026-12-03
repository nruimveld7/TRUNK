import sql from 'mssql';
import { error, json, type Cookies } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { GetPool } from '$lib/server/db';
import { getActiveInstanceId } from '$lib/server/auth';
import { requireInstanceRole } from '$lib/server/instance-access';
import { publishInstanceChange } from '$lib/server/change-events';

type RoleName='Member'|'Maintainer'|'Manager';

async function getActorContext(userOid: string, cookies: Cookies, requestedId: string | null | undefined) {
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
	})) as RoleName;
	return { instanceId, roleName };
}

export const PATCH: RequestHandler = async ({ locals, cookies, url, params, request }) => {
	const user = locals.user;
	if (!user) throw error(401, 'Unauthorized');

	const ctx = await getActorContext(user.id, cookies, url?.searchParams.get('instanceId'));
	if (!(ctx.roleName === 'Maintainer' || ctx.roleName === 'Manager')) {
		throw error(403, 'Only maintainers or managers can update users');
	}

	const targetUserOid = decodeURIComponent(params.userOid);
	const body = await request.json().catch(() => null);
	if (body?.instanceId !== undefined && body.instanceId !== ctx.instanceId) {
		throw error(409, 'The active Web Portal changed. Refresh the user list and try again.');
	}
	const roleName = body?.roleName ? String(body.roleName) : null;
	const deactivate = body?.deactivate === true;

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

    const current = await pool.request().input('instanceId',ctx.instanceId).input('targetUserOid',targetUserOid).query(`SELECT r.RoleName FROM dbo.InstanceUsers iu WITH(UPDLOCK,HOLDLOCK) JOIN dbo.Roles r ON r.RoleId=iu.RoleId WHERE iu.InstanceId=@instanceId AND iu.UserOid=@targetUserOid`);
    if(!current.recordset[0]) throw error(404,'User not found');
    if(current.recordset[0].RoleName==='Manager' && ctx.roleName!=='Manager') throw error(403,'Only managers can modify managers');
    if(current.recordset[0].RoleName==='Manager' && roleName && roleName!=='Manager') {
      const count=await pool.request().input('instanceId',ctx.instanceId).query(`SELECT COUNT(*) AS Total FROM dbo.InstanceUsers iu WITH(UPDLOCK,HOLDLOCK) JOIN dbo.Roles r ON r.RoleId=iu.RoleId WHERE iu.InstanceId=@instanceId AND r.RoleName='Manager'`);
      if(count.recordset[0].Total<=1) throw error(409,'At least one Manager is required for the instance');
    }


	if (roleName) {
		if (!['Member', 'Maintainer', 'Manager'].includes(roleName)) throw error(400, 'Invalid roleName');
		if (roleName === 'Manager' && ctx.roleName !== 'Manager') {
			throw error(403, 'Only managers can assign manager role');
		}
		const currentRoleResult = await pool
			.request()
			.input('instanceId', ctx.instanceId)
			.input('targetUserOid', targetUserOid)
			.query(`
				SELECT TOP (1) r.RoleName
				FROM dbo.InstanceUsers hu
				INNER JOIN dbo.Roles r ON r.RoleId = hu.RoleId
				WHERE hu.InstanceId = @instanceId
				  AND hu.UserOid = @targetUserOid;
			`);
		const currentRoleName = currentRoleResult.recordset?.[0]?.RoleName
			? (String(currentRoleResult.recordset[0].RoleName) as RoleName)
			: null;
		const roleResult = await pool.request().input('roleName', roleName).query(`SELECT TOP (1) RoleId FROM dbo.Roles WHERE RoleName = @roleName;`);
		const roleId = roleResult.recordset?.[0]?.RoleId;
		if (!roleId) throw error(400, 'Role not found');

		await pool
			.request()
			.input('instanceId', ctx.instanceId)
			.input('targetUserOid', targetUserOid)
			.input('roleId', roleId)
			.query(`
				UPDATE dbo.InstanceUsers
				SET RoleId = @roleId
				WHERE InstanceId = @instanceId
				  AND UserOid = @targetUserOid;
			`);

	}

	if (deactivate) {
		const managerCountResult = await pool.request().input('instanceId', ctx.instanceId).query(`
			SELECT COUNT_BIG(*) AS ManagerCount
			FROM dbo.InstanceUsers hu
			INNER JOIN dbo.Roles r ON r.RoleId = hu.RoleId
			WHERE hu.InstanceId = @instanceId
			  AND r.RoleName = 'Manager';
		`);
		const managerCount = Number(managerCountResult.recordset?.[0]?.ManagerCount ?? 0);
		const targetRoleResult = await pool
			.request()
			.input('instanceId', ctx.instanceId)
			.input('targetUserOid', targetUserOid)
			.query(`
				SELECT TOP (1) r.RoleName
				FROM dbo.InstanceUsers hu
				INNER JOIN dbo.Roles r ON r.RoleId = hu.RoleId
				WHERE hu.InstanceId = @instanceId
				  AND hu.UserOid = @targetUserOid;
			`);
		if (targetRoleResult.recordset?.[0]?.RoleName === 'Manager' && managerCount <= 1) {
			throw error(400, 'At least one Manager is required for the instance');
		}

		await pool
			.request()
			.input('instanceId', ctx.instanceId)
			.input('targetUserOid', targetUserOid)
			.query(`
				DELETE FROM dbo.InstanceUsers
				WHERE InstanceId = @instanceId
				  AND UserOid = @targetUserOid;
			`);

	}

    await pool.commit();
    } catch(err) {try{await pool.rollback();}catch{}throw err;}

	publishInstanceChange({
		instanceId: ctx.instanceId,
		scope: 'access',
		changeType: deactivate ? 'instance-user-removed' : 'instance-user-updated',
		actorUserOid: user.id
	});

	return json({ ok: true });
};
