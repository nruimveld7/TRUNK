IF COL_LENGTH('dbo.UserSessions', 'EntraSessionId') IS NULL
BEGIN
    ALTER TABLE dbo.UserSessions ADD EntraSessionId nvarchar(255) NULL;
END;
GO
