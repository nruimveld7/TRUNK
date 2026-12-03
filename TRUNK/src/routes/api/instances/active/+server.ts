import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { setActiveInstanceForSession } from '$lib/server/auth';
import { requireInstanceReadAccess } from '$lib/server/instance-access';

const shouldLogInstanceSwitchTiming = false;

function parseInstanceId(value: unknown): number {
	if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
		throw error(400, 'A valid instanceId is required');
	}
	return value;
}

export const POST: RequestHandler = async ({ locals, cookies, request }) => {
	const startedAt = Date.now();
	const user = locals.user;

	const body = await request.json().catch(() => null);
	const instanceId = parseInstanceId(body?.instanceId);
	const afterBodyParse = Date.now();

	await requireInstanceReadAccess({ userOid: user?.id, instanceId });
	const afterAccessCheck = Date.now();

	await setActiveInstanceForSession(cookies, instanceId);
	if (shouldLogInstanceSwitchTiming) {
		console.info('[instance-switch] /api/instances/active', {
			userOid: user?.id,
			instanceId,
			parseBodyMs: afterBodyParse - startedAt,
			accessCheckMs: afterAccessCheck - afterBodyParse,
			setActiveInstanceMs: Date.now() - afterAccessCheck,
			totalMs: Date.now() - startedAt
		});
	}
	return json({ ok: true, activeInstanceId: instanceId });
};
