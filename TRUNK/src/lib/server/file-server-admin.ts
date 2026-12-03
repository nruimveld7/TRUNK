import { error, json } from '@sveltejs/kit';
import { GetPool } from './db';
import { text, positiveId, storedFileLink, versionToken } from './portal-validation';
import {
	encryptPassword,
	FileServerError,
	passwordCipherType,
	storedFileServer,
	testFileServer,
	decryptPassword,
	deepestMatch,
	type FileServerSettings
} from './file-servers';
import { normalizeHost, normalizeRootPath } from '$lib/file-links';

// File Servers dialog: per-portal SFTP credentials managed by Maintainers and Managers.

export type FileServerSummary = {
	id: number;
	name: string;
	host: string;
	port: number;
	username: string;
	rootPath: string;
	allowPersonal: boolean;
	hostKey: string | null;
	hostKeyTrustedAt: string | null;
	lastResult: string | null;
	lastCheckedAt: string | null;
	version: string;
	catalogLinks: number;
	personalLinks: number;
};

export async function listFileServers(instanceId: number) {
	const pool = await GetPool();
	const result = await pool.request().input('instanceId', instanceId).query(`
  SELECT s.FileServerId AS id,COALESCE(s.Name,s.Host COLLATE DATABASE_DEFAULT) AS name,s.Host AS host,s.Port AS port,
   s.Username AS username,s.RootPath AS rootPath,s.AllowPersonal AS allowPersonal,s.HostKey AS hostKey,
   CONVERT(varchar(33),s.HostKeyTrustedAt,126) AS hostKeyTrustedAt,s.LastResult AS lastResult,
   CONVERT(varchar(33),s.LastCheckedAt,126) AS lastCheckedAt,
   CONVERT(varchar(18),CONVERT(binary(8),s.Version),1) AS version
  FROM dbo.PortalFileServers s WHERE s.InstanceId=@instanceId
  ORDER BY COALESCE(s.Name,s.Host COLLATE DATABASE_DEFAULT),s.Host,s.RootPath;
  SELECT IsPublic AS isPublic FROM dbo.Instances WHERE InstanceId=@instanceId;
  SELECT DestinationUrl AS url FROM dbo.PortalApplications
  WHERE InstanceId=@instanceId AND DestinationUrl LIKE N'\\\\%';
  SELECT DestinationUrl AS url FROM dbo.PortalSavedLinks
  WHERE PreferredApplicationId IS NULL AND DestinationUrl LIKE N'\\\\%';`);
	const [rows, instance, catalogUrls, personalUrls] = result.recordsets as unknown as [
		Omit<FileServerSummary, 'catalogLinks' | 'personalLinks'>[],
		Array<{ isPublic: boolean }>,
		Array<{ url: string }>,
		Array<{ url: string }>
	];
	const servers: FileServerSummary[] = rows.map((s) => ({
		...s,
		allowPersonal: Boolean(s.allowPersonal),
		catalogLinks: 0,
		personalLinks: 0
	}));
	// Attribute each link to the entry that serves it: the deepest folder containing its path.
	const tally = (urls: Array<{ url: string }>, key: 'catalogLinks' | 'personalLinks') => {
		for (const { url } of urls) {
			const link = storedFileLink(url);
			if (!link) continue;
			const server = deepestMatch(
				servers.filter((s) => s.host === link.host),
				link.path
			);
			if (server && (key === 'catalogLinks' || server.allowPersonal)) server[key]++;
		}
	};
	tally(catalogUrls, 'catalogLinks');
	tally(personalUrls, 'personalLinks');
	return { servers, portalIsPublic: Boolean(instance[0]?.isPublic) };
}

type ServerInput = Omit<FileServerSettings, 'password' | 'hostKey'> & {
	name: string;
	password: string | null;
	allowPersonal: boolean;
};

export function serverInput(body: Record<string, unknown>): ServerInput {
	const name = text(body.name, 80, 'name');
	const host = normalizeHost(text(body.host, 253, 'host'));
	if (!host) error(400, 'Enter a server name or IPv4 address, without \\\\ or a path');
	const port = body.port === undefined || body.port === '' ? 22 : Number(body.port);
	if (!Number.isInteger(port) || port < 1 || port > 65535)
		error(400, 'Enter a port from 1 to 65535');
	const username = text(body.username, 128, 'username');
	const password =
		typeof body.password === 'string' && body.password !== ''
			? body.password.length > 512
				? error(400, 'Password is too long')
				: body.password
			: null;
	const root = normalizeRootPath(typeof body.rootPath === 'string' ? body.rootPath : '');
	if (typeof root !== 'string') error(400, root.error);
	if (typeof body.allowPersonal !== 'boolean') error(400, 'Invalid My Applications setting');
	return {
		name,
		host,
		port,
		username,
		password,
		rootPath: root,
		allowPersonal: body.allowPersonal
	};
}

function testFailure(cause: unknown) {
	if (!(cause instanceof FileServerError)) throw cause;
	return json(
		{ message: cause.message, code: cause.code, hostKey: cause.presentedHostKey },
		{ status: 400 }
	);
}

