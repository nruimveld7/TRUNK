import sql from 'mssql';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let pool: sql.ConnectionPool;
let transaction: sql.Transaction;
let instanceId: number;
let publicInstanceId: number;
let manager: string;
let member: string;
let outsider: string;
let bootstrap: string;
vi.mock('./db', () => ({ GetPool: async () => transaction }));
vi.mock('./auth', () => ({
	getActiveInstanceId: async () => instanceId,
	setActiveInstanceForSession: vi.fn()
}));
import {
	listBrowsableInstances,
	requireInstanceReadAccess,
	resolveViewerSelection
} from './instance-access';
import { GET, POST } from '../../routes/api/instances/customization/+server';
import { GET as getCatalog } from '../../routes/api/portal/+server';
import { GET as getImage } from '../../routes/api/portal/applications/[id]/image/+server';
import { POST as selectInstance } from '../../routes/api/instances/active/+server';
import { subscribeToInstanceChanges, type InstanceChangeEvent } from './change-events';

function event(userOid?: string, body?: unknown): Parameters<typeof POST>[0] {
	return {
		locals: { user: userOid ? { id: userOid, name: 'Test' } : undefined },
		cookies: {},
		params: { id: '1' },
		url: new URL(`http://localhost/TRUNK/api/instances/customization?instanceId=${instanceId}`),
		request: new Request(
			'http://localhost/TRUNK/',
			body === undefined
				? {}
				: {
						method: 'POST',
						headers: { 'content-type': 'application/json' },
						body: JSON.stringify(body)
					}
		)
	} as unknown as Parameters<typeof POST>[0];
}
async function customization() {
	return (await GET(event(manager))).json();
}
async function save(body: Record<string, unknown>, userOid = manager) {
	return POST(event(userOid, { instanceId, ...body }));
}

