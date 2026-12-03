import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import mssql from 'mssql';
import { error } from '@sveltejs/kit';
import { Client, type SFTPWrapper } from 'ssh2';
import type { Readable } from 'node:stream';
import { GetPool } from './db';
import { isWithinRoot, type FileLink } from '$lib/file-links';

// TRUNK connects only to SFTP servers that a portal's Maintainers configured. Credentials are
// encrypted at rest with FILE_SERVER_KEY and never returned to the browser.

export type FileServerResult =
	| 'ok'
	| 'unreachable'
	| 'auth'
	| 'hostkey'
	| 'root'
	| 'missing'
	| 'folder'
	| 'outside'
	| 'denied'
	| 'no-server'
	| 'personal-off'
	| 'config'
	| 'error';

export class FileServerError extends Error {
	constructor(
		readonly code: FileServerResult,
		message: string,
		readonly presentedHostKey: string | null = null
	) {
		super(message);
	}
	/** Whether the error describes the file rather than the server (used for card status). */
	get isFileProblem() {
		return ['missing', 'folder', 'outside', 'denied'].includes(this.code);
	}
}

export type FileServerSettings = {
	host: string;
	port: number;
	username: string;
	password: string;
	rootPath: string;
	hostKey: string | null;
};

export type StoredFileServer = Omit<FileServerSettings, 'password'> & {
	id: number;
	instanceId: number;
	allowPersonal: boolean;
	passwordCipher: Buffer;
	lastResult: FileServerResult | null;
};

// ---------------------------------------------------------------- credentials

function encryptionKey() {
	const secret = process.env.FILE_SERVER_KEY?.trim();
	if (!secret || secret.length < 16)
		throw new FileServerError(
			'config',
			'File servers are not configured on this TRUNK server (FILE_SERVER_KEY is missing).'
		);
	return createHash('sha256').update(secret).digest();
}

export function encryptPassword(password: string): Buffer {
	const iv = randomBytes(12);
	const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
	const data = Buffer.concat([cipher.update(password, 'utf8'), cipher.final()]);
	return Buffer.concat([Buffer.from([1]), iv, cipher.getAuthTag(), data]);
}

export function decryptPassword(value: Buffer): string {
	try {
		if (value[0] !== 1) throw new Error('Unknown format');
		const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), value.subarray(1, 13));
		decipher.setAuthTag(value.subarray(13, 29));
		return Buffer.concat([decipher.update(value.subarray(29)), decipher.final()]).toString('utf8');
	} catch (cause) {
		if (cause instanceof FileServerError) throw cause;
		throw new FileServerError(
			'config',
			'The saved password for this file server cannot be read. Re-enter it in File Servers.'
		);
	}
}

// ---------------------------------------------------------------- SFTP

export function hostKeyFingerprint(key: Buffer) {
	return `SHA256:${createHash('sha256').update(key).digest('base64').replace(/=+$/, '')}`;
}

export type SftpSession = {
	sftp: SFTPWrapper;
	hostKey: string;
	close: () => void;
};

const connectTimeoutMs = 10_000;

export function openSftp(server: FileServerSettings): Promise<SftpSession> {
	return new Promise((resolve, reject) => {
		const conn = new Client();
		let presented: string | null = null;
		let settled = false;
		const fail = (error: FileServerError) => {
			if (settled) return;
			settled = true;
			conn.end();
			reject(error);
		};
		conn.on('keyboard-interactive', (_name, _instructions, _lang, prompts, finish) =>
			finish(prompts.map(() => server.password))
		);
		conn.on('ready', () => {
			conn.sftp((err, sftp) => {
				if (err)
					return fail(new FileServerError('error', `${server.host} refused the SFTP session.`));
				settled = true;
				resolve({ sftp, hostKey: presented!, close: () => conn.end() });
			});
		});
		conn.on('error', (err: Error & { level?: string; code?: string }) => {
			if (presented && server.hostKey && presented !== server.hostKey)
				return fail(
					new FileServerError(
						'hostkey',
						`${server.host}'s host key has changed. A maintainer must review it in File Servers.`,
						presented
					)
				);
			if (err.level === 'client-authentication')
				return fail(new FileServerError('auth', `Sign-in to ${server.host} failed.`, presented));
			fail(new FileServerError('unreachable', `Couldn't reach ${server.host}.`, presented));
		});
		conn.on('close', () =>
			fail(new FileServerError('unreachable', `Couldn't reach ${server.host}.`))
		);
		try {
			conn.connect({
				host: server.host,
				port: server.port,
				username: server.username,
				password: server.password,
				tryKeyboard: true,
				readyTimeout: connectTimeoutMs,
				keepaliveInterval: 15_000,
				hostVerifier: (key: Buffer) => {
					presented = hostKeyFingerprint(key);
					return !server.hostKey || presented === server.hostKey;
				}
			});
		} catch {
			fail(new FileServerError('unreachable', `Couldn't reach ${server.host}.`));
		}
	});
}

