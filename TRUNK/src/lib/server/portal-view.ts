import { GetPool } from '$lib/server/db';
import { listBrowsableInstances } from '$lib/server/instance-access';

export async function getPortalView(userOid: string | null) {
	const pool = await GetPool();
	const settings = userOid
		? (await pool.request().input('userOid', userOid).query(`
			SELECT DefaultInstanceId, ThemePreference FROM dbo.Users WHERE UserOid = @userOid;
		`)).recordset?.[0]
		: null;
	const defaultInstanceId = (settings?.DefaultInstanceId as number | null) ?? null;
	const instanceMemberships = await listBrowsableInstances({ userOid, defaultInstanceId });

	return {
		instanceMemberships,
		defaultInstanceId,
		themePreference: (settings?.ThemePreference ?? 'system') as 'dark' | 'light' | 'system'
	};
}
