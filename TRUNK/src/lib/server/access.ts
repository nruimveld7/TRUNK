import { GetPool } from '$lib/server/db';

export type AccessState = {
	hasInstances: boolean;
	hasInstanceUsers: boolean;
	hasInstanceAccess: boolean;
	isBootstrap: boolean;
	hasAccess: boolean;
	hasSavedShortcuts: boolean;
};

// Inactive TRUNKs still count as configured; deactivation must not restart setup.
export async function hasConfiguredInstances(): Promise<boolean> {
	const pool = await GetPool();
	const result = await pool.request().query(`
		IF OBJECT_ID('dbo.Instances', 'U') IS NULL
			SELECT CAST(0 AS bit) AS HasInstances;
		ELSE
			SELECT CAST(CASE WHEN EXISTS (SELECT 1 FROM dbo.Instances) THEN 1 ELSE 0 END AS bit) AS HasInstances;
	`);
	return Boolean(result.recordset?.[0]?.HasInstances);
}

export async function getAccessState(userOid: string): Promise<AccessState> {
	const pool = await GetPool();
	const result = await pool
		.request()
		.input('userOid', userOid)
		.query(
			`
			DECLARE @hasBootstrap bit = 0;
			DECLARE @hasInstanceAccess bit = 0;
			DECLARE @hasInstances bit = 0;
			DECLARE @hasInstanceUsers bit = 0;
			DECLARE @hasSavedShortcuts bit = 0;

			IF OBJECT_ID('dbo.BootstrapManagers', 'U') IS NOT NULL
			BEGIN
				IF EXISTS (
					SELECT 1 FROM dbo.BootstrapManagers
					WHERE UserOid = @userOid AND DeletedAt IS NULL AND IsActive = 1
				)
				BEGIN
					SET @hasBootstrap = 1;
				END
			END

			IF OBJECT_ID('dbo.InstanceUsers', 'U') IS NOT NULL
			BEGIN
				IF EXISTS (
					SELECT 1 FROM dbo.InstanceUsers
				)
				BEGIN
					SET @hasInstanceUsers = 1;
				END

				IF EXISTS (
					SELECT 1
					FROM dbo.InstanceUsers hu
					INNER JOIN dbo.Instances h
						ON h.InstanceId = hu.InstanceId
					LEFT JOIN dbo.Roles r
						ON r.RoleId = hu.RoleId
					WHERE hu.UserOid = @userOid
					  AND (h.IsActive = 1 OR r.RoleName = 'Manager')
				)
				BEGIN
					SET @hasInstanceAccess = 1;
				END
			END

			IF OBJECT_ID('dbo.Instances', 'U') IS NOT NULL
			BEGIN
				IF EXISTS (SELECT 1 FROM dbo.Instances)
				BEGIN
					SET @hasInstances = 1;
				END
			END

			IF @hasInstances = 0 AND OBJECT_ID('dbo.PortalSavedLinks', 'U') IS NOT NULL
			BEGIN
				IF EXISTS (SELECT 1 FROM dbo.PortalSavedLinks WHERE UserOid = @userOid)
					SET @hasSavedShortcuts = 1;
			END

			SELECT
				@hasBootstrap AS HasBootstrap,
				@hasInstanceAccess AS HasInstanceAccess,
				@hasInstances AS HasInstances,
				@hasInstanceUsers AS HasInstanceUsers,
				@hasSavedShortcuts AS HasSavedShortcuts;
		`
		);

	const row = result.recordset?.[0];
	const hasInstances = Boolean(row?.HasInstances);
	const hasInstanceAccess = Boolean(row?.HasInstanceAccess);
	const isBootstrap = Boolean(row?.HasBootstrap);
	const hasInstanceUsers = Boolean(row?.HasInstanceUsers);
	const hasAccess = isBootstrap || hasInstanceAccess;
	return {
		hasInstances,
		hasInstanceUsers,
		hasInstanceAccess,
		isBootstrap,
		hasAccess,
		hasSavedShortcuts: Boolean(row?.HasSavedShortcuts)
	};
}
