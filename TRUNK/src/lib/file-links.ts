// Network file links: `\\host\share\folder\file.ext` (or `file://host/share/...`).
// Shared by the browser editors and the server so both agree on what counts as a file link.

export const fileTypes = [
	{ value: 'pdf', label: 'PDF', extensions: ['pdf'] },
	{
		value: 'word',
		label: 'Word',
		extensions: ['doc', 'docx', 'docm', 'dot', 'dotx', 'rtf', 'odt']
	},
	{
		value: 'excel',
		label: 'Excel',
		extensions: ['xls', 'xlsx', 'xlsm', 'xlsb', 'xlt', 'xltx', 'ods']
	},
	{
		value: 'powerpoint',
		label: 'PowerPoint',
		extensions: ['ppt', 'pptx', 'pptm', 'pps', 'ppsx', 'odp']
	},
	{
		value: 'text',
		label: 'Text / CSV',
		extensions: ['txt', 'csv', 'tsv', 'log', 'md', 'json', 'xml']
	},
	{
		value: 'image',
		label: 'Image',
		extensions: ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'tif', 'tiff', 'webp', 'svg']
	},
	{ value: 'archive', label: 'Archive', extensions: ['zip', '7z', 'rar', 'tar', 'gz', 'tgz'] },
	{ value: 'file', label: 'Other File', extensions: [] }
] as const;
export type FileType = (typeof fileTypes)[number]['value'];

export function isFileType(value: unknown): value is FileType {
	return fileTypes.some((type) => type.value === value);
}

export function inferFileType(path: string): FileType {
	const extension = /\.([a-z0-9]{1,8})$/i.exec(path)?.[1]?.toLowerCase() ?? '';
	return (
		fileTypes.find((type) => (type.extensions as readonly string[]).includes(extension))?.value ??
		'file'
	);
}

export type FileLink = {
	/** Lower-case host name or IPv4 address. */
	host: string;
	/** Absolute SFTP path, e.g. `/Engineering/Specs/pump.pdf`. */
	path: string;
	/** Canonical stored form, e.g. `\\nas\Engineering\Specs\pump.pdf`. */
	unc: string;
	fileName: string;
};

const hostPattern =
	/^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;
// Windows-reserved and control characters are never valid in a share path segment.
// eslint-disable-next-line no-control-regex
const invalidSegment = /[\u0000-\u001f\u007f<>:"|?*]/;

export function normalizeHost(value: string) {
	const host = value.trim().toLowerCase();
	return hostPattern.test(host) ? host : null;
}

/** Looks like a file link (used to switch editor modes); does not validate it. */
export function looksLikeFileLink(value: string) {
	const text = value.trim();
	return /^(\\\\|\/\/)[^\\/]/.test(text) || /^file:/i.test(text);
}

/** Parses and normalizes a file link, or returns an error message. */
export function parseFileLink(value: string): FileLink | { error: string } {
	let text = value.trim();
	if (/^file:/i.test(text)) {
		text = text.replace(/^file:\/*/i, '//');
		try {
			text = decodeURIComponent(text);
		} catch {
			return { error: 'The file link contains invalid escape sequences' };
		}
	}
	if (!/^(\\\\|\/\/)/.test(text))
		return { error: 'Use a network path such as \\\\server\\share\\folder\\file.pdf' };
	const parts = text.slice(2).split(/[\\/]+/);
	if (parts.at(-1) === '')
		return { error: 'The file link must end with a file name, not a folder' };
	const host = (parts.shift() ?? '').toLowerCase();
	if (!hostPattern.test(host)) return { error: 'The file link has an invalid server name' };
	if (parts.length < 2)
		return { error: 'Include the share and file name, e.g. \\\\server\\share\\file.pdf' };
	for (const segment of parts) {
		if (!segment || segment === '.' || segment === '..' || invalidSegment.test(segment))
			return { error: 'The file link contains an invalid folder or file name' };
		if (segment.length > 255) return { error: 'A folder or file name in the link is too long' };
	}
	const unc = `\\\\${host}\\${parts.join('\\')}`;
	if (unc.length > 2048) return { error: 'The file link is too long' };
	return { host, path: `/${parts.join('/')}`, unc, fileName: parts.at(-1)! };
}

/** Normalizes a server root folder (`Engineering\Public` → `/Engineering/Public`). */
export function normalizeRootPath(value: string): string | { error: string } {
	const parts = value
		.trim()
		.split(/[\\/]+/)
		.filter(Boolean);
	for (const segment of parts)
		if (segment === '.' || segment === '..' || invalidSegment.test(segment) || segment.length > 255)
			return { error: 'Limit to folder contains an invalid folder name' };
	const root = `/${parts.join('/')}`;
	return root.length > 1024 ? { error: 'Limit to folder is too long' } : root;
}

export function isWithinRoot(path: string, root: string) {
	return root === '/' || path === root || path.startsWith(`${root}/`);
}

export function fileTypeImagePath(base: string, type: string | null | undefined) {
	return `${base}/file-types/${isFileType(type) ? type : 'file'}.svg`;
}
