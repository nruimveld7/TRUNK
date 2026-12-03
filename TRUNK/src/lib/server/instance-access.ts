import { error } from '@sveltejs/kit';
import { GetPool } from '$lib/server/db';

export type InstanceRole = 'Member' | 'Maintainer' | 'Manager';

export type EffectiveInstanceMembership = {
	InstanceId: number;
	Name: string;
	Endpoint: string;
	DirectoryImageVersion: string | null;
	DirectoryImageName: string | null;
	RoleName: InstanceRole;
	AccessRoleLabel: InstanceRole | 'Bootstrap';
	IsDefault: boolean;
	IsActive: boolean;
	IsPublic: boolean;
	PlaceholderThemeJson: string | null;
	VersionAt: string | null;
};

const roleRankByName: Record<InstanceRole, number> = {
	Member: 1,
	Maintainer: 2,
	Manager: 3
};

function hasRequiredRole(current: InstanceRole, minimum: InstanceRole): boolean {
	return roleRankByName[current] >= roleRankByName[minimum];
}

function normalizeMembershipRows(rows: Array<Record<string, unknown>>): EffectiveInstanceMembership[] {
	return rows.map((row) => {
		const rawVersionAt = row.VersionAt;
		const parsedVersionAt =
			rawVersionAt instanceof Date
				? rawVersionAt
				: rawVersionAt
					? new Date(String(rawVersionAt))
					: null;
		const versionAt =
			parsedVersionAt && !Number.isNaN(parsedVersionAt.getTime())
				? parsedVersionAt.toISOString()
				: null;

		return {
			InstanceId: Number(row.InstanceId ?? 0),
			Name: String(row.Name ?? ''),
			Endpoint: String(row.Endpoint ?? ''),
			DirectoryImageVersion: typeof row.DirectoryImageVersion === 'string' ? row.DirectoryImageVersion : null,
			DirectoryImageName: row.RoleName === 'Manager' && typeof row.DirectoryImageName === 'string' ? row.DirectoryImageName : null,
			RoleName:
				row.RoleName === 'Manager' || row.RoleName === 'Maintainer' || row.RoleName === 'Member'
					? row.RoleName
					: 'Member',
			AccessRoleLabel:
				row.AccessRoleLabel === 'Bootstrap' ||
				row.AccessRoleLabel === 'Manager' ||
				row.AccessRoleLabel === 'Maintainer' ||
				row.AccessRoleLabel === 'Member'
					? row.AccessRoleLabel
					: row.RoleName === 'Manager' || row.RoleName === 'Maintainer' || row.RoleName === 'Member'
						? row.RoleName
						: 'Member',
			IsDefault: Boolean(row.IsDefault),
			IsActive: Boolean(row.IsActive),
			IsPublic: Boolean(row.IsPublic),
			PlaceholderThemeJson:
				typeof row.PlaceholderThemeJson === 'string' ? row.PlaceholderThemeJson : null,
			VersionAt: versionAt
		};
	});
}

export async function isBootstrapManager(userOid: string): Promise<boolean> {
	const pool = await GetPool();
	const result = await pool.request().input('userOid', userOid).query(`
		IF OBJECT_ID('dbo.BootstrapManagers', 'U') IS NULL
			SELECT CAST(0 AS bit) AS IsBootstrapManager;
		ELSE IF EXISTS (
			SELECT 1
			FROM dbo.BootstrapManagers
			WHERE UserOid = @userOid
			  AND DeletedAt IS NULL
			  AND IsActive = 1
		)
			SELECT CAST(1 AS bit) AS IsBootstrapManager;
		ELSE
			SELECT CAST(0 AS bit) AS IsBootstrapManager;
	`);
	return Boolean(result.recordset?.[0]?.IsBootstrapManager);
}

export async function getEffectiveInstanceRole(args: {
	userOid: string;
	instanceId: number;
}): Promise<InstanceRole | null> {
	const pool = await GetPool();
	if (await isBootstrapManager(args.userOid)) {
		const instanceResult = await pool.request().input('instanceId', args.instanceId).query(`
			SELECT TOP (1) 1 AS InstanceExists
			FROM dbo.Instances
			WHERE InstanceId = @instanceId;
		`);
		return instanceResult.recordset?.[0]?.InstanceExists ? 'Manager' : null;
	}

	const result = await pool.request().input('userOid', args.userOid).input('instanceId', args.instanceId)
		.query(`
			SELECT TOP (1) r.RoleName
			FROM dbo.InstanceUsers hu
			INNER JOIN dbo.Roles r ON r.RoleId = hu.RoleId
			INNER JOIN dbo.Instances h ON h.InstanceId = hu.InstanceId
			WHERE hu.UserOid = @userOid
			  AND hu.InstanceId = @instanceId
			  AND (h.IsActive = 1 OR r.RoleName = 'Manager')
			ORDER BY
				CASE r.RoleName
					WHEN 'Manager' THEN 3
					WHEN 'Maintainer' THEN 2
					WHEN 'Member' THEN 1
					ELSE 0
				END DESC,
				hu.GrantedAt DESC;
		`);

	const roleName = result.recordset?.[0]?.RoleName;
	if (roleName === 'Member' || roleName === 'Maintainer' || roleName === 'Manager') {
		return roleName;
	}
	return null;
}

