import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { readShortcuts, shortcutOwner } from '$lib/server/portal-shortcuts';

export const GET: RequestHandler = async (event) =>
	json(await readShortcuts(shortcutOwner(event)), {
		headers: { 'cache-control': 'private, no-store' }
	});
