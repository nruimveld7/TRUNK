import { VIEW_INSTANCE_COOKIE } from '$lib/server/auth-cookies';
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { GetPool } from '$lib/server/db';
import { getActiveInstanceId, setActiveInstanceForSession } from '$lib/server/auth';
import { listBrowsableInstances, resolveViewerSelection } from '$lib/server/instance-access';

const shouldLogInstanceSwitchTiming = false;

export const GET: RequestHandler = async ({ locals, cookies, url }) => {
	const startedAt = Date.now();
	const user = locals.user;

	const explicitId = url?.searchParams.get('instanceId');
	const explicitSelection = explicitId != null;
	const activeInstanceId = explicitSelection ? null : await getActiveInstanceId(cookies);
	const afterActiveInstance = Date.now();
	const pool = await GetPool();
	const defaultResult = await pool
		.request()
		.input('userOid', user?.id ?? null)
		.query(`SELECT TOP (1) DefaultInstanceId FROM dbo.Users WHERE UserOid = @userOid;`);
	const afterDefaultInstance = Date.now();
	const defaultInstanceId = (defaultResult.recordset?.[0]?.DefaultInstanceId as number | null) ?? null;

	const memberships = await listBrowsableInstances({
		userOid: user?.id ?? null,
		defaultInstanceId
	});
	const afterMemberships = Date.now();
	const selected = explicitId
		? memberships.find((membership) => membership.InstanceId === Number(explicitId))
		: undefined;
	const { activeInstanceId: resolvedActiveInstanceId, guestAccessUnavailable } = explicitSelection
		? {
			activeInstanceId: selected?.InstanceId ?? null,
			guestAccessUnavailable: Boolean(explicitId) && !selected
		}
		: await resolveViewerSelection({ instanceId: activeInstanceId, memberships });
	if (
		!explicitSelection && resolvedActiveInstanceId !== null &&
		(resolvedActiveInstanceId !== activeInstanceId ||
			cookies.get(VIEW_INSTANCE_COOKIE) !== String(resolvedActiveInstanceId))
	) {
		await setActiveInstanceForSession(cookies, resolvedActiveInstanceId);
	}
	if (shouldLogInstanceSwitchTiming) {
		console.info('[instance-switch] /api/instances/memberships', {
			userOid: user?.id ?? null,
			activeInstanceLookupMs: afterActiveInstance - startedAt,
			defaultInstanceMs: afterDefaultInstance - afterActiveInstance,
			membershipsMs: afterMemberships - afterDefaultInstance,
			totalMs: afterMemberships - startedAt,
			activeInstanceId: resolvedActiveInstanceId,
			membershipCount: memberships.length
		});
	}

	return json(
		{
			memberships,
			guestAccessUnavailable,
			defaultInstanceId,
			activeInstanceId: resolvedActiveInstanceId,
			currentUserOid: user?.id ?? null,
			currentUserName: user?.name ?? null,
			currentUserEmail: user?.email ?? null
		},
		{ headers: { 'cache-control': 'private, no-store' } }
	);
};
