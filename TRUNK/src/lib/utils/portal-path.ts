export const portalDirectoryPath = '/portals';

export function isPortalEndpoint(value: string): boolean {
	return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(value);
}

export function portalPath(endpoint: string): string {
	return `${portalDirectoryPath}/${encodeURIComponent(endpoint)}`;
}

export function portalDirectoryImagePath(instanceId: number, version?: string): string {
	const path = `/api/instances/${instanceId}/directory-image`;
	return version ? `${path}?v=${encodeURIComponent(version)}` : path;
}