/** Resolves the password to use: the one typed, or the saved one when editing. */
async function passwordFor(instanceId: number, input: ServerInput, id: number | null) {
	if (input.password !== null) return input.password;
	if (id === null) error(400, 'Enter the password for this account');
	const saved = await storedFileServer(instanceId, id);
	if (!saved) error(404, 'File server not found');
	return decryptPassword(saved.passwordCipher);
}

/** Test Connection: accepts any host key and reports whether it differs from the trusted one. */
export async function testServerRequest(instanceId: number, body: Record<string, unknown>) {
	const input = serverInput(body);
	const id = body.id == null ? null : positiveId(body.id);
	const saved = id === null ? null : await storedFileServer(instanceId, id);
	try {
		const password = await passwordFor(instanceId, input, id);
		const { hostKey } = await testFileServer({ ...input, password, hostKey: null });
		const previous = saved && saved.host === input.host ? saved.hostKey : null;
		return json({
			ok: true,
			hostKey,
			previousHostKey: previous,
			hostKeyChanged: !!previous && previous !== hostKey
		});
	} catch (cause) {
		return testFailure(cause);
	}
}

export async function saveServerRequest(
	instanceId: number,
	userOid: string,
	body: Record<string, unknown>,
	id: number | null
) {
	const input = serverInput(body);
	const version = id === null ? null : versionToken(body.version);
	const saved = id === null ? null : await storedFileServer(instanceId, id);
	if (id !== null && !saved) error(404, 'File server not found');
	let hostKey: string;
	let password: string;
	try {
		password = await passwordFor(instanceId, input, id);
		({ hostKey } = await testFileServer({ ...input, password, hostKey: null }));
	} catch (cause) {
		return testFailure(cause);
	}
	// A changed key on the same host must be accepted explicitly; a new host is trusted on first use.
	const previous = saved && saved.host === input.host ? saved.hostKey : null;
	if (previous && previous !== hostKey && body.trustHostKey !== hostKey)
		return json(
			{
				code: 'hostkey',
				message: `${input.host}'s host key has changed. Review it and choose Trust New Key to save.`,
				hostKey,
				previousHostKey: previous
			},
			{ status: 409 }
		);
	const pool = await GetPool();
	const request = pool
		.request()
		.input('instanceId', instanceId)
		.input('id', id)
		.input('version', version)
		.input('name', input.name)
		.input('host', input.host)
		.input('port', input.port)
		.input('username', input.username)
		.input('cipher', passwordCipherType(), encryptPassword(password))
		.input('rootPath', input.rootPath)
		.input('allowPersonal', input.allowPersonal)
		.input('hostKey', hostKey)
		.input('keyChanged', previous !== hostKey)
		.input('oid', userOid);
	const result = await request
		.query(
			id === null
				? `INSERT dbo.PortalFileServers(InstanceId,ScopeKey,Name,Host,Port,Username,PasswordCipher,RootPath,AllowPersonal,
     HostKey,HostKeyTrustedAt,LastResult,LastCheckedAt,CreatedBy)
    OUTPUT INSERTED.FileServerId AS id
    VALUES(@instanceId,CONVERT(binary(32),HASHBYTES('SHA2_256',LOWER(@host)+N'|'+LOWER(@rootPath))),@name,@host,@port,@username,@cipher,@rootPath,@allowPersonal,@hostKey,SYSUTCDATETIME(),'ok',SYSUTCDATETIME(),@oid);`
				: `UPDATE dbo.PortalFileServers SET ScopeKey=CONVERT(binary(32),HASHBYTES('SHA2_256',LOWER(@host)+N'|'+LOWER(@rootPath))),Name=@name,Host=@host,Port=@port,Username=@username,PasswordCipher=@cipher,
     RootPath=@rootPath,AllowPersonal=@allowPersonal,HostKey=@hostKey,
     HostKeyTrustedAt=CASE WHEN @keyChanged=1 THEN SYSUTCDATETIME() ELSE HostKeyTrustedAt END,
     LastResult='ok',LastCheckedAt=SYSUTCDATETIME(),UpdatedAt=SYSUTCDATETIME(),UpdatedBy=@oid
    OUTPUT INSERTED.FileServerId AS id
    WHERE InstanceId=@instanceId AND FileServerId=@id
     AND CONVERT(varchar(18),CONVERT(binary(8),Version),1)=@version;`
		)
		.catch((e) => {
			if (e.number === 2627 || e.number === 2601)
				error(
					409,
					`This portal already has a file server for ${input.host} with ${input.rootPath === '/' ? 'no folder limit' : `the folder ${input.rootPath}`}`
				);
			throw e;
		});
	if (!result.recordset[0]) error(409, 'File server changed. Reload and try again.');
	return json({ id: result.recordset[0].id }, { status: id === null ? 201 : 200 });
}

export async function deleteServer(instanceId: number, id: number, version: string) {
	const pool = await GetPool();
	const result = await pool
		.request()
		.input('instanceId', instanceId)
		.input('id', id)
		.input('version', version).query(`
  DELETE dbo.PortalFileServers OUTPUT DELETED.FileServerId AS id
  WHERE InstanceId=@instanceId AND FileServerId=@id AND CONVERT(varchar(18),CONVERT(binary(8),Version),1)=@version`);
	if (!result.recordset[0]) error(409, 'File server changed. Reload and try again.');
}
