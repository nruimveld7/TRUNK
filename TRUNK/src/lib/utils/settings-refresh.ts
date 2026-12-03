type InstanceSettings = {
	InstanceId: number;
	Name: string;
	RoleName: string;
	AccessRoleLabel?: string;
	IsDefault: boolean;
	IsActive: boolean;
	IsPublic?: boolean;
	PlaceholderThemeJson?: string | null;
	ThemeJson?: string | null;
	CanAcknowledgeAlarms?: boolean;
	CanReceiveNotifications?: boolean;
	VersionAt?: string | Date | null;
};

type CustomizationState<Key extends string> = {
	instanceName: string;
	endpoint?: string;
	isActive: boolean;
	versionAt: string | null;
	options: { isPublic: boolean };
	themes: Record<'dark' | 'light', Record<Key, string>>;
};

export function mergeCustomizationDraft<Key extends string>(
	saved: CustomizationState<Key>,
	draft: CustomizationState<Key>,
	next: CustomizationState<Key>
): CustomizationState<Key> {
	const merged = {
		...next,
		options: {
			isPublic:
				draft.options.isPublic !== saved.options.isPublic
					? draft.options.isPublic
					: next.options.isPublic
		},
		instanceName: draft.instanceName !== saved.instanceName ? draft.instanceName : next.instanceName,
		themes: { dark: { ...next.themes.dark }, light: { ...next.themes.light } }
	};
	if (draft.endpoint !== saved.endpoint) merged.endpoint = draft.endpoint;
	for (const mode of ['dark', 'light'] as const) {
		for (const key of Object.keys(next.themes[mode]) as Key[]) {
			if (draft.themes[mode][key] !== saved.themes[mode][key]) {
				merged.themes[mode][key] = draft.themes[mode][key];
			}
		}
	}
	return merged;
}

export function instanceSettingsSignature(activeInstanceId: number | null, memberships: InstanceSettings[]) {
	return JSON.stringify([
		activeInstanceId,
		[...memberships]
			.sort((a, b) => a.InstanceId - b.InstanceId)
			.map((membership) => [
				membership.InstanceId,
				membership.Name,
				membership.RoleName,
				membership.AccessRoleLabel ?? membership.RoleName,
				membership.IsDefault,
				membership.IsActive,
				Boolean(membership.IsPublic),
				membership.PlaceholderThemeJson ?? membership.ThemeJson ?? null,
				Boolean(membership.CanAcknowledgeAlarms),
				Boolean(membership.CanReceiveNotifications),
				membership.VersionAt ?? null
			])
	]);
}

// SSE supplies immediate updates; polling also catches missed events and changes to other TRUNKs.
export function startSettingsRefresh(refresh: () => Promise<void>, intervalMs = 30_000) {
	let inFlight = false;
	let stopped = false;
	const run = async () => {
		if (stopped || inFlight || document.visibilityState !== 'visible') return;
		inFlight = true;
		try {
			await refresh();
		} catch {
			// Retry on the next interval or focus without interrupting the viewer.
		} finally {
			inFlight = false;
		}
	};
	const timer = setInterval(() => void run(), intervalMs);
	document.addEventListener('visibilitychange', run);
	window.addEventListener('focus', run);
	return () => {
		stopped = true;
		clearInterval(timer);
		document.removeEventListener('visibilitychange', run);
		window.removeEventListener('focus', run);
	};
}
