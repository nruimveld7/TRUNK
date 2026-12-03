import { base } from '$app/paths';
import { portalDirectoryLink } from '$lib/portal';
import { error, type RequestEvent } from '@sveltejs/kit';
import type { CatalogMatch, PersonalApplication, PinnedApplication, Shortcuts } from '$lib/portal';
import { GetPool } from './db';
import { portalAppColumns, portalAppFromRow, type PortalRow } from './portal';
import type { personalApplicationInput } from './portal-validation';

export function shortcutOwner(event: RequestEvent): string {
	if (!event.locals.user) error(401, 'Sign in required');
	return event.locals.user.id;
}

// Catalog changes and shortcut reconciliation must see a consistent set of destinations.
function beginCatalogTransaction(mode: 'Shared' | 'Exclusive') {
	return `
 SET XACT_ABORT ON; BEGIN TRANSACTION;
 DECLARE @catalogLock int;
 EXEC @catalogLock=sys.sp_getapplock @Resource='TRUNK portal destinations', @LockMode='${mode}',
  @LockOwner='Transaction', @LockTimeout=10000;
 IF @catalogLock<0 THROW 50003,'Portal is busy',1;
 `;
}

export const beginCatalogChange = beginCatalogTransaction('Exclusive');

export const beginShortcutTransaction = `${beginCatalogTransaction('Shared')}
 DECLARE @userLock int, @lockName nvarchar(255)=CONCAT('TRUNK shortcuts:',LOWER(@oid));
 EXEC @userLock=sys.sp_getapplock @Resource=@lockName, @LockMode='Exclusive',
  @LockOwner='Transaction', @LockTimeout=10000;
 IF @userLock<0 THROW 50003,'Shortcuts are busy',1;
 `;

export const personalOrder = 'COALESCE(-o.PersonalPosition,s.SavedLinkId),s.SavedLinkId';

// Directory links use negative card IDs so both sources can share one order.
const pinSources = `
 SELECT s.PreferredApplicationId AS id,s.SavedLinkId AS storageId,o.PinPosition
 FROM dbo.PortalSavedLinks s LEFT JOIN dbo.PortalSavedLinkOrder o ON o.SavedLinkId=s.SavedLinkId
 WHERE s.UserOid=@oid AND s.PreferredApplicationId IS NOT NULL
 UNION ALL
 SELECT -p.InstanceId,p.InstanceId,p.PinPosition
 FROM dbo.PortalDirectoryPins p JOIN dbo.PortalReadableInstances(@oid) i ON i.InstanceId=p.InstanceId
 WHERE p.UserOid=@oid
`;
export const combinedPinRows = `
 SELECT id,storageId,ROW_NUMBER() OVER (ORDER BY
  CASE WHEN PinPosition IS NULL THEN 1 ELSE 0 END,PinPosition,
  CASE WHEN id<0 THEN 1 ELSE 0 END,storageId)
 FROM (${pinSources}) pins
`;
export function persistPinOrder(rows: '@pins' | '@current') {
	return `
 MERGE dbo.PortalSavedLinkOrder AS target
 USING (SELECT storageId,position FROM ${rows} WHERE id>0) AS source
 ON target.SavedLinkId=source.storageId
 WHEN MATCHED AND (target.PinPosition IS NULL OR target.PinPosition<>source.position)
  THEN UPDATE SET PinPosition=source.position
 WHEN NOT MATCHED THEN INSERT(SavedLinkId,PinPosition) VALUES(source.storageId,source.position);
 UPDATE p SET PinPosition=source.position
 FROM dbo.PortalDirectoryPins p JOIN ${rows} source ON source.id=-p.InstanceId
 WHERE p.UserOid=@oid AND (p.PinPosition IS NULL OR p.PinPosition<>source.position);
 `;
}
const placePin = `
 IF @place=1
 BEGIN
  EXEC dbo.ReconcilePortalSavedLinks @oid=@oid;
  DECLARE @pins TABLE (id int PRIMARY KEY,storageId int NOT NULL,position int NOT NULL);
  INSERT @pins ${combinedPinRows};
  DECLARE @old int=(SELECT position FROM @pins WHERE id=@id),@slot int;
  IF @old IS NULL THROW 50004,'Pinned applications changed',1;
  IF @beforeId IS NULL SELECT @slot=COUNT(*) FROM @pins;
  ELSE SELECT @slot=position-CASE WHEN position>@old THEN 1 ELSE 0 END FROM @pins WHERE id=@beforeId AND id<>@id;
  IF @slot IS NULL THROW 50004,'Pinned applications changed',1;
  UPDATE @pins SET position=position-1 WHERE position>@old;
  UPDATE @pins SET position=position+1 WHERE position>=@slot AND id<>@id;
  UPDATE @pins SET position=@slot WHERE id=@id;
  ${persistPinOrder('@pins')}
 END;
`;

