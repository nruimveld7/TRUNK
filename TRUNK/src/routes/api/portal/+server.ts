import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { portalAccess, readCatalog } from '$lib/server/portal';
export const GET: RequestHandler = async (event) =>
	json(await readCatalog(await portalAccess(event)), {
		headers: { 'cache-control': 'private, no-store' }
	});
