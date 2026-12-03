SET ANSI_NULLS ON;
GO
SET QUOTED_IDENTIFIER ON;
GO

IF OBJECT_ID('dbo.Users', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.Users (
        UserOid nvarchar(64) NOT NULL PRIMARY KEY,
        FullName nvarchar(200) NULL,
        DisplayName nvarchar(200) NULL,
        Email nvarchar(320) NULL,
        EntraFirstName nvarchar(100) NULL,
        EntraLastName nvarchar(100) NULL,
        DefaultInstanceId int NULL,
        ThemePreference nvarchar(10) NOT NULL DEFAULT 'system' CHECK (ThemePreference IN ('system','dark','light')),
        IsActive bit NOT NULL CONSTRAINT DF_Users_IsActive DEFAULT 1,
        CreatedAt datetime2 NOT NULL CONSTRAINT DF_Users_CreatedAt DEFAULT sysutcdatetime(),
        UpdatedAt datetime2 NULL,
        DeletedAt datetime2 NULL,
        DeletedBy nvarchar(64) NULL
    );
END;
GO


IF OBJECT_ID('dbo.BootstrapManagers', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.BootstrapManagers (
        UserOid nvarchar(64) NOT NULL PRIMARY KEY,
        Source nvarchar(50) NOT NULL CONSTRAINT DF_BootstrapManagers_Source DEFAULT 'env',
        GrantedAt datetime2 NOT NULL CONSTRAINT DF_BootstrapManagers_GrantedAt DEFAULT sysutcdatetime(),
        IsActive bit NOT NULL CONSTRAINT DF_BootstrapManagers_IsActive DEFAULT 1,
        DeletedAt datetime2 NULL,
        DeletedBy nvarchar(64) NULL,
        CONSTRAINT FK_BootstrapManagers_Users FOREIGN KEY (UserOid) REFERENCES dbo.Users(UserOid)
    );
END;
GO

IF OBJECT_ID('dbo.Roles', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.Roles (
        RoleId int IDENTITY(1,1) NOT NULL PRIMARY KEY,
        RoleName nvarchar(50) NOT NULL UNIQUE,
        RoleRank int NOT NULL
    );
END;
GO

MERGE dbo.Roles AS target
USING (
    SELECT v.RoleName, v.RoleRank
    FROM (VALUES
        (N'Member', 1),
        (N'Maintainer', 2),
        (N'Manager', 3)
    ) AS v(RoleName, RoleRank)
) AS source
ON target.RoleName = source.RoleName
WHEN MATCHED THEN
    UPDATE SET RoleRank = source.RoleRank
WHEN NOT MATCHED THEN
    INSERT (RoleName, RoleRank) VALUES (source.RoleName, source.RoleRank);
GO

IF OBJECT_ID('dbo.Instances', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.Instances (
        InstanceId int IDENTITY(1,1) NOT NULL PRIMARY KEY,
        Name nvarchar(200) NOT NULL,
        PlaceholderThemeJson nvarchar(max) NOT NULL,
        IsPublic bit NOT NULL CONSTRAINT DF_Instances_IsPublic DEFAULT 0,
        IsActive bit NOT NULL CONSTRAINT DF_Instances_IsActive DEFAULT 1,
        CreatedAt datetime2 NOT NULL CONSTRAINT DF_Instances_CreatedAt DEFAULT sysutcdatetime(),
        CreatedBy nvarchar(64) NULL,
        UpdatedAt datetime2 NULL,
        UpdatedBy nvarchar(64) NULL
    );
END;
GO

-- Private by default for both existing portals and newly created portals.
-- Only backfill when adding the column; reruns preserve managers' saved choices.
IF COL_LENGTH('dbo.Instances', 'IsPublic') IS NULL
BEGIN
    ALTER TABLE dbo.Instances
    ADD IsPublic bit NOT NULL CONSTRAINT DF_Instances_IsPublic DEFAULT 0 WITH VALUES;
END;
GO

-- Introduce portal URLs and make the directory the initial home for every account.
IF COL_LENGTH('dbo.Instances', 'Endpoint') IS NULL
BEGIN
    SET XACT_ABORT ON;
    BEGIN TRANSACTION;

    ALTER TABLE dbo.Instances ADD Endpoint varchar(63) COLLATE Latin1_General_100_BIN2
        NOT NULL CONSTRAINT DF_Instances_Endpoint DEFAULT ('portal-' + LOWER(CONVERT(varchar(36), NEWID())));
    EXEC(N'CREATE UNIQUE INDEX UX_Instances_Endpoint ON dbo.Instances(Endpoint);');
    UPDATE dbo.Users
    SET DefaultInstanceId = NULL, UpdatedAt = SYSUTCDATETIME()
    WHERE DefaultInstanceId IS NOT NULL;

    COMMIT TRANSACTION;
END;
GO

IF COL_LENGTH('dbo.Instances', 'DirectoryImageVersion') IS NULL
BEGIN
    ALTER TABLE dbo.Instances ADD
        DirectoryImageData varbinary(max) NULL,
        DirectoryImageType varchar(16) NULL,
        DirectoryImageVersion uniqueidentifier NULL;
END;
GO

IF COL_LENGTH('dbo.Instances', 'DirectoryImageName') IS NULL
BEGIN
    ALTER TABLE dbo.Instances ADD DirectoryImageName nvarchar(255) NULL;
END;
GO

IF OBJECT_ID('dbo.PortalDirectoryPins', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.PortalDirectoryPins (
        UserOid nvarchar(64) NOT NULL REFERENCES dbo.Users(UserOid) ON DELETE CASCADE,
        InstanceId int NOT NULL REFERENCES dbo.Instances(InstanceId) ON DELETE CASCADE,
        CONSTRAINT PK_PortalDirectoryPins PRIMARY KEY (UserOid, InstanceId)
    );
    CREATE INDEX IX_PortalDirectoryPins_InstanceId ON dbo.PortalDirectoryPins(InstanceId);
END;
GO

IF COL_LENGTH('dbo.PortalDirectoryPins', 'PinPosition') IS NULL
    ALTER TABLE dbo.PortalDirectoryPins ADD PinPosition int NULL;
GO

IF OBJECT_ID('dbo.CK_Instances_PlaceholderThemeJson_Valid', 'C') IS NULL
BEGIN
    ALTER TABLE dbo.Instances
    ADD CONSTRAINT CK_Instances_PlaceholderThemeJson_Valid CHECK (
        ISJSON(PlaceholderThemeJson) = 1
        AND JSON_VALUE(PlaceholderThemeJson, '$.dark.placeholder') IS NOT NULL
        AND JSON_VALUE(PlaceholderThemeJson, '$.light.placeholder') IS NOT NULL
    );
END;
GO

IF NOT EXISTS (
    SELECT 1
    FROM sys.indexes
    WHERE object_id = OBJECT_ID('dbo.Instances')
      AND name = 'UX_Instances_Name_Active'
)
BEGIN
    CREATE UNIQUE INDEX UX_Instances_Name_Active ON dbo.Instances(Name);
END;
GO


IF OBJECT_ID('dbo.FK_Users_DefaultInstance', 'F') IS NULL
BEGIN
    ALTER TABLE dbo.Users
    ADD CONSTRAINT FK_Users_DefaultInstance FOREIGN KEY (DefaultInstanceId) REFERENCES dbo.Instances(InstanceId);
END;
GO

IF NOT EXISTS (
    SELECT 1
    FROM sys.indexes
    WHERE object_id = OBJECT_ID('dbo.Users')
      AND name = 'IX_Users_DefaultInstanceId'
)
BEGIN
    CREATE INDEX IX_Users_DefaultInstanceId ON dbo.Users(DefaultInstanceId);
END;
GO

IF OBJECT_ID('dbo.InstanceUsers', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.InstanceUsers (
        InstanceUserId bigint IDENTITY(1,1) NOT NULL PRIMARY KEY,
        InstanceId int NOT NULL,
        UserOid nvarchar(64) NOT NULL,
        RoleId int NOT NULL,
        GrantedAt datetime2 NOT NULL CONSTRAINT DF_InstanceUsers_GrantedAt DEFAULT sysutcdatetime(),
        GrantedBy nvarchar(64) NULL,
        CONSTRAINT FK_InstanceUsers_Instances FOREIGN KEY (InstanceId) REFERENCES dbo.Instances(InstanceId),
        CONSTRAINT FK_InstanceUsers_Users FOREIGN KEY (UserOid) REFERENCES dbo.Users(UserOid),
        CONSTRAINT FK_InstanceUsers_Roles FOREIGN KEY (RoleId) REFERENCES dbo.Roles(RoleId)
    );
END;
GO

IF NOT EXISTS (
    SELECT 1
    FROM sys.indexes
    WHERE object_id = OBJECT_ID('dbo.InstanceUsers')
      AND name = 'UX_InstanceUsers_Instance_User_Active'
)
BEGIN
    CREATE UNIQUE INDEX UX_InstanceUsers_Instance_User_Active ON dbo.InstanceUsers(InstanceId, UserOid);
END;
GO

IF NOT EXISTS (
    SELECT 1
    FROM sys.indexes
    WHERE object_id = OBJECT_ID('dbo.InstanceUsers')
      AND name = 'IX_InstanceUsers_UserOid'
)
BEGIN
    CREATE INDEX IX_InstanceUsers_UserOid ON dbo.InstanceUsers(UserOid);
END;
GO


IF OBJECT_ID('dbo.UserSessions', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.UserSessions (
        SessionId uniqueidentifier NOT NULL PRIMARY KEY,
        UserOid nvarchar(64) NOT NULL,
        Email nvarchar(320) NULL,
        Name nvarchar(256) NULL,
        AccessToken nvarchar(max) NOT NULL,
        RefreshToken nvarchar(max) NULL,
        EntraSessionId nvarchar(255) NULL,
        ExpiresAt datetime2 NOT NULL,
        ActiveInstanceId int NULL,
        CreatedAt datetime2 NOT NULL CONSTRAINT DF_UserSessions_CreatedAt DEFAULT sysutcdatetime(),
        CONSTRAINT FK_UserSessions_Users FOREIGN KEY (UserOid) REFERENCES dbo.Users(UserOid),
        CONSTRAINT FK_UserSessions_ActiveInstance FOREIGN KEY (ActiveInstanceId) REFERENCES dbo.Instances(InstanceId)
    );
END;
GO

IF NOT EXISTS (
    SELECT 1
    FROM sys.indexes
    WHERE object_id = OBJECT_ID('dbo.UserSessions')
      AND name = 'IX_UserSessions_UserOid'
)
BEGIN
    CREATE INDEX IX_UserSessions_UserOid ON dbo.UserSessions(UserOid);
END;
GO

-- Portal catalog migration: additive and safe to reapply on existing installations.
IF OBJECT_ID('dbo.PortalCategories', 'U') IS NULL
BEGIN
 CREATE TABLE dbo.PortalCategories (
  CategoryId int IDENTITY PRIMARY KEY, InstanceId int NOT NULL,
  Name nvarchar(80) NOT NULL, Icon nvarchar(20) NOT NULL,
  CONSTRAINT UQ_PortalCategories_Name UNIQUE (InstanceId,Name),
  CONSTRAINT UQ_PortalCategories_Scope UNIQUE (InstanceId,CategoryId),
  CONSTRAINT CK_PortalCategories_Icon CHECK (Icon IN ('calendar','wrench','people','file','chart','factory','grid')),
  CONSTRAINT FK_PortalCategories_Instance FOREIGN KEY (InstanceId) REFERENCES dbo.Instances(InstanceId) ON DELETE CASCADE
 );
END;
GO
IF OBJECT_ID('dbo.PortalApplications', 'U') IS NULL
BEGIN
 CREATE TABLE dbo.PortalApplications (
  ApplicationId int IDENTITY PRIMARY KEY, InstanceId int NOT NULL, CategoryId int NOT NULL,
  Name nvarchar(48) NOT NULL, Description nvarchar(300) NOT NULL,
  DestinationUrl nvarchar(2048) NOT NULL, Color char(7) NOT NULL DEFAULT '#394454',
  BackgroundMode varchar(5) NOT NULL DEFAULT 'color' CHECK (BackgroundMode IN ('color','image','api')),
  StatusEnabled bit NOT NULL DEFAULT 0,
  StatusPath nvarchar(2048) NOT NULL DEFAULT '',
  BackgroundPath nvarchar(2048) NOT NULL DEFAULT '',
  ImageData varbinary(max) NULL, ImageType varchar(20) NULL,
  Version rowversion NOT NULL,
  CONSTRAINT UQ_PortalApplications_Scope UNIQUE (InstanceId,ApplicationId),
  CONSTRAINT FK_PortalApplications_Category FOREIGN KEY (InstanceId,CategoryId) REFERENCES dbo.PortalCategories(InstanceId,CategoryId) ON DELETE CASCADE
 );
END;
GO
IF OBJECT_ID('dbo.PortalPins', 'U') IS NULL
BEGIN
 CREATE TABLE dbo.PortalPins (
  InstanceId int NOT NULL, ApplicationId int NOT NULL, UserOid nvarchar(64) NOT NULL,
  PRIMARY KEY (InstanceId,UserOid,ApplicationId),
  CONSTRAINT FK_PortalPins_Application FOREIGN KEY (InstanceId,ApplicationId) REFERENCES dbo.PortalApplications(InstanceId,ApplicationId) ON DELETE CASCADE,
  CONSTRAINT FK_PortalPins_User FOREIGN KEY (UserOid) REFERENCES dbo.Users(UserOid) ON DELETE CASCADE
 );
END;
GO
IF OBJECT_ID('dbo.PortalResources', 'U') IS NULL
BEGIN
 CREATE TABLE dbo.PortalResources (
  ApplicationId int NOT NULL, Kind varchar(10) NOT NULL CHECK (Kind IN ('status','background')),
  NextFetchAt datetime2 NOT NULL DEFAULT '20000101', Data varbinary(max) NULL,
  ContentType varchar(40) NULL, CheckedAt datetime2 NULL,
  PRIMARY KEY (ApplicationId,Kind),
  CONSTRAINT FK_PortalResources_Application FOREIGN KEY (ApplicationId) REFERENCES dbo.PortalApplications(ApplicationId) ON DELETE CASCADE
 );
END;
GO
IF COL_LENGTH('dbo.PortalApplications','BackgroundRefreshSeconds') IS NULL
 ALTER TABLE dbo.PortalApplications ADD BackgroundRefreshSeconds smallint NULL
  CONSTRAINT CK_PortalApplications_BackgroundRefresh CHECK (BackgroundRefreshSeconds IN (1,2,5,10,15,30,60,120,300,900));
GO
IF COL_LENGTH('dbo.PortalApplications','BackgroundPublisherKey') IS NULL
 ALTER TABLE dbo.PortalApplications ADD BackgroundPublisherKey AS
  CONVERT(binary(32),HASHBYTES('SHA2_256',CASE
   WHEN RIGHT(BackgroundPath,14) COLLATE Latin1_General_100_BIN2=N'/trunk-bg.html' THEN LEFT(BackgroundPath,LEN(BackgroundPath)-14)
   WHEN RIGHT(BackgroundPath,13) COLLATE Latin1_General_100_BIN2 IN (N'/trunk-bg.png',N'/trunk-bg.php') THEN LEFT(BackgroundPath,LEN(BackgroundPath)-13)
  END));
GO
IF OBJECT_ID('dbo.PortalBackgrounds','U') IS NULL
BEGIN
 SET XACT_ABORT ON;
 BEGIN TRANSACTION;
 CREATE TABLE dbo.PortalBackgrounds (
  PublisherKey binary(32) NOT NULL PRIMARY KEY,
  Origin binary(32) NULL,
  LastStartedAt datetime2 NULL, LeaseUntil datetime2 NULL, LeaseToken uniqueidentifier NULL,
  PngCheckedAt datetime2 NULL, RetryAt datetime2 NULL, Failures int NOT NULL DEFAULT 0,
  Data varbinary(max) NULL, ContentType varchar(40) NULL, ContentHash char(64) NULL
 );
 CREATE INDEX IX_PortalBackgrounds_Origin ON dbo.PortalBackgrounds(Origin,LastStartedAt)
  INCLUDE (LeaseUntil);
 CREATE INDEX IX_PortalBackgrounds_Started ON dbo.PortalBackgrounds(LastStartedAt) INCLUDE (LeaseUntil);

 -- Seed the shared cache with the newest usable background for each publisher.
 ;WITH Cached AS (
  SELECT a.BackgroundPublisherKey,r.Data,r.ContentType,r.CheckedAt,
   ROW_NUMBER() OVER(PARTITION BY a.BackgroundPublisherKey ORDER BY r.CheckedAt DESC,a.ApplicationId) AS Position
  FROM dbo.PortalResources r JOIN dbo.PortalApplications a ON a.ApplicationId=r.ApplicationId
  WHERE r.Kind='background' AND r.Data IS NOT NULL AND a.BackgroundMode='api' AND a.BackgroundPublisherKey IS NOT NULL
 )
 INSERT dbo.PortalBackgrounds(PublisherKey,LastStartedAt,PngCheckedAt,Data,ContentType,ContentHash)
 SELECT BackgroundPublisherKey,CheckedAt,CASE WHEN ContentType='image/png' THEN CheckedAt END,Data,ContentType,
  CONVERT(char(64),HASHBYTES('SHA2_256',Data),2)
 FROM Cached WHERE Position=1;
 COMMIT;
END;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id=OBJECT_ID('dbo.PortalBackgrounds') AND name='IX_PortalBackgrounds_Lease')
 CREATE INDEX IX_PortalBackgrounds_Lease ON dbo.PortalBackgrounds(LeaseUntil) INCLUDE (Origin);
GO
IF OBJECT_ID('dbo.PortalPersonalApplications', 'U') IS NULL
BEGIN
 CREATE TABLE dbo.PortalPersonalApplications (
  InstanceId int NOT NULL, UserOid nvarchar(64) NOT NULL, ApplicationId int IDENTITY NOT NULL,
  Name nvarchar(48) NOT NULL, DestinationUrl nvarchar(2048) NOT NULL, Color char(7) NOT NULL,
  Version rowversion NOT NULL,
  CONSTRAINT PK_PortalPersonalApplications PRIMARY KEY (InstanceId,UserOid,ApplicationId),
  CONSTRAINT FK_PortalPersonalApplications_Instance FOREIGN KEY (InstanceId) REFERENCES dbo.Instances(InstanceId) ON DELETE CASCADE,
  CONSTRAINT FK_PortalPersonalApplications_User FOREIGN KEY (UserOid) REFERENCES dbo.Users(UserOid) ON DELETE CASCADE
 );
END;
GO
-- Match requireInstanceReadAccess, including bootstrap access and Managers of inactive instances.
CREATE OR ALTER FUNCTION dbo.PortalReadableInstances(@oid nvarchar(64)) RETURNS TABLE AS RETURN
 SELECT i.InstanceId,i.Name FROM dbo.Instances i
 WHERE (i.IsActive=1 AND i.IsPublic=1)
    OR EXISTS (SELECT 1 FROM dbo.BootstrapManagers b WHERE b.UserOid=@oid AND b.IsActive=1 AND b.DeletedAt IS NULL)
    OR EXISTS (
     SELECT 1 FROM dbo.InstanceUsers u INNER JOIN dbo.Roles r ON r.RoleId=u.RoleId
     WHERE u.UserOid=@oid AND u.InstanceId=i.InstanceId
       AND (r.RoleName='Manager' OR (i.IsActive=1 AND r.RoleName IN ('Member','Maintainer')))
    );
GO
IF OBJECT_ID('dbo.PortalSavedLinks', 'U') IS NULL
BEGIN
 SET XACT_ABORT ON;
 BEGIN TRANSACTION;
 CREATE TABLE dbo.PortalSavedLinks (
  SavedLinkId int IDENTITY NOT NULL PRIMARY KEY, UserOid nvarchar(64) NOT NULL,
  Name nvarchar(48) NOT NULL, DestinationUrl nvarchar(2048) NOT NULL, Color char(7) NOT NULL DEFAULT '#394454',
  DestinationHash binary(32) NOT NULL,
  -- Preserve the saved URL and name after the source application or instance is removed.
  PreferredApplicationId int NULL, Version rowversion NOT NULL,
  CONSTRAINT UQ_PortalSavedLinks_User_Destination UNIQUE (UserOid,DestinationHash),
  CONSTRAINT CK_PortalSavedLinks_DestinationHash CHECK (DestinationHash=HASHBYTES('SHA2_256',DestinationUrl)),
  CONSTRAINT FK_PortalSavedLinks_User FOREIGN KEY (UserOid) REFERENCES dbo.Users(UserOid) ON DELETE CASCADE
 );
 CREATE INDEX IX_PortalSavedLinks_DestinationHash ON dbo.PortalSavedLinks(DestinationHash);

 -- Keep existing pins first, then the oldest personal link for each destination.
 WITH LegacyLinks AS (
  SELECT p.UserOid,a.Name,a.DestinationUrl,'#394454' AS Color,a.ApplicationId AS PreferredApplicationId,
   a.ApplicationId AS SourceId,0 AS SourceOrder
  FROM dbo.PortalPins p INNER JOIN dbo.PortalApplications a
   ON a.InstanceId=p.InstanceId AND a.ApplicationId=p.ApplicationId
  WHERE EXISTS (SELECT 1 FROM dbo.PortalReadableInstances(p.UserOid) i WHERE i.InstanceId=a.InstanceId)
  UNION ALL
  SELECT UserOid,Name,DestinationUrl,Color,NULL,ApplicationId,1 FROM dbo.PortalPersonalApplications
 ), Ranked AS (
  SELECT *,ROW_NUMBER() OVER (PARTITION BY UserOid,HASHBYTES('SHA2_256',DestinationUrl)
   ORDER BY SourceOrder,SourceId) AS Position FROM LegacyLinks
 )
 INSERT dbo.PortalSavedLinks(UserOid,Name,DestinationUrl,DestinationHash,Color,PreferredApplicationId)
 SELECT UserOid,Name,DestinationUrl,HASHBYTES('SHA2_256',DestinationUrl),Color,PreferredApplicationId FROM Ranked WHERE Position=1;
 COMMIT;
END;
GO
CREATE OR ALTER PROCEDURE dbo.ReconcilePortalSavedLinks
 @oid nvarchar(64)=NULL, @url nvarchar(2048)=NULL
AS
BEGIN
 SET NOCOUNT ON;
 DECLARE @hash binary(32)=CONVERT(binary(32),HASHBYTES('SHA2_256',@url));
 UPDATE s SET PreferredApplicationId=source.ApplicationId, Name=COALESCE(source.Name,s.Name), Color='#394454'
 FROM dbo.PortalSavedLinks s
 OUTER APPLY (
  SELECT TOP (1) a.ApplicationId,a.Name
  FROM dbo.PortalApplications a INNER JOIN dbo.PortalReadableInstances(s.UserOid) i ON i.InstanceId=a.InstanceId
  WHERE a.DestinationUrl COLLATE Latin1_General_100_BIN2=s.DestinationUrl COLLATE Latin1_General_100_BIN2
  ORDER BY CASE WHEN a.ApplicationId=s.PreferredApplicationId THEN 0 ELSE 1 END,a.ApplicationId
 ) source
 WHERE (@oid IS NOT NULL OR @hash IS NOT NULL)
   AND (@oid IS NULL OR s.UserOid=@oid) AND (@hash IS NULL OR s.DestinationHash=@hash)
   AND (ISNULL(s.PreferredApplicationId,0)<>ISNULL(source.ApplicationId,0)
    OR (source.ApplicationId IS NOT NULL AND s.Name COLLATE Latin1_General_100_BIN2<>source.Name COLLATE Latin1_General_100_BIN2))
 OPTION (RECOMPILE);
END;
GO
IF OBJECT_ID('dbo.PortalApplicationOrder', 'U') IS NULL
 CREATE TABLE dbo.PortalApplicationOrder (
  ApplicationId int NOT NULL PRIMARY KEY REFERENCES dbo.PortalApplications(ApplicationId) ON DELETE CASCADE,
  Position int NOT NULL
 );
IF OBJECT_ID('dbo.PortalSavedLinkOrder', 'U') IS NULL
 CREATE TABLE dbo.PortalSavedLinkOrder (
  SavedLinkId int NOT NULL PRIMARY KEY REFERENCES dbo.PortalSavedLinks(SavedLinkId) ON DELETE CASCADE,
  PinPosition int NULL,
  PersonalPosition int NULL
 );
GO
-- Seed the reference categories once for existing instances and on instance creation.
IF OBJECT_ID('dbo.TR_PortalCategories_Seed', 'TR') IS NULL
BEGIN
 INSERT dbo.PortalCategories(InstanceId,Name,Icon)
 SELECT i.InstanceId,v.Name,v.Icon FROM dbo.Instances i
 CROSS JOIN (VALUES ('Planning','calendar'),('Assets','wrench'),('People','people'),('Monitoring','chart'),('Resources','file'),('Utilities','factory')) v(Name,Icon)
 WHERE NOT EXISTS (SELECT 1 FROM dbo.PortalCategories c WHERE c.InstanceId=i.InstanceId);
 EXEC('CREATE TRIGGER dbo.TR_PortalCategories_Seed ON dbo.Instances AFTER INSERT AS
 BEGIN SET NOCOUNT ON;
 INSERT dbo.PortalCategories(InstanceId,Name,Icon)
 SELECT i.InstanceId,v.Name,v.Icon FROM inserted i
 CROSS JOIN (VALUES (''Planning'',''calendar''),(''Assets'',''wrench''),(''People'',''people''),(''Monitoring'',''chart''),(''Resources'',''file''),(''Utilities'',''factory'')) v(Name,Icon);
 END');
END;
GO

-- Shared, immutable category icon registry. Icons survive portal and user deletion.
IF OBJECT_ID('dbo.PortalIcons', 'U') IS NULL
BEGIN
 CREATE TABLE dbo.PortalIcons (
  IconKey nvarchar(64) NOT NULL PRIMARY KEY, Name nvarchar(80) NOT NULL UNIQUE,
  Svg nvarchar(max) NOT NULL, IsBuiltIn bit NOT NULL DEFAULT 0,
  CreatedAt datetime2 NOT NULL DEFAULT SYSUTCDATETIME(), CreatedBy nvarchar(64) NULL,
  CONSTRAINT CK_PortalIcons_Size CHECK (DATALENGTH(Svg)<=65536)
 );
END;
GO
IF NOT EXISTS(SELECT 1 FROM dbo.PortalIcons WHERE IconKey=N'calendar')
 INSERT dbo.PortalIcons(IconKey,Name,Svg,IsBuiltIn) VALUES(N'calendar',N'calendar',N'<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18m-12 4h3m4 0h2m-11 4h3"/></svg>',1);
GO
IF NOT EXISTS(SELECT 1 FROM dbo.PortalIcons WHERE IconKey=N'wrench')
 INSERT dbo.PortalIcons(IconKey,Name,Svg,IsBuiltIn) VALUES(N'wrench',N'wrench',N'<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M14 6a6 6 0 0 0-8 8L2 18a2.8 2.8 0 0 0 4 4l4-4a6 6 0 0 0 8-8l-4 4-4-4z"/></svg>',1);
GO
IF NOT EXISTS(SELECT 1 FROM dbo.PortalIcons WHERE IconKey=N'people')
 INSERT dbo.PortalIcons(IconKey,Name,Svg,IsBuiltIn) VALUES(N'people',N'people',N'<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2M17 5a3 3 0 0 1 0 6m1 3a5 5 0 0 1 3 5v1"/></svg>',1);
GO
IF NOT EXISTS(SELECT 1 FROM dbo.PortalIcons WHERE IconKey=N'file')
 INSERT dbo.PortalIcons(IconKey,Name,Svg,IsBuiltIn) VALUES(N'file',N'file',N'<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M5 2h9l5 5v15H5zM14 2v5h5M8 12h8m-8 4h8"/></svg>',1);
GO
IF NOT EXISTS(SELECT 1 FROM dbo.PortalIcons WHERE IconKey=N'chart')
 INSERT dbo.PortalIcons(IconKey,Name,Svg,IsBuiltIn) VALUES(N'chart',N'chart',N'<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20V4m0 16h17M7 16l5-6 4 3 5-8"/></svg>',1);
GO
IF NOT EXISTS(SELECT 1 FROM dbo.PortalIcons WHERE IconKey=N'factory')
 INSERT dbo.PortalIcons(IconKey,Name,Svg,IsBuiltIn) VALUES(N'factory',N'factory',N'<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21V10l6 4V9l6 4V4h6v17zM7 18h2m3 0h2m3 0h2"/></svg>',1);
GO
IF NOT EXISTS(SELECT 1 FROM dbo.PortalIcons WHERE IconKey=N'grid')
 INSERT dbo.PortalIcons(IconKey,Name,Svg,IsBuiltIn) VALUES(N'grid',N'grid',N'<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>',1);
GO
IF OBJECT_ID('dbo.CK_PortalCategories_Icon','C') IS NOT NULL
 ALTER TABLE dbo.PortalCategories DROP CONSTRAINT CK_PortalCategories_Icon;
GO
IF COL_LENGTH('dbo.PortalCategories','Icon')<128
 ALTER TABLE dbo.PortalCategories ALTER COLUMN Icon nvarchar(64) NOT NULL;
GO
IF OBJECT_ID('dbo.FK_PortalCategories_Icon','F') IS NULL
 ALTER TABLE dbo.PortalCategories ADD CONSTRAINT FK_PortalCategories_Icon FOREIGN KEY (Icon) REFERENCES dbo.PortalIcons(IconKey);
GO

-- Match Microsoft logout notifications to verified provider sessions.
IF COL_LENGTH('dbo.UserSessions', 'EntraSessionId') IS NULL
BEGIN
    ALTER TABLE dbo.UserSessions ADD EntraSessionId nvarchar(255) NULL;
END;
GO

-- Network file links: per-portal SFTP servers, file-type card backgrounds and personal file links.
IF OBJECT_ID('dbo.PortalFileServers', 'U') IS NULL
BEGIN
 CREATE TABLE dbo.PortalFileServers (
  FileServerId int IDENTITY NOT NULL PRIMARY KEY,
  InstanceId int NOT NULL,
  Host nvarchar(253) COLLATE Latin1_General_100_CI_AS NOT NULL,
  Port int NOT NULL CONSTRAINT DF_PortalFileServers_Port DEFAULT 22,
  Protocol varchar(8) NOT NULL CONSTRAINT DF_PortalFileServers_Protocol DEFAULT 'sftp',
  Username nvarchar(128) NOT NULL,
  PasswordCipher varbinary(1024) NOT NULL,
  RootPath nvarchar(1024) NOT NULL CONSTRAINT DF_PortalFileServers_RootPath DEFAULT N'/',
  AllowPersonal bit NOT NULL CONSTRAINT DF_PortalFileServers_AllowPersonal DEFAULT 0,
  HostKey varchar(64) NULL, HostKeyTrustedAt datetime2 NULL,
  LastResult varchar(16) NULL, LastCheckedAt datetime2 NULL,
  CreatedAt datetime2 NOT NULL CONSTRAINT DF_PortalFileServers_CreatedAt DEFAULT SYSUTCDATETIME(),
  CreatedBy nvarchar(64) NULL, UpdatedAt datetime2 NULL, UpdatedBy nvarchar(64) NULL,
  Version rowversion NOT NULL,
  CONSTRAINT UQ_PortalFileServers_Host UNIQUE (InstanceId,Host),
  CONSTRAINT CK_PortalFileServers_Protocol CHECK (Protocol IN ('sftp')),
  CONSTRAINT CK_PortalFileServers_Port CHECK (Port BETWEEN 1 AND 65535),
  CONSTRAINT FK_PortalFileServers_Instance FOREIGN KEY (InstanceId) REFERENCES dbo.Instances(InstanceId) ON DELETE CASCADE
 );
END;
GO
IF COL_LENGTH('dbo.PortalApplications','FileType') IS NULL
 ALTER TABLE dbo.PortalApplications ADD FileType varchar(12) NULL;
GO
IF COL_LENGTH('dbo.PortalSavedLinks','FileType') IS NULL
 ALTER TABLE dbo.PortalSavedLinks ADD FileType varchar(12) NULL;
GO
-- Allow the File Type background source. The original inline check constraint has a generated name.
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name='CK_PortalApplications_BackgroundMode')
BEGIN
 DECLARE @constraint sysname, @sql nvarchar(400);
 SELECT @constraint=cc.name FROM sys.check_constraints cc
 JOIN sys.columns c ON c.object_id=cc.parent_object_id AND c.column_id=cc.parent_column_id
 WHERE cc.parent_object_id=OBJECT_ID('dbo.PortalApplications') AND c.name='BackgroundMode';
 IF @constraint IS NOT NULL
 BEGIN
  SET @sql=N'ALTER TABLE dbo.PortalApplications DROP CONSTRAINT '+QUOTENAME(@constraint);
  EXEC(@sql);
 END;
 ALTER TABLE dbo.PortalApplications ADD CONSTRAINT CK_PortalApplications_BackgroundMode
  CHECK (BackgroundMode IN ('color','image','api','file'));
END;
GO
-- A friendly name for each file server; servers are often reached by IP address.
IF COL_LENGTH('dbo.PortalFileServers','Name') IS NULL
 ALTER TABLE dbo.PortalFileServers ADD Name nvarchar(80) NULL;
GO
UPDATE dbo.PortalFileServers SET Name=Host WHERE Name IS NULL;
GO
-- One host may appear several times with different folders; cards use the deepest matching folder.
-- ScopeKey is a plain column filled by the app: indexed computed columns would make every write,
-- including cascading portal deletes, depend on session SET options.
IF OBJECT_ID('dbo.UQ_PortalFileServers_Host','UQ') IS NOT NULL
 ALTER TABLE dbo.PortalFileServers DROP CONSTRAINT UQ_PortalFileServers_Host;
GO
IF EXISTS (SELECT 1 FROM sys.computed_columns WHERE object_id=OBJECT_ID('dbo.PortalFileServers') AND name='ScopeKey')
BEGIN
 IF OBJECT_ID('dbo.UQ_PortalFileServers_Scope','UQ') IS NOT NULL
  ALTER TABLE dbo.PortalFileServers DROP CONSTRAINT UQ_PortalFileServers_Scope;
 ALTER TABLE dbo.PortalFileServers DROP COLUMN ScopeKey;
END;
GO
IF COL_LENGTH('dbo.PortalFileServers','ScopeKey') IS NULL
 ALTER TABLE dbo.PortalFileServers ADD ScopeKey binary(32) NULL;
GO
UPDATE dbo.PortalFileServers
SET ScopeKey=CONVERT(binary(32),HASHBYTES('SHA2_256',LOWER(Host COLLATE DATABASE_DEFAULT)+N'|'+LOWER(RootPath)))
WHERE ScopeKey IS NULL;
GO
IF OBJECT_ID('dbo.UQ_PortalFileServers_Scope','UQ') IS NULL
BEGIN
 ALTER TABLE dbo.PortalFileServers ALTER COLUMN ScopeKey binary(32) NOT NULL;
 ALTER TABLE dbo.PortalFileServers ADD CONSTRAINT UQ_PortalFileServers_Scope UNIQUE (InstanceId,ScopeKey);
END;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id=OBJECT_ID('dbo.PortalFileServers') AND name='IX_PortalFileServers_Host')
 CREATE INDEX IX_PortalFileServers_Host ON dbo.PortalFileServers(InstanceId,Host);
GO