export async function requireInstanceRole(args: {
	userOid: string;
	instanceId: number;
	minimumRole: InstanceRole;
	message?: string;
}): Promise<InstanceRole> {
	const roleName = await getEffectiveInstanceRole({ userOid: args.userOid, instanceId: args.instanceId });
	if (!roleName || !hasRequiredRole(roleName, args.minimumRole)) {
		throw error(403, args.message ?? 'You do not have access to this instance');
	}
	return roleName;
}

export async function userCanAccessInstance(args: {
	userOid: string;
	instanceId: number;
}): Promise<boolean> {
	return (await getEffectiveInstanceRole(args)) !== null;
}

export async function hasGlobalManagerAccess(userOid: string): Promise<boolean> {
	if (await isBootstrapManager(userOid)) {
		return true;
	}

	const pool = await GetPool();
	const result = await pool.request().input('userOid', userOid).query(`
		SELECT TOP (1) 1 AS HasManagerAccess
		FROM dbo.InstanceUsers hu
		INNER JOIN dbo.Roles r ON r.RoleId = hu.RoleId
		INNER JOIN dbo.Instances h ON h.InstanceId = hu.InstanceId
		WHERE hu.UserOid = @userOid
		  AND r.RoleName = 'Manager'
		  AND h.IsActive = 1;
	`);

	return Boolean(result.recordset?.[0]?.HasManagerAccess);
}

export async function listEffectiveInstanceMemberships(args: {
	userOid: string;
	defaultInstanceId: number | null;
}): Promise<EffectiveInstanceMembership[]> {
	const pool = await GetPool();

	if (await isBootstrapManager(args.userOid)) {
		const result = await pool
			.request()
			.input('userOid', args.userOid)
			.input('defaultInstanceId', args.defaultInstanceId).query(`
				WITH RankedDirectMemberships AS (
					SELECT
						hu.InstanceId,
						r.RoleName,
						ROW_NUMBER() OVER (
							PARTITION BY hu.InstanceId
							ORDER BY
								CASE r.RoleName
									WHEN 'Manager' THEN 3
									WHEN 'Maintainer' THEN 2
									WHEN 'Member' THEN 1
									ELSE 0
								END DESC,
								hu.GrantedAt DESC
						) AS RoleRank
					FROM dbo.InstanceUsers hu
					INNER JOIN dbo.Roles r ON r.RoleId = hu.RoleId
					WHERE hu.UserOid = @userOid
				)
				SELECT
					h.InstanceId,
					h.Name,
					h.Endpoint,
					h.DirectoryImageVersion,
					h.DirectoryImageName,
					CAST('Manager' AS nvarchar(50)) AS RoleName,
					CAST(COALESCE(dm.RoleName, 'Bootstrap') AS nvarchar(50)) AS AccessRoleLabel,
					CAST(CASE WHEN h.InstanceId = @defaultInstanceId THEN 1 ELSE 0 END AS bit) AS IsDefault,
					h.IsActive,
					h.PlaceholderThemeJson,
					h.IsPublic,
					COALESCE(h.UpdatedAt, h.CreatedAt) AS VersionAt
				FROM dbo.Instances h
				LEFT JOIN RankedDirectMemberships dm
					ON dm.InstanceId = h.InstanceId
				   AND dm.RoleRank = 1
				ORDER BY IsDefault DESC, h.Name;
			`);
		return normalizeMembershipRows((result.recordset ?? []) as Array<Record<string, unknown>>);
	}

	const result = await pool
		.request()
		.input('userOid', args.userOid)
		.input('defaultInstanceId', args.defaultInstanceId).query(`
			WITH RankedMemberships AS (
				SELECT
					hu.InstanceId,
					h.Name,
					h.Endpoint,
					h.DirectoryImageVersion,
					h.DirectoryImageName,
					r.RoleName,
					r.RoleName AS AccessRoleLabel,
					h.IsActive,
					h.PlaceholderThemeJson,
					h.IsPublic,
					COALESCE(h.UpdatedAt, h.CreatedAt) AS VersionAt,
					CAST(CASE WHEN hu.InstanceId = @defaultInstanceId THEN 1 ELSE 0 END AS bit) AS IsDefault,
					ROW_NUMBER() OVER (
						PARTITION BY hu.InstanceId
						ORDER BY
							CASE r.RoleName
								WHEN 'Manager' THEN 3
								WHEN 'Maintainer' THEN 2
								WHEN 'Member' THEN 1
								ELSE 0
							END DESC,
							hu.GrantedAt DESC
					) AS RoleRank
				FROM dbo.InstanceUsers hu
				INNER JOIN dbo.Instances h ON h.InstanceId = hu.InstanceId
				INNER JOIN dbo.Roles r ON r.RoleId = hu.RoleId
				WHERE hu.UserOid = @userOid
				  AND (h.IsActive = 1 OR r.RoleName = 'Manager')
			)
			SELECT InstanceId, Name, Endpoint, DirectoryImageVersion, DirectoryImageName, RoleName, AccessRoleLabel, IsDefault, IsActive, IsPublic, PlaceholderThemeJson, VersionAt
			FROM RankedMemberships
			WHERE RoleRank = 1
			ORDER BY IsDefault DESC, Name;
		`);

	return normalizeMembershipRows((result.recordset ?? []) as Array<Record<string, unknown>>);
}

