import { error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { GetPool } from '$lib/server/db';
import { portalAccess } from '$lib/server/portal';
import { positiveId } from '$lib/server/portal-validation';

export const GET: RequestHandler = async (event) => {
	const instanceId = await portalAccess(event);
	const id = positiveId(event.params.id);
	const pool = await GetPool();
	const result = await pool.request().input('instanceId', instanceId).input('id', id).query(`
 SELECT r.Data FROM dbo.PortalApplications a
 JOIN dbo.PortalBackgrounds r ON r.PublisherKey=a.BackgroundPublisherKey AND r.ContentType='text/html'
 WHERE a.InstanceId=@instanceId AND a.ApplicationId=@id AND a.BackgroundMode='api';`);
	const app = result.recordset[0];
	if (!app?.Data) error(404, 'HTML background unavailable');
	return new Response(new Uint8Array(app.Data), {
		headers: {
			'content-type': 'text/html; charset=utf-8',
			'cache-control': 'private, no-store',
			'x-content-type-options': 'nosniff',
			'referrer-policy': 'no-referrer',
			'content-security-policy':
				"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; sandbox"
		}
	});
};
