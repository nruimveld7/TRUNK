import { beforeEach, describe, expect, it, vi } from 'vitest';

const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('$lib/server/db', () => ({
	GetPool: async () => ({
		request: () => ({
			input() {
				return this;
			},
			query
		})
	})
}));
import {
	listBrowsableInstances,
	requireInstanceReadAccess,
	requireInstanceRole,
	resolveViewerSelection
} from './instance-access';

import { POST as saveDefault } from '../../routes/api/instances/default/+server';

describe('public TRUNK read access is distinct from membership', () => {
	beforeEach(() => query.mockReset());

	it('lets a signed-in user set an active public portal as their default without checking membership', async () => {
		query.mockResolvedValueOnce({ recordset: [{ InstanceId: 7 }] });
		query.mockResolvedValueOnce({ rowsAffected: [1] });

		const response = await saveDefault({
			locals: { user: { id: 'nonmember' } },
			request: new Request('https://example.test/api/instances/default', {
				method: 'POST',
				body: JSON.stringify({ instanceId: 7 })
			})
		} as Parameters<typeof saveDefault>[0]);

		expect(await response.json()).toEqual({ ok: true, defaultInstanceId: 7 });
		expect(query).toHaveBeenCalledTimes(2);
		expect(query).toHaveBeenNthCalledWith(2, expect.stringContaining('WHERE UserOid = @userOid'));
	});

	it('rejects an anonymous default request without accessing the database', async () => {
		await expect(saveDefault({ locals: {} } as Parameters<typeof saveDefault>[0])).rejects.toMatchObject({
			status: 401
		});
		expect(query).not.toHaveBeenCalled();
	});

	it('allows an anonymous reader to view an active TRUNK', async () => {
		query.mockResolvedValueOnce({ recordset: [{ InstanceId: 7 }] });
		await expect(requireInstanceReadAccess({ instanceId: 7 })).resolves.toBeUndefined();
	});

	it('does not expose missing or inactive TRUNKs to anonymous readers', async () => {
		query.mockResolvedValueOnce({ recordset: [] });
		await expect(requireInstanceReadAccess({ instanceId: 7 })).rejects.toMatchObject({ status: 404 });
	});

	it('lists public TRUNKs with no member permissions', async () => {
		query.mockResolvedValueOnce({ recordset: [{ InstanceId: 7, Name: 'Public TRUNK' }] });
		const instances = await listBrowsableInstances({ defaultInstanceId: null });
		expect(instances).toMatchObject([
			{ InstanceId: 7, RoleName: 'Guest' }
		]);
	});

	it('retains an inaccessible private selection for the access mask', async () => {
		query.mockResolvedValueOnce({ recordset: [{ InstanceId: 7 }] });
		expect(await resolveViewerSelection({ instanceId: 7, memberships: [{ InstanceId: 8 }] })).toEqual({
			activeInstanceId: 7,
			guestAccessUnavailable: true
		});
	});

	it('falls back to an available TRUNK for a deleted selection', async () => {
		query.mockResolvedValueOnce({ recordset: [] });
		expect(await resolveViewerSelection({ instanceId: 7, memberships: [{ InstanceId: 8 }] })).toEqual({
			activeInstanceId: 8,
			guestAccessUnavailable: false
		});
	});

	it('still rejects a signed-in nonmember attempting a member interaction', async () => {
		query.mockResolvedValueOnce({ recordset: [{ IsBootstrapManager: false }] });
		query.mockResolvedValueOnce({ recordset: [] });
		await expect(
			requireInstanceRole({ userOid: 'user-oid', instanceId: 7, minimumRole: 'Member' })
		).rejects.toMatchObject({ status: 403 });
	});
});
