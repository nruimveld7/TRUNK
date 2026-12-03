import { randomBytes } from 'node:crypto';
import type { Readable } from 'node:stream';
import { error } from '@sveltejs/kit';
import { GetPool } from './db';
import {
	catalogFileServer,
	checkFile,
	FileServerError,
	openSftp,
	personalFileServer,
	readFile,
	settingsOf,
	withStoredServer,
	type SftpSession,
	type StoredFileServer
} from './file-servers';
import { storeFileStatus } from './portal-resources';
import { parseFileLink, type FileLink } from '$lib/file-links';

// Files stream from SFTP straight to the browser and are never written to disk by TRUNK.
// Clicking a file card first requests a short-lived single-use ticket, which reports problems
// (missing file, busy slot) as JSON instead of a failed browser download.

const ticketLifetimeMs = 60_000;
const idleTimeoutMs = 60_000;
const pieceBytes = 64 * 1024;

type Ticket = {
	oid: string;
	server: StoredFileServer;
	path: string;
	fileName: string;
	size: number;
	expires: number;
};
const tickets = new Map<string, Ticket>();
const downloadingUsers = new Set<string>();

function rate(name: string, fallbackMegabytes: number) {
	const value = Number(process.env[name] ?? fallbackMegabytes);
	// 0 (or an invalid value) disables that limit.
	return Number.isFinite(value) && value > 0 ? value * 1024 * 1024 : Infinity;
}

// Every active download shares the total budget equally, capped by the per-user rate.
const activeStreams = new Set<object>();
function currentRate() {
	return Math.min(
		rate('FILE_DOWNLOAD_RATE_PER_USER', 10),
		rate('FILE_DOWNLOAD_RATE_TOTAL', 25) / Math.max(1, activeStreams.size)
	);
}

function pruneTickets() {
	const now = Date.now();
	for (const [token, ticket] of tickets) if (ticket.expires < now) tickets.delete(token);
}

function busy(): never {
	error(429, 'You already have a download in progress. Wait for it to finish and try again.');
}

async function issue(oid: string, server: StoredFileServer, link: FileLink) {
	if (downloadingUsers.has(oid)) busy();
	const file = await withStoredServer(server, (session, settings) =>
		checkFile(session, settings, link)
	);
	pruneTickets();
	for (const [token, ticket] of tickets) if (ticket.oid === oid) tickets.delete(token);
	const token = randomBytes(24).toString('base64url');
	tickets.set(token, {
		oid,
		server,
		path: file.path,
		fileName: link.fileName,
		size: file.size,
		expires: Date.now() + ticketLifetimeMs
	});
	return token;
}

function fileLinkOf(url: string) {
	const link = parseFileLink(url);
	if ('error' in link) error(400, 'This card is not a file link');
	return link;
}

export async function issueCatalogTicket(oid: string, instanceId: number, applicationId: number) {
	const pool = await GetPool();
	const result = await pool.request().input('instanceId', instanceId).input('id', applicationId)
		.query(`
  SELECT DestinationUrl AS url,StatusEnabled AS statusApi FROM dbo.PortalApplications
  WHERE InstanceId=@instanceId AND ApplicationId=@id`);
	const app = result.recordset[0] as { url: string; statusApi: boolean } | undefined;
	if (!app) error(404, 'Application not found');
	const link = fileLinkOf(app.url);
	try {
		const token = await issue(oid, await catalogFileServer(instanceId, link), link);
		if (app.statusApi) storeFileStatus(applicationId, instanceId, null);
		return token;
	} catch (cause) {
		if (app.statusApi && cause instanceof FileServerError)
			storeFileStatus(applicationId, instanceId, cause);
		throw cause;
	}
}

export async function issuePersonalTicket(oid: string, savedLinkId: number) {
	const pool = await GetPool();
	const result = await pool.request().input('oid', oid).input('id', savedLinkId).query(`
  SELECT DestinationUrl AS url FROM dbo.PortalSavedLinks
  WHERE UserOid=@oid AND SavedLinkId=@id AND PreferredApplicationId IS NULL`);
	const saved = result.recordset[0] as { url: string } | undefined;
	if (!saved) error(404, 'Link not found');
	const link = fileLinkOf(saved.url);
	return issue(oid, await personalFileServer(oid, link), link);
}

function contentDisposition(fileName: string) {
	const fallback = fileName.replace(/[^\x20-\x7e]|["\\]/g, '_');
	return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

export async function startDownload(token: string, oid: string): Promise<Response> {
	const ticket = tickets.get(token);
	tickets.delete(token);
	if (!ticket || ticket.oid !== oid || ticket.expires < Date.now())
		error(410, 'This download link has expired. Click the card again.');
	if (downloadingUsers.has(oid)) busy();
	downloadingUsers.add(oid);

	const marker = {};
	let session: SftpSession | null = null;
	let source: Readable | null = null;
	let idleTimer: ReturnType<typeof setTimeout> | undefined;
	let finished = false;
	const cleanup = () => {
		if (finished) return;
		finished = true;
		clearTimeout(idleTimer);
		activeStreams.delete(marker);
		downloadingUsers.delete(oid);
		source?.destroy();
		session?.close();
	};

	try {
		session = await openSftp(settingsOf(ticket.server));
		source = readFile(session, ticket.path);
	} catch (cause) {
		cleanup();
		throw cause;
	}
	activeStreams.add(marker);
	const chunks = source[Symbol.asyncIterator]() as AsyncIterator<Buffer>;
	let nextSendAt = Date.now();

	const stream = new ReadableStream<Uint8Array>({
		async pull(controller) {
			clearTimeout(idleTimer);
			try {
				let idle: ReturnType<typeof setTimeout> | undefined;
				const next = await Promise.race([
					chunks.next(),
					new Promise<never>((_, reject) => {
						idle = setTimeout(
							() => reject(new Error('File server stopped sending data')),
							idleTimeoutMs
						);
					})
				]).finally(() => clearTimeout(idle));
				if (next.done) {
					cleanup();
					controller.close();
					return;
				}
				for (let offset = 0; offset < next.value.length; offset += pieceBytes) {
					const piece = next.value.subarray(offset, offset + pieceBytes);
					const wait = nextSendAt - Date.now();
					if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
					if (finished) return;
					nextSendAt = Math.max(nextSendAt, Date.now()) + (piece.length / currentRate()) * 1000;
					controller.enqueue(new Uint8Array(piece));
				}
				// A browser that stops reading for the idle period releases the slot.
				idleTimer = setTimeout(() => {
					cleanup();
					controller.error(new Error('Download stalled'));
				}, idleTimeoutMs);
			} catch (cause) {
				cleanup();
				controller.error(cause);
			}
		},
		cancel() {
			cleanup();
		}
	});

	return new Response(stream, {
		headers: {
			'content-type': 'application/octet-stream',
			'content-length': String(ticket.size),
			'content-disposition': contentDisposition(ticket.fileName),
			'x-content-type-options': 'nosniff',
			'content-security-policy': "sandbox; default-src 'none'",
			'cache-control': 'no-store',
			// Stream through nginx instead of letting it buffer the file to disk.
			'x-accel-buffering': 'no'
		}
	});
}

/** JSON body for ticket failures; the browser shows the message in the portal. */
export function ticketFailure(cause: unknown) {
	if (!(cause instanceof FileServerError)) return null;
	const status = cause.isFileProblem
		? 404
		: cause.code === 'config'
			? 503
			: ['no-server', 'personal-off'].includes(cause.code)
				? 409
				: 502;
	return { status, body: { message: cause.message, code: cause.code } };
}
