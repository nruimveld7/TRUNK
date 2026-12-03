import {
	mkdtempSync,
	mkdirSync,
	rmSync,
	statSync,
	writeFileSync,
	readFileSync,
	symlinkSync,
	realpathSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import ssh2 from 'ssh2';
import {
	checkFile,
	deepestMatch,
	FileServerError,
	openSftp,
	readFile,
	testFileServer,
	type FileServerSettings
} from './file-servers';
import { parseFileLink, type FileLink } from '$lib/file-links';

// A throwaway in-process SFTP server exercises the real ssh2 client paths used by TRUNK.
const { Server, utils } = ssh2;
const { STATUS_CODE } = utils.sftp;

let root: string;
let server: InstanceType<typeof Server>;
let port: number;

function local(path: string) {
	return join(root, posix.normalize(path));
}
function attrs(path: string) {
	const s = statSync(path);
	return { mode: s.mode, uid: 0, gid: 0, size: s.size, atime: 0, mtime: 0 };
}

beforeAll(async () => {
	root = realpathSync(mkdtempSync(join(tmpdir(), 'trunk-sftp-')));
	mkdirSync(join(root, 'share/public'), { recursive: true });
	mkdirSync(join(root, 'share/private'), { recursive: true });
	writeFileSync(join(root, 'share/public/spec.pdf'), Buffer.alloc(300_000, 7));
	writeFileSync(join(root, 'share/private/secret.pdf'), 'secret');
	symlinkSync(join(root, 'share/private/secret.pdf'), join(root, 'share/public/escape.pdf'));
	const hostKey = utils.generateKeyPairSync('ed25519').private;
	server = new Server({ hostKeys: [hostKey] }, (client) => {
		client.on('authentication', (ctx) => {
			if (ctx.method === 'password' && ctx.username === 'trunk' && ctx.password === 'secret')
				ctx.accept();
			else ctx.reject(['password']);
		});
		client.on('error', () => undefined);
		client.on('ready', () => {
			client.on('session', (accept) => {
				accept().on('sftp', (acceptSftp) => {
					const sftp = acceptSftp();
					const handles = new Map<number, string>();
					let next = 0;
					sftp.on('REALPATH', (id, path) => {
						try {
							const real = realpathSync(local(path));
							const virtual = real === root ? '/' : real.slice(root.length);
							sftp.name(id, [{ filename: virtual, longname: virtual, attrs: attrs(real) }]);
						} catch {
							sftp.status(id, STATUS_CODE.NO_SUCH_FILE);
						}
					});
					const stat = (id: number, path: string) => {
						try {
							sftp.attrs(id, attrs(local(path)));
						} catch {
							sftp.status(id, STATUS_CODE.NO_SUCH_FILE);
						}
					};
					sftp.on('STAT', stat).on('LSTAT', stat);
					sftp.on('OPEN', (id, path) => {
						const handle = Buffer.alloc(4);
						handle.writeUInt32BE(++next);
						handles.set(next, local(path));
						sftp.handle(id, handle);
					});
					sftp.on('FSTAT', (id, handle) =>
						sftp.attrs(id, attrs(handles.get(handle.readUInt32BE())!))
					);
					sftp.on('READ', (id, handle, offset, length) => {
						const data = readFileSync(handles.get(handle.readUInt32BE())!);
						if (offset >= data.length) return sftp.status(id, STATUS_CODE.EOF);
						sftp.data(id, data.subarray(offset, offset + length));
					});
					sftp.on('CLOSE', (id) => sftp.status(id, STATUS_CODE.OK));
				});
			});
		});
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	port = (server.address() as AddressInfo).port;
});

afterAll(() => {
	server?.close();
	rmSync(root, { recursive: true, force: true });
});

function settings(overrides: Partial<FileServerSettings> = {}): FileServerSettings {
	return {
		host: '127.0.0.1',
		port,
		username: 'trunk',
		password: 'secret',
		rootPath: '/share/public',
		hostKey: null,
		...overrides
	};
}
function link(path: string): FileLink {
	const parsed = parseFileLink(`\\\\nas${path.replaceAll('/', '\\')}`);
	if ('error' in parsed) throw new Error(parsed.error);
	return parsed;
}
async function failure(run: () => Promise<unknown>) {
	try {
		await run();
	} catch (cause) {
		return cause as FileServerError;
	}
	throw new Error('Expected a failure');
}

describe('SFTP file servers', () => {
	it('tests a connection and pins its host key', async () => {
		const { hostKey } = await testFileServer(settings());
		expect(hostKey).toMatch(/^SHA256:/);
		await expect(testFileServer(settings({ hostKey }))).resolves.toEqual({ hostKey });
	});

	it('reports sign-in, host key and folder problems', async () => {
		expect((await failure(() => testFileServer(settings({ password: 'wrong' })))).code).toBe(
			'auth'
		);
		expect((await failure(() => testFileServer(settings({ hostKey: 'SHA256:other' })))).code).toBe(
			'hostkey'
		);
		expect((await failure(() => testFileServer(settings({ rootPath: '/nope' })))).code).toBe(
			'root'
		);
		expect((await failure(() => testFileServer(settings({ port: 1 })))).code).toBe('unreachable');
	});

	it('checks files inside the allowed folder only', async () => {
		const session = await openSftp(settings());
		try {
			await expect(checkFile(session, settings(), link('/share/public/spec.pdf'))).resolves.toEqual(
				{
					path: '/share/public/spec.pdf',
					size: 300_000
				}
			);
			const code = async (path: string) =>
				(await failure(() => checkFile(session, settings(), link(path)))).code;
			expect(await code('/share/public/gone.pdf')).toBe('missing');
			expect(await code('/share/private/secret.pdf')).toBe('outside');
			expect(await code('/share/public/escape.pdf')).toBe('outside');
			mkdirSync(join(root, 'share/public/folder.pdf'), { recursive: true });
			expect(await code('/share/public/folder.pdf')).toBe('folder');
		} finally {
			session.close();
		}
	});

	it('streams file contents', async () => {
		const session = await openSftp(settings());
		try {
			const chunks: Buffer[] = [];
			for await (const chunk of readFile(session, '/share/public/spec.pdf'))
				chunks.push(chunk as Buffer);
			expect(Buffer.concat(chunks).equals(Buffer.alloc(300_000, 7))).toBe(true);
		} finally {
			session.close();
		}
	});

	it('uses the deepest folder entry that contains a path', () => {
		const entries = [{ rootPath: '/' }, { rootPath: '/share' }, { rootPath: '/share/Public' }];
		expect(deepestMatch(entries, '/share/Public/a.pdf')?.rootPath).toBe('/share/Public');
		expect(deepestMatch(entries, '/share/PublicOld/a.pdf')?.rootPath).toBe('/share');
		expect(deepestMatch(entries, '/other/a.pdf')?.rootPath).toBe('/');
		expect(deepestMatch(entries.slice(1), '/other/a.pdf')).toBeUndefined();
	});
});
