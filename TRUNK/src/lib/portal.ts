import { portalDirectoryImagePath, portalPath } from '$lib/utils/portal-path';
export const icons = ['calendar', 'wrench', 'people', 'file', 'chart', 'factory', 'grid'] as const;
export const integrationSuffix = {
	status: '/trunk-status.json',
	statusPhp: '/trunk-status.php',
	background: '/trunk-bg.png',
	backgroundHtml: '/trunk-bg.html',
	backgroundPhp: '/trunk-bg.php'
} as const;
export type IntegrationKind = keyof typeof integrationSuffix;
export const statusIntegrations = ['statusPhp', 'status'] as const;
export function statusIntegration(path: string | undefined) {
	return path?.endsWith(integrationSuffix.statusPhp) ? 'statusPhp' : 'status';
}
export const htmlBackgroundIntegrations = ['backgroundHtml', 'backgroundPhp'] as const;
export const backgroundIntegrations = [...htmlBackgroundIntegrations, 'background'] as const;
export const backgroundRefreshIntervals = [1, 2, 5, 10, 15, 30, 60, 120, 300, 900] as const;
export const defaultBackgroundRefreshSeconds = 60;
export type BackgroundRefreshInterval = (typeof backgroundRefreshIntervals)[number];
export function backgroundIntegration(path: string | undefined) {
	return (
		backgroundIntegrations.find((kind) => path?.endsWith(integrationSuffix[kind])) ?? 'background'
	);
}
// `missing` comes only from TRUNK's own file checks; publishers cannot report it.
const reportedStatuses = ['operational', 'degraded', 'maintenance', 'offline', 'missing'] as const;
type ReportedStatus = (typeof reportedStatuses)[number];
export function normalizeReportedStatus(value: unknown): ReportedStatus | undefined {
	if (value === 'unknown') return 'offline';
	return reportedStatuses.find((status) => status === value);
}
export type RegistryIcon = { id: string; name: string; builtIn: boolean };
export type PersonalLinkUsage = { url: string; userCount: number };
export type Category = { id: number; name: string; icon: string };
export type PersonalApplication = {
	id: number;
	name: string;
	url: string;
	color: string;
	/** File links: the built-in file type artwork, or null for the solid color. */
	fileType: string | null;
	version: string;
};
export type PortalApp = PersonalApplication & {
	description: string;
	categoryId: number;
	bgMode: 'color' | 'image' | 'api' | 'file';
	statusApi: boolean;
	statusPath: string;
	backgroundPath: string;
	backgroundRefreshSeconds: BackgroundRefreshInterval | null;
	backgroundHash: string | null;
	backgroundType: 'text/html' | 'image/png' | null;
	hasImage: boolean;
	status: { status: ReportedStatus | 'checking'; message: string; updatedAt: string | null };
};
export type PortalBackgroundUpdate = Pick<
	PortalApp,
	'id' | 'version' | 'backgroundHash' | 'backgroundType'
>;
export type PortalDirectoryLink = PortalApp & { imageUrl: string | null };
export type PinnedApplication = PortalApp & {
	imageUrl?: string | null;
	instanceId: number;
	portalName: string;
	category: Category;
};
export function portalDirectoryLink(
	base: string,
	portal: { InstanceId: number; Name: string; Endpoint: string; DirectoryImageVersion: string | null }
): PortalDirectoryLink {
	const version = portal.DirectoryImageVersion;
	return {
		id: -portal.InstanceId,
		name: portal.Name,
		url: `${base}${portalPath(portal.Endpoint)}`,
		color: 'var(--card-background-fallback, #394454)',
		fileType: null,
		version: version ?? '',
		description: '',
		categoryId: 0,
		bgMode: version ? 'image' : 'color',
		statusApi: false,
		statusPath: '',
		backgroundPath: '',
		backgroundRefreshSeconds: null,
		backgroundHash: null,
		backgroundType: null,
		hasImage: Boolean(version),
		status: { status: 'checking', message: '', updatedAt: null },
		imageUrl: version ? `${base}${portalDirectoryImagePath(portal.InstanceId, version)}` : null
	};
}
export type CatalogMatch = Pick<
	PinnedApplication,
	'id' | 'instanceId' | 'name' | 'portalName' | 'url'
> & {
	pinned: boolean;
};
export type Shortcuts = {
	pinnedApplications: PinnedApplication[];
	personalApplications: PersonalApplication[];
};
export type Catalog = {
	applications: PortalApp[];
	categories: Category[];
	icons: RegistryIcon[];
};
export type ApplicationList = 'pinned' | 'personal' | 'catalog';
