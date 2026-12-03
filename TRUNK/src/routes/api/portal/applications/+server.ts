import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { portalAccess, readBody } from '$lib/server/portal';
import { appInput, storedFileLink } from '$lib/server/portal-validation';
import { verifyCatalogFile } from '$lib/server/file-servers';
import { GetPool } from '$lib/server/db';
import { beginCatalogChange } from '$lib/server/portal-shortcuts';
import { refreshSavedCard } from '$lib/server/portal-resources';
export const POST: RequestHandler = async (event) => {
	const instanceId = await portalAccess(event, 'Maintainer');
	const a = appInput(await readBody(event.request));
	const file = storedFileLink(a.url);
	if (file) await verifyCatalogFile(instanceId, file);
	const pool = await GetPool();
	const req = pool.request().input('instanceId', instanceId);
	for (const [key, value] of Object.entries(a)) req.input(key, value);
	const r = await req
		.query(
			`
 ${beginCatalogChange}
 IF (SELECT COUNT(*) FROM dbo.PortalApplications WITH(UPDLOCK,HOLDLOCK) WHERE InstanceId=@instanceId)>=200 THROW 50001,'Catalog limit reached',1;
 DECLARE @changed TABLE(id int,version varchar(18));
 INSERT dbo.PortalApplications(InstanceId,CategoryId,Name,Description,DestinationUrl,Color,BackgroundMode,StatusEnabled,StatusPath,BackgroundPath,BackgroundRefreshSeconds,FileType)
 OUTPUT INSERTED.ApplicationId AS id,CONVERT(varchar(18),CONVERT(binary(8),INSERTED.Version),1) AS version
 INTO @changed
 SELECT @instanceId,@categoryId,@name,@description,@url,@color,@bgMode,@statusApi,@statusPath,@backgroundPath,COALESCE(@backgroundRefreshSeconds,60),@fileType
 WHERE EXISTS(SELECT 1 FROM dbo.PortalCategories WHERE InstanceId=@instanceId AND CategoryId=@categoryId);
 IF @@ROWCOUNT>0 EXEC dbo.ReconcilePortalSavedLinks @url=@url;
 SELECT id,version FROM @changed;
 COMMIT;
 `
		)
		.catch((e) => {
			if (e.number === 50001) error(409, 'Catalog is limited to 200 applications');
			throw e;
		});
	if (!r.recordset[0]) error(400, 'Category does not belong to this instance');
	refreshSavedCard(instanceId, r.recordset[0], a);
	return json(r.recordset[0], { status: 201 });
};
