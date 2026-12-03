import { error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { GetPool } from '$lib/server/db';
// Immutable global artwork is shared by all portals and safe for public guest viewing.
export const GET: RequestHandler = async ({ params }) => {
	if (!/^[a-z][a-z0-9-]{0,63}$/.test(params.key)) error(404, 'Icon not found');
	const pool = await GetPool();
	const r = await pool
		.request()
		.input('key', params.key)
		.query('SELECT Svg FROM dbo.PortalIcons WHERE IconKey=@key;');
	if (!r.recordset[0]) error(404, 'Icon not found');
	return new Response(r.recordset[0].Svg, {
		headers: {
			'content-type': 'image/svg+xml; charset=utf-8',
			'cache-control': 'public, max-age=31536000, immutable',
			'x-content-type-options': 'nosniff',
			'content-security-policy': "default-src 'none'; style-src 'none'; sandbox",
			'cross-origin-resource-policy': 'same-origin'
		}
	});
};