export async function setDirectoryPin(oid: string, id: number, pinned: boolean, beforeId?: number | null) {
	const pool = await GetPool();
	await pool.request().input('oid', oid).input('id', id).input('pinned', pinned)
		.input('place', pinned && beforeId !== undefined).input('beforeId', beforeId ?? null).query(`
 ${beginShortcutTransaction}
 IF @pinned=0 DELETE dbo.PortalDirectoryPins WHERE UserOid=@oid AND InstanceId=-@id;
 ELSE IF NOT EXISTS(SELECT 1 FROM dbo.PortalReadableInstances(@oid) WHERE InstanceId=-@id)
  THROW 50001,'Web Portal not found',1;
 ELSE IF NOT EXISTS(SELECT 1 FROM dbo.PortalDirectoryPins WHERE UserOid=@oid AND InstanceId=-@id)
 BEGIN
  INSERT dbo.PortalDirectoryPins(UserOid,InstanceId) VALUES(@oid,-@id);
  SET @place=1;
 END;
 ${placePin}
 COMMIT;
 `).catch((cause) => {
		if (cause.number === 50001) error(404, 'Web Portal not found');
		if (cause.number === 50004) error(409, 'Pinned applications changed. Try again.');
		throw cause;
	});
}

export async function readShortcuts(oid: string): Promise<Shortcuts> {
	const pool = await GetPool();
	const result = await pool.request().input('oid', oid).query(`
 ${beginShortcutTransaction}
 EXEC dbo.ReconcilePortalSavedLinks @oid=@oid;
 DECLARE @pins TABLE (id int PRIMARY KEY,storageId int NOT NULL,position int NOT NULL);
 INSERT @pins ${combinedPinRows};
 SELECT pins.position AS pinPosition,${portalAppColumns},i.InstanceId AS instanceId,i.Name AS portalName,
  c.Name AS categoryName,c.Icon AS categoryIcon
 FROM dbo.PortalSavedLinks s INNER JOIN dbo.PortalApplications a
  ON a.ApplicationId=s.PreferredApplicationId
   AND a.DestinationUrl COLLATE Latin1_General_100_BIN2=s.DestinationUrl COLLATE Latin1_General_100_BIN2
 INNER JOIN dbo.PortalReadableInstances(@oid) i ON i.InstanceId=a.InstanceId
 INNER JOIN @pins pins ON pins.id=a.ApplicationId
 INNER JOIN dbo.PortalCategories c ON c.InstanceId=a.InstanceId AND c.CategoryId=a.CategoryId
 LEFT JOIN dbo.PortalResources r ON r.ApplicationId=a.ApplicationId AND r.Kind='status'
 LEFT JOIN dbo.PortalBackgrounds b ON b.PublisherKey=a.BackgroundPublisherKey AND a.BackgroundMode='api'
 WHERE s.UserOid=@oid;
 SELECT i.InstanceId,i.Name,i.Endpoint,i.DirectoryImageVersion,pins.position AS pinPosition
 FROM @pins pins JOIN dbo.Instances i ON i.InstanceId=-pins.id
 JOIN dbo.PortalReadableInstances(@oid) readable ON readable.InstanceId=i.InstanceId;
 SELECT s.SavedLinkId AS id,Name AS name,DestinationUrl AS url,Color AS color,FileType AS fileType,
  CONVERT(varchar(18),CONVERT(binary(8),Version),1) AS version
 FROM dbo.PortalSavedLinks s LEFT JOIN dbo.PortalSavedLinkOrder o ON o.SavedLinkId=s.SavedLinkId
 WHERE s.UserOid=@oid AND s.PreferredApplicationId IS NULL ORDER BY ${personalOrder};
 COMMIT;
 `);
	type PinRow = PortalRow & {
		pinPosition: number;
		instanceId: number;
		portalName: string;
		categoryName: string;
		categoryIcon: string;
	};
	const [pinned, directoryPins, personalApplications] = result.recordsets as unknown as [
		PinRow[],
		Array<Parameters<typeof portalDirectoryLink>[1] & { pinPosition: number }>,
		PersonalApplication[]
	];
	const entries = pinned.map(({ pinPosition, instanceId, portalName, categoryName, categoryIcon, ...app }) => ({
		pinPosition,
		link: {
			...portalAppFromRow(app), instanceId, portalName,
			category: { id: app.categoryId, name: categoryName, icon: categoryIcon }
		} satisfies PinnedApplication
	}));
	const directoryEntries = directoryPins.map((row) => ({
		pinPosition: row.pinPosition,
		link: {
			...portalDirectoryLink(base, row), instanceId: row.InstanceId, portalName: '',
			category: { id: 0, name: '', icon: 'grid' }
		} satisfies PinnedApplication
	}));
	return {
		pinnedApplications: [...entries, ...directoryEntries]
			.sort((a, b) => a.pinPosition - b.pinPosition)
			.map(({ link }) => link),
		personalApplications
	};
}

