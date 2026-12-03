import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { portalAccess, readBody } from '$lib/server/portal';
import { appInput, positiveId, storedFileLink, versionToken } from '$lib/server/portal-validation';
import { verifyCatalogFile } from '$lib/server/file-servers';
import { GetPool } from '$lib/server/db';
import { beginCatalogChange } from '$lib/server/portal-shortcuts';
import { refreshSavedCard } from '$lib/server/portal-resources';
export const PATCH: RequestHandler = async (event) => {
	const instanceId = await portalAccess(event, 'Maintainer'),
		id = positiveId(event.params.id);
	const body = await readBody(event.request),
		a = appInput(body),
		version = versionToken(body.version);
	const pool = await GetPool();
	// Check the file only when it is new to this card, so renames work while a server is offline.
	const file = storedFileLink(a.url);
	if (file) {
		const current = await pool
			.request()
			.input('instanceId', instanceId)
			.input('id', id)
			.query(
				`SELECT DestinationUrl AS url FROM dbo.PortalApplications WHERE InstanceId=@instanceId AND ApplicationId=@id`
			);
		if (current.recordset[0]?.url !== a.url) await verifyCatalogFile(instanceId, file);
	}
	const req = pool
		.request()
		.input('instanceId', instanceId)
		.input('id', id)
		.input('version', version)
		.input('hasBackgroundRefresh', Object.hasOwn(body, 'backgroundRefreshSeconds'));
	for (const [key, value] of Object.entries(a)) req.input(key, value);
	const r = await req.query(`
 ${beginCatalogChange}
 DECLARE @changed TABLE(id int,version varchar(18),oldUrl nvarchar(2048),
  oldStatusEnabled bit,oldStatusPath nvarchar(2048));
 UPDATE dbo.PortalApplications SET Name=@name,Description=@description,DestinationUrl=@url,CategoryId=@categoryId,
 Color=@color,FileType=@fileType,BackgroundMode=@bgMode,StatusEnabled=@statusApi,StatusPath=@statusPath,BackgroundPath=@backgroundPath,
 BackgroundRefreshSeconds=CASE WHEN @hasBackgroundRefresh=1 THEN @backgroundRefreshSeconds ELSE BackgroundRefreshSeconds END
 OUTPUT INSERTED.ApplicationId,CONVERT(varchar(18),CONVERT(binary(8),INSERTED.Version),1),DELETED.DestinationUrl,
  DELETED.StatusEnabled,DELETED.StatusPath INTO @changed
 WHERE InstanceId=@instanceId AND ApplicationId=@id AND CONVERT(varchar(18),CONVERT(binary(8),Version),1)=@version
 AND EXISTS(SELECT 1 FROM dbo.PortalCategories WHERE InstanceId=@instanceId AND CategoryId=@categoryId);
 IF @@ROWCOUNT>0
 BEGIN
  DELETE r FROM dbo.PortalResources r JOIN @changed c ON c.id=r.ApplicationId
  WHERE r.Kind='status' AND (c.oldStatusEnabled<>@statusApi OR c.oldStatusPath COLLATE Latin1_General_100_BIN2<>@statusPath
   OR c.oldUrl COLLATE Latin1_General_100_BIN2<>@url COLLATE Latin1_General_100_BIN2);
  DECLARE @oldUrl nvarchar(2048)=(SELECT oldUrl FROM @changed);
  IF @oldUrl COLLATE Latin1_General_100_BIN2<>@url COLLATE Latin1_General_100_BIN2
  BEGIN
   DECLARE @newHash binary(32)=HASHBYTES('SHA2_256',@url);
   DECLARE @followers TABLE (SavedLinkId int PRIMARY KEY, UserOid nvarchar(64) NOT NULL);
   INSERT @followers
   SELECT s.SavedLinkId,s.UserOid FROM dbo.PortalSavedLinks s
   WHERE s.PreferredApplicationId=@id
    AND EXISTS(SELECT 1 FROM dbo.PortalReadableInstances(s.UserOid) WHERE InstanceId=@instanceId);

   -- Keep the followed card and its position when the user already saved the new URL.
   DELETE existing
   FROM dbo.PortalSavedLinks existing JOIN @followers f ON f.UserOid=existing.UserOid
   WHERE existing.DestinationHash=@newHash AND existing.SavedLinkId<>f.SavedLinkId;

   UPDATE s SET DestinationUrl=@url,DestinationHash=@newHash,Name=@name,Color='#394454'
   FROM dbo.PortalSavedLinks s JOIN @followers f ON f.SavedLinkId=s.SavedLinkId;

   EXEC dbo.ReconcilePortalSavedLinks @url=@oldUrl;
  END;
  EXEC dbo.ReconcilePortalSavedLinks @url=@url;
 END;
 SELECT id,version FROM @changed;
 COMMIT;
 `);
	if (!r.recordset[0]) error(409, 'Card changed or category is unavailable. Reload and try again.');
	refreshSavedCard(instanceId, r.recordset[0], a);
	return json(r.recordset[0]);
};
export const DELETE: RequestHandler = async (event) => {
	const instanceId = await portalAccess(event, 'Maintainer'),
		id = positiveId(event.params.id);
	const version = versionToken(event.url.searchParams.get('version'));
	const pool = await GetPool();
	const r = await pool
		.request()
		.input('instanceId', instanceId)
		.input('id', id)
		.input('version', version).query(`
 ${beginCatalogChange}
 DECLARE @removed TABLE(url nvarchar(2048));
 DELETE dbo.PortalApplications OUTPUT DELETED.DestinationUrl INTO @removed
 WHERE InstanceId=@instanceId AND ApplicationId=@id AND CONVERT(varchar(18),CONVERT(binary(8),Version),1)=@version;
 IF @@ROWCOUNT>0
 BEGIN
  DECLARE @url nvarchar(2048)=(SELECT url FROM @removed);
  EXEC dbo.ReconcilePortalSavedLinks @url=@url;
 END;
 SELECT url FROM @removed;
 COMMIT;
 `);
	if (!r.recordset.length) error(409, 'Card changed or was removed. Reload and try again.');
	return json({ ok: true });
};
