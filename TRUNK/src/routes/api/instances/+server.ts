import { createWithPortalEndpoint } from '$lib/server/portal-endpoint';
import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { GetPool } from '$lib/server/db';
import { setActiveInstanceForSession } from '$lib/server/auth';
import { hasGlobalManagerAccess } from '$lib/server/instance-access';

function parseInstanceName(value: unknown): string {
	if (typeof value !== 'string') throw error(400, 'A valid instanceName is required');
	const trimmed = value.trim();
	if (!trimmed || trimmed.length > 200) throw error(400, 'instanceName must be between 1 and 200 characters');
	return trimmed;
}

const defaultThemeJson = JSON.stringify({
	dark: {
		background: '#07080b',
		text: '#ffffff',
		accent: '#c8102e',
		pageBorderColor: '#292a30',
		primaryGradient1: '#7a1b2c',
		primaryGradient2: '#2d1118',
		secondaryGradient1: '#361219',
		secondaryGradient2: '#0c0e12',
		canvasColor: '#0b0d12',
		canvasAccent: '#c8102e',
		nodeBackground: '#161a22',
		nodeBorder: '#292a30',
		nodeConnections: '#c8102e',
		nodeText: '#ffffff',
		placeholder: '#c8102e'
	},
	light: {
		background: '#f2f3f5',
		text: '#000000',
		accent: '#c8102e',
		pageBorderColor: '#bbbec6',
		primaryGradient1: '#f4d7dd',
		primaryGradient2: '#f8f9fb',
		secondaryGradient1: '#faeef0',
		secondaryGradient2: '#f5f6f8',
		canvasColor: '#edf0f4',
		canvasAccent: '#c8102e',
		nodeBackground: '#f5f6f8',
		nodeBorder: '#bbbec6',
		nodeConnections: '#c8102e',
		nodeText: '#000000',
		placeholder: '#c8102e'
	}
});

export const POST: RequestHandler = async ({ locals, cookies, request }) => {
	const user = locals.user;
	if (!user) throw error(401, 'Unauthorized');

	const body = await request.json().catch(() => null);
	const instanceName = parseInstanceName(body?.instanceName);
	if (!(await hasGlobalManagerAccess(user.id))) {
		throw error(403, 'Only managers can create instances');
	}

	const pool = await GetPool();
	const createResult = await createWithPortalEndpoint(instanceName, (endpoint) => pool
		.request()
		.input('instanceName', instanceName)
		.input('endpoint', endpoint)
		.input('themeJson', defaultThemeJson)
		.input('userOid', user.id)
		.query(`
			SET XACT_ABORT ON; BEGIN TRANSACTION;
            DECLARE @CreatedInstance TABLE (InstanceId int NOT NULL);
			DECLARE @InstanceId int;
			DECLARE @ManagerRoleId int;

			SELECT TOP (1) @ManagerRoleId = RoleId FROM dbo.Roles WHERE RoleName = 'Manager';
			IF @ManagerRoleId IS NULL THROW 50000, 'Manager role not found', 1;

			INSERT INTO dbo.Instances (Name, Endpoint, PlaceholderThemeJson, CreatedBy)
			OUTPUT INSERTED.InstanceId INTO @CreatedInstance(InstanceId)
			VALUES (@instanceName, @endpoint, @themeJson, @userOid);

			SELECT TOP (1) @InstanceId = InstanceId FROM @CreatedInstance;
			IF @InstanceId IS NULL THROW 50000, 'Failed to create instance', 1;

			INSERT INTO dbo.InstanceUsers (InstanceId, UserOid, RoleId, GrantedBy)
			VALUES (@InstanceId, @userOid, @ManagerRoleId, @userOid);

			SELECT InstanceId, Endpoint FROM dbo.Instances WHERE InstanceId = @InstanceId;
            COMMIT TRANSACTION;
		`));

	const instanceId = createResult.recordset?.[0]?.InstanceId;
	if (typeof instanceId !== 'number') throw error(500, 'Failed to create instance');

	await setActiveInstanceForSession(cookies, instanceId);
	return json({
		ok: true,
		instanceId,
		activeInstanceId: instanceId,
		endpoint: createResult.recordset[0].Endpoint
	});
};
