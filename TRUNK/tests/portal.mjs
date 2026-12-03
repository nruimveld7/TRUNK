import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
const base = 'https://trunk:444/TRUNK',
	origin = 'https://trunk:444';
const userIds = Array.from({ length: 4 }, () => randomUUID()),
	sessions = userIds.map(() => randomUUID());
const label = 'Portal test ' + randomUUID();
const fixtureBackground = `http://127.0.0.1:5173/${randomUUID()}/trunk-bg.png`;
let instanceIds = [];
let browser, lastPage;
let checks = 0;
function sql(input) {
	return execFileSync('bash', ['../scripts/SqlRun.sh', 'dev', 'trunk'], {
		input: 'SET NOCOUNT ON;\n' + input,
		encoding: 'utf8'
	});
}
function pass(label) {
	checks++;
	console.log('PASS ' + label);
}
const customSvg =
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-width="2" d="M3 12 10 19 21 4"/></svg>';
const png = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
	'base64'
);
try {
	const theme = JSON.stringify({
		dark: { placeholder: '#883449' },
		light: { placeholder: '#883449' }
	});
	const seeded = sql(
		`DECLARE @ids TABLE(id int);INSERT dbo.Instances(Name,PlaceholderThemeJson,IsPublic) OUTPUT INSERTED.InstanceId INTO @ids VALUES(N'${label}',N'${theme}',1),(N'${label} other',N'${theme}',1);SELECT 'FIXTURE_ID='+CAST(id AS varchar(20)) FROM @ids;`
	);
	instanceIds = [...seeded.matchAll(/FIXTURE_ID=(\d+)/g)].map((m) => Number(m[1]));
	assert.equal(instanceIds.length, 2);
	const [id, otherId] = instanceIds;
	for (let i = 0; i < 4; i++)
		sql(
			`INSERT dbo.Users(UserOid,DisplayName) VALUES('${userIds[i]}','Portal test ${i}');INSERT dbo.InstanceUsers(InstanceId,UserOid,RoleId) SELECT ${i === 3 ? otherId : id},'${userIds[i]}',RoleId FROM dbo.Roles WHERE RoleName='${['Manager', 'Maintainer', 'Member', 'Manager'][i]}';INSERT dbo.UserSessions(SessionId,UserOid,AccessToken,ExpiresAt,ActiveInstanceId) VALUES('${sessions[i]}','${userIds[i]}','fixture',DATEADD(day,1,SYSUTCDATETIME()),${i === 3 ? otherId : id});`
		);
	browser = await chromium.launch({ executablePath: process.env.TRUNK_CHROMIUM_EXECUTABLE });
	const contexts = [];
	for (let i = 0; i < 5; i++) {
		const c = await browser.newContext({ ignoreHTTPSErrors: true });
		if (i < 4)
			await c.addCookies([
				{
					name: 'trunk_dev_session',
					value: sessions[i],
					domain: 'trunk',
					path: '/TRUNK',
					httpOnly: true,
					sameSite: 'Lax'
				}
			]);
		contexts.push(c);
	}
	const [manager, maint, member, other, guest] = contexts;
	const path = (suffix = '', scope = id) =>
		`/api/portal${suffix}${suffix.includes('?') ? '&' : '?'}instanceId=${scope}`;
	const get = (ctx, suffix = '', scope = id) => ctx.request.get(base + path(suffix, scope));
	const write = (ctx, suffix, body, method = 'POST', scope = id) =>
		ctx.request.fetch(base + path(suffix, scope), { method, data: body, headers: { origin } });
	const catalog = async (ctx = manager, scope = id) => {
		const r = await get(ctx, '', scope);
		assert.equal(r.status(), 200, await r.text());
		return r.json();
	};
	const shortcuts = async (ctx) => {
		const r = await ctx.request.get(base + '/api/portal/shortcuts');
		assert.equal(r.status(), 200, await r.text());
		return r.json();
	};
	const pinIds = async (ctx) => (await shortcuts(ctx)).pinnedApplications.map((a) => a.id);
	let data = await catalog();
	assert.equal(data.categories.length, 6);
	assert.equal(data.applications.length, 0);
	pass('new instances get reference categories and empty independent catalogs');
	const [defaultCategory] = data.categories;
	const browserCategory = data.categories.find(
		(category) => category.id !== defaultCategory.id && category.name !== 'Assets'
	);
	const unusedCategory = data.categories.find(
		(category) => category.id !== defaultCategory.id && category.id !== browserCategory.id
	);
	const card = {
		name: 'SPRUCE',
		description: 'Shift scheduling and crew rotation',
		url: 'https://example.com/spruce',
		categoryId: defaultCategory.id,
		color: '#773248',
		bgMode: 'color',
		statusApi: false,
		statusPath: 'http://127.0.0.1:5173/trunk-status.json',
		backgroundPath: fixtureBackground
	};
	for (const ctx of [guest, member, other]) {
		const r = await write(ctx, '/applications', card);
		assert.ok([401, 403].includes(r.status()));
	}
	pass('guest, Member and cross-instance Manager cannot edit catalog');
	let response = await write(maint, '/applications', card);
	assert.equal(response.status(), 201, await response.text());
	let app = await response.json();
	assert.match(app.version, /^0x[0-9A-F]{16}$/); // rowversion must be printable and URL-safe

	data = await catalog(guest);
	assert.equal(data.applications[0].name, 'SPRUCE');
	assert.equal((await catalog(guest, otherId)).applications.length, 0);
	pass('Maintainer adds cards; guests read links; instances remain isolated');

	const personalPath = '/personal-applications';
	const personalLink = {
		name: 'Personal tools',
		url: 'https://example.com/tools',
		color: '#234567'
	};
	assert.equal((await write(guest, personalPath, personalLink)).status(), 403);
	assert.equal((await get(guest, '/shortcuts')).status(), 403);
	assert.equal(
		(await write(member, personalPath, { ...personalLink, url: 'javascript:alert(1)' })).status(),
		400
	);
	response = await write(member, personalPath, { ...personalLink, bgMode: 'api', statusApi: true });
	assert.equal(response.status(), 201, await response.text());
	const personal = await response.json();
	assert.deepEqual((await shortcuts(member)).personalApplications, [
		{ ...personalLink, ...personal }
	]);
	for (const ctx of [manager, maint, other])
		assert.deepEqual((await shortcuts(ctx)).personalApplications, []);
	const personalItem = `${personalPath}/${personal.id}`;
	const personalDelete = `${personalItem}?version=${personal.version}`;
	assert.equal(
		(
			await write(manager, personalItem, { ...personalLink, version: personal.version }, 'PATCH')
		).status(),
		409
	);
	assert.equal((await write(manager, personalDelete, undefined, 'DELETE')).status(), 409);
	assert.equal((await write(member, personalDelete, undefined, 'DELETE')).status(), 200);
	pass('personal link endpoints require sign-in and enforce ownership and safe fields');

	const memberPage = await member.newPage();
	lastPage = memberPage;
	await memberPage.goto(`${base}/?TRUNKID=${id}`);
	const myApps = memberPage.getByRole('region', { name: 'My Applications', exact: true });
	const memberCatalog = memberPage.getByRole('region', {
		name: 'Application Catalog',
		exact: true
	});
	const spruceLink = memberCatalog.getByRole('link', {
		name: 'Open SPRUCE (New Tab)',
		exact: true
	});
	await spruceLink.hover();
	const spruceBox = await spruceLink.boundingBox();
	assert.ok(spruceBox);
	const linkX = spruceBox.x + spruceBox.width / 2;
	const linkY = spruceBox.y + spruceBox.height / 2;
	await spruceLink.evaluate((link) => {
		link.addEventListener('dragstart', () => (link.dataset.dragStarted = 'true'), { once: true });
	});
	await member.route(card.url, (route) => route.fulfill({ body: 'SPRUCE' }));
	const openedSpruce = memberPage.waitForEvent('popup', { timeout: 5000 });
	await memberPage.mouse.move(linkX, linkY);
	await memberPage.mouse.down();
	await memberPage.mouse.move(linkX + 9, linkY);
	await memberPage.mouse.move(linkX + 10, linkY);
	await memberPage.mouse.up();
	const sprucePopup = await openedSpruce;
	assert.equal(await spruceLink.getAttribute('data-drag-started'), 'true');
	assert.equal(sprucePopup.url(), card.url);
	await sprucePopup.close();
	await member.unroute(card.url);
	pass('a brief in-place card drag opens the link in a new tab');
	assert.equal(
		await memberCatalog.getByRole('button', { name: 'Edit SPRUCE', exact: true }).count(),
		0
	);
	assert.equal(
		await memberCatalog.getByRole('button', { name: 'Add Application', exact: true }).count(),
		0
	);
	assert.ok((await myApps.boundingBox()).y < (await memberCatalog.boundingBox()).y);
	const addPersonalApplication = myApps.getByRole('button', {
		name: 'Add Application',
		exact: true
	});
	await addPersonalApplication.click();
	const addLink = memberPage.getByRole('dialog', { name: 'Add Link', exact: true });
	await addLink.waitFor();
	assert.equal(await addLink.getByRole('textbox').count(), 2);
	assert.equal(await addLink.locator('input').count(), 2);
	await addLink.getByLabel('Name', { exact: true }).fill('<b>My tools</b>');
	await addLink.getByLabel('URL', { exact: true }).fill(personalLink.url);
	const background = addLink.getByRole('button', { name: 'Background Color', exact: true });
	await background.click();
	await addLink.getByLabel('Hex', { exact: true }).fill(personalLink.color);
	await memberPage.mouse.click(3, 3);
	await addLink.getByLabel('Hex', { exact: true }).waitFor({ state: 'hidden' });
	assert.ok(await addLink.isVisible());
	await addLink.getByRole('button', { name: 'Save Link', exact: true }).click();
	const myLink = myApps.getByRole('link', { name: 'Open <b>My tools</b> (New Tab)', exact: true });
	await myLink.waitFor();
	assert.equal(await myApps.locator('b').count(), 0);
	assert.equal((await shortcuts(member)).personalApplications[0].color, personalLink.color);
	await addPersonalApplication.click();
	await addLink.getByLabel('Name', { exact: true }).fill('Newer personal link');
	await addLink.getByLabel('URL', { exact: true }).fill('https://example.com/newer-personal');
	await addLink.getByRole('button', { name: 'Save Link', exact: true }).click();
	const newerLink = myApps.getByRole('link', {
		name: 'Open Newer personal link (New Tab)',
		exact: true
	});
	await newerLink.waitFor();
	assert.ok(
		await addPersonalApplication.evaluate((tile) => tile === tile.parentElement.firstElementChild)
	);
	assert.ok(
		await myApps
			.locator('.cards > :nth-child(2)')
			.getByRole('link', { name: 'Open Newer personal link (New Tab)' })
			.isVisible()
	);
	const newerPersonal = (await shortcuts(member)).personalApplications.find(
		(link) => link.name === 'Newer personal link'
	);
	assert.equal(
		(
			await write(
				member,
				`${personalPath}/${newerPersonal.id}?version=${newerPersonal.version}`,
				undefined,
				'DELETE'
			)
		).status(),
		200
	);
	await memberPage.reload();
	await myLink.waitFor();
	await memberCatalog.getByRole('searchbox').fill('no-match');
	await memberCatalog.getByRole('button', { name: 'Filters', exact: true }).click();
	const memberFilters = memberPage.getByRole('complementary', { name: 'Filters' });
	await memberFilters.getByRole('heading', { name: 'Categories', exact: true }).waitFor();
	assert.equal(
		await memberFilters.getByRole('button', { name: 'Manage Categories', exact: true }).count(),
		0
	);
	await memberFilters.getByRole('button', { name: defaultCategory.name, exact: true }).click();
	assert.ok(await myLink.isVisible());
	await myApps.getByRole('button', { name: 'Edit <b>My tools</b>', exact: true }).click();
	const editLink = memberPage.getByRole('dialog', { name: 'Edit Link', exact: true });
	await editLink.getByLabel('Name', { exact: true }).fill('Renamed link');
	await editLink.getByRole('button', { name: 'Save Link', exact: true }).click();
	const renamedLink = myApps.getByRole('link', {
		name: 'Open Renamed link (New Tab)',
		exact: true
	});
	await renamedLink.waitFor();
	assert.ok(await memberFilters.isVisible());
	await memberFilters.getByRole('button', { name: 'Close Filters' }).click();
	assert.equal(await renamedLink.getAttribute('href'), personalLink.url);
	await myApps.getByRole('button', { name: 'Remove Renamed link', exact: true }).click();
	await memberPage
		.getByRole('alertdialog')
		.getByRole('button', { name: 'Remove', exact: true })
		.click();
	await renamedLink.waitFor({ state: 'hidden' });
	assert.deepEqual((await shortcuts(member)).personalApplications, []);
	await addPersonalApplication.click();
	await addLink.getByLabel('Name', { exact: true }).fill('Another name for SPRUCE');
	const linkUrl = addLink.getByLabel('URL', { exact: true });
	const cancelLink = addLink.getByRole('button', { name: 'Cancel', exact: true });
	const saveLink = addLink.getByRole('button', { name: 'Save Link', exact: true });
	const pinLink = addLink.getByRole('button', { name: 'Pin Link', exact: true });
	const conflict = addLink.getByRole('status').filter({
		hasText: /^Link is already included in an available catalog!$/
	});
	await linkUrl.fill('https://EXAMPLE.com:443/spruce');
	const buttonWidth = (await saveLink.boundingBox()).width;
	assert.equal((await cancelLink.boundingBox()).width, buttonWidth);
	await saveLink.click();
	await conflict.waitFor();
	assert.equal(await addLink.getByRole('alert').count(), 0);
	const messageBox = await conflict.boundingBox();
	const dialogBox = await addLink.boundingBox();
	const pinBox = await pinLink.boundingBox();
	assert.equal(await conflict.evaluate((message) => getComputedStyle(message).textAlign), 'center');
	assert.ok(
		Math.abs(messageBox.x + messageBox.width / 2 - (dialogBox.x + dialogBox.width / 2)) < 1
	);
	assert.ok(messageBox.y + messageBox.height <= pinBox.y);
	assert.equal(pinBox.width, buttonWidth);
	assert.equal((await cancelLink.boundingBox()).width, buttonWidth);
	await linkUrl.fill('https://example.com/another-link');
	await conflict.waitFor({ state: 'hidden' });
	await saveLink.waitFor();
	await linkUrl.fill('https://EXAMPLE.com:443/spruce');
	await saveLink.click();
	await pinLink.click();
	const pins = memberPage.getByRole('region', { name: 'Pinned Applications', exact: true });
	const pinnedSpruce = pins.getByRole('link', { name: 'Open SPRUCE (New Tab)', exact: true });
	const pinnedElement = await pinnedSpruce.elementHandle();
	assert.deepEqual((await shortcuts(member)).personalApplications, []);
	await memberPage.getByRole('button', { name: 'Open Web Portal Setup', exact: true }).click();
	await memberPage.getByRole('button', { name: label + ' other', exact: true }).click();
	await memberPage.getByRole('button', { name: 'View', exact: true }).click();
	await pins.getByText(label, { exact: true }).waitFor();
	assert.ok(await pinnedElement.evaluate((element) => element.isConnected));
	assert.equal(
		await memberCatalog.getByRole('link', { name: 'Open SPRUCE (New Tab)', exact: true }).count(),
		0
	);
	sql(`UPDATE dbo.Instances SET IsPublic=0 WHERE InstanceId=${otherId};`);
	const otherEndpoint = sql(
		`SELECT 'ENDPOINT='+Endpoint FROM dbo.Instances WHERE InstanceId=${otherId};`
	).match(/ENDPOINT=([a-z0-9-]+)/)[1];
	await memberPage.goto(`${base}/portals/${otherEndpoint}`);
	await memberPage
		.getByRole('heading', { name: 'Web Portal unavailable', exact: true })
		.waitFor();
	await pins.getByRole('button', { name: 'Unpin SPRUCE', exact: true }).click({ trial: true });
	sql(`UPDATE dbo.Instances SET IsPublic=1 WHERE InstanceId=${otherId};`);
	await memberPage.close();
	lastPage = undefined;
	pass(
		'Member can manage personal links, pin catalog matches directly and keep pins across portals'
	);

	response = await write(member, '/pins', { id: app.id, pinned: true }, 'PUT');
	assert.equal(response.status(), 200, await response.text());
	assert.deepEqual(await pinIds(member), [app.id]);
	assert.deepEqual(await pinIds(manager), []);
	response = await write(guest, '/pins', { id: app.id, pinned: true }, 'PUT');
	assert.equal(response.status(), 403);
	pass('pins persist per user; guest pin writes denied');

	const sharedUrl = 'https://example.com/PortalTool?view=Latest#Top';
	const sharedLink = { ...personalLink, url: sharedUrl };
	for (const ctx of [member, manager]) {
		response = await write(ctx, personalPath, sharedLink);
		assert.equal(response.status(), 201, await response.text());
	}
	sql(`UPDATE dbo.Instances SET IsPublic=0 WHERE InstanceId=${otherId};`);
	const otherCategory = (await catalog(other, otherId)).categories[0].id;
	response = await write(
		other,
		'/applications',
		{
			...card,
			name: 'Private source',
			url: sharedUrl,
			categoryId: otherCategory
		},
		'POST',
		otherId
	);
	assert.equal(response.status(), 201, await response.text());
	const alternate = await response.json();
	assert.equal(
		(await write(member, '/pins', { id: alternate.id, pinned: true }, 'PUT', otherId)).status(),
		404
	);
	assert.ok((await shortcuts(member)).personalApplications.some((link) => link.url === sharedUrl));
	response = await write(member, personalPath, sharedLink);
	assert.equal(response.status(), 409);
	assert.equal((await response.json()).matches, undefined);

	response = await write(maint, '/applications', { ...card, name: 'Main source', url: sharedUrl });
	assert.equal(response.status(), 201, await response.text());
	const primary = await response.json();
	assert.match(
		sql(`SELECT 'PROMOTED='+CAST(COUNT(*) AS varchar(10)) FROM dbo.PortalSavedLinks
		WHERE PreferredApplicationId=${primary.id} AND UserOid IN ('${userIds[0]}','${userIds[2]}');`),
		/PROMOTED=2/
	);
	assert.deepEqual(await pinIds(member), [app.id, primary.id]);
	assert.deepEqual(await pinIds(manager), [primary.id]);
	assert.deepEqual((await shortcuts(member)).personalApplications, []);
	response = await write(member, personalPath, sharedLink);
	assert.equal(response.status(), 409);
	assert.deepEqual(
		(await response.json()).matches.map((match) => [match.id, match.pinned]),
		[[primary.id, true]]
	);
	sql(`UPDATE dbo.Instances SET IsPublic=1 WHERE InstanceId=${otherId};`);
	response = await write(member, personalPath, sharedLink, 'POST', otherId);
	assert.deepEqual(
		(await response.json()).matches.map((match) => match.id),
		[alternate.id, primary.id]
	);
	assert.deepEqual(await pinIds(member), [app.id, primary.id]);
	response = await write(
		maint,
		`/applications/${primary.id}?version=${primary.version}`,
		undefined,
		'DELETE'
	);
	assert.equal(response.status(), 200, await response.text());
	assert.deepEqual(await pinIds(member), [app.id, alternate.id]);
	sql(`UPDATE dbo.Instances SET IsPublic=0 WHERE InstanceId=${otherId};`);
	sql(`INSERT dbo.InstanceUsers(InstanceId,UserOid,RoleId)
		SELECT ${otherId},'${userIds[2]}',RoleId FROM dbo.Roles WHERE RoleName='Member';`);
	assert.deepEqual(await pinIds(member), [app.id, alternate.id]);
	sql(`DELETE dbo.InstanceUsers WHERE InstanceId=${otherId} AND UserOid='${userIds[2]}';`);
	response = await write(
		other,
		`/applications/${alternate.id}`,
		{
			...card,
			name: 'Hidden rename',
			url: sharedUrl,
			categoryId: otherCategory,
			version: alternate.version
		},
		'PATCH',
		otherId
	);
	assert.equal(response.status(), 200, await response.text());
	let resolved = await shortcuts(member);
	assert.deepEqual(
		resolved.pinnedApplications.map((link) => link.id),
		[app.id]
	);
	const fallback = resolved.personalApplications[0];
	assert.deepEqual(
		{ name: fallback.name, url: fallback.url, color: fallback.color },
		{
			name: 'Private source',
			url: sharedUrl,
			color: '#394454'
		}
	);
	response = await write(
		member,
		`${personalPath}/${fallback.id}`,
		{ ...fallback, color: '#456789' },
		'PATCH'
	);
	assert.equal(response.status(), 200, await response.text());
	assert.equal((await shortcuts(member)).personalApplications[0].color, '#456789');
	sql(`UPDATE dbo.Instances SET IsPublic=1 WHERE InstanceId=${otherId};`);
	resolved = await shortcuts(member);
	assert.deepEqual(resolved.personalApplications, []);
	assert.deepEqual(
		resolved.pinnedApplications.map((link) => link.id),
		[app.id, alternate.id]
	);
	assert.equal(resolved.pinnedApplications.at(-1).name, 'Hidden rename');
	response = await write(member, '/pins', { id: alternate.id, pinned: false }, 'PUT', otherId);
	assert.equal(response.status(), 200, await response.text());
	pass(
		'catalog changes promote matching links, switch accessible sources and restore fallback links after access changes'
	);

	response = await write(
		maint,
		`/applications/${app.id}`,
		{ ...card, name: 'SPRUCE updated', version: app.version },
		'PATCH'
	);
	assert.equal(response.status(), 200, await response.text());
	assert.match((await response.json()).version, /^0x[0-9A-F]{16}$/);
	const previous = app.version;
	app = { ...app, ...(await response.json()) };
	response = await write(maint, `/applications/${app.id}`, { ...card, version: previous }, 'PATCH');
	assert.equal(response.status(), 409);
	pass('card editing persists and stale edits are rejected');
	response = await write(maint, '/categories', { name: 'Custom category', icon: 'factory' });
	assert.equal(response.status(), 201);
	const category = await response.json();
	response = await write(
		maint,
		`/categories/${category.id}`,
		{ name: 'Renamed category', icon: 'chart' },
		'PATCH'
	);
	assert.equal(response.status(), 200);
	response = await write(maint, `/categories/${card.categoryId}`, undefined, 'DELETE');
	assert.equal(response.status(), 409);
	response = await write(maint, `/categories/${category.id}`, undefined, 'DELETE');
	assert.equal(response.status(), 200);
	pass('category creation, editing and safe removal work');
	for (const ctx of [guest, member, other]) {
		const denied = await write(ctx, '/icons', { name: label + ' API icon', svg: customSvg });
		assert.ok([401, 403].includes(denied.status()));
	}
	response = await write(maint, '/icons', { name: label + ' API icon', svg: customSvg });
	assert.equal(response.status(), 201, await response.text());
	const sharedIcon = await response.json();
	response = await write(maint, '/icons', { name: label + ' API icon', svg: customSvg });
	assert.equal(response.status(), 409);
	response = await write(maint, '/icons', {
		name: label + ' unsafe',
		svg: customSvg.replace('<path', '<script>alert(1)</script><path')
	});
	assert.equal(response.status(), 400);
	for (const scope of [id, otherId])
		assert.ok((await catalog(guest, scope)).icons.some((icon) => icon.id === sharedIcon.id));
	response = await guest.request.get(base + `/api/portal/icons/${sharedIcon.id}`);
	assert.equal(response.status(), 200);
	assert.match(response.headers()['content-type'], /image\/svg\+xml/);
	assert.match(response.headers()['content-security-policy'], /sandbox/);
	assert.match(await response.text(), /stroke="currentColor"/);
	response = await write(maint, '/categories', { name: 'Shared artwork', icon: sharedIcon.id });
	assert.equal(response.status(), 201);
	const sharedCategory = await response.json();
	response = await write(maint, `/categories/${sharedCategory.id}`, undefined, 'DELETE');
	assert.equal(response.status(), 200);
	response = await write(
		other,
		'/categories',
		{ name: 'Shared in other portal', icon: sharedIcon.id },
		'POST',
		otherId
	);
	assert.equal(response.status(), 201, await response.text());
	response = await write(maint, '/categories', { name: 'Missing artwork', icon: 'does-not-exist' });
	assert.equal(response.status(), 400);
	pass(
		'named SVG Icons persist globally, enforce permissions, reject unsafe content and assign to categories'
	);

	response = await write(
		maint,
		`/applications/${app.id}`,
		{ ...card, bgMode: 'image', version: app.version },
		'PATCH'
	);
	assert.equal(response.status(), 200);
	app = { ...app, ...(await response.json()) };
	response = await maint.request.put(
		base + path(`/applications/${app.id}/image?version=${app.version}`),
		{ data: png, headers: { origin, 'content-type': 'image/png' } }
	);
	assert.equal(
		response.status(),
		200,
		`Upload ${JSON.stringify(app)} instance ${id}: ${await response.text()}`
	);
	app = { ...app, ...(await response.json()) };
	response = await get(guest, `/applications/${app.id}/image`);
	assert.equal(response.status(), 200);
	assert.equal(response.headers()['content-type'], 'image/png');
	assert.deepEqual(await response.body(), png);
	assert.equal((await get(guest, `/applications/${app.id}/image`, otherId)).status(), 404);
	response = await maint.request.put(
		base + path(`/applications/${app.id}/image?version=${app.version}`),
		{ data: '<svg>unsafe</svg>', headers: { origin, 'content-type': 'image/png' } }
	);
	assert.equal(response.status(), 400);
	pass('raster uploads persist, serve guests and enforce scope and file validation');

	const customization = await (
		await manager.request.get(base + `/api/instances/customization?instanceId=${id}`)
	).json();
	response = await manager.request.post(base + '/api/instances/customization', {
		data: {
			instanceId: id,
			expectedVersionAt: customization.versionAt,
			instanceName: label,
			placeholderTheme: {
				dark: { cardBackground: '#123456' },
				light: { cardBackground: '#abcdef' }
			}
		},
		headers: { origin }
	});
	assert.equal(response.status(), 200, await response.text());
	assert.equal((await response.json()).placeholderTheme.dark.cardBackground, '#123456');
	response = await maint.request.post(base + '/api/instances/customization', {
		data: {
			instanceId: id,
			expectedVersionAt: customization.versionAt,
			instanceName: label,
			placeholderTheme: {
				dark: { cardBackground: '#ffffff' },
				light: { cardBackground: '#ffffff' }
			}
		},
		headers: { origin }
	});
	assert.equal(response.status(), 403);
	pass(
		'portal image fallback colors persist through Manager theme settings and reject Maintainer changes'
	);
	const page = await maint.newPage(),
		errors = [];
	lastPage = page;
	page.setDefaultTimeout(12000);
	page.on('pageerror', (e) => errors.push(e.message));
	await page.goto(`${base}/?TRUNKID=${id}`);
	await page.getByRole('link', { name: 'Open SPRUCE (New Tab)', exact: true }).waitFor();
	assert.equal(await page.getByRole('button', { name: 'Edit Catalog', exact: true }).count(), 0);
	await page.getByRole('button', { name: 'Edit SPRUCE', exact: true }).waitFor();
	const catalogRegion = page.getByRole('region', { name: 'Application Catalog', exact: true });
	const addCatalogApplication = catalogRegion.getByRole('button', {
		name: 'Add Application',
		exact: true
	});
	assert.ok(
		await addCatalogApplication.evaluate((tile) => tile === tile.parentElement.firstElementChild)
	);
	await addCatalogApplication.click();

	const cardEditor = page.getByRole('dialog', { name: 'Add Application Card', exact: true });
	await page.setViewportSize({ width: 390, height: 300 });
	const editorRail = cardEditor.locator('.appScrollRail');
	await editorRail.click();
	const editorViewport = cardEditor.locator('.verticalScrollViewport');
	assert.ok(await editorViewport.evaluate((element) => element.scrollTop > 0));
	await page.setViewportSize({ width: 1280, height: 900 });
	await editorRail.waitFor({ state: 'hidden' });
	const nameBox = await page.getByLabel('Name', { exact: true }).boundingBox(),
		categoryBox = await page.getByRole('button', { name: 'Category', exact: true }).boundingBox();
	assert.ok(nameBox && categoryBox && categoryBox.y > nameBox.y + nameBox.height);
	assert.ok(Math.abs(nameBox.width - categoryBox.width) < 2);
	const closeCenter = await page
		.getByRole('button', { name: 'Close Card Editor', exact: true })
		.evaluate((button) => {
			const b = button.getBoundingClientRect(),
				i = button.querySelector('svg').getBoundingClientRect();
			return {
				x: Math.abs(b.x + b.width / 2 - (i.x + i.width / 2)),
				y: Math.abs(b.y + b.height / 2 - (i.y + i.height / 2))
			};
		});
	assert.ok(closeCenter.x < 1 && closeCenter.y < 1);
	for (const label of ['Category', 'Background Source', 'Color']) {
		const trigger = cardEditor.getByRole('button', { name: label, exact: true });
		const popover =
			label === 'Color'
				? cardEditor.getByRole('dialog', { name: 'Color Picker', exact: true })
				: cardEditor.getByRole('listbox', { name: label, exact: true });
		await trigger.click();
		await popover.waitFor();
		await page.mouse.click(3, 3);
		await popover.waitFor({ state: 'hidden' });
		assert.ok(await cardEditor.isVisible());
	}
	await page.mouse.click(3, 3);
	await cardEditor.waitFor({ state: 'hidden' });
	await addCatalogApplication.click();
	await page.getByLabel('Name', { exact: true }).fill('Browser card');
	await page.getByLabel('Description', { exact: true }).fill('Added in editor');
	await page.getByLabel('Destination URL', { exact: true }).fill('https://example.com/browser');
	await cardEditor.getByRole('button', { name: 'Category', exact: true }).click();
	await page.getByRole('option', { name: browserCategory.name, exact: true }).click();
	await page.getByRole('button', { name: 'Save Card', exact: true }).click();
	const newestCatalogCard = catalogRegion.locator('.cards > :nth-child(2)').getByRole('link', {
		name: 'Open Browser card (New Tab)',
		exact: true
	});
	await newestCatalogCard.waitFor();
	await page.getByRole('button', { name: 'Pin Browser card', exact: true }).click();
	await page.reload();
	const pinnedCard = page
		.getByRole('region', { name: 'Pinned Applications', exact: true })
		.getByRole('link', { name: 'Open Browser card (New Tab)', exact: true });
	const catalogCard = catalogRegion.getByRole('link', {
		name: 'Open Browser card (New Tab)',
		exact: true
	});
	const search = catalogRegion.getByRole('searchbox', { name: 'Search Applications' });
	await pinnedCard.waitFor();
	await catalogCard.waitFor();
	assert.ok(
		await addCatalogApplication.evaluate((tile) => tile === tile.parentElement.firstElementChild)
	);
	assert.ok(await newestCatalogCard.isVisible());
	await search.fill('no-match');
	await catalogCard.waitFor({ state: 'hidden' });
	assert.ok(await pinnedCard.isVisible());
	await search.fill('');
	await catalogCard.waitFor();
	const filterButton = catalogRegion.getByRole('button', { name: 'Filters', exact: true });
	const filterBox = await filterButton.boundingBox();
	const searchBox = await search.locator('..').boundingBox();
	assert.ok(filterBox && searchBox && filterBox.x + filterBox.width < searchBox.x);
	assert.equal(filterBox.height, searchBox.height);
	assert.equal(await catalogRegion.getByRole('button', { name: defaultCategory.name }).count(), 0);
	await page.setViewportSize({ width: 680, height: 900 });
	const canvas = page.getByRole('main', { name: 'Web Portal Workspace' });
	const grid = catalogRegion.locator('.cards');
	const closedCanvasBox = await canvas.boundingBox();
	assert.equal(
		await grid.evaluate((node) => getComputedStyle(node).gridTemplateColumns.split(' ').length),
		2
	);
	const filters = page.getByRole('complementary', { name: 'Filters' });
	const defaultFilter = filters.getByRole('button', { name: defaultCategory.name, exact: true });
	const browserFilter = filters.getByRole('button', { name: browserCategory.name, exact: true });
	await Promise.all([
		page.waitForFunction(() =>
			Array.from(document.querySelectorAll('[aria-label="Application Catalog"] .tile')).some(
				(card) =>
					card
						.getAnimations()
						.some(
							(animation) =>
								animation.effect instanceof KeyframeEffect &&
								animation.effect.getKeyframes().some((keyframe) => keyframe.width === '100%')
						)
			)
		),
		filterButton.click()
	]);
	await page.waitForFunction(
		() => document.querySelector('.catalog-filter-drawer').getBoundingClientRect().width >= 270
	);
	const drawerBox = await filters.boundingBox();
	const openCanvasBox = await canvas.boundingBox();
	assert.ok(Math.abs(drawerBox.x - closedCanvasBox.x) < 1);
	assert.ok(Math.abs(openCanvasBox.x - drawerBox.x - drawerBox.width) < 1);
	assert.equal(
		await grid.evaluate((node) => getComputedStyle(node).gridTemplateColumns.split(' ').length),
		1
	);
	await search.fill('Browser card');
	assert.ok(await catalogCard.isVisible());
	assert.ok(await filters.isVisible());
	await page.setViewportSize({ width: 390, height: 820 });
	assert.ok(await canvas.evaluate((node) => node.scrollWidth <= node.clientWidth));
	await search.fill('');
	assert.equal(await filters.getByRole('button', { name: 'All', exact: true }).count(), 0);
	assert.equal(
		await filters.getByRole('button', { name: unusedCategory.name, exact: true }).count(),
		0
	);
	await defaultFilter.click();
	assert.equal(await defaultFilter.getAttribute('aria-pressed'), 'true');
	await page.keyboard.press('Escape');
	await catalogCard.waitFor({ state: 'hidden' });
	assert.ok(await pinnedCard.isVisible());
	await filterButton.click();
	await browserFilter.click();
	assert.equal(await defaultFilter.getAttribute('aria-pressed'), 'true');
	assert.equal(await browserFilter.getAttribute('aria-pressed'), 'true');
	await filters.getByRole('button', { name: 'Close Filters' }).click();
	await catalogCard.waitFor();
	assert.ok(await catalogRegion.getByRole('link', { name: 'Open SPRUCE (New Tab)' }).isVisible());
	await filterButton.click();
	await defaultFilter.click();
	await browserFilter.click();
	await filters.getByRole('button', { name: 'Close Filters' }).click();
	await catalogCard.waitFor();
	assert.ok(await catalogRegion.getByRole('link', { name: 'Open SPRUCE (New Tab)' }).isVisible());
	assert.equal(await page.locator('.status').count(), 0);
	await page.waitForFunction(
		() => document.querySelector('.catalog-filter-drawer').getBoundingClientRect().width === 0
	);
	for (const width of [1440, 680, 390]) {
		await page.setViewportSize({ width, height: 440 });
		const grid = await catalogRegion.locator('.cards').evaluate((grid) => {
			const style = getComputedStyle(grid);
			const gap = parseFloat(style.columnGap);
			const width = grid.clientWidth;
			const tracks = style.gridTemplateColumns.split(' ').map(parseFloat);
			return { gap, width, tracks };
		});
		const count = Math.max(1, Math.floor((grid.width + grid.gap) / (280 + grid.gap)));
		assert.equal(grid.tracks.length, count);
		const columnWidth = (grid.width - (count - 1) * grid.gap) / count;
		assert.ok(grid.tracks.every((track) => Math.abs(track - columnWidth) < 1));
	}
	const scrollbar = page.locator('main.workspace + .appScrollRail');
	await scrollbar.waitFor();
	await canvas.focus();
	await page.keyboard.press('End');
	await page.waitForFunction(() => {
		const workspace = document.querySelector('main.workspace');
		return (
			workspace.scrollTop > 0 &&
			Math.abs(workspace.scrollHeight - workspace.clientHeight - workspace.scrollTop) < 2
		);
	});
	const railBox = await scrollbar.boundingBox();
	const thumbBox = await scrollbar.locator('.appScrollThumb').boundingBox();
	assert.ok(railBox && thumbBox && thumbBox.height < railBox.height);
	await page.mouse.move(thumbBox.x + thumbBox.width / 2, thumbBox.y + thumbBox.height / 2);
	await page.mouse.down();
	await page.mouse.move(railBox.x - 12, railBox.y + 2);
	await page.mouse.up();
	assert.equal(await canvas.evaluate((element) => element.scrollTop), 0);
	await canvas.blur();
	await page.setViewportSize({ width: 390, height: 844 });
	assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
	mkdirSync('test-results', { recursive: true });
	await page.screenshot({ path: 'test-results/portal-mobile.png', fullPage: true });
	await page.setViewportSize({ width: 1440, height: 1000 });
	await page.screenshot({ path: 'test-results/portal-desktop.png', fullPage: true });
	assert.deepEqual(errors, []);
	pass(
		'browser add, pin persistence, search, filters, responsive card columns and canvas scrolling work'
	);

	await page.getByRole('button', { name: 'Switch To Dark Theme Mode', exact: true }).click();
	await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
	await page.screenshot({ path: 'test-results/portal-dark.png', fullPage: true });
	const editBrowserCard = catalogRegion.getByRole('button', {
		name: 'Edit Browser card',
		exact: true
	});
	await editBrowserCard.click();
	const editDialog = page.getByRole('dialog', { name: 'Edit Application Card', exact: true });
	const colorButton = editDialog.getByRole('button', { name: 'Color', exact: true });
	const initialColor = await colorButton.locator('.hexLabel').innerText();
	await colorButton.click();
	const colorPicker = editDialog.getByRole('dialog', { name: 'Color Picker', exact: true });
	const palette = await colorPicker.locator('.svArea').boundingBox();
	assert.ok(palette);
	await page.mouse.move(palette.x + palette.width * 0.25, palette.y + palette.height * 0.25);
	await page.mouse.down();
	await page.mouse.move(palette.x + palette.width * 0.75, palette.y + palette.height * 0.25);
	await page.mouse.up();
	const pickedColor = await colorPicker.getByLabel('Hex', { exact: true }).inputValue();
	assert.notEqual(pickedColor.toUpperCase(), initialColor);
	assert.equal(await colorButton.locator('.hexLabel').innerText(), pickedColor.toUpperCase());
	await colorButton.click();
	await editDialog.getByRole('button', { name: 'Save Card', exact: true }).click();
	await editDialog.waitFor({ state: 'hidden' });
	const solidCard = (await catalog(maint)).applications.find((a) => a.name === 'Browser card');
	assert.equal(solidCard.bgMode, 'color');
	assert.equal(solidCard.color, pickedColor);
	await page.waitForFunction((color) => {
		const tile = document.querySelector('.tile:has([aria-label="Open Browser card (New Tab)"])');
		const expected = document.createElement('div');
		expected.style.backgroundColor = color;
		return tile?.style.backgroundColor === expected.style.backgroundColor;
	}, pickedColor);
	pass('dragging the solid color picker updates the swatch and saves the selected color');

	await editBrowserCard.click();
	assert.equal(await colorButton.locator('.hexLabel').innerText(), pickedColor.toUpperCase());
	await page.getByLabel('Description', { exact: true }).fill('Edited in browser');
	await page.getByRole('button', { name: 'Category', exact: true }).click();
	const categoryMenu = page.getByRole('listbox', { name: 'Category', exact: true });
	await categoryMenu.waitFor();
	await page.waitForFunction(() =>
		document.getElementById('portal-category-picker-menu')?.matches(':popover-open')
	);
	await categoryMenu.getByRole('option', { name: 'Assets', exact: true }).click();

	await page.getByRole('switch', { name: 'Status API', exact: true }).click();
	await page.getByLabel('Status Endpoint URL', { exact: true }).waitFor();
	const refreshInterval = editDialog.getByRole('slider', { name: 'Refresh interval' });
	assert.equal(await refreshInterval.count(), 0);
	await page.getByRole('switch', { name: 'Background API', exact: true }).click();
	const backgroundEndpoint = page.getByLabel('Background Endpoint URL', { exact: true });
	await backgroundEndpoint.waitFor();
	const statusSuffix = editDialog.locator('#portal-status-suffix');
	assert.equal(await statusSuffix.textContent(), '/trunk-status.json');
	assert.deepEqual(await editDialog.locator('#portal-status-formats code').allTextContents(), [
		'/trunk-status.php',
		'/trunk-status.json'
	]);
	const backgroundFormats = editDialog.locator('#portal-background-formats');
	assert.deepEqual(await backgroundFormats.locator('code').allTextContents(), [
		'/trunk-bg.html',
		'/trunk-bg.php',
		'/trunk-bg.png'
	]);
	const statusFont = await statusSuffix.evaluate((node) => getComputedStyle(node).font);
	assert.deepEqual(
		await backgroundFormats
			.locator('code')
			.evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).font)),
		[statusFont, statusFont, statusFont]
	);
	const statusEndpoint = page.getByLabel('Status Endpoint URL', { exact: true });
	for (const [endpoint, names] of [
		[backgroundEndpoint, backgroundFormats],
		[statusEndpoint, editDialog.locator('#portal-status-formats')]
	]) {
		const bounds = await endpoint.boundingBox();
		const filenames = await names.boundingBox();
		assert.ok(filenames.x >= bounds.x + bounds.width);
		assert.ok(Math.abs(filenames.y + filenames.height / 2 - (bounds.y + bounds.height / 2)) < 1);
	}
	const labelGap = (input) =>
		input.evaluate((el) => el.getBoundingClientRect().top - el.labels[0].getBoundingClientRect().bottom);
	assert.equal(
		await labelGap(backgroundEndpoint),
		await labelGap(statusEndpoint)
	);
	assert.equal(await editDialog.getByText(/Existing PNG fallback uses 15 minutes/).count(), 0);
	const marker = editDialog.locator('.refresh-field .marker');
	const sliderThumb = marker.locator('.thumb');
	const settle = () =>
		marker.evaluate((el) => Promise.all(el.getAnimations().map((motion) => motion.finished)));
	const center = async () => {
		const bounds = await sliderThumb.boundingBox();
		return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
	};
	assert.equal(await refreshInterval.getAttribute('aria-valuetext'), '1 minute');
	await refreshInterval.press('Home');
	assert.equal(await refreshInterval.getAttribute('aria-valuetext'), '1 second');
	await settle();
	const firstStop = await editDialog.getByText('1s', { exact: true }).boundingBox();
	assert.ok(firstStop.y > (await center()).y);
	await refreshInterval.press('ArrowRight');
	assert.equal(await refreshInterval.getAttribute('aria-valuetext'), '2 seconds');
	await refreshInterval.press('End');
	assert.equal(await refreshInterval.getAttribute('aria-valuetext'), '15 minutes');
	await settle();
	const lastStop = await editDialog.getByText('15m', { exact: true }).boundingBox();
	assert.ok(firstStop && lastStop && lastStop.x > firstStop.x);
	await refreshInterval.press('Home');
	await refreshInterval.scrollIntoViewIfNeeded();
	await settle();
	const start = await center();
	const track = await editDialog.locator('.refresh-field .track').boundingBox();
	const step = track.width / Number(await refreshInterval.getAttribute('max'));
	await page.mouse.move(start.x, start.y);
	await page.mouse.down();
	for (const [offset, duration] of [
		[0.75, '1 second'],
		[1.3, '2 seconds'],
		[1.7, '2 seconds'],
		[1.4, '2 seconds']
	]) {
		const x = start.x + step * offset;
		await page.mouse.move(x, start.y);
		assert.ok(Math.abs((await center()).x - x) < 2);
		assert.equal(await refreshInterval.getAttribute('aria-valuetext'), duration);
	}
	await page.mouse.up();
	await settle();
	assert.ok(Math.abs((await center()).x - (start.x + step)) < 2);
	assert.equal(
		await page.getByRole('button', { name: 'Background Source', exact: true }).count(),
		0
	);
	assert.equal(
		await page
			.getByRole('switch', { name: 'Status API', exact: true })
			.getAttribute('aria-checked'),
		'true'
	);
	await page.getByRole('button', { name: 'Integration Instructions', exact: true }).click();
	const helpDialog = page.getByRole('dialog', { name: 'Application Integrations', exact: true });
	await helpDialog.waitFor();
	assert.ok((await helpDialog.textContent()).includes('/trunk-status.json'));
	assert.ok((await helpDialog.textContent()).includes('/trunk-status.php'));
	assert.ok((await helpDialog.textContent()).includes('/trunk-bg.png'));
	assert.ok((await helpDialog.textContent()).includes('/trunk-bg.html'));
	assert.ok((await helpDialog.textContent()).includes('/trunk-bg.php'));
	assert.ok((await helpDialog.textContent()).includes('Existing PNG fallback uses 15 minutes'));
	await page.keyboard.press('Escape');
	await helpDialog.waitFor({ state: 'hidden' });
	await editDialog.waitFor();
	await page.getByRole('switch', { name: 'Background API', exact: true }).click();
	assert.equal(await refreshInterval.count(), 0);
	await page.getByRole('switch', { name: 'Status API', exact: true }).click();
	await page.getByRole('button', { name: 'Background Source', exact: true }).click();
	const backgroundMenu = page.getByRole('listbox', { name: 'Background Source', exact: true });
	assert.equal(await backgroundMenu.getByRole('option').count(), 2);
	await backgroundMenu.getByRole('option', { name: 'Upload Image', exact: true }).click();
	assert.equal(await page.getByRole('button', { name: 'Color', exact: true }).count(), 0);
	const [cancelledChooser] = await Promise.all([
		page.waitForEvent('filechooser'),
		page.getByRole('button', { name: 'Choose File', exact: true }).click()
	]);
	await cancelledChooser.setFiles([]);
	await page.getByLabel('Image File', { exact: true }).dispatchEvent('cancel', { bubbles: true });
	await editDialog.waitFor();
	assert.equal(await page.getByLabel('Name', { exact: true }).inputValue(), 'Browser card');
	const [imageChooser] = await Promise.all([
		page.waitForEvent('filechooser'),
		page.getByRole('button', { name: 'Choose File', exact: true }).click()
	]);
	await imageChooser.setFiles({ name: 'card.png', mimeType: 'image/png', buffer: png });

	await page.screenshot({ path: 'test-results/portal-editor.png', fullPage: true });
	await page.getByRole('button', { name: 'Save Card', exact: true }).click();
	await page.getByRole('dialog').waitFor({ state: 'hidden' });
	assert.equal(
		(await catalog(maint)).applications.find((a) => a.name === 'Browser card').description,
		'Edited in browser'
	);

	const browserCard = (await catalog(maint)).applications.find((a) => a.name === 'Browser card');
	assert.equal(browserCard.bgMode, 'image');
	assert.equal(browserCard.hasImage, true);
	assert.deepEqual(await (await get(guest, `/applications/${browserCard.id}/image`)).body(), png);
	const fallbackColor = await page
		.locator('.tile')
		.filter({ has: page.getByRole('link', { name: 'Open SPRUCE (New Tab)', exact: true }) })
		.first()
		.evaluate((el) => getComputedStyle(el).backgroundColor);
	assert.equal(fallbackColor, 'rgb(18, 52, 86)');
	pass(
		'editor layout, shared switches, foreground instructions, styled image uploads, file cancel and backdrop dismissal work'
	);
	await filterButton.click();
	const manageCategories = filters.getByRole('region', { name: 'Categories', exact: true });
	await manageCategories.getByRole('button', { name: 'Manage Categories', exact: true }).click();
	const categoryDialog = page.getByRole('dialog', { name: 'Manage Categories', exact: true });
	await categoryDialog.waitFor();
	await page.getByRole('button', { name: 'Add Custom SVG', exact: true }).click();
	await page.getByLabel('Custom Icon Name', { exact: true }).fill(label + ' browser icon');
	await page.getByLabel('SVG File', { exact: true }).setInputFiles({
		name: 'custom.svg',
		mimeType: 'image/svg+xml',
		buffer: Buffer.from(customSvg)
	});
	await page.getByRole('button', { name: 'Add Icon To Registry', exact: true }).click();
	await page
		.getByRole('button', { name: 'SVG Icon', exact: true })
		.filter({ hasText: label + ' browser icon' })
		.waitFor();
	assert.ok(
		(await catalog(other, otherId)).icons.some((icon) => icon.name === label + ' browser icon')
	);

	await page.getByLabel('Category Name', { exact: true }).fill('Browser category');

	await page.setViewportSize({ width: 390, height: 380 });
	await page.getByRole('button', { name: 'SVG Icon', exact: true }).click();

	const iconMenu = page.getByRole('listbox', { name: 'SVG Icon', exact: true });
	await iconMenu
		.getByRole('option', { name: label + ' browser icon', exact: true })
		.locator('.registry-icon')
		.waitFor();
	assert.equal(await iconMenu.getByRole('option').count(), (await catalog()).icons.length);

	await iconMenu.locator('.pickerScrollRail').waitFor();
	const thumb = await iconMenu.locator('.pickerScrollThumb').boundingBox();
	assert.ok(thumb);
	await page.mouse.move(thumb.x + thumb.width / 2, thumb.y + thumb.height / 2);
	await page.mouse.down();
	await page.mouse.move(thumb.x + thumb.width / 2, thumb.y + thumb.height / 2 + 100);
	await page.mouse.up();
	assert.ok((await iconMenu.locator('.pickerMenuScroll').evaluate((el) => el.scrollTop)) > 0);
	await page.screenshot({ path: 'test-results/portal-picker-mobile.png', fullPage: true });
	await page
		.getByRole('listbox', { name: 'SVG Icon', exact: true })
		.getByRole('option', { name: 'People', exact: true })
		.click();
	await page.setViewportSize({ width: 1440, height: 1000 });
	await page.getByRole('button', { name: 'Save Category', exact: true }).click();
	await page.getByRole('button', { name: 'Edit Category Browser category', exact: true }).click();
	await page.getByLabel('Category Name', { exact: true }).fill('Browser renamed');
	await page.getByRole('button', { name: 'Save Category', exact: true }).click();
	await page.getByRole('button', { name: 'Remove Category Browser renamed', exact: true }).click();
	await page
		.getByRole('button', { name: 'Remove Category Browser renamed', exact: true })
		.waitFor({ state: 'hidden' });
	await categoryDialog.getByRole('button', { name: 'Done', exact: true }).click();
	await filters.getByRole('button', { name: 'Close Filters', exact: true }).click();
	await editBrowserCard.click();
	await page.getByRole('button', { name: 'Remove Card', exact: true }).click();
	await page.getByRole('alertdialog').getByRole('button', { name: 'Remove', exact: true }).click();
	await page
		.getByRole('region', { name: 'Application Catalog', exact: true })
		.getByRole('link', { name: 'Open Browser card (New Tab)', exact: true })
		.waitFor({ state: 'hidden' });
	assert.deepEqual(errors, []);
	pass('browser edit, category management, confirmed removal and dark theme work');
	// Cache fixtures verify display without reaching an external application.
	response = await write(
		maint,
		`/applications/${app.id}`,
		{ ...card, statusApi: true, bgMode: 'api', version: app.version },
		'PATCH'
	);
	assert.equal(response.status(), 200);
	app = { ...app, ...(await response.json()) };
	assert.match(
		sql(`
			DECLARE @deadline datetime2=DATEADD(second,5,SYSUTCDATETIME());
			WHILE (
				NOT EXISTS(SELECT 1 FROM dbo.PortalResources WHERE ApplicationId=${app.id} AND Kind='status' AND CheckedAt IS NOT NULL)
				OR NOT EXISTS(
					SELECT 1 FROM dbo.PortalApplications a JOIN dbo.PortalBackgrounds b ON b.PublisherKey=a.BackgroundPublisherKey
					WHERE a.ApplicationId=${app.id} AND b.LastStartedAt IS NOT NULL AND b.LeaseUntil IS NULL)
			)
				AND SYSUTCDATETIME()<@deadline WAITFOR DELAY '00:00:00.100';
			SELECT 'CHECKED='+CAST(COUNT(*) AS varchar(10))
			FROM dbo.PortalApplications a JOIN dbo.PortalBackgrounds b ON b.PublisherKey=a.BackgroundPublisherKey
			JOIN dbo.PortalResources r ON r.ApplicationId=a.ApplicationId AND r.Kind='status' AND r.CheckedAt IS NOT NULL
			WHERE a.ApplicationId=${app.id} AND b.LastStartedAt IS NOT NULL AND b.LeaseUntil IS NULL;
		`),
		/CHECKED=1/
	);
	const status = Buffer.from(
		JSON.stringify({
			status: 'degraded',
			message: 'Planned test',
			updatedAt: '2026-11-02T12:00:00Z'
		})
	).toString('hex');
	sql(
		`UPDATE dbo.PortalResources SET NextFetchAt=DATEADD(hour,1,SYSUTCDATETIME()),
		 Data=0x${status},ContentType='application/json' WHERE ApplicationId=${app.id} AND Kind='status';
		 UPDATE b SET LastStartedAt=DATEADD(hour,1,SYSUTCDATETIME()),PngCheckedAt=SYSUTCDATETIME(),
		  Data=0x${png.toString('hex')},ContentType='image/png',
		  ContentHash=CONVERT(char(64),HASHBYTES('SHA2_256',0x${png.toString('hex')}),2)
		 FROM dbo.PortalBackgrounds b JOIN dbo.PortalApplications a ON a.BackgroundPublisherKey=b.PublisherKey
		 WHERE a.ApplicationId=${app.id};`
	);
	assert.equal(
		(await catalog(guest)).applications.find((a) => a.id === app.id).status.status,
		'degraded'
	);
	assert.deepEqual(await (await get(guest, `/applications/${app.id}/image`)).body(), png);
	const secondPortal = await catalog(other, otherId);
	const invalidInterval = await write(other, '/applications', {
		...card, categoryId: secondPortal.categories[0].id, backgroundRefreshSeconds: 3
	}, 'POST', otherId);
	assert.equal(invalidInterval.status(), 400);
	const sharedBackground = await write(other, '/applications', {
		...card, categoryId: secondPortal.categories[0].id, bgMode: 'api', backgroundRefreshSeconds: 1,
		backgroundPath: card.backgroundPath.replace('.png', '.html')
	}, 'POST', otherId);
	assert.equal(sharedBackground.status(), 201, await sharedBackground.text());
	const sharedCard = await sharedBackground.json();
	const shared = (await catalog(guest, otherId)).applications.find(({ id }) => id === sharedCard.id);
	assert.equal(shared.backgroundRefreshSeconds, 1);
	assert.deepEqual(await (await get(guest, `/applications/${sharedCard.id}/image`, otherId)).body(), png);
	assert.equal((await write(other, `/applications/${sharedCard.id}?version=${sharedCard.version}`,
		undefined, 'DELETE', otherId)).status(), 200);
	pass('cached status and application-managed background are delivered through TRUNK');
	if (process.env.TRUNK_PORTAL_TEST_PUBLISHER) {
		await guest.addCookies([
			{ name: 'trunk_dev_sso_attempt', value: 'signed_out', domain: 'trunk', path: '/TRUNK' }
		]);
		assert.equal(
			(await write(member, '/pins', { id: app.id, pinned: true, url: card.url }, 'PUT')).status(),
			200
		);
		const guestViewer = await guest.newPage();
		const pinnedViewer = await member.newPage();
		await Promise.all([
			guestViewer.goto(`${base}/?TRUNKID=${id}`),
			pinnedViewer.goto(`${base}/?TRUNKID=${otherId}`)
		]);
		const guestCard = guestViewer.locator(`[data-card-id="${app.id}"]`);
		const pinnedCard = pinnedViewer
			.getByRole('region', { name: 'Pinned Applications' })
			.locator(`[data-card-id="${app.id}"]`);
		await Promise.all([guestCard.waitFor(), pinnedCard.waitFor()]);
		await guestViewer.waitForTimeout(6500);
		await page.getByRole('button', { name: 'Edit SPRUCE', exact: true }).first().click();
		await page
			.getByLabel('Status Endpoint URL', { exact: true })
			.fill(process.env.TRUNK_PORTAL_TEST_PUBLISHER);
		await page
			.getByLabel('Background Endpoint URL', { exact: true })
			.fill(process.env.TRUNK_PORTAL_TEST_PUBLISHER);
		await page.getByRole('slider', { name: 'Refresh interval' }).press('Home');
		await page.getByRole('button', { name: 'Save Card', exact: true }).click();
		await Promise.all(
			[guestCard, pinnedCard].flatMap((viewer) => [
				viewer.getByText('Operational', { exact: true }).waitFor({ timeout: 8000 }),
				viewer
					.frameLocator('iframe')
					.getByText('Background from save', { exact: true })
					.waitFor({ timeout: 8000 })
			])
		);
		app = (await catalog()).applications.find((entry) => entry.id === app.id);
		assert.equal(app.backgroundRefreshSeconds, 1);
		await Promise.all([guestViewer.close(), pinnedViewer.close()]);
		pass(
			'Save Card pushes the first integration results to public and cross-portal pinned viewers'
		);
	}
	// A forbidden integration must fail closed and cache offline instead of contacting loopback.
	const updatedUrl = 'http://127.0.0.1:5173/';
	for (const ctx of [member, manager]) {
		response = await write(ctx, personalPath, { ...personalLink, url: updatedUrl });
		assert.equal(response.status(), 201, await response.text());
	}
	const beforeEdit = await pinIds(member);
	assert.ok(beforeEdit.includes(app.id));
	assert.ok(!(await pinIds(manager)).includes(app.id));
	response = await write(
		maint,
		`/applications/${app.id}`,
		{
			...card,
			url: updatedUrl,
			statusApi: true,
			statusPath: 'http://127.0.0.1:5173/denied/trunk-status.json',
			version: app.version
		},
		'PATCH'
	);
	assert.equal(response.status(), 200);
	app = { ...app, ...(await response.json()) };
	assert.deepEqual(await pinIds(member), beforeEdit);
	for (const ctx of [member, manager]) {
		const { pinnedApplications, personalApplications } = await shortcuts(ctx);
		const pin = pinnedApplications.find(({ id }) => id === app.id);
		assert.equal(pin?.url, updatedUrl);
		assert.equal(pin.name, card.name);
		assert.ok(!personalApplications.some(({ url }) => url === card.url || url === updatedUrl));
	}
	pass('destination edits retain existing pins and promote matching personal links');
	await catalog();
	await page.waitForTimeout(1200);
	const denied = (await catalog()).applications.find((a) => a.id === app.id);
	assert.equal(denied.status.status, 'offline');
	assert.equal(denied.status.message, 'Status unavailable');
	const offlineBadge = page.locator(`[data-card-id="${app.id}"] .status.offline`).first();
	await offlineBadge.waitFor();
	assert.equal((await offlineBadge.textContent()).trim(), 'Offline');
	assert.equal(
		await offlineBadge.locator('.dot').evaluate((dot) => getComputedStyle(dot).backgroundColor),
		'rgb(248, 113, 113)'
	);
	assert.match(
		sql(
			`SELECT 'CACHE_COUNT='+CAST(COUNT(*) AS varchar(10)) FROM dbo.PortalResources WHERE ApplicationId=${app.id} AND Kind='status' AND NextFetchAt>SYSUTCDATETIME();`
		),
		/CACHE_COUNT=1/
	);
	pass('SSRF rejection fails closed and is cached to bound retries');
	response = await write(
		maint,
		`/applications/${app.id}?version=${app.version}`,
		undefined,
		'DELETE'
	);
	assert.equal(response.status(), 200);
	assert.deepEqual(await pinIds(member), []);
	for (const ctx of [member, manager]) {
		const { personalApplications } = await shortcuts(ctx);
		assert.ok(!personalApplications.some(({ url }) => url === card.url));
		const fallback = personalApplications.find(({ url }) => url === updatedUrl);
		assert.ok(fallback);
		const { id: savedLinkId, version, ...link } = fallback;
		assert.ok(savedLinkId > 0);
		assert.match(version, /^0x[0-9A-F]{16}$/);
		assert.deepEqual(link, {
			name: card.name,
			url: updatedUrl,
			color: '#394454'
		});
	}
	pass('card removal preserves the current destination as an independent personal link');
	response = await manager.request.post(base + '/api/instances/state', {
		data: { instanceId: id, isActive: false, confirmDeactivation: true },
		headers: { origin }
	});
	assert.equal(response.status(), 200, await response.text());
	assert.equal((await response.json()).mode, 'instance_deleted');
	assert.match(
		sql(
			`SELECT 'CATEGORY_COUNT='+CAST(COUNT(*) AS varchar(10)) FROM dbo.PortalCategories WHERE InstanceId=${id};`
		),
		/CATEGORY_COUNT=0/
	);
	pass('existing final-manager deletion cleans up portal data');
	assert.ok((await catalog(other, otherId)).icons.some((icon) => icon.id === sharedIcon.id));
	console.log(`${checks} portal checks passed.`);
} catch (e) {
	if (lastPage) {
		console.error('PAGE ALERTS', await lastPage.locator('[role=alert]').allTextContents());
		console.error(
			'SELECT LABELS',
			await lastPage.locator('select').evaluateAll((nodes) =>
				nodes.map((n) => ({
					aria: n.getAttribute('aria-label'),
					label: n.labels?.[0]?.textContent
				}))
			)
		);
		await lastPage.screenshot({ path: 'test-results/portal-failure.png', fullPage: true });
	}
	throw e;
} finally {
	await browser?.close();
	if (instanceIds.length)
		sql(
			`DELETE dbo.UserSessions WHERE UserOid IN (${userIds.map((id) => `'${id}'`).join(',')});DELETE dbo.InstanceUsers WHERE InstanceId IN (${instanceIds.join(',')});DELETE dbo.Instances WHERE InstanceId IN (${instanceIds.join(',')});DELETE dbo.PortalBackgrounds WHERE PublisherKey=HASHBYTES('SHA2_256',N'${fixtureBackground.replace('/trunk-bg.png', '')}');DELETE dbo.PortalIcons WHERE CreatedBy IN (${userIds.map((id) => `'${id}'`).join(',')}) AND IsBuiltIn=0;DELETE dbo.Users WHERE UserOid IN (${userIds.map((id) => `'${id}'`).join(',')});`
		);
}