// Real SQL exercises bit defaults, millisecond version comparisons and authorization.
// Every fixture and mutation is rolled back, including membership removal.
describe.skipIf(process.env.TRUNK_TEST_DB !== '1')('TRUNK privacy and customization', () => {
	beforeEach(async () => {
		pool = await new sql.ConnectionPool({
			server: process.env.MSSQL_HOST!,
			port: Number(process.env.MSSQL_PORT ?? 1433),
			user: process.env.MSSQL_USER,
			password: process.env.MSSQL_PASSWORD,
			database: process.env.MSSQL_DATABASE,
			options: { encrypt: false, trustServerCertificate: true }
		}).connect();
		transaction = new sql.Transaction(pool);
		await transaction.begin();
		[manager, member, outsider, bootstrap] = Array.from({ length: 4 }, () => randomUUID());
		const result = await transaction
			.request()
			.input('suffix', randomUUID())
			.input('manager', manager)
			.input('member', member)
			.input('outsider', outsider)
			.input('bootstrap', bootstrap).query(`
				INSERT dbo.Users (UserOid) VALUES (@manager), (@member), (@outsider), (@bootstrap);
				INSERT dbo.BootstrapManagers (UserOid) VALUES (@bootstrap);
				INSERT dbo.Instances (Name, PlaceholderThemeJson) VALUES ('private-' + @suffix, '{"dark":{"placeholder":"#000000"},"light":{"placeholder":"#ffffff"}}');
				DECLARE @private int = SCOPE_IDENTITY();
				INSERT dbo.Instances (Name, PlaceholderThemeJson, IsPublic) VALUES ('public-' + @suffix, '{"dark":{"placeholder":"#000000"},"light":{"placeholder":"#ffffff"}}', 1);
				DECLARE @public int = SCOPE_IDENTITY();
				INSERT dbo.InstanceUsers (InstanceId, UserOid, RoleId)
				SELECT @private, @manager, RoleId FROM dbo.Roles WHERE RoleName = 'Manager';
				INSERT dbo.InstanceUsers (InstanceId, UserOid, RoleId)
				SELECT @private, @member, RoleId FROM dbo.Roles WHERE RoleName = 'Member';
				SELECT @private AS PrivateId, @public AS PublicId;
			`);
		instanceId = result.recordset[0].PrivateId;
		publicInstanceId = result.recordset[0].PublicId;
	});
	afterEach(async () => {
		await transaction?.rollback();
		await pool?.close();
	});

	it('defaults new TRUNKs to Private and hides them from anonymous and signed-in guests', async () => {
		expect((await customization()).options).toEqual({ isPublic: false });
		for (const userOid of [undefined, outsider]) {
			const instances = await listBrowsableInstances({ userOid, defaultInstanceId: null });
			expect(instances.some((instance) => instance.InstanceId === instanceId)).toBe(false);
			expect(instances.find((instance) => instance.InstanceId === publicInstanceId)?.RoleName).toBe('Guest');
			await expect(requireInstanceReadAccess({ instanceId, userOid })).rejects.toMatchObject({
				status: 404
			});
			await expect(
				requireInstanceReadAccess({ instanceId: publicInstanceId, userOid })
			).resolves.toBeUndefined();
		}
	});

	it('allows managers to assign unique endpoints and rejects duplicates', async () => {
		const initial = await customization();
		expect(initial.endpoint).toMatch(/^portal-[a-f0-9-]{36}$/);
		const endpoint = `operations-${randomUUID()}`;
		const body = {
			instanceName: initial.instanceName,
			placeholderTheme: initial.placeholderTheme,
			expectedVersionAt: initial.versionAt,
			endpoint: endpoint.toUpperCase()
		};
		await expect(save({ ...body, endpoint: '../operations' })).rejects.toMatchObject({ status: 400 });
		await expect(save(body, member)).rejects.toMatchObject({ status: 403 });
		expect(await (await save(body)).json()).toMatchObject({ endpoint });

		const duplicate = await transaction.request().input('id', publicInstanceId)
			.query('SELECT Endpoint FROM dbo.Instances WHERE InstanceId = @id;');
		await expect(save({
			...body,
			expectedVersionAt: (await customization()).versionAt,
			endpoint: duplicate.recordset[0].Endpoint
		})).rejects.toMatchObject({ status: 409 });
	});

	it('retains Private access for members, managers, and existing bootstrap administrators', async () => {
		for (const userOid of [member, manager, bootstrap]) {
			await expect(requireInstanceReadAccess({ instanceId, userOid })).resolves.toBeUndefined();
			const instances = await listBrowsableInstances({ userOid, defaultInstanceId: null });
			expect(instances.some((instance) => instance.InstanceId === instanceId && !instance.IsPublic)).toBe(true);
		}
	});

	it('denies portal catalog, images and direct selection for guests of a Private TRUNK', async () => {
		for (const userOid of [undefined, outsider]) {
			for (const handler of [getCatalog, getImage]) {
				await expect(handler(event(userOid) as never)).rejects.toMatchObject({ status: 404 });
			}
			await expect(selectInstance(event(userOid, { instanceId }) as never)).rejects.toMatchObject({
				status: 404
			});
		}
	});

	it('masks a previously selected Private TRUNK without switching or exposing it in the selector', async () => {
		const memberships = await listBrowsableInstances({ defaultInstanceId: null });
		expect(await resolveViewerSelection({ instanceId, memberships })).toEqual({
			activeInstanceId: instanceId,
			guestAccessUnavailable: true
		});
		expect(await resolveViewerSelection({ instanceId, memberships: [] })).toEqual({
			activeInstanceId: instanceId,
			guestAccessUnavailable: true
		});
		expect(await resolveViewerSelection({ instanceId: publicInstanceId, memberships })).toEqual({
			activeInstanceId: publicInstanceId,
			guestAccessUnavailable: false
		});
	});

	it('saves Access atomically with name/theme, advances the version, publishes, and preserves omitted options', async () => {
		const initial = await customization();
		const events: InstanceChangeEvent[] = [];
		const unsubscribe = subscribeToInstanceChanges({ instanceId, send: (event) => events.push(event) });
		try {
			const response = await save({
				instanceName: initial.instanceName,
				placeholderTheme: initial.placeholderTheme,
				expectedVersionAt: initial.versionAt,
				options: { isPublic: true }
			});
			const saved = await response.json();
			expect(saved.options).toEqual({ isPublic: true });
			expect(saved.versionAt).not.toBe(initial.versionAt);
			expect(events).toHaveLength(1);
			await expect(requireInstanceReadAccess({ instanceId })).resolves.toBeUndefined();
			const next = await save({
				instanceName: initial.instanceName,
				placeholderTheme: initial.placeholderTheme,
				expectedVersionAt: saved.versionAt
			});
			expect((await next.json()).options).toEqual({ isPublic: true });
			const current = await customization();
			await save({
				instanceName: current.instanceName,
				placeholderTheme: current.placeholderTheme,
				expectedVersionAt: current.versionAt,
				options: { isPublic: false }
			});
			await expect(requireInstanceReadAccess({ instanceId })).rejects.toMatchObject({ status: 404 });
		} finally {
			unsubscribe();
		}
	});

	it('rejects stale saves rather than overwriting another manager’s Access, name, or theme', async () => {
		const initial = await customization();
		const body = {
			instanceName: initial.instanceName,
			placeholderTheme: initial.placeholderTheme,
			expectedVersionAt: initial.versionAt,
			options: { isPublic: true }
		};
		expect((await save(body)).status).toBe(200);
		const stale = await save({ ...body, options: { isPublic: false } });
		expect(stale.status).toBe(409);
		expect((await stale.json()).code).toBe('CHART_CONCURRENT_MODIFICATION');
		expect((await customization()).options.isPublic).toBe(true);
	});

	it('requires manager access and validates boolean options and the expected version', async () => {
		await expect(GET(event())).rejects.toMatchObject({ status: 401 });
		await expect(GET(event(member))).rejects.toMatchObject({ status: 403 });
		const initial = await customization();
		const body = {
			instanceName: initial.instanceName,
			placeholderTheme: initial.placeholderTheme,
			expectedVersionAt: initial.versionAt
		};
		await expect(save(body, member)).rejects.toMatchObject({ status: 403 });
		for (const options of [null, {}, [], { isPublic: 'false' }, { isPublic: 1 }]) {
			await expect(save({ ...body, options })).rejects.toMatchObject({ status: 400 });
		}
		await expect(save({ ...body, expectedVersionAt: null })).rejects.toMatchObject({ status: 400 });
	});

	it('removes Private content access when an assigned member is removed', async () => {
		await transaction
			.request()
			.input('instanceId', instanceId)
			.input('member', member)
			.query('DELETE dbo.InstanceUsers WHERE InstanceId = @instanceId AND UserOid = @member;');
		await expect(requireInstanceReadAccess({ instanceId, userOid: member })).rejects.toMatchObject({
			status: 404
		});
		const memberships = await listBrowsableInstances({ userOid: member, defaultInstanceId: null });
		expect(memberships.some((instance) => instance.InstanceId === instanceId)).toBe(false);
		expect((await resolveViewerSelection({ instanceId, memberships })).guestAccessUnavailable).toBe(
			true
		);
	});
});
