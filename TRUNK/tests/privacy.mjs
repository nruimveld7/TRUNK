import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdirSync} from 'node:fs';
import {chromium} from 'playwright';
const base='https://trunk:444/TRUNK',origin='https://trunk:444';
const oids=Array.from({length:3},()=>randomUUID()),sids=oids.map(()=>randomUUID());
const label='Privacy '+randomUUID().slice(0,8),cardName='Private fixture card';
let ids=[],browser,checks=0;
const sql=(input)=>execFileSync('bash',['../scripts/SqlRun.sh','dev','trunk'],{input:'SET NOCOUNT ON;\n'+input,encoding:'utf8'});
const pass=(message)=>{console.log('PASS '+message);checks++;};
try{
 const output=sql(`DECLARE @ids TABLE(id int);INSERT dbo.Instances(Name,PlaceholderThemeJson) OUTPUT INSERTED.InstanceId INTO @ids VALUES('${label}','{"dark":{"placeholder":"#883449"},"light":{"placeholder":"#883449"}}'),('${label} alternate','{"dark":{"placeholder":"#883449"},"light":{"placeholder":"#883449"}}');SELECT 'ID='+CAST(id AS varchar(20)) FROM @ids;`);
 ids=[...output.matchAll(/ID=(\d+)/g)].map(m=>Number(m[1]));assert.equal(ids.length,2);const [id,other]=ids;
 for(let i=0;i<3;i++)sql(`INSERT dbo.Users(UserOid,DisplayName) VALUES('${oids[i]}','Privacy fixture');INSERT dbo.UserSessions(SessionId,UserOid,AccessToken,ExpiresAt,ActiveInstanceId) VALUES('${sids[i]}','${oids[i]}','fixture',DATEADD(hour,1,SYSUTCDATETIME()),${id});${i<2?`INSERT dbo.InstanceUsers(InstanceId,UserOid,RoleId) SELECT ${id},'${oids[i]}',RoleId FROM dbo.Roles WHERE RoleName='${i===0?'Manager':'Member'}';`:''}`);
 sql(`UPDATE dbo.Instances SET IsPublic=1 WHERE InstanceId=${other};INSERT dbo.PortalApplications(InstanceId,CategoryId,Name,Description,DestinationUrl,BackgroundMode,ImageData,ImageType) SELECT TOP(1) ${id},CategoryId,'${cardName}','Privacy fixture','https://example.com','image',0x89504E470D0A1A0A,'image/png' FROM dbo.PortalCategories WHERE InstanceId=${id};`);
 browser=await chromium.launch({executablePath:process.env.TRUNK_CHROMIUM_EXECUTABLE});
 const contexts=[];for(let i=0;i<4;i++){const ctx=await browser.newContext({ignoreHTTPSErrors:true});if(i<3)await ctx.addCookies([{name:'trunk_dev_session',value:sids[i],domain:'trunk',path:'/TRUNK',httpOnly:true,sameSite:'Lax'}]);contexts.push(ctx);}
 const [mgr,member,outsider,guest]=contexts;
 await guest.addCookies([{name:'trunk_dev_sso_attempt',value:'signed_out',domain:'trunk',path:'/TRUNK',httpOnly:true,sameSite:'Lax'}]);
 const list=async(ctx)=>(await ctx.request.get(base+'/api/instances/memberships')).json();
 const config=async()=>(await mgr.request.get(base+`/api/instances/customization?instanceId=${id}`)).json();
 const save=async(isPublic,expected)=>{const c=await config();return mgr.request.post(base+'/api/instances/customization',{headers:{origin},data:{instanceId:id,instanceName:c.instanceName,placeholderTheme:c.placeholderTheme,expectedVersionAt:expected??c.versionAt,options:{isPublic}}});};
 const initial=await config();assert.equal(initial.options.isPublic,false);pass('new instance defaults to Private');
 const created=await mgr.request.post(base+'/api/instances',{headers:{origin},data:{instanceName:label+' New'}});
 assert.equal(created.status(),200);
 const createdPortal=await created.json();
 ids.push(createdPortal.instanceId);
 assert.match(createdPortal.endpoint,new RegExp(`^${label.toLowerCase().replaceAll(' ','-')}-new-portal-[0-9a-f]{6}$`));
 pass('new portal receives a name-based endpoint');

 for(const ctx of [guest,outsider]){const m=await list(ctx);assert.ok(!m.memberships.some(x=>x.InstanceId===id));assert.equal((await ctx.request.get(base+`/api/portal?instanceId=${id}`)).status(),404);assert.equal((await ctx.request.post(base+'/api/instances/active',{headers:{origin},data:{instanceId:id}})).status(),404);}
 pass('anonymous and signed-in nonmembers cannot list, select or read a private portal');
 assert.equal((await member.request.get(base+`/api/portal?instanceId=${id}`)).status(),200);pass('assigned members retain private portal access');
 const page=await mgr.newPage();page.setDefaultTimeout(15000);const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(base+`/?TRUNKID=${id}`);await page.getByRole('button',{name:'Open Web Portal Setup',exact:true}).click();
 const options=page.getByRole('button',{name:'Options',exact:true});await options.click();assert.equal(await options.getAttribute('aria-expanded'),'true');assert.equal(await page.getByRole('switch',{name:'Access',exact:true}).isChecked(),false);
 await page.locator('.toggleSwitchControl').click();assert.equal(await page.getByRole('switch',{name:'Access',exact:true}).isChecked(),true);await page.getByRole('button',{name:'Save',exact:true}).click();await page.waitForFunction(()=>document.querySelector('.managerSaveBtn')?.disabled===true);assert.equal((await config()).options.isPublic,true);pass('copied Options accordion saves Public through its Access switch');

 const directoryImage=base+`/api/instances/${id}/directory-image`;
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOIytsHAAKsAYcToRgHAAAAAElFTkSuQmCC','base64');
 assert.equal((await member.request.put(directoryImage,{headers:{origin},data:png})).status(),403);
 await page.locator('input[aria-label="Directory Image File"]').setInputFiles({name:'portal.png',mimeType:'image/png',buffer:png});
 const imagePicker=page.getByRole('button',{name:'Choose directory image',exact:true});
 const savePortal=page.getByRole('button',{name:'Save',exact:true});
 assert.equal(await imagePicker.textContent(),'portal.png');
 assert.equal((await guest.request.get(directoryImage)).status(),404);
 assert.equal(await savePortal.isEnabled(),true);
 await savePortal.click();
 await page.getByText('Changes saved.',{exact:true}).waitFor();
 assert.equal(await imagePicker.textContent(),'portal.png');
 const guestImage=await guest.request.get(directoryImage);
 assert.equal(guestImage.status(),200);
 assert.equal(guestImage.headers()['content-type'],'image/png');
 assert.deepEqual(await guestImage.body(),png);
 await page.getByRole('button',{name:'Close',exact:true}).click();
 await page.reload();
 await page.getByRole('button',{name:'Open Web Portal Setup',exact:true}).click();
 assert.equal(await imagePicker.textContent(),'portal.png');
 await page.locator('input[aria-label="Directory Image File"]').setInputFiles({name:'invalid.png',mimeType:'image/png',buffer:Buffer.from('Invalid file')});
 await savePortal.click();
 await page.getByText('Image must be PNG, JPEG or WebP', {exact:true}).waitFor();
 assert.equal(await imagePicker.textContent(),'invalid.png');
 assert.deepEqual(await (await guest.request.get(directoryImage)).body(),png);
 await page.locator('input[aria-label="Directory Image File"]').setInputFiles({name:'replacement.png',mimeType:'image/png',buffer:png});
 await savePortal.click();
 await page.getByText('Changes saved.',{exact:true}).waitFor();
 assert.equal(await imagePicker.textContent(),'replacement.png');

 await options.click();
 pass('manager saves an image with portal settings and the picker retains its filename');
 mkdirSync('test-results',{recursive:true});await page.screenshot({path:'test-results/privacy-options.png',fullPage:true});
 await page.getByRole('button',{name:'Themes',exact:true}).click();assert.equal(await options.getAttribute('aria-expanded'),'false');await options.click();assert.equal(await page.getByRole('switch',{name:'Access',exact:true}).isChecked(),true);pass('Options and Theme accordions are mutually exclusive and preserve saved Access');
 const imageId=Number(sql(`SELECT 'APP='+CAST(ApplicationId AS varchar(20)) FROM dbo.PortalApplications WHERE InstanceId=${id};`).match(/APP=(\d+)/)[1]);
 const imageUrl=base+`/api/portal/applications/${imageId}/image?instanceId=${id}`;
 for(const ctx of [guest,outsider]){assert.ok((await list(ctx)).memberships.some(x=>x.InstanceId===id&&x.RoleName==='Guest'));assert.equal((await ctx.request.get(base+`/api/portal?instanceId=${id}`)).status(),200);assert.equal((await ctx.request.get(imageUrl)).status(),200);}pass('Public exposes guest catalog and images without granting membership');
 const gp=await guest.newPage();
 gp.setDefaultTimeout(30000);
 gp.on('pageerror',e=>errors.push(e.message));
 const publicPortal=await gp.goto(base+`/portals/${initial.endpoint}`);
 assert.equal(publicPortal?.status(),200);
 await gp.getByRole('region',{name:'Application Catalog'}).waitFor();
 await gp.getByRole('link',{name:`Open ${cardName} (New Tab)`,exact:true}).waitFor().catch(async (error)=>{
  throw new Error(`Guest catalog card missing at ${new URL(gp.url()).pathname}: ${(await gp.locator('main').innerText({timeout:5000})).slice(0,240)} ${errors.join(' ')}`,{cause:error});
 });
 await gp.getByRole('button',{name:'Open Web Portal Setup',exact:true}).click();
 await gp.getByText('Active Web Portal',{exact:true}).waitFor();
 assert.equal(await gp.getByRole('button',{name:'Make Default',exact:true}).count(),0);
 await gp.getByRole('button',{name:'Close',exact:true}).click();
 const outsiderPage=await outsider.newPage();
 await outsiderPage.goto(base+`/portals/${initial.endpoint}`);
 await outsiderPage.getByRole('button',{name:'Open Web Portal Setup',exact:true}).click();
 await outsiderPage.getByRole('button',{name:'Make Default',exact:true}).click();
 await outsiderPage.getByText('Default Portal',{exact:true}).waitFor();
 assert.equal((await list(outsider)).defaultInstanceId,id);
 assert.equal((await outsider.request.get(base+'/',{maxRedirects:0})).headers().location,`/TRUNK/portals/${initial.endpoint}`);

 const directoryPage=await outsider.newPage();
 await directoryPage.goto(base+'/portals');
 await directoryPage.getByRole('region',{name:'Web Portals',exact:true}).waitFor();
 assert.equal(await directoryPage.getByRole('button',{name:'Make Directory Default',exact:true}).count(),0);
 assert.equal(await directoryPage.getByRole('button',{name:'Open Users',exact:true}).count(),0);
 await directoryPage.close();

 await outsiderPage.getByRole('button',{name:'Web Portal Directory',exact:true}).click();
 assert.equal(await outsiderPage.getByText('Portal Name',{exact:true}).count(),0);
 await outsiderPage.getByRole('button',{name:'Make Default',exact:true}).click();
 await outsiderPage.getByText('Default Portal',{exact:true}).waitFor();
 assert.equal((await list(outsider)).defaultInstanceId,null);
 await outsiderPage.getByRole('button',{name:'View',exact:true}).click();
 await outsiderPage.waitForURL(base+'/portals');

 const title=outsiderPage.getByRole('button',{name:'Open Web Portal Setup',exact:true});
 assert.equal((await title.textContent()).trim(),'Web Portal Directory');
 assert.equal(await outsiderPage.title(),'Web Portal Directory');
 const directory=outsiderPage.getByRole('region',{name:'Web Portals',exact:true});
 const openDirectory=async()=>{
  await title.click();
  await outsiderPage.getByRole('button',{name:'Web Portal Directory',exact:true}).click();
  await outsiderPage.getByRole('button',{name:'View',exact:true}).click();
  await outsiderPage.waitForURL(base+'/portals');
 };
 const portalCard=directory.locator('.tile').filter({has:outsiderPage.getByRole('link',{name:`Open ${label}`,exact:true})});
 assert.match(await portalCard.evaluate((card)=>getComputedStyle(card).backgroundImage),/directory-image/);
 await directory.getByRole('searchbox',{name:'Search Web Portals'}).fill(label+' alternate');
 await portalCard.waitFor({state:'hidden'});
 await directory.getByRole('searchbox',{name:'Search Web Portals'}).clear();
 await directory.getByRole('button',{name:`Pin ${label}`,exact:true}).click();
 const pinnedSection=outsiderPage.getByRole('region',{name:'Pinned Applications'});
 const directoryPin=pinnedSection.getByRole('link',{name:`Open ${label}`,exact:true});
 await directoryPin.waitFor();
 const applicationId=imageId;
 const pinRegular=await outsider.request.put(base+`/api/portal/pins?instanceId=${id}`,{
  headers:{origin},data:{id:applicationId,pinned:true}
 });
 assert.equal(pinRegular.status(),200);
 await outsiderPage.reload();
 await directory.getByRole('button',{name:`Unpin ${label}`,exact:true}).waitFor();
 const applicationPin=pinnedSection.getByRole('link',{name:`Open ${cardName} (New Tab)`,exact:true});
 await applicationPin.waitFor();
 await directoryPin.focus();
 await directoryPin.press('Space');
 await directoryPin.press('ArrowRight');
 const [reorderReply]=await Promise.all([
  outsiderPage.waitForResponse((response)=>response.url().endsWith('/api/portal/order') && response.request().method()==='PUT'),
  directoryPin.press('Space')
 ]);
 assert.equal(reorderReply.status(),200);
 await outsiderPage.reload();
 await directoryPin.waitFor();
 assert.deepEqual(await pinnedSection.locator('.tile-name').allTextContents(),[cardName,label]);
 const openTabs=outsider.pages().length;
 assert.equal(await applicationPin.getAttribute('target'),'_blank');
 await directoryPin.click();
 await outsiderPage.waitForURL(base+`/portals/${initial.endpoint}`);
 assert.equal(outsider.pages().length,openTabs);
 assert.equal(await outsiderPage.getByRole('link',{name:'Portal Directory',exact:true}).count(),0);
 await openDirectory();
 const alternateLink=directory.getByRole('link',{name:`Open ${label} alternate`,exact:true});
 const alternateUrl=new URL(await alternateLink.getAttribute('href'),base).href;
 await alternateLink.click();
 await outsiderPage.waitForURL(alternateUrl);
 assert.equal(outsider.pages().length,openTabs);
 const pinnedApplications=outsiderPage.getByRole('region',{name:'Pinned Applications'});
 const [unpinReply]=await Promise.all([
  outsiderPage.waitForResponse((response)=>response.url().endsWith('/api/portal/pins') && response.request().method()==='PUT'),
  pinnedApplications.getByRole('button',{name:`Unpin ${label}`,exact:true}).click()
 ]);
 assert.equal(unpinReply.status(),200);
 await pinnedApplications.getByRole('link',{name:`Open ${label}`,exact:true}).waitFor({state:'hidden'});
 await pinnedApplications.getByRole('link',{name:`Open ${cardName} (New Tab)`,exact:true}).waitFor();
 await openDirectory();
 await directory.getByRole('button',{name:`Pin ${label}`,exact:true}).waitFor();
 const [dragPinReply]=await Promise.all([
  outsiderPage.waitForResponse((response)=>response.url().endsWith('/api/portal/pins') && response.request().method()==='PUT'),
  directory.getByRole('link',{name:`Open ${label}`,exact:true}).dragTo(pinnedSection.locator('.sectionhead'))
 ]);
 assert.equal(dragPinReply.status(),200);
 await outsiderPage.reload();
 await directoryPin.waitFor();
 assert.deepEqual(await pinnedSection.locator('.tile-name').allTextContents(),[label,cardName]);
 await outsiderPage.close();
 pass('directory links navigate in the same tab and share pinning and reordering with regular links');
 pass('signed-in nonmembers can default a public portal and unsigned guests have no default control');

 const stale=(await config()).versionAt;assert.equal((await save(false)).status(),200);assert.equal((await save(true,stale)).status(),409);pass('stale saves cannot overwrite another manager’s privacy change');
 await gp.evaluate(()=>window.dispatchEvent(new Event('focus')));await gp.getByText('Web Portal unavailable',{exact:true}).waitFor();assert.equal(await gp.getByRole('link',{name:`Open ${cardName} (New Tab)`,exact:true}).count(),0);const m=await list(guest);assert.equal(m.activeInstanceId,id);assert.equal(m.guestAccessUnavailable,true);assert.ok(!JSON.stringify(m.memberships).includes(label+'"'));
 assert.equal((await guest.request.get(imageUrl)).status(),404);assert.equal((await guest.request.get(directoryImage)).status(),404);assert.equal((await outsider.request.get(base+`/api/portal?instanceId=${id}`)).status(),404);assert.ok(!(await (await outsider.request.get(base+'/api/portal/shortcuts')).json()).pinnedApplications.some((link)=>link.id===-id));pass('revoking Public clears visible cards, hides private names and blocks direct catalog/image requests');
 await gp.screenshot({path:'test-results/privacy-mask.png',fullPage:true});await gp.getByRole('button',{name:'Open Web Portal Setup',exact:true}).click();await gp.getByRole('button',{name:label+' alternate',exact:true}).click();await gp.getByRole('button',{name:'View',exact:true}).click();await gp.getByText('Web Portal unavailable',{exact:true}).waitFor({state:'hidden'});pass('guest can switch from a masked private portal to an available public portal');
 await gp.goto(base+`/portals/${initial.endpoint}`);await gp.getByText('Web Portal unavailable',{exact:true}).waitFor();assert.equal(await gp.getByRole('link',{name:`Open ${cardName} (New Tab)`,exact:true}).count(),0);pass('direct links to private portals show the access mask without content');
 assert.equal((await member.request.get(base+`/api/portal?instanceId=${id}`)).status(),200);
 assert.deepEqual(errors,[]);pass('browser reports no application errors');console.log(`${checks} privacy checks passed.`);
}finally{await browser?.close();if(ids.length)sql(`DELETE dbo.UserSessions WHERE UserOid IN (${oids.map(x=>`'${x}'`).join(',')});DELETE dbo.InstanceUsers WHERE InstanceId IN (${ids.join(',')});UPDATE dbo.Users SET DefaultInstanceId=NULL WHERE UserOid IN (${oids.map(x=>`'${x}'`).join(',')});DELETE dbo.Instances WHERE InstanceId IN (${ids.join(',')});DELETE dbo.Users WHERE UserOid IN (${oids.map(x=>`'${x}'`).join(',')});`);}