type SftpError = Error & { code?: number | string };

function sftpCall<T>(run: (done: (err: SftpError | null | undefined, value?: T) => void) => void) {
	return new Promise<T>((resolve, reject) =>
		run((err, value) => (err ? reject(err) : resolve(value as T)))
	);
}

const NO_SUCH_FILE = 2;
const PERMISSION_DENIED = 3;

async function resolveRoot(session: SftpSession, host: string, root: string) {
	try {
		const real = await sftpCall<string>((done) => session.sftp.realpath(root, done));
		const stats = await sftpCall<{ isDirectory(): boolean }>((done) =>
			session.sftp.stat(real, done)
		);
		if (!stats.isDirectory()) throw new Error('Not a folder');
		return real.replace(/\/+$/, '') || '/';
	} catch {
		throw new FileServerError(
			'root',
			`The folder ${root} doesn't exist on ${host} or this account can't read it.`
		);
	}
}

export type CheckedFile = { path: string; size: number };

/** Confirms a path is a readable file inside the server's allowed folder (symlinks included). */
export async function checkFile(
	session: SftpSession,
	server: FileServerSettings,
	link: FileLink
): Promise<CheckedFile> {
	const outside = new FileServerError(
		'outside',
		`That path is outside the folder ${server.host} allows.`
	);
	if (!isWithinRoot(link.path, server.rootPath)) throw outside;
	const root = await resolveRoot(session, server.host, server.rootPath);
	let stats: { isFile(): boolean; isDirectory(): boolean; size: number };
	let real: string;
	try {
		stats = await sftpCall((done) => session.sftp.stat(link.path, done));
		real = await sftpCall<string>((done) => session.sftp.realpath(link.path, done));
	} catch (cause) {
		const code = (cause as SftpError).code;
		if (code === PERMISSION_DENIED)
			throw new FileServerError('denied', `The ${server.host} account can't read that file.`);
		if (code === NO_SUCH_FILE)
			throw new FileServerError('missing', `File not found on ${server.host}.`);
		throw new FileServerError('error', `${server.host} couldn't look up that file.`);
	}
	if (!isWithinRoot(real, root)) throw outside;
	if (stats.isDirectory())
		throw new FileServerError('folder', 'That path is a folder, not a file.');
	if (!stats.isFile()) throw new FileServerError('missing', `File not found on ${server.host}.`);
	return { path: real, size: stats.size };
}

export function readFile(session: SftpSession, path: string): Readable {
	return session.sftp.createReadStream(path, { highWaterMark: 64 * 1024 }) as unknown as Readable;
}

/** Runs one SFTP session, always closing it. */
export async function withSftp<T>(
	server: FileServerSettings,
	run: (session: SftpSession) => Promise<T>
) {
	const session = await openSftp(server);
	try {
		return await run(session);
	} finally {
		session.close();
	}
}

/** Tests settings typed into File Servers: sign-in, host key and Limit to folder. */
export async function testFileServer(server: FileServerSettings) {
	return withSftp(server, async (session) => {
		await resolveRoot(session, server.host, server.rootPath);
		return { hostKey: session.hostKey };
	});
}

// ---------------------------------------------------------------- storage

const serverColumns = (t = '') =>
	`${t}FileServerId AS id,${t}InstanceId AS instanceId,${t}Host AS host,${t}Port AS port,
 ${t}Username AS username,${t}RootPath AS rootPath,${t}AllowPersonal AS allowPersonal,${t}HostKey AS hostKey,
 ${t}PasswordCipher AS passwordCipher,${t}LastResult AS lastResult`;

function stored(row: StoredFileServer): StoredFileServer {
	return { ...row, allowPersonal: Boolean(row.allowPersonal) };
}

export function settingsOf(server: StoredFileServer): FileServerSettings {
	return {
		host: server.host,
		port: server.port,
		username: server.username,
		password: decryptPassword(server.passwordCipher),
		rootPath: server.rootPath,
		hostKey: server.hostKey
	};
}

export async function storedFileServer(instanceId: number, id: number) {
	const pool = await GetPool();
	const result = await pool.request().input('instanceId', instanceId).input('id', id).query(`
  SELECT ${serverColumns()} FROM dbo.PortalFileServers WHERE InstanceId=@instanceId AND FileServerId=@id`);
	const row = result.recordset[0] as StoredFileServer | undefined;
	return row ? stored(row) : null;
}

