import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import type { PersonalLinkUsage } from '$lib/portal';
import { GetPool } from '$lib/server/db';
import { portalAccess } from '$lib/server/portal';

export const GET: RequestHandler = async (event) => {
	await portalAccess(event, 'Maintainer');
	const pool = await GetPool();
	const { recordset } = await pool.request().query<PersonalLinkUsage>(`
		SELECT DestinationUrl COLLATE Latin1_General_100_BIN2 AS url,
			COUNT(DISTINCT UserOid) AS userCount
		FROM dbo.PortalSavedLinks
		WHERE PreferredApplicationId IS NULL
		GROUP BY DestinationHash, DestinationUrl COLLATE Latin1_General_100_BIN2
		ORDER BY userCount DESC, url;
	`);
	return json(recordset, { headers: { 'cache-control': 'private, no-store' } });
};
