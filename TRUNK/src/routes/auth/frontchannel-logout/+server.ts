import type { RequestHandler } from './$types';
import { clearFrontChannelSession } from '$lib/server/auth';

export const GET: RequestHandler = async (event) => {
	await clearFrontChannelSession(event);
	return new Response(null, { status: 200, headers: { 'cache-control': 'no-store' } });
};
