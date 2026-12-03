import { error } from '@sveltejs/kit';
import { GetPool } from './db';
import { beginCatalogChange, beginShortcutTransaction, combinedPinRows, persistPinOrder } from './portal-shortcuts';
import type { ApplicationList } from '$lib/portal';

const catalogRows = `
 SELECT a.ApplicationId,a.ApplicationId,ROW_NUMBER() OVER (ORDER BY COALESCE(-o.Position,a.ApplicationId) DESC,a.ApplicationId DESC)
 FROM dbo.PortalApplications a LEFT JOIN dbo.PortalApplicationOrder o ON o.ApplicationId=a.ApplicationId
 WHERE a.InstanceId=@instanceId
`;

const personalRows = `
 SELECT s.SavedLinkId,s.SavedLinkId,
  ROW_NUMBER() OVER (ORDER BY COALESCE(-o.PersonalPosition,s.SavedLinkId) DESC,s.SavedLinkId DESC)
 FROM dbo.PortalSavedLinks s LEFT JOIN dbo.PortalSavedLinkOrder o ON o.SavedLinkId=s.SavedLinkId
 WHERE s.UserOid=@oid AND s.PreferredApplicationId IS NULL
`;

export async function reorderApplications(
	list: ApplicationList,
	oid: string,
	instanceId: number | null,
	previous: number[],
	order: number[]
) {
	const catalog = list === 'catalog';
	const table = catalog ? 'PortalApplicationOrder' : 'PortalSavedLinkOrder';
	const key = catalog ? 'ApplicationId' : 'SavedLinkId';
	const position = catalog ? 'Position' : list === 'pinned' ? 'PinPosition' : 'PersonalPosition';
	const pool = await GetPool();
	await pool
		.request()
		.input('oid', oid)
		.input('instanceId', instanceId)
		.input('previous', JSON.stringify(previous))
		.input('order', JSON.stringify(order))
		.query(
			`
 ${catalog ? beginCatalogChange : beginShortcutTransaction + 'EXEC dbo.ReconcilePortalSavedLinks @oid=@oid;'}
 DECLARE @current TABLE (id int PRIMARY KEY, storageId int NOT NULL, position int NOT NULL);
 INSERT @current ${catalog ? catalogRows : list === 'pinned' ? combinedPinRows : personalRows};
 DECLARE @visible TABLE (id int PRIMARY KEY, listIndex int NOT NULL, position int NOT NULL);
 INSERT @visible
 SELECT c.id,ROW_NUMBER() OVER (ORDER BY c.position)-1,c.position
 FROM @current c INNER JOIN OPENJSON(@previous) p ON c.id=CONVERT(int,p.value);
 IF EXISTS (
  SELECT 1 FROM OPENJSON(@previous) p LEFT JOIN @visible v ON v.id=CONVERT(int,p.value)
  WHERE v.id IS NULL OR v.listIndex<>CONVERT(int,p.[key])
 ) THROW 50004,'Application order changed',1;

 -- Assign the reordered cards to the slots originally occupied by the visible cards.
 UPDATE c SET position=slot.position
 FROM @current c INNER JOIN OPENJSON(@order) desired ON c.id=CONVERT(int,desired.value)
 INNER JOIN @visible slot ON slot.listIndex=CONVERT(int,desired.[key]);

 ${list === 'pinned' ? persistPinOrder('@current') : `MERGE dbo.${table} AS target USING @current AS source ON target.${key}=source.storageId
  WHEN MATCHED AND (target.${position} IS NULL OR target.${position}<>source.position)
   THEN UPDATE SET ${position}=source.position
  WHEN NOT MATCHED THEN INSERT(${key},${position}) VALUES(source.storageId,source.position);`}
 COMMIT;
 `
		)
		.catch((e) => {
			if (e.number === 50004) error(409, 'Application order changed. Try again.');
			throw e;
		});
}