const personalVersionMatch = `UserOid=@oid AND SavedLinkId=@id AND PreferredApplicationId IS NULL
 AND CONVERT(varchar(18),CONVERT(binary(8),Version),1)=@version`;

export async function savePersonalLink(
	oid: string,
	app: ReturnType<typeof personalApplicationInput>,
	instanceId: number | null,
	edit?: { id: number; version: string }
) {
	const pool = await GetPool();
	const result = await pool
		.request()
		.input('oid', oid)
		.input('instanceId', instanceId)
		.input('id', edit?.id ?? null)
		.input('version', edit?.version ?? null)
		.input('name', app.name)
		.input('url', app.url)
		.input('color', app.color)
		.input('fileType', app.fileType)
		.query(
			`
 ${beginShortcutTransaction}
 EXEC dbo.ReconcilePortalSavedLinks @oid=@oid;
 IF @id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM dbo.PortalSavedLinks WHERE UserOid=@oid AND SavedLinkId=@id)
  THROW 50001,'Link changed or is unavailable',1;

 DECLARE @hash binary(32)=HASHBYTES('SHA2_256',@url);
 DECLARE @matches TABLE (
  id int,instanceId int,name nvarchar(48),portalName nvarchar(200),url nvarchar(2048),pinned bit
 );
 INSERT @matches
 SELECT a.ApplicationId,a.InstanceId,a.Name,i.Name,a.DestinationUrl,
  CAST(CASE WHEN s.PreferredApplicationId IS NULL THEN 0 ELSE 1 END AS bit)
 FROM dbo.PortalApplications a INNER JOIN dbo.PortalReadableInstances(@oid) i ON i.InstanceId=a.InstanceId
 LEFT JOIN dbo.PortalSavedLinks s ON s.UserOid=@oid AND s.DestinationHash=@hash
 WHERE a.DestinationUrl COLLATE Latin1_General_100_BIN2=@url COLLATE Latin1_General_100_BIN2;
 IF EXISTS(SELECT 1 FROM @matches)
 BEGIN
  SELECT * FROM @matches ORDER BY CASE WHEN instanceId=@instanceId THEN 0 ELSE 1 END,portalName,name,id;
  COMMIT;
  RETURN;
 END;

 IF @id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM dbo.PortalSavedLinks WHERE ${personalVersionMatch})
  THROW 50001,'Link changed or is unavailable',1;
 IF EXISTS(SELECT 1 FROM dbo.PortalSavedLinks WHERE UserOid=@oid AND DestinationHash=@hash
   AND (@id IS NULL OR SavedLinkId<>@id)) THROW 50002,'This URL is already in My Applications',1;

 IF @id IS NULL
 BEGIN
  INSERT dbo.PortalSavedLinks(UserOid,Name,DestinationUrl,DestinationHash,Color,FileType)
  OUTPUT INSERTED.SavedLinkId AS id,CONVERT(varchar(18),CONVERT(binary(8),INSERTED.Version),1) AS version
  VALUES(@oid,@name,@url,@hash,@color,@fileType);
 END
 ELSE
 BEGIN
  UPDATE dbo.PortalSavedLinks SET Name=@name,DestinationUrl=@url,DestinationHash=@hash,Color=@color,FileType=@fileType
  OUTPUT INSERTED.SavedLinkId AS id,CONVERT(varchar(18),CONVERT(binary(8),INSERTED.Version),1) AS version
  WHERE ${personalVersionMatch};
 END;
 COMMIT;
 `
		)
		.catch((e) => {
			if (e.number === 50001) error(409, 'Link changed or is unavailable. Reload and try again.');
			if (e.number === 50002) error(409, 'This URL is already in My Applications.');
			throw e;
		});
	const rows = result.recordset as CatalogMatch[] | Pick<PersonalApplication, 'id' | 'version'>[];
	return 'portalName' in rows[0]
		? { matches: rows as CatalogMatch[] }
		: { saved: rows[0] as Pick<PersonalApplication, 'id' | 'version'> };
}

