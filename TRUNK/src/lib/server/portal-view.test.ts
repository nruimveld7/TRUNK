import { beforeEach, describe, expect, it, vi } from 'vitest';
import { load as loadHome } from '../../routes/+page.server';
import { load as loadPortal } from '../../routes/portals/[[endpoint]]/+page.server';
import { getPortalView } from './portal-view';
import { setActiveInstanceForSession } from './auth';
import { base } from '$app/paths';

vi.mock('./portal-view', () => ({ getPortalView: vi.fn() }));
vi.mock('./auth', () => ({ setActiveInstanceForSession: vi.fn() }));

const portal = {
	InstanceId: 7,
	Name: 'Operations',
	Endpoint: 'operations',
	DirectoryImageVersion: null,
	DirectoryImageName: null,
	IsPinned: false,
	RoleName: 'Member',
	AccessRoleLabel: 'Member',
	IsDefault: true,
	IsActive: true,
	IsPublic: false,
	PlaceholderThemeJson: null,
	VersionAt: null
} as const;

const secondPortal = { ...portal, InstanceId: 8, Name: 'Maintenance', Endpoint: 'maintenance', IsDefault: false };
const view = {
	instanceMemberships: [portal, secondPortal],
	defaultInstanceId: portal.InstanceId,
	themePreference: 'system'
} as const;
const user = { id: 'member' };
const cookies = { get: vi.fn(() => '7') };
const setHeaders = vi.fn();

describe('Web Portal URLs', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(getPortalView).mockResolvedValue({ ...view, instanceMemberships: [...view.instanceMemberships] });
	});

	function home(path = '/') {
		return loadHome({ locals: { user }, cookies, url: new URL(path, 'https://example.test'), setHeaders } as never);
	}

	function open(endpoint?: string) {
		return loadPortal({ locals: { user }, cookies, params: { endpoint }, setHeaders } as never);
	}

	it('opens the saved default at home and translates accessible legacy links', async () => {
		await expect(home()).rejects.toMatchObject({ status: 302, location: `${base}/portals/operations` });
		await expect(home('/?TRUNKID=8')).rejects.toMatchObject({ status: 302, location: `${base}/portals/maintenance` });
		expect(setActiveInstanceForSession).not.toHaveBeenCalled();
	});

	it('lands at the directory when a default is unavailable', async () => {
		vi.mocked(getPortalView).mockResolvedValue({ ...view, instanceMemberships: [secondPortal] });
		await expect(home()).rejects.toMatchObject({ status: 302, location: `${base}/portals` });
	});

	it('keeps the directory and explicit portal URLs independent of the saved default and session', async () => {
		await expect(open()).resolves.toMatchObject({ instance: null, instanceMemberships: [portal, secondPortal] });
		await expect(open('maintenance')).resolves.toMatchObject({ instance: { InstanceId: 8 }, endpoint: 'maintenance' });
		await expect(open('maintenance')).resolves.toMatchObject({ instance: { InstanceId: 8 } });
		expect(setActiveInstanceForSession).toHaveBeenCalledTimes(2);
		expect(setActiveInstanceForSession).toHaveBeenLastCalledWith(cookies, 8);
	});

	it('leaves an inaccessible endpoint empty without replacing the selection', async () => {
		vi.mocked(getPortalView).mockResolvedValue({ ...view, instanceMemberships: [secondPortal] });
		await expect(open('operations')).resolves.toMatchObject({
			instance: null,
			userRole: null,
			instanceMemberships: [secondPortal]
		});
		expect(setActiveInstanceForSession).not.toHaveBeenCalled();
	});
});