export async function requireInstanceReadAccess(args: {
	userOid?: string | null;
	instanceId: number;
}): Promise<void> {
	const pool = await GetPool();
	const result = await pool.request().input('instanceId', args.instanceId).query(`
        SELECT TOP (1) InstanceId FROM dbo.Instances WHERE InstanceId = @instanceId AND IsActive = 1 AND IsPublic = 1;
    `);
	if (result.recordset?.[0]?.InstanceId) return;
	if (
		args.userOid &&
		(await getEffectiveInstanceRole({ userOid: args.userOid, instanceId: args.instanceId }))
	)
		return;
	throw error(404, 'Web Portal not found');
}

export type BrowsableInstance = Omit<EffectiveInstanceMembership, 'RoleName' | 'AccessRoleLabel'> & {
	RoleName: InstanceRole | 'Guest';
	AccessRoleLabel: InstanceRole | 'Bootstrap' | 'Guest';
	IsPinned: boolean;
};

export async function listBrowsableInstances(args: {
	userOid?: string | null;
	defaultInstanceId: number | null;
}): Promise<BrowsableInstance[]> {
	const memberships = args.userOid
		? await listEffectiveInstanceMemberships({
				userOid: args.userOid,
				defaultInstanceId: args.defaultInstanceId
			})
		: [];
	const pool = await GetPool();
	const result = await pool.request().query(`
        SELECT InstanceId, Name, Endpoint, DirectoryImageVersion, IsActive, IsPublic, PlaceholderThemeJson, COALESCE(UpdatedAt, CreatedAt) AS VersionAt
        FROM dbo.Instances WHERE IsActive = 1 AND IsPublic = 1 ORDER BY Name;
    `);
	const pins = args.userOid
		? await pool.request().input('userOid', args.userOid)
			.query('SELECT InstanceId FROM dbo.PortalDirectoryPins WHERE UserOid = @userOid;')
		: null;
	const pinnedIds = new Set<number>((pins?.recordset ?? []).map((row) => row.InstanceId));
	const instances: BrowsableInstance[] = memberships.map((membership) => ({
		...membership,
		IsPinned: pinnedIds.has(membership.InstanceId)
	}));
	for (const row of result.recordset ?? []) {
		if (instances.some((instance) => instance.InstanceId === Number(row.InstanceId))) continue;
		instances.push({
			InstanceId: Number(row.InstanceId),
			Name: String(row.Name),
			Endpoint: String(row.Endpoint),
			DirectoryImageVersion: typeof row.DirectoryImageVersion === 'string' ? row.DirectoryImageVersion : null,
			DirectoryImageName: null,
			RoleName: 'Guest',
			AccessRoleLabel: 'Guest',
			IsDefault: row.InstanceId === args.defaultInstanceId,
			IsPinned: pinnedIds.has(row.InstanceId),
			IsActive: true,
			IsPublic: true,
			PlaceholderThemeJson: row.PlaceholderThemeJson ?? null,
			VersionAt: row.VersionAt ? new Date(row.VersionAt).toISOString() : null,
		});
	}
	return instances.sort(
		(a, b) => Number(b.IsDefault) - Number(a.IsDefault) || a.Name.localeCompare(b.Name)
	);
}

// Keep an inaccessible private selection so the viewer can explain the loss of
// guest access, without exposing its name, theme, or content in the selector.
export async function resolveViewerSelection(args: {
	instanceId: number | null;
	memberships: Array<{ InstanceId: number }>;
}): Promise<{ activeInstanceId: number | null; guestAccessUnavailable: boolean }> {
	if (args.instanceId && args.memberships.some((instance) => instance.InstanceId === args.instanceId)) {
		return { activeInstanceId: args.instanceId, guestAccessUnavailable: false };
	}
	if (args.instanceId) {
		const pool = await GetPool();
		const result = await pool.request().input('instanceId', args.instanceId).query(`
			SELECT TOP (1) InstanceId FROM dbo.Instances WHERE InstanceId = @instanceId AND IsPublic = 0;
		`);
		if (result.recordset?.[0]) {
			return { activeInstanceId: args.instanceId, guestAccessUnavailable: true };
		}
	}
	return { activeInstanceId: args.memberships[0]?.InstanceId ?? null, guestAccessUnavailable: false };
}
