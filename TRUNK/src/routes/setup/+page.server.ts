import { createWithPortalEndpoint } from '$lib/server/portal-endpoint';
import { base } from '$app/paths';
import { portalPath } from '$lib/utils/portal-path';
import { error, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { GetPool } from '$lib/server/db';
import { getAccessState } from '$lib/server/access';
import { setActiveInstanceForSession } from '$lib/server/auth';
import { withProxyPrefix } from '$lib/server/proxyPath';

export const load: PageServerLoad = async (event) => {
	const { locals } = event;
	const user = locals.user;
	if (!user) {
		throw redirect(302, withProxyPrefix(event, '/auth/login'));
	}
	const access = await getAccessState(user.id);
	if (!access.isBootstrap) {
		throw redirect(302, withProxyPrefix(event, '/'));
	}
	return { user };
};

export const actions: Actions = {
	default: async (event) => {
		const { request, locals, cookies } = event;
		const user = locals.user;
		if (!user) {
			throw redirect(302, withProxyPrefix(event, '/auth/login'));
		}
		const access = await getAccessState(user.id);
		if (!access.isBootstrap) {
			throw redirect(302, withProxyPrefix(event, '/'));
		}

		const form = await request.formData();
		const name = String(form.get('name') ?? '').trim();
		if (!name) {
			throw error(400, 'Web Portal name is required.');
		}

		const pool = await GetPool();
		const result = await createWithPortalEndpoint(name, (endpoint) => {
			const requestDb = pool.request();
			requestDb.input(
				'themeJson',
				JSON.stringify({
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
						controlsBackground: '#161a22',
						controlsText: '#ffffff',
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
						controlsBackground: '#f5f6f8',
						controlsText: '#000000',
						placeholder: '#c8102e'
					}
				})
			);
			requestDb.input('name', name);
			requestDb.input('endpoint', endpoint);
			requestDb.input('userOid', user.id);

			return requestDb.query(`
				SET XACT_ABORT ON;
				BEGIN TRANSACTION;
				DECLARE @CreatedInstance TABLE (InstanceId int NOT NULL);
				DECLARE @InstanceId int;
				DECLARE @ManagerRoleId int;

				SELECT TOP (1) @ManagerRoleId = RoleId FROM dbo.Roles WHERE RoleName = 'Manager';
				IF @ManagerRoleId IS NULL THROW 50000, 'Manager role not found.', 1;

				INSERT INTO dbo.Instances (Name, Endpoint, PlaceholderThemeJson, CreatedBy)
				OUTPUT INSERTED.InstanceId INTO @CreatedInstance(InstanceId)
				VALUES (@name, @endpoint, @themeJson, @userOid);

				SELECT TOP (1) @InstanceId = InstanceId
				FROM @CreatedInstance;

				IF @InstanceId IS NULL THROW 50000, 'Failed to capture identifier for new Web Portal.', 1;

				INSERT INTO dbo.InstanceUsers (InstanceId, UserOid, RoleId, GrantedBy)
				VALUES (@InstanceId, @userOid, @ManagerRoleId, @userOid);

				SELECT InstanceId, Endpoint FROM dbo.Instances WHERE InstanceId = @InstanceId;
				COMMIT TRANSACTION;
			`);
		});

		const instanceId = result.recordset?.[0]?.InstanceId;
		if (instanceId) {
			await setActiveInstanceForSession(cookies, instanceId);
		}

		throw redirect(303, `${base}${portalPath(result.recordset[0].Endpoint)}`);
	}
};