export async function deletePersonalLink(oid: string, id: number, version: string) {
	const pool = await GetPool();
	const result = await pool.request().input('oid', oid).input('id', id).input('version', version)
		.query(`
 ${beginShortcutTransaction}
 EXEC dbo.ReconcilePortalSavedLinks @oid=@oid;
 DELETE dbo.PortalSavedLinks OUTPUT DELETED.SavedLinkId AS id WHERE ${personalVersionMatch};
 COMMIT;
 `);
	if (!result.recordset.length) error(409, 'Link changed or is unavailable. Reload and try again.');
}

export async function setCatalogPin(
	oid: string,
	instanceId: number,
	id: number,
	pinned: boolean,
	expectedUrl?: string,
	beforeId?: number | null
) {
	const pool = await GetPool();
	await pool
		.request()
		.input('oid', oid)
		.input('instanceId', instanceId)
		.input('id', id)
		.input('pinned', pinned)
		.input('expectedUrl', expectedUrl ?? null)
		.input('place', pinned)
		.input('beforeId', beforeId ?? null)
		.query(
			`
 ${beginShortcutTransaction}
 DECLARE @url nvarchar(2048), @name nvarchar(48);
 SELECT @url=a.DestinationUrl,@name=a.Name
 FROM dbo.PortalApplications a INNER JOIN dbo.PortalReadableInstances(@oid) i ON i.InstanceId=a.InstanceId
 WHERE a.InstanceId=@instanceId AND a.ApplicationId=@id
   AND (@expectedUrl IS NULL OR a.DestinationUrl COLLATE Latin1_General_100_BIN2=@expectedUrl COLLATE Latin1_General_100_BIN2);
 IF @url IS NULL THROW 50001,'Application not found',1;

 DECLARE @hash binary(32)=HASHBYTES('SHA2_256',@url);
 DECLARE @changed TABLE (id int);
 IF @pinned=0
  DELETE dbo.PortalSavedLinks WHERE UserOid=@oid AND DestinationHash=@hash;
 ELSE IF NOT EXISTS(SELECT 1 FROM dbo.PortalSavedLinks WHERE UserOid=@oid AND DestinationHash=@hash)
  INSERT dbo.PortalSavedLinks(UserOid,Name,DestinationUrl,DestinationHash,PreferredApplicationId)
   OUTPUT INSERTED.SavedLinkId INTO @changed
   VALUES(@oid,@name,@url,@hash,@id);
 ELSE
  UPDATE s SET PreferredApplicationId=@id,Name=@name,Color='#394454'
  OUTPUT INSERTED.SavedLinkId INTO @changed
  FROM dbo.PortalSavedLinks s
  WHERE s.UserOid=@oid AND s.DestinationHash=@hash AND NOT EXISTS (
   SELECT 1 FROM dbo.PortalApplications a INNER JOIN dbo.PortalReadableInstances(@oid) i ON i.InstanceId=a.InstanceId
   WHERE a.ApplicationId=s.PreferredApplicationId
     AND a.DestinationUrl COLLATE Latin1_General_100_BIN2=@url COLLATE Latin1_General_100_BIN2
  );

 IF NOT EXISTS(SELECT 1 FROM @changed) SET @place=0;
 ${placePin}
 COMMIT;
 `
		)
		.catch((e) => {
			if (e.number === 50001) error(404, 'Application not found');
			if (e.number === 50004) error(409, 'Pinned applications changed. Try again.');
			throw e;
		});
}

/** The URL currently stored for one of the user's personal links (null when new or missing). */
export async function personalLinkUrl(oid: string, id: number | null) {
	if (id === null) return null;
	const pool = await GetPool();
	const result = await pool
		.request()
		.input('oid', oid)
		.input('id', id)
		.query(`SELECT DestinationUrl AS url FROM dbo.PortalSavedLinks WHERE UserOid=@oid AND SavedLinkId=@id`);
	return (result.recordset[0]?.url as string | undefined) ?? null;
}

/** Whether a catalog card the user can read already uses this destination (offered as a pin). */
export async function readableCatalogHasUrl(oid: string, url: string) {
	const pool = await GetPool();
	const result = await pool.request().input('oid', oid).input('url', url).query(`
  SELECT TOP (1) 1 AS found FROM dbo.PortalApplications a
  JOIN dbo.PortalReadableInstances(@oid) i ON i.InstanceId=a.InstanceId
  WHERE a.DestinationUrl COLLATE Latin1_General_100_BIN2=@url COLLATE Latin1_General_100_BIN2`);
	return result.recordset.length > 0;
}
