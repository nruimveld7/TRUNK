import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { PUT as saveOrder } from '../../routes/api/portal/order/+server';
import { GET as readPersonalLinkAudit } from '../../routes/api/portal/personal-applications/audit/+server';
import { GetPool } from './db';
import { readCatalog } from './portal';
import { readShortcuts, savePersonalLink, setCatalogPin } from './portal-shortcuts';

describe.skipIf(process.env.TRUNK_TEST_DB !== '1')('portal application order', () => {
	const maintainer = randomUUID();
	const member = randomUUID();
	let scope: number;
	let otherScope: number;

	afterAll(async () => {
		if (!scope) return;
		const pool = await GetPool();
		await pool
			.request()
			.input('scope', scope)
			.input('otherScope', otherScope)
			.input('maintainer', maintainer)
			.input('member', member).query(`
				DELETE dbo.InstanceUsers WHERE InstanceId IN (@scope,@otherScope);
				DELETE dbo.Instances WHERE InstanceId IN (@scope,@otherScope);
				DELETE dbo.Users WHERE UserOid IN (@maintainer,@member);
			`);
		await pool.close();
	});

	function order(userId: string, list: string, previous: number[], next: number[]) {
		const url = new URL(`http://localhost/TRUNK/api/portal/order?instanceId=${scope}`);
		return saveOrder({
			url,
			locals: { user: { id: userId } },
			request: new Request(url, {
				method: 'PUT',
				body: JSON.stringify({ list, previous, order: next })
			})
		} as Parameters<typeof saveOrder>[0]);
	}

	it('persists application orders and limits the private link audit to aggregate usage', async () => {
		const pool = await GetPool();
		const fixture = await pool.request().input('maintainer', maintainer).input('member', member)
			.query(`
				INSERT dbo.Users(UserOid) VALUES(@maintainer),(@member);
				DECLARE @theme nvarchar(max)='{"dark":{"placeholder":"#000000"},"light":{"placeholder":"#ffffff"}}';
				INSERT dbo.Instances(Name,PlaceholderThemeJson,IsPublic) VALUES(CONCAT('Catalog order ',@maintainer),@theme,1);
				DECLARE @scope int=SCOPE_IDENTITY();
				INSERT dbo.Instances(Name,PlaceholderThemeJson,IsPublic) VALUES(CONCAT('Other catalog ',@maintainer),@theme,1);
				DECLARE @otherScope int=SCOPE_IDENTITY();
				INSERT dbo.InstanceUsers(InstanceId,UserOid,RoleId)
				SELECT @scope,@maintainer,RoleId FROM dbo.Roles WHERE RoleName='Maintainer'
				UNION ALL SELECT @scope,@member,RoleId FROM dbo.Roles WHERE RoleName='Member';
				DECLARE @category int=(SELECT MIN(CategoryId) FROM dbo.PortalCategories WHERE InstanceId=@scope);
				DECLARE @otherCategory int=(SELECT MIN(CategoryId) FROM dbo.PortalCategories WHERE InstanceId=@otherScope);
				INSERT dbo.PortalApplications(InstanceId,CategoryId,Name,Description,DestinationUrl)
				SELECT @scope,@category,Name,'',CONCAT('https://example.test/',@maintainer,'/',Name)
				FROM (VALUES('D'),('C'),('B'),('A')) AS cards(Name) ORDER BY Name DESC;
				INSERT dbo.PortalApplications(InstanceId,CategoryId,Name,Description,DestinationUrl)
				VALUES(@otherScope,@otherCategory,'Remote','',CONCAT('https://example.test/',@maintainer,'/remote'));
				SELECT @scope AS scope,@otherScope AS otherScope,CONVERT(int,SCOPE_IDENTITY()) AS remoteId;
			`);
		({ scope, otherScope } = fixture.recordset[0]);
		const { remoteId } = fixture.recordset[0];
		const display = async () => (await readCatalog(scope)).applications.reverse();
		const initial = await display();
		expect(initial.map((app) => app.name)).toEqual(['A', 'B', 'C', 'D']);
		const [a, b, c, d] = initial.map(({ id }) => id);
		await expect(order(member, 'catalog', [a, c], [c, a])).rejects.toMatchObject({ status: 403 });
		await expect(order(maintainer, 'catalog', [a, c], [c, a])).resolves.toMatchObject({
			status: 200
		});
		expect((await display()).map(({ id }) => id)).toEqual([c, b, a, d]);
		expect((await display()).find(({ id }) => id === a)?.version).toBe(initial[0].version);
		await expect(order(maintainer, 'catalog', [a, c], [c, a])).rejects.toMatchObject({
			status: 409
		});
		expect((await readCatalog(otherScope)).applications.map(({ id }) => id)).toEqual([remoteId]);

		await setCatalogPin(member, scope, a, true);
		await setCatalogPin(member, otherScope, remoteId, true, undefined, a);
		const pins = async (user = member) =>
			(await readShortcuts(user)).pinnedApplications.map(({ id }) => id);
		expect(await pins()).toEqual([remoteId, a]);
		await order(member, 'pinned', [remoteId, a], [a, remoteId]);
		await setCatalogPin(member, otherScope, remoteId, true, undefined, a);
		expect(await pins()).toEqual([a, remoteId]);
		expect(await pins(maintainer)).toEqual([]);
		await setCatalogPin(member, otherScope, remoteId, false);
		expect(await pins()).toEqual([a]);

		const personal = async () => (await readShortcuts(member)).personalApplications.reverse();
		for (const name of ['First', 'Second']) {
			await savePersonalLink(
				member,
				{
					name,
					url: `https://example.test/${member}/${name}`,
					color: '#394454',
					fileType: null
				},
				null
			);
		}
		const before = await personal();
		await order(
			member,
			'personal',
			before.map(({ id }) => id),
			[...before].reverse().map(({ id }) => id)
		);
		expect(await personal()).toEqual([...before].reverse());
		expect(await pins()).toEqual([a]);
		expect((await readShortcuts(maintainer)).personalApplications).toEqual([]);

		const audit = (userId: string | null, instanceId = scope) =>
			readPersonalLinkAudit({
				url: new URL(`http://localhost/audit?instanceId=${instanceId}`),
				locals: userId ? { user: { id: userId } } : {}
			} as Parameters<typeof readPersonalLinkAudit>[0]);

		const first = `https://example.test/${member}/First`;
		const second = `https://example.test/${member}/Second`;
		const lowerCase = `https://example.test/${member}/first`;
		for (const url of [first, lowerCase]) {
			await savePersonalLink(maintainer, { name: 'Audit Link', url, color: '#394454', fileType: null }, null);
		}

		await expect(audit(null)).rejects.toMatchObject({ status: 401 });
		await expect(audit(member)).rejects.toMatchObject({ status: 403 });
		await expect(audit(maintainer, otherScope)).rejects.toMatchObject({ status: 403 });
		const response = await audit(maintainer);
		expect(response.headers.get('cache-control')).toBe('private, no-store');
		const rows = (await response.json()) as { url: string; userCount: number }[];
		expect(rows.filter(({ url }) => url.includes(member) || url.includes(maintainer))).toEqual([
			{ url: first, userCount: 2 },
			{ url: second, userCount: 1 },
			{ url: lowerCase, userCount: 1 }
		]);
	}, 20000);
});
