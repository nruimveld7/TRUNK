import { error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { startDownload } from '$lib/server/file-downloads';

export const GET: RequestHandler = async (event) => {
	if (!event.locals.user) error(401, 'Sign in required');
	if (!/^[A-Za-z0-9_-]{32}$/.test(event.params.token)) error(404, 'Download not found');
	return startDownload(event.params.token, event.locals.user.id);
};