/** The entry with the deepest Limit to folder that contains the path, if any. */
export function deepestMatch<T extends { rootPath: string }>(servers: T[], path: string) {
	return servers
		.filter((server) => isWithinRoot(path, server.rootPath))
		.sort((a, b) => b.rootPath.length - a.rootPath.length)[0];
}

/** The server a catalog card in this portal uses: the deepest folder containing its path. */
export async function catalogFileServer(instanceId: number, link: FileLink) {
	const pool = await GetPool();
	const result = await pool.request().input('instanceId', instanceId).input('host', link.host)
		.query(`
  SELECT ${serverColumns()} FROM dbo.PortalFileServers WHERE InstanceId=@instanceId AND Host=@host`);
	const rows = (result.recordset as StoredFileServer[]).map(stored);
	if (!rows.length)
		throw new FileServerError(
			'no-server',
			`No file server is configured for ${link.host}. Add one with the File Servers button.`
		);
	const match = deepestMatch(rows, link.path);
	if (!match)
		throw new FileServerError(
			'outside',
			`That path is outside every folder configured for ${link.host}.`
		);
	return match;
}

/**
 * The server a user's My Applications link uses. In each portal the user can read, the deepest
 * folder containing the path decides; it must allow personal links. A deeper entry that does not
 * allow them is never bypassed through a broader one.
 */
export async function personalFileServer(oid: string, link: FileLink) {
	const pool = await GetPool();
	const result = await pool.request().input('oid', oid).input('host', link.host).query(`
  SELECT ${serverColumns('s.')}
  FROM dbo.PortalFileServers s JOIN dbo.PortalReadableInstances(@oid) i ON i.InstanceId=s.InstanceId
  WHERE s.Host=@host ORDER BY s.InstanceId,s.FileServerId`);
	const rows = (result.recordset as StoredFileServer[]).map(stored);
	if (!rows.length)
		throw new FileServerError(
			'no-server',
			`No file server you can use is configured for ${link.host}.`
		);
	const matches = [...new Set(rows.map((row) => row.instanceId))]
		.map((instanceId) =>
			deepestMatch(
				rows.filter((row) => row.instanceId === instanceId),
				link.path
			)
		)
		.filter((row): row is StoredFileServer => row !== undefined);
	const allowed = matches.find((row) => row.allowPersonal);
	if (allowed) return allowed;
	if (matches.length)
		throw new FileServerError(
			'personal-off',
			`That folder on ${link.host} isn't available for My Applications. Ask a portal maintainer to allow it.`
		);
	throw new FileServerError('outside', `That path is outside the folders ${link.host} allows.`);
}

/** Records the latest outcome for the File Servers list; never fails the caller. */
export function recordFileServerResult(id: number, outcome: FileServerResult) {
	// A missing or unreadable file still means the server itself worked.
	const serverProblems: FileServerResult[] = ['unreachable', 'auth', 'hostkey', 'root', 'error'];
	if (outcome === 'config' || outcome === 'no-server' || outcome === 'personal-off') return;
	const result = serverProblems.includes(outcome) ? outcome : 'ok';
	void GetPool()
		.then((pool) =>
			pool
				.request()
				.input('id', id)
				.input('result', result)
				.query(
					`UPDATE dbo.PortalFileServers SET LastResult=@result,LastCheckedAt=SYSUTCDATETIME() WHERE FileServerId=@id`
				)
		)
		.catch(() => undefined);
}

/** Opens a session for a stored server and records whether the server itself worked. */
export async function withStoredServer<T>(
	server: StoredFileServer,
	run: (session: SftpSession, settings: FileServerSettings) => Promise<T>
) {
	const settings = settingsOf(server);
	try {
		const value = await withSftp(settings, (session) => run(session, settings));
		recordFileServerResult(server.id, 'ok');
		return value;
	} catch (cause) {
		if (cause instanceof FileServerError) recordFileServerResult(server.id, cause.code);
		throw cause;
	}
}

export const passwordCipherType = () => mssql.VarBinary(1024);

function rejectSave(cause: unknown): never {
	if (cause instanceof FileServerError) error(400, cause.message);
	throw cause;
}

/** Save-time check for a catalog file card; fails the save with a specific message. */
export async function verifyCatalogFile(instanceId: number, link: FileLink) {
	try {
		const server = await catalogFileServer(instanceId, link);
		await withStoredServer(server, (session, settings) => checkFile(session, settings, link));
	} catch (cause) {
		rejectSave(cause);
	}
}

/** Save-time check for a My Applications file link. */
export async function verifyPersonalFile(oid: string, link: FileLink) {
	try {
		const server = await personalFileServer(oid, link);
		await withStoredServer(server, (session, settings) => checkFile(session, settings, link));
	} catch (cause) {
		rejectSave(cause);
	}
}
