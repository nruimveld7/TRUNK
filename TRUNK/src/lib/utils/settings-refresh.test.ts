import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	instanceSettingsSignature,
	mergeCustomizationDraft,
	startSettingsRefresh
} from './settings-refresh';

const membership = {
	InstanceId: 1,
	Name: 'Line A',
	RoleName: 'Manager',
	IsDefault: true,
	IsActive: true,
	PlaceholderThemeJson: '{"dark":{}}'
};

describe('settings comparison', () => {
	it('ignores membership ordering and accepts either theme representation', () => {
		const second = { ...membership, InstanceId: 2 };
		expect(instanceSettingsSignature(1, [membership, second])).toBe(
			instanceSettingsSignature(1, [second, membership])
		);
		const { PlaceholderThemeJson, ...rest } = membership;
		expect(instanceSettingsSignature(1, [membership])).toBe(
			instanceSettingsSignature(1, [{ ...rest, ThemeJson: PlaceholderThemeJson }])
		);
	});

	it.each([
		{ Name: 'Renamed' },
		{ RoleName: 'Guest' },
		{ AccessRoleLabel: 'Bootstrap' },
		{ IsDefault: false },
		{ IsActive: false },
		{ IsPublic: true },
		{ PlaceholderThemeJson: '{"dark":{"accent":"#123456"}}' },
		{ CanAcknowledgeAlarms: true },
		{ CanReceiveNotifications: true },
		{ VersionAt: '2026-10-15T12:00:00Z' }
	])('detects changed settings: %j', (change) => {
		expect(instanceSettingsSignature(1, [{ ...membership, ...change }])).not.toBe(
			instanceSettingsSignature(1, [membership])
		);
	});

	it('detects selection, additions, and removals', () => {
		const initial = instanceSettingsSignature(1, [membership]);
		expect(instanceSettingsSignature(2, [membership])).not.toBe(initial);
		expect(instanceSettingsSignature(null, [])).not.toBe(initial);
		expect(instanceSettingsSignature(1, [membership, { ...membership, InstanceId: 2 }])).not.toBe(
			initial
		);
	});
});

describe('settings drafts across sessions', () => {
	const saved = {
		instanceName: 'Line A',
		isActive: true,
		versionAt: 'v1',
		options: { isPublic: false },
		themes: {
			dark: { accent: '#111111', background: '#222222' },
			light: { accent: '#333333', background: '#444444' }
		}
	};
	const remote = {
		...saved,
		instanceName: 'Remote name',
		isActive: false,
		versionAt: 'v2',
		options: { isPublic: true },
		themes: {
			dark: { accent: '#555555', background: '#666666' },
			light: { accent: '#777777', background: '#888888' }
		}
	};

	it('preserves a locally changed access option while accepting remote theme changes', () => {
		const baseline = { ...saved, options: { isPublic: true } };
		const draft = { ...baseline, options: { isPublic: false } };
		const merged = mergeCustomizationDraft(baseline, draft, remote);
		expect(merged.options.isPublic).toBe(false);
		expect(merged.themes).toEqual(remote.themes);
		expect(merged.versionAt).toBe('v2');
	});

	it('updates an untouched draft from another session', () => {
		expect(mergeCustomizationDraft(saved, saved, remote)).toEqual(remote);
	});

	it('preserves edited fields and accepts other remote changes without mutating inputs', () => {
		const draft = {
			...saved,
			instanceName: 'My unsaved name',
			themes: { ...saved.themes, dark: { ...saved.themes.dark, accent: '#abcdef' } }
		};
		const merged = mergeCustomizationDraft(saved, draft, remote);
		expect(merged.instanceName).toBe('My unsaved name');
		expect(merged.themes.dark).toEqual({ accent: '#abcdef', background: '#666666' });
		expect(merged.themes.light).toEqual(remote.themes.light);
		expect(merged.isActive).toBe(false);
		expect(merged.versionAt).toBe('v2');
		expect(remote.themes.dark.accent).toBe('#555555');
		expect(draft.themes.dark.background).toBe('#222222');
	});
});

describe('background settings refresh', () => {
	let stop: (() => void) | undefined;
	afterEach(() => {
		stop?.();
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	function setup(refresh = vi.fn(async () => {})) {
		vi.useFakeTimers();
		const document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
		const window = new EventTarget();
		vi.stubGlobal('document', document);
		vi.stubGlobal('window', window);
		stop = startSettingsRefresh(refresh);
		return { document, window, refresh };
	}

	it('polls visible tabs and catches up on focus and visibility changes', async () => {
		const { document, window, refresh } = setup();
		await vi.advanceTimersByTimeAsync(30_000);
		expect(refresh).toHaveBeenCalledTimes(1);
		document.visibilityState = 'hidden';
		await vi.advanceTimersByTimeAsync(60_000);
		window.dispatchEvent(new Event('focus'));
		expect(refresh).toHaveBeenCalledTimes(1);
		document.visibilityState = 'visible';
		document.dispatchEvent(new Event('visibilitychange'));
		await vi.advanceTimersByTimeAsync(0);
		window.dispatchEvent(new Event('focus'));
		expect(refresh).toHaveBeenCalledTimes(3);
	});

	it('coalesces overlapping requests and stops timers and listeners on cleanup', async () => {
		let resolve!: () => void;
		const refresh = vi.fn(
			() =>
				new Promise<void>((done) => {
					resolve = done;
				})
		);
		const { document, window } = setup(refresh);
		window.dispatchEvent(new Event('focus'));
		document.dispatchEvent(new Event('visibilitychange'));
		await vi.advanceTimersByTimeAsync(60_000);
		expect(refresh).toHaveBeenCalledTimes(1);
		resolve();
		await vi.advanceTimersByTimeAsync(0);
		stop?.();
		window.dispatchEvent(new Event('focus'));
		document.dispatchEvent(new Event('visibilitychange'));
		await vi.advanceTimersByTimeAsync(60_000);
		expect(refresh).toHaveBeenCalledTimes(1);
	});

	it('retries after a network failure', async () => {
		const refresh = vi
			.fn()
			.mockRejectedValueOnce(new Error('offline'))
			.mockResolvedValue(undefined);
		setup(refresh);
		await vi.advanceTimersByTimeAsync(60_000);
		expect(refresh).toHaveBeenCalledTimes(2);
	});
});
