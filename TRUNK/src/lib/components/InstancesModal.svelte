<script lang="ts">
	import { goto } from '$app/navigation';
	import { base } from '$app/paths';
	import { onDestroy, onMount, tick } from 'svelte';
	import ConfirmDialog, { type ConfirmDialogOption } from '$lib/components/ConfirmDialog.svelte';
	import ThemeToggle from '$lib/components/ThemeToggle.svelte';
	import ToggleSwitch from '$lib/components/ToggleSwitch.svelte';
	import PortalDirectoryImageEditor from '$lib/components/PortalDirectoryImageEditor.svelte';
	import ColorPicker from '$lib/components/ColorPicker.svelte';
	import HorizontalScrollArea from '$lib/components/HorizontalScrollArea.svelte';
	import { portalDirectoryPath, portalPath } from '$lib/utils/portal-path';
	import { mergeCustomizationDraft, startSettingsRefresh } from '$lib/utils/settings-refresh';
	import {
		buildModeOverrides,
		normalizeCardColors,
		normalizeHexColor,
		themeDefaults,
		type ThemeDraft,
		type ThemeMode
	} from '$lib/utils/theme';
	import { fetchWithAuthRedirect as fetchWithAuthRedirectUtil } from '$lib/utils/fetchWithAuthRedirect';

	type InstanceRole = 'Guest' | 'Member' | 'Maintainer' | 'Manager';
	type AccessRoleLabel = InstanceRole | 'Bootstrap';
	type InstanceMembership = {
		InstanceId: number;
		Name: string;
		Endpoint: string;
		DirectoryImageVersion: string | null;
		DirectoryImageName: string | null;
		RoleName: InstanceRole;
		AccessRoleLabel?: AccessRoleLabel;
		IsDefault: boolean;
		IsActive: boolean;
		IsPublic?: boolean;
		ThemeJson?: string | null;
		PlaceholderThemeJson?: string | null;
		VersionAt?: string | null;
	};
	type ThemeSection = 'page' | 'canvas';
	type ThemeFieldKey = keyof ThemeDraft;
	type ThemeFieldOption = { key: ThemeFieldKey; label: string; section: ThemeSection };
	type StatusTone = 'success' | 'error' | 'info';
	type ManagerCustomizationState = {
		instanceName: string;
		endpoint?: string;
		isActive: boolean;
		options: { isPublic: boolean };
		themes: Record<ThemeMode, ThemeDraft>;
		versionAt: string | null;
	};
	type InstanceStateMutationResponse = {
		ok?: boolean;
		instanceId?: number;
		isActive?: boolean;
		mode?: 'instance_state_updated' | 'manager_removed' | 'instance_deleted';
		versionAt?: string | null;
	};
	type InstanceStateConflictResponse = {
		code?: string;
		action?: 'REMOVE_SELF' | 'DELETE_CHART';
		managerCount?: number;
		message?: string;
	};
	type InstanceCustomizationMutationResponse = {
		directoryImageName?: string | null;
		directoryImageVersion?: string | null;
		ok?: boolean;
		instanceId?: number;
		instanceName?: string;
		endpoint?: string;
		isActive?: boolean;
		placeholderTheme?: Record<ThemeMode, ThemeDraft>;
		options?: { isPublic: boolean };
		versionAt?: string | null;
	};
	type ConfirmDialogState = {
		title: string;
		message: string;
		options: ConfirmDialogOption[];
		cancelOptionId: string;
		resolve: (optionId: string) => void;
	};

	export let open = false;
	export let requestedInstanceId: number | null = null;
	export let signedIn = false;
	export let isDirectory = false;
	export let defaultInstanceId: number | null = null;
	const directorySelectionId = 0;
	export let activeInstanceId: number | null = null;
	export let instanceMemberships: InstanceMembership[] = [];
	export let currentThemeMode: ThemeMode = 'dark';
	export let onThemeModeChange: (nextMode: ThemeMode) => void | Promise<void> = () => {};
	export let onClose: () => void = () => {};
	export let onMembershipsRefresh: (
		memberships: InstanceMembership[],
		activeInstanceId: number | null
	) => void | Promise<void> = () => {};
	let liveMemberships: InstanceMembership[] = [];
	let lastParentMemberships = instanceMemberships;
	let membershipsLoading = false;
	let membershipsError = '';
	let hasLiveMemberships = false;
	let wasOpen = false;
	let syncSelectionToCurrentOnRefresh = false;
	let selectedInstanceId: number | null = null;
	let currentInstanceId: number | null = null;
	let selectedMembership: InstanceMembership | null = null;
	let isSavingDefault = false;
	let isSwitchingInstance = false;
	let isSavingManagerDraft = false;
	let isCreatingInstance = false;
	let isTogglingInstanceState = false;
	let showCreateInstanceForm = false;
	let newInstanceName = '';
	let actionError = '';
	let effectiveMemberships: InstanceMembership[] = [];
	let resolvedCurrentInstanceId: number | null = null;
	let isSelectedMembershipActive = false;
	let canCreateInstances = false;
	let managerSavedByInstanceId: Record<number, ManagerCustomizationState> = {};
	let managerDraftByInstanceId: Record<number, ManagerCustomizationState> = {};
	let selectedManagerSaved: ManagerCustomizationState | null = null;
	let selectedManagerDraft: ManagerCustomizationState | null = null;
	let hasManagerThemeChanges = false;
	let areAllThemeFieldsAtDefaults = true;
	let hasManagerDraftChanges = false;
	let pendingDirectoryImages: Record<number, File | null | undefined> = {};
	let isBootstrapOnlySelectedManager = false;
	let managerDraftStatusMessage = '';
	let managerDraftStatusTone: StatusTone = 'info';
	let managerThemesExpanded = false;
	let managerOptionsExpanded = false;
	let hasManagerOptionChanges = false;
	let lastManagerSelectionId: number | null = null;
	let selectedThemeMode: ThemeMode = 'dark';
	let selectedThemeSection: ThemeSection = 'page';
	let modalScrollEl: HTMLDivElement | null = null;
	let modalEl: HTMLDivElement | null = null;
	let railEl: HTMLDivElement | null = null;
	let showCustomScrollbar = false;
	let thumbHeightPx = 0;
	let thumbTopPx = 0;
	let isDraggingScrollbar = false;
	let dragStartY = 0;
	let dragStartThumbTopPx = 0;
	let modalScrollSyncKey = '';
	let confirmDialog: ConfirmDialogState | null = null;
	const themeFieldOptions: ThemeFieldOption[] = [
		{ key: 'background', label: 'Background', section: 'page' },
		{ key: 'text', label: 'Text', section: 'page' },
		{ key: 'accent', label: 'Accent', section: 'page' },
		{
			key: 'pageBorderColor',
			label: 'Border Color',
			section: 'page'
		},
		{
			key: 'primaryGradient1',
			label: 'Primary Gradient 1',
			section: 'page'
		},
		{
			key: 'primaryGradient2',
			label: 'Primary Gradient 2',
			section: 'page'
		},
		{
			key: 'secondaryGradient1',
			label: 'Secondary Gradient 1',
			section: 'page'
		},
		{
			key: 'secondaryGradient2',
			label: 'Secondary Gradient 2',
			section: 'page'
		},
		{
			key: 'canvasColor',
			label: 'Canvas Background',
			section: 'canvas'
		},
		{ key: 'canvasAccent', label: 'Canvas Accent', section: 'canvas' },
		{ key: 'nodeText', label: 'Canvas Text', section: 'canvas' },
		{
			key: 'nodeBackground',
			label: 'Add Card & Empty State Background',
			section: 'canvas'
		},
		{
			key: 'controlsBackground',
			label: 'Search & Filter Background',
			section: 'canvas'
		},
		{
			key: 'controlsText',
			label: 'Search & Filter Text',
			section: 'canvas'
		},
		{ key: 'cardBackground', label: 'Card Background Fallback', section: 'canvas' },
		{ key: 'cardCaptionBackground', label: 'Card Caption Background', section: 'canvas' },
		{ key: 'nodeBorder', label: 'Card Border', section: 'canvas' },
		{ key: 'nodeConnections', label: 'Card Highlight', section: 'canvas' },
		{ key: 'cardTitleColor', label: 'Card Title', section: 'canvas' },
		{ key: 'cardDescriptionColor', label: 'Card Description', section: 'canvas' },
		{ key: 'cardIconColor', label: 'Card Icon', section: 'canvas' },
		{ key: 'cardIconBackground', label: 'Card Icon Background', section: 'canvas' },
		{ key: 'cardActionColor', label: 'Card Action Icons', section: 'canvas' },
		{ key: 'cardActionBackground', label: 'Card Action Background', section: 'canvas' },
		{ key: 'cardPinnedColor', label: 'Pinned Icon', section: 'canvas' }
	];
	const themeModes: ThemeMode[] = ['dark', 'light'];
	const themeOverrideVarKeys = themeModes.flatMap((mode) =>
		Object.keys(buildModeOverrides(mode, themeDefaults[mode]))
	);

	$: activeThemeFieldRows = themeFieldOptions
		.filter((field) => field.section === selectedThemeSection)
		.reduce<ThemeFieldOption[][]>((rows, field, index) => {
			if (index % 2 === 0) rows.push([field]);
			else rows[rows.length - 1].push(field);
			return rows;
		}, []);

	function normalizeInstanceId(value: unknown): number | null {
		if (typeof value === 'number' && Number.isFinite(value)) {
			return Number(value);
		}
		if (typeof value === 'string') {
			const parsed = Number(value);
			return Number.isFinite(parsed) ? parsed : null;
		}
		return null;
	}

	function cloneManagerState(state: ManagerCustomizationState): ManagerCustomizationState {
		return {
			instanceName: state.instanceName,
			endpoint: state.endpoint,
			isActive: state.isActive,
			versionAt: state.versionAt,
			options: { ...state.options },
			themes: {
				dark: { ...state.themes.dark },
				light: { ...state.themes.light }
			}
		};
	}

	function areThemeDraftsEqual(a: ThemeDraft, b: ThemeDraft): boolean {
		return themeFieldOptions.every((field) => a[field.key] === b[field.key]);
	}

	function parseLegacyModeTheme(
		modeValue: Record<string, unknown>,
		modeDefaults: ThemeDraft
	): ThemeDraft {
		const storedCanvasAccent = modeValue.canvasAccent ?? modeValue.placeholder ?? modeValue.placeholderColor3;
		const canvasAccent =
			typeof storedCanvasAccent === 'string'
				? normalizeHexColor(storedCanvasAccent, modeDefaults.canvasAccent)
				: modeDefaults.canvasAccent;
		const legacyNodeBorder =
			typeof modeValue.nodeBorder === 'string'
				? modeValue.nodeBorder
				: typeof modeValue.placeholderColor4 === 'string'
					? modeValue.placeholderColor4
					: typeof modeValue.pageBorderColor === 'string'
						? modeValue.pageBorderColor
						: modeDefaults.nodeBorder;

		return {
			...normalizeCardColors(modeValue),
			background:
				typeof modeValue.background === 'string'
					? normalizeHexColor(modeValue.background, modeDefaults.background)
					: modeDefaults.background,
			text:
				typeof modeValue.text === 'string'
					? normalizeHexColor(modeValue.text, modeDefaults.text)
					: modeDefaults.text,
			accent:
				typeof modeValue.accent === 'string'
					? normalizeHexColor(modeValue.accent, modeDefaults.accent)
					: modeDefaults.accent,
			pageBorderColor:
				typeof modeValue.pageBorderColor === 'string'
					? normalizeHexColor(modeValue.pageBorderColor, modeDefaults.pageBorderColor)
					: modeDefaults.pageBorderColor,
			primaryGradient1:
				typeof modeValue.primaryGradient1 === 'string'
					? normalizeHexColor(modeValue.primaryGradient1, modeDefaults.primaryGradient1)
					: modeDefaults.primaryGradient1,
			primaryGradient2:
				typeof modeValue.primaryGradient2 === 'string'
					? normalizeHexColor(modeValue.primaryGradient2, modeDefaults.primaryGradient2)
					: modeDefaults.primaryGradient2,
			secondaryGradient1:
				typeof modeValue.secondaryGradient1 === 'string'
					? normalizeHexColor(modeValue.secondaryGradient1, modeDefaults.secondaryGradient1)
					: modeDefaults.secondaryGradient1,
			secondaryGradient2:
				typeof modeValue.secondaryGradient2 === 'string'
					? normalizeHexColor(modeValue.secondaryGradient2, modeDefaults.secondaryGradient2)
					: modeDefaults.secondaryGradient2,
			canvasColor:
				typeof modeValue.canvasColor === 'string'
					? normalizeHexColor(modeValue.canvasColor, modeDefaults.canvasColor)
					: typeof modeValue.placeholderColor2 === 'string'
						? normalizeHexColor(modeValue.placeholderColor2, modeDefaults.canvasColor)
						: modeDefaults.canvasColor,
			cardBackground:
				typeof modeValue.cardBackground === 'string'
					? normalizeHexColor(modeValue.cardBackground, modeDefaults.cardBackground)
					: modeDefaults.cardBackground,
			canvasAccent,
			nodeBackground:
				typeof modeValue.nodeBackground === 'string'
					? normalizeHexColor(modeValue.nodeBackground, modeDefaults.nodeBackground)
					: typeof modeValue.placeholderColor1 === 'string'
						? normalizeHexColor(modeValue.placeholderColor1, modeDefaults.nodeBackground)
						: modeDefaults.nodeBackground,
			nodeBorder: normalizeHexColor(String(legacyNodeBorder), modeDefaults.nodeBorder),
			nodeConnections:
				typeof modeValue.nodeConnections === 'string'
					? normalizeHexColor(modeValue.nodeConnections, canvasAccent)
					: canvasAccent,
			nodeText:
				typeof modeValue.nodeText === 'string'
					? normalizeHexColor(modeValue.nodeText, modeDefaults.nodeText)
					: typeof modeValue.text === 'string'
						? normalizeHexColor(modeValue.text, modeDefaults.nodeText)
						: modeDefaults.nodeText,
			controlsBackground:
				typeof modeValue.controlsBackground === 'string'
					? normalizeHexColor(modeValue.controlsBackground, modeDefaults.controlsBackground)
					: modeDefaults.controlsBackground,
			controlsText:
				typeof modeValue.controlsText === 'string'
					? normalizeHexColor(modeValue.controlsText, modeDefaults.controlsText)
					: modeDefaults.controlsText
		};
	}

	function applyThemeState(state: ManagerCustomizationState) {
		if (typeof document === 'undefined') return;
		const root = document.documentElement;
		const darkVars = buildModeOverrides('dark', state.themes.dark);
		const lightVars = buildModeOverrides('light', state.themes.light);
		for (const [key, value] of Object.entries({ ...darkVars, ...lightVars })) {
			root.style.setProperty(key, value);
		}
	}

	function clearThemeOverrides() {
		if (typeof document === 'undefined') return;
		const root = document.documentElement;
		for (const varKey of themeOverrideVarKeys) {
			root.style.removeProperty(varKey);
		}
	}

	function applyActiveInstanceThemeOrDefault() {
		const activeId = resolvedCurrentInstanceId;
		if (activeId !== null) {
			const activeMembership =
				effectiveMemberships.find((membership) => membership.InstanceId === activeId) ?? null;
			if (activeMembership) {
				const parsedThemes = parseThemeJsonText(activeMembership.ThemeJson);
				if (parsedThemes) {
					applyThemeState({
						instanceName: activeMembership.Name,
						endpoint: activeMembership.Endpoint,
						isActive: activeMembership.IsActive,
						options: { isPublic: Boolean(activeMembership.IsPublic) },
						versionAt:
							typeof activeMembership.VersionAt === 'string' ? activeMembership.VersionAt : null,
						themes: {
							dark: { ...parsedThemes.dark },
							light: { ...parsedThemes.light }
						}
					});
					return;
				}
			}
		}
		clearThemeOverrides();
	}

	function parseThemeJsonValue(value: unknown): Record<ThemeMode, ThemeDraft> | null {
		if (!value || typeof value !== 'object') return null;
		const candidate = value as Record<string, unknown>;
		const dark = candidate.dark as Record<string, unknown> | undefined;
		const light = candidate.light as Record<string, unknown> | undefined;
		if (!dark || !light) return null;

		const parsedDark = parseLegacyModeTheme(dark, themeDefaults.dark);
		const parsedLight = parseLegacyModeTheme(light, themeDefaults.light);

		return { dark: parsedDark, light: parsedLight };
	}

	function parseThemeJsonText(
		themeJson: string | null | undefined
	): Record<ThemeMode, ThemeDraft> | null {
		if (typeof themeJson !== 'string' || !themeJson.trim()) return null;
		try {
			return parseThemeJsonValue(JSON.parse(themeJson));
		} catch {
			return null;
		}
	}

	function ensureManagerState(membership: InstanceMembership) {
		if (membership.RoleName !== 'Manager') return;
		const instanceId = membership.InstanceId;
		if (managerSavedByInstanceId[instanceId] && managerDraftByInstanceId[instanceId]) return;
		const parsedThemes = parseThemeJsonText(membership.ThemeJson);

		const seed: ManagerCustomizationState = {
			instanceName: membership.Name,
			endpoint: membership.Endpoint,
			isActive: membership.IsActive,
			options: { isPublic: Boolean(membership.IsPublic) },
			versionAt: typeof membership.VersionAt === 'string' ? membership.VersionAt : null,
			themes: {
				dark: parsedThemes ? { ...parsedThemes.dark } : { ...themeDefaults.dark },
				light: parsedThemes ? { ...parsedThemes.light } : { ...themeDefaults.light }
			}
		};
		managerSavedByInstanceId = {
			...managerSavedByInstanceId,
			[instanceId]: cloneManagerState(seed)
		};
		managerDraftByInstanceId = {
			...managerDraftByInstanceId,
			[instanceId]: cloneManagerState(seed)
		};
	}

	function updateManagerDraft(instanceId: number, nextState: ManagerCustomizationState) {
		managerDraftByInstanceId = {
			...managerDraftByInstanceId,
			[instanceId]: cloneManagerState(nextState)
		};
	}

	function syncManagerStates(memberships: InstanceMembership[]) {
		for (const membership of memberships) {
			const instanceId = membership.InstanceId;
			const saved = managerSavedByInstanceId[instanceId];
			const draft = managerDraftByInstanceId[instanceId];
			if (!saved || !draft) continue;
			if (membership.RoleName !== 'Manager') {
				delete managerSavedByInstanceId[instanceId];
				delete managerDraftByInstanceId[instanceId];
				managerSavedByInstanceId = { ...managerSavedByInstanceId };
				managerDraftByInstanceId = { ...managerDraftByInstanceId };
				continue;
			}
			const themes = parseThemeJsonText(membership.ThemeJson) ?? themeDefaults;
			const next = {
				instanceName: membership.Name,
				endpoint: membership.Endpoint,
				isActive: membership.IsActive,
			options: { isPublic: Boolean(membership.IsPublic) },
				versionAt: membership.VersionAt ?? null,
				themes
			};
			if (JSON.stringify(saved) === JSON.stringify(next)) continue;
			// Keep each locally edited field while accepting remote changes to untouched fields.
			const nextDraft = mergeCustomizationDraft(saved, draft, next);
			managerSavedByInstanceId = {
				...managerSavedByInstanceId,
				[instanceId]: cloneManagerState(next)
			};
			managerDraftByInstanceId = { ...managerDraftByInstanceId, [instanceId]: nextDraft };
		}
	}

	function displayInstanceName(membership: InstanceMembership): string {
		return managerSavedByInstanceId[membership.InstanceId]?.instanceName ?? membership.Name;
	}

	function handleManagerTextInput(event: Event, field: 'instanceName' | 'endpoint') {
		if (!selectedMembership || selectedMembership.RoleName !== 'Manager' || !selectedManagerDraft)
			return;
		const input = event.currentTarget as HTMLInputElement;
		updateManagerDraft(selectedMembership.InstanceId, {
			...selectedManagerDraft,
			[field]: input.value
		});
		managerDraftStatusMessage = '';
	}

	function handleManagerThemeInput(themeKey: ThemeFieldKey, rawColor: string) {
		if (!selectedMembership || selectedMembership.RoleName !== 'Manager' || !selectedManagerDraft)
			return;
		const normalized = normalizeHexColor(rawColor, themeDefaults[selectedThemeMode][themeKey]);
		const next: ManagerCustomizationState = {
			...selectedManagerDraft,
			themes: {
				...selectedManagerDraft.themes,
				[selectedThemeMode]: {
					...selectedManagerDraft.themes[selectedThemeMode],
					[themeKey]: normalized
				}
			}
		};
		updateManagerDraft(selectedMembership.InstanceId, next);
		applyThemeState(next);
		managerDraftStatusMessage = '';
	}

	function resolveInstanceNameForSave(draftName: string, savedName: string): string {
		const trimmed = draftName.trim();
		return trimmed || savedName;
	}

	async function postManagerCustomizationUpdate(
		instanceId: number,
		nextState: ManagerCustomizationState,
		image: File | null | undefined
	): Promise<InstanceCustomizationMutationResponse> {
		const settings = JSON.stringify({
			instanceId,
			instanceName: nextState.instanceName,
			endpoint: nextState.endpoint,
			expectedVersionAt: nextState.versionAt,
			placeholderTheme: nextState.themes,
			options: nextState.options,
			removeDirectoryImage: image === null
		});
		const headers: Record<string, string> = { accept: 'application/json' };
		let body: string | FormData = settings;
		if (image) {
			body = new FormData();
			body.set('settings', settings);
			body.set('directoryImage', image);
		} else {
			headers['Content-Type'] = 'application/json';
		}
		const response = await fetchWithAuthRedirectUtil(
			`${base}/api/instances/customization`, { method: 'POST', headers, body }, base
		);
		if (!response) {
			throw new Error('Session expired or access changed. Sign in again and retry.');
		}
		if (!response.ok) {
			if (response.status === 409) {
				const payload = (await response.json().catch(() => null)) as {
					code?: string;
					message?: string;
				} | null;
				if (payload?.code === 'CHART_CONCURRENT_MODIFICATION') {
					await refreshMemberships();
					throw new Error(
						payload.message?.trim() ||
							'This instance changed while you were editing. Review the latest values and retry.'
					);
				}
				if (payload?.message) throw new Error(payload.message);
			}
			const message = await parseErrorMessage(
				response,
				`Failed to save customization (${response.status})`
			);
			throw new Error(message);
		}
		return (await response.json()) as InstanceCustomizationMutationResponse;
	}

	async function parseErrorMessage(response: Response, fallback: string): Promise<string> {
		let text = '';
		try {
			text = (await response.text()).trim();
		} catch {
			return fallback;
		}
		if (!text) return fallback;
		try {
			const data = JSON.parse(text) as { message?: string };
			if (typeof data.message === 'string' && data.message.trim()) {
				return data.message;
			}
		} catch {
			// treat as plain text
		}
		return text;
	}

	async function fetchWithAuthRedirect(
		input: RequestInfo | URL,
		init: RequestInit
	): Promise<Response | null> {
		const rawUrl =
			typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
		const parsedUrl = new URL(rawUrl, 'http://localhost');
		if (!parsedUrl.pathname.startsWith('/api/instances')) {
			return fetchWithAuthRedirectUtil(input, init, base);
		}

		let targetPath = parsedUrl.pathname;
		let targetBody: Record<string, unknown> | null = null;
		if (typeof init.body === 'string') {
			try {
				targetBody = JSON.parse(init.body) as Record<string, unknown>;
			} catch {
				targetBody = null;
			}
		}

		if (targetPath === '/api/instances') {
			targetPath = '/api/instances';
			if (targetBody) {
				targetBody = { instanceName: targetBody.instanceName };
			}
		} else if (targetPath === '/api/instances/memberships') {
			targetPath = '/api/instances/memberships';
		} else if (targetPath === '/api/instances/default') {
			targetPath = '/api/instances/default';
			if (targetBody) {
				targetBody = { instanceId: targetBody.instanceId };
			}
		} else if (targetPath === '/api/instances/active') {
			targetPath = '/api/instances/active';
			if (targetBody) {
				targetBody = { instanceId: targetBody.instanceId };
			}
		} else if (targetPath === '/api/instances/state') {
			targetPath = '/api/instances/state';
			if (targetBody) {
				targetBody = {
					instanceId: targetBody.instanceId,
					isActive: targetBody.isActive,
					expectedVersionAt: targetBody.expectedVersionAt ?? null,
					confirmDeactivation: targetBody.confirmDeactivation === true
				};
			}
		} else if (targetPath === '/api/instances/customization') {
			targetPath = '/api/instances/customization';
			targetBody = {
				instanceId: targetBody?.instanceId,
				instanceName: targetBody?.instanceName,
				expectedVersionAt: targetBody?.expectedVersionAt ?? null,
				placeholderTheme: targetBody?.placeholderTheme ?? targetBody?.theme,
				options: targetBody?.options
			};
		}

		const targetUrl = `${base}${targetPath}${parsedUrl.search}`;
		const requestInit: RequestInit = {
			...init,
			body: targetBody ? JSON.stringify(targetBody) : init.body
		};
		const response = await fetchWithAuthRedirectUtil(targetUrl, requestInit, base);
		if (!response) return null;

		if (parsedUrl.pathname === '/api/instances/memberships') {
			if (!response.ok) return response;
			const payload = (await response.json()) as {
				activeInstanceId?: number | null;
				memberships?: Array<Record<string, unknown>>;
			};
			return new Response(
				JSON.stringify({
					activeInstanceId: payload.activeInstanceId ?? null,
					memberships: (payload.memberships ?? []).map((membership) => ({
						InstanceId: Number(membership.InstanceId ?? 0),
						Name: String(membership.Name ?? ''),
						Endpoint: String(membership.Endpoint ?? ''),
						DirectoryImageVersion: membership.DirectoryImageVersion ?? null,
						DirectoryImageName: membership.DirectoryImageName ?? null,
						RoleName: membership.RoleName,
						AccessRoleLabel:
							membership.AccessRoleLabel === 'Bootstrap' ||
							membership.AccessRoleLabel === 'Manager' ||
							membership.AccessRoleLabel === 'Maintainer' ||
							membership.AccessRoleLabel === 'Member'
								? membership.AccessRoleLabel
								: membership.RoleName === 'Manager' ||
									  membership.RoleName === 'Maintainer' ||
									  membership.RoleName === 'Member'
									? membership.RoleName
									: 'Guest',
						IsDefault: Boolean(membership.IsDefault),
						IsActive: Boolean(membership.IsActive),
						IsPublic: Boolean(membership.IsPublic),
						ThemeJson: membership.PlaceholderThemeJson ?? null,
						VersionAt: membership.VersionAt ?? null
					}))
				}),
				{ status: response.status, headers: { 'content-type': 'application/json' } }
			);
		}

		if (parsedUrl.pathname === '/api/instances') {
			if (!response.ok) return response;
			const payload = (await response.json()) as { instanceId?: number; endpoint?: string };
			return new Response(JSON.stringify({ instanceId: payload.instanceId ?? null, endpoint: payload.endpoint }), {
				status: response.status,
				headers: { 'content-type': 'application/json' }
			});
		}

		if (parsedUrl.pathname === '/api/instances/customization') {
			if (!response.ok) return response;
			const payload = (await response.json()) as {
				instanceId?: number;
				instanceName?: string;
				endpoint?: string;
				versionAt?: string | null;
				placeholderTheme?: Record<ThemeMode, ThemeDraft>;
				options?: { isPublic: boolean };
			};
			return new Response(
				JSON.stringify({
					ok: true,
					instanceId: payload.instanceId ?? null,
					instanceName: payload.instanceName ?? null,
					endpoint: payload.endpoint,
					isActive: true,
					placeholderTheme: payload.placeholderTheme ?? null,
					options: payload.options,
					versionAt:
						typeof payload.versionAt === 'string' && payload.versionAt.trim()
							? payload.versionAt
							: null
				}),
				{ status: response.status, headers: { 'content-type': 'application/json' } }
			);
		}

		if (parsedUrl.pathname === '/api/instances/state') {
			if (!response.ok) return response;
			const payload = (await response.json()) as {
				instanceId?: number;
				isActive?: boolean;
				mode?: 'instance_state_updated' | 'manager_removed' | 'instance_deleted';
				versionAt?: string | null;
			};
			return new Response(
				JSON.stringify({
					ok: true,
					instanceId: payload.instanceId ?? null,
					isActive: Boolean(payload.isActive),
					mode: payload.mode ?? 'instance_state_updated',
					versionAt:
						typeof payload.versionAt === 'string' && payload.versionAt.trim()
							? payload.versionAt
							: null
				}),
				{ status: response.status, headers: { 'content-type': 'application/json' } }
			);
		}

		return response;
	}

	async function toggleManagerInstanceActive() {
		if (!selectedMembership || selectedMembership.RoleName !== 'Manager' || !selectedManagerDraft)
			return;
		if (selectedManagerDraft.isActive && isBootstrapOnlySelectedManager) return;
		if (isTogglingInstanceState) return;
		isTogglingInstanceState = true;
		actionError = '';
		managerDraftStatusMessage = '';

		const instanceId = selectedMembership.InstanceId;
		const nextIsActive = !selectedManagerDraft.isActive;

		try {
			const sendStateChange = async (confirmDeactivation: boolean): Promise<Response | null> =>
				fetchWithAuthRedirect(`${base}/api/instances/state`, {
					method: 'POST',
					headers: { 'Content-Type': 'application/json', accept: 'application/json' },
					body: JSON.stringify({
						instanceId,
						isActive: nextIsActive,
						expectedVersionAt: selectedManagerSaved?.versionAt ?? null,
						confirmDeactivation
					})
				});

			let response = await sendStateChange(false);
			if (!response) return;

			if (!response.ok && response.status === 409) {
				let conflict: InstanceStateConflictResponse | null = null;
				try {
					conflict = (await response.json()) as InstanceStateConflictResponse;
				} catch {
					conflict = null;
				}

				if (conflict?.code === 'CHART_CONCURRENT_MODIFICATION') {
					await refreshMemberships();
					throw new Error(
						conflict.message?.trim() ||
							'This instance changed while you were editing. Review the latest values and retry.'
					);
				}

				if (!nextIsActive && conflict?.code === 'CHART_DEACTIVATION_CONFIRMATION_REQUIRED') {
					const promptMessage =
						typeof conflict.message === 'string' && conflict.message.trim()
							? conflict.message
							: conflict.action === 'DELETE_CHART'
								? 'You are the last Manager for this instance. If you continue, the instance and all related data will be permanently deleted. Continue?'
								: 'This user is currently assigned to active shifts. If you continue, active assignments will end effective today and future assignments will be removed. Continue?';
					const confirmChoice = await openConfirmDialog({
						title: 'Confirm Deactivation',
						message: promptMessage,
						options: [
							{ id: 'cancel', label: 'Cancel' },
							{ id: 'continue', label: 'Continue', tone: 'danger' }
						],
						cancelOptionId: 'cancel'
					});
					if (confirmChoice !== 'continue') {
						return;
					}
					response = await sendStateChange(true);
					if (!response) return;
				}
			}

			if (!response.ok) {
				const message = await parseErrorMessage(
					response,
					`Failed to update instance state (${response.status})`
				);
				throw new Error(message);
			}

			const payload = (await response.json()) as InstanceStateMutationResponse;
			if (payload.mode === 'manager_removed' || payload.mode === 'instance_deleted') {
				syncSelectionToCurrentOnRefresh = true;
				await refreshMemberships();
				if (instanceId === requestedInstanceId) await goto(`${base}${portalDirectoryPath}`);
				return;
			}

			updateManagerDraft(instanceId, {
				...selectedManagerDraft,
				isActive: nextIsActive,
				versionAt:
					typeof payload.versionAt === 'string' && payload.versionAt.trim()
						? payload.versionAt
						: selectedManagerDraft.versionAt
			});
			const savedState = managerSavedByInstanceId[instanceId];
			if (savedState) {
				managerSavedByInstanceId = {
					...managerSavedByInstanceId,
					[instanceId]: {
						...savedState,
						isActive: nextIsActive,
						versionAt:
							typeof payload.versionAt === 'string' && payload.versionAt.trim()
								? payload.versionAt
								: savedState.versionAt
					}
				};
			}
			await refreshMemberships();
		} catch (errorValue) {
			actionError =
				errorValue instanceof Error ? errorValue.message : 'Failed to update instance state';
		} finally {
			isTogglingInstanceState = false;
		}
	}

	function handleManagerResetDefaults() {
		if (!selectedMembership || selectedMembership.RoleName !== 'Manager' || !selectedManagerDraft)
			return;
		const next: ManagerCustomizationState = {
			...selectedManagerDraft,
			themes: {
				dark: { ...themeDefaults.dark },
				light: { ...themeDefaults.light }
			}
		};
		updateManagerDraft(selectedMembership.InstanceId, next);
		applyThemeState(next);
	}

	function handleManagerThemeRestoreSaved() {
		if (!selectedMembership || selectedMembership.RoleName !== 'Manager' || !selectedManagerSaved)
			return;
		const instanceId = selectedMembership.InstanceId;
		const draft = managerDraftByInstanceId[instanceId];
		if (!draft) return;
		const nextDraft: ManagerCustomizationState = {
			...draft,
			themes: {
				dark: { ...selectedManagerSaved.themes.dark },
				light: { ...selectedManagerSaved.themes.light }
			}
		};
		updateManagerDraft(instanceId, nextDraft);
		if (isSelectedMembershipActive) {
			applyThemeState(nextDraft);
		}
	}

	function toggleSelectedThemeMode() {
		const nextMode: ThemeMode = selectedThemeMode === 'dark' ? 'light' : 'dark';
		selectedThemeMode = nextMode;
		void onThemeModeChange(nextMode);
	}

	function toggleManagerThemesExpanded() {
		managerThemesExpanded = !managerThemesExpanded;
		if (managerThemesExpanded) {
			managerOptionsExpanded = false;
			void refreshMemberships();
		}
	}

	function toggleManagerOptionsExpanded() {
		managerOptionsExpanded = !managerOptionsExpanded;
		if (managerOptionsExpanded) {
			managerThemesExpanded = false;
			void refreshMemberships();
		}
	}

	function handleManagerAccessChange(isPublic: boolean) {
		if (!selectedMembership || selectedMembership.RoleName !== 'Manager' || !selectedManagerDraft) return;
		updateManagerDraft(selectedMembership.InstanceId, {
			...selectedManagerDraft,
			options: { isPublic }
		});
		managerDraftStatusMessage = '';
	}

	async function handleManagerSaveDraft() {
		if (
			!selectedMembership ||
			selectedMembership.RoleName !== 'Manager' ||
			!selectedManagerDraft ||
			!selectedManagerSaved
		)
			return;
		if (isSavingManagerDraft) return;
		if (!hasManagerDraftChanges) {
			managerDraftStatusTone = 'info';
			managerDraftStatusMessage = 'No changes to save.';
			return;
		}

		const instanceId = selectedMembership.InstanceId;
		const nextName = resolveInstanceNameForSave(
			selectedManagerDraft.instanceName,
			selectedManagerSaved.instanceName
		);
		const nextSaved: ManagerCustomizationState = {
			...selectedManagerSaved,
			instanceName: nextName,
			endpoint: selectedManagerDraft.endpoint?.trim().toLowerCase(),
			options: { ...selectedManagerDraft.options },
			themes: {
				dark: { ...selectedManagerDraft.themes.dark },
				light: { ...selectedManagerDraft.themes.light }
			}
		};
		isSavingManagerDraft = true;
		managerDraftStatusMessage = '';

		try {
			const image = pendingDirectoryImages[instanceId];
			const payload = await postManagerCustomizationUpdate(instanceId, nextSaved, image);
			const nextVersionAt =
				typeof payload.versionAt === 'string' && payload.versionAt.trim()
					? payload.versionAt
					: nextSaved.versionAt;
			const persistedState: ManagerCustomizationState = {
				...nextSaved,
				endpoint: payload.endpoint ?? nextSaved.endpoint,
				options: { ...(payload.options ?? nextSaved.options) },
				versionAt: nextVersionAt
			};
			managerSavedByInstanceId = {
				...managerSavedByInstanceId,
				[instanceId]: cloneManagerState(persistedState)
			};
			managerDraftByInstanceId = {
				...managerDraftByInstanceId,
				[instanceId]: cloneManagerState(persistedState)
			};
			if (image !== undefined) {
				pendingDirectoryImages = { ...pendingDirectoryImages, [instanceId]: undefined };
				liveMemberships = effectiveMemberships.map((portal) => portal.InstanceId === instanceId
					? {
						...portal,
						DirectoryImageName: payload.directoryImageName ?? null,
						DirectoryImageVersion: payload.directoryImageVersion ?? null
					}
					: portal
				);
			}
			await refreshMemberships();
			if (isSelectedMembershipActive) {
				applyThemeState(persistedState);
			}
			managerDraftStatusTone = 'success';
			managerDraftStatusMessage = 'Changes saved.';
		} catch (errorValue) {
			managerDraftStatusTone = 'error';
			managerDraftStatusMessage =
				errorValue instanceof Error ? errorValue.message : 'Failed to save customization';
		} finally {
			isSavingManagerDraft = false;
		}
	}

	function closeModal() {
		onClose();
	}

	function closeConfirmDialog(optionId: string) {
		const resolver = confirmDialog?.resolve;
		confirmDialog = null;
		if (resolver) resolver(optionId);
	}

	async function openConfirmDialog(config: {
		title: string;
		message: string;
		options: ConfirmDialogOption[];
		cancelOptionId: string;
	}): Promise<string> {
		if (confirmDialog) {
			closeConfirmDialog(confirmDialog.cancelOptionId);
		}
		return new Promise<string>((resolve) => {
			confirmDialog = {
				title: config.title,
				message: config.message,
				options: config.options,
				cancelOptionId: config.cancelOptionId,
				resolve
			};
		});
	}

	function handleBackdropMouseDown(event: MouseEvent) {
		if (confirmDialog) return;
		if (event.target !== event.currentTarget) return;
		if (hasOpenNestedPopover()) return;
		closeModal();
	}

	function hasOpenNestedPopover(): boolean {
		return Boolean(
			modalEl?.querySelector('.colorPickerPopover, .datePickerMenu.open, .pickerMenu.open')
		);
	}

	function handleWindowKeydown(event: KeyboardEvent) {
		if (!open) return;
		if (event.key === 'Escape') {
			if (confirmDialog) {
				event.preventDefault();
				closeConfirmDialog(confirmDialog.cancelOptionId);
				return;
			}
			closeModal();
		}
	}

	function instanceRoleSuffix(membership: InstanceMembership): string {
		const accessRoleLabel = membership.AccessRoleLabel ?? membership.RoleName;
		if (accessRoleLabel === 'Bootstrap') return ' (Bootstrap)';
		return accessRoleLabel === 'Manager'
			? ' (Manager)'
			: accessRoleLabel === 'Maintainer'
				? ' (Maintainer)'
				: '';
	}

	function clamp(value: number, min: number, max: number): number {
		return Math.min(max, Math.max(min, value));
	}

	function updateCustomScrollbar() {
		if (!modalScrollEl) return;

		const scrollHeight = modalScrollEl.scrollHeight;
		const clientHeight = modalScrollEl.clientHeight;
		const scrollTop = modalScrollEl.scrollTop;
		const hasOverflow = scrollHeight > clientHeight + 1;

		showCustomScrollbar = hasOverflow;
		if (!hasOverflow) {
			thumbHeightPx = 0;
			thumbTopPx = 0;
			return;
		}

		const railHeight = railEl?.clientHeight ?? Math.max(clientHeight - 24, 0);
		if (railHeight <= 0) return;

		const minThumbHeight = Math.min(36, railHeight / 2);
		const nextThumbHeight = Math.max(minThumbHeight, (railHeight * clientHeight) / scrollHeight);
		const maxThumbTop = Math.max(railHeight - nextThumbHeight, 0);
		const maxScrollTop = Math.max(scrollHeight - clientHeight, 1);
		const nextThumbTop = (scrollTop / maxScrollTop) * maxThumbTop;

		thumbHeightPx = nextThumbHeight;
		thumbTopPx = clamp(nextThumbTop, 0, maxThumbTop);
	}

	function onModalScroll() {
		if (!isDraggingScrollbar) {
			updateCustomScrollbar();
		}
	}

	function onDragMove(event: MouseEvent) {
		if (!isDraggingScrollbar || !modalScrollEl || !railEl) return;

		const railHeight = railEl.clientHeight;
		const maxThumbTop = Math.max(railHeight - thumbHeightPx, 0);
		const nextThumbTop = clamp(dragStartThumbTopPx + (event.clientY - dragStartY), 0, maxThumbTop);
		const maxScrollTop = Math.max(modalScrollEl.scrollHeight - modalScrollEl.clientHeight, 0);

		thumbTopPx = nextThumbTop;
		modalScrollEl.scrollTop = maxThumbTop > 0 ? (nextThumbTop / maxThumbTop) * maxScrollTop : 0;
	}

	function setGlobalScrollbarDragging(active: boolean) {
		if (typeof document === 'undefined') return;
		const body = document.body;
		const current = Number(body.dataset.scrollbarDragCount ?? '0');
		const next = Math.max(0, current + (active ? 1 : -1));
		if (next === 0) {
			delete body.dataset.scrollbarDragCount;
		} else {
			body.dataset.scrollbarDragCount = String(next);
		}
		body.classList.toggle('scrollbar-dragging', next > 0);
	}

	function stopDragging() {
		if (isDraggingScrollbar) {
			setGlobalScrollbarDragging(false);
		}
		isDraggingScrollbar = false;
		if (typeof window !== 'undefined') {
			window.removeEventListener('mousemove', onDragMove);
			window.removeEventListener('mouseup', stopDragging);
		}
	}

	function startThumbDrag(event: MouseEvent) {
		if (!showCustomScrollbar) return;
		event.preventDefault();
		event.stopPropagation();
		isDraggingScrollbar = true;
		setGlobalScrollbarDragging(true);
		dragStartY = event.clientY;
		dragStartThumbTopPx = thumbTopPx;
		window.addEventListener('mousemove', onDragMove);
		window.addEventListener('mouseup', stopDragging);
	}

	function handleRailClick(event: MouseEvent) {
		if (!modalScrollEl || !railEl || !showCustomScrollbar) return;
		if (event.target !== railEl) return;

		const rect = railEl.getBoundingClientRect();
		const desiredTop = clamp(
			event.clientY - rect.top - thumbHeightPx / 2,
			0,
			Math.max(rect.height - thumbHeightPx, 0)
		);
		const maxThumbTop = Math.max(rect.height - thumbHeightPx, 1);
		const maxScrollTop = Math.max(modalScrollEl.scrollHeight - modalScrollEl.clientHeight, 0);
		modalScrollEl.scrollTop = (desiredTop / maxThumbTop) * maxScrollTop;
		updateCustomScrollbar();
	}

	function handleSelectInstance(instanceId: number) {
		syncSelectionToCurrentOnRefresh = false;
		selectedInstanceId = instanceId;
		showCreateInstanceForm = false;
		actionError = '';
	}

	function openCreateInstanceForm() {
		if (isCreatingInstance) return;
		selectedInstanceId = null;
		showCreateInstanceForm = true;
		newInstanceName = '';
		actionError = '';
		managerDraftStatusMessage = '';
		if (typeof document !== 'undefined') {
			const activeEl = document.activeElement;
			if (activeEl instanceof HTMLElement) {
				activeEl.blur();
			}
		}
	}

	async function handleCreateInstance() {
		if (isCreatingInstance) return;
		const instanceName = newInstanceName.trim();
		if (!instanceName) return;

		isCreatingInstance = true;
		actionError = '';

		try {
			const response = await fetchWithAuthRedirect(`${base}/api/instances`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json', accept: 'application/json' },
				body: JSON.stringify({ instanceName })
			});
			if (!response) return;
			if (!response.ok) {
				const message = await parseErrorMessage(
					response,
					`Failed to create instance (${response.status})`
				);
				throw new Error(message);
			}

			const data = (await response.json()) as { instanceId?: number | null; endpoint?: string };
			await refreshMemberships();
			const newInstanceId = normalizeInstanceId(data.instanceId);
			if (newInstanceId !== null) {
				currentInstanceId = newInstanceId;
				selectedInstanceId = newInstanceId;
				showCreateInstanceForm = false;
				newInstanceName = '';
			}
			if (data.endpoint) {
				onClose();
				await goto(`${base}${portalPath(data.endpoint)}`);
			}
		} catch (errorValue) {
			actionError = errorValue instanceof Error ? errorValue.message : 'Failed to create instance';
		} finally {
			isCreatingInstance = false;
		}
	}

	async function refreshMemberships() {
		if (membershipsLoading) return;
		const requestedMemberships = instanceMemberships;
		membershipsLoading = true;
		membershipsError = '';

		try {
			const response = await fetchWithAuthRedirect(`${base}/api/instances/memberships?instanceId=${requestedInstanceId ?? ''}`, {
				cache: 'no-store',
				headers: { accept: 'application/json' }
			});
			if (!response) {
				throw new Error('Session expired or access changed. Sign in again and retry.');
			}

			if (!response.ok) {
				const message = await parseErrorMessage(
					response,
					`Failed to refresh instance list (${response.status})`
				);
				throw new Error(message);
			}

			const data = (await response.json()) as {
				activeInstanceId?: number | null;
				memberships?: InstanceMembership[];
			};
			if (requestedMemberships !== instanceMemberships) return;
			liveMemberships = Array.isArray(data.memberships)
				? data.memberships.map((membership) => ({
						...membership,
						InstanceId: Number(membership.InstanceId),
						IsActive: Boolean(membership.IsActive),
						IsPublic: Boolean(membership.IsPublic),
						ThemeJson: membership.PlaceholderThemeJson ?? membership.ThemeJson ?? null,
						VersionAt: typeof membership.VersionAt === 'string' ? membership.VersionAt : null
					}))
				: [];
			currentInstanceId = normalizeInstanceId(data.activeInstanceId);
			if (syncSelectionToCurrentOnRefresh) {
				selectedInstanceId = isDirectory ? directorySelectionId :
					currentInstanceId ??
					(liveMemberships.length > 0 ? liveMemberships[0].InstanceId : selectedInstanceId);
				syncSelectionToCurrentOnRefresh = false;
			}
			await onMembershipsRefresh(liveMemberships, currentInstanceId);
			hasLiveMemberships = true;
		} catch (errorValue) {
			membershipsError =
				errorValue instanceof Error ? errorValue.message : 'Failed to refresh instance list';
		} finally {
			membershipsLoading = false;
		}
	}

	async function handleMakeDefault() {
		const selected = selectedInstanceId === directorySelectionId ? null : selectedMembership?.InstanceId;
		if (!signedIn || selected === undefined || selected === defaultInstanceId || isSavingDefault) return;
		isSavingDefault = true;
		actionError = '';

		try {
			const response = await fetchWithAuthRedirect(`${base}/api/instances/default`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json', accept: 'application/json' },
				body: JSON.stringify({ instanceId: selected })
			});
			if (!response) return;
			if (!response.ok) {
				const message = await parseErrorMessage(
					response,
					`Failed to save default portal (${response.status})`
				);
				throw new Error(message);
			}
			await refreshMemberships();
		} catch (errorValue) {
			actionError =
				errorValue instanceof Error ? errorValue.message : 'Failed to save default portal';
		} finally {
			isSavingDefault = false;
		}
	}

	async function handleViewInstance() {
		const path = selectedInstanceId === directorySelectionId
			? portalDirectoryPath
			: selectedMembership && portalPath(selectedMembership.Endpoint);
		if (!path || isSwitchingInstance) return;
		isSwitchingInstance = true;
		actionError = '';
		try {
			await goto(`${base}${path}`);
			onClose();
		} catch (errorValue) {
			actionError = errorValue instanceof Error ? errorValue.message : 'Failed to switch instance';
		} finally {
			isSwitchingInstance = false;
		}
	}

	$: if (typeof document !== 'undefined') {
		document.body.classList.toggle('generic-modal-open', open);
	}

	$: if (instanceMemberships !== lastParentMemberships) {
		lastParentMemberships = instanceMemberships;
		liveMemberships = instanceMemberships;
		hasLiveMemberships = true;
		currentInstanceId = normalizeInstanceId(activeInstanceId);
	}

	$: effectiveMemberships = hasLiveMemberships
		? liveMemberships
		: open && membershipsLoading
			? []
			: instanceMemberships;

	$: resolvedCurrentInstanceId = currentInstanceId ?? normalizeInstanceId(activeInstanceId);

	$: selectedMembership =
		(selectedInstanceId === null
			? null
			: effectiveMemberships.find((membership) => membership.InstanceId === selectedInstanceId)) ??
		null;

	$: isSelectedMembershipActive =
		selectedMembership !== null && selectedMembership.InstanceId === resolvedCurrentInstanceId;

	$: canCreateInstances = effectiveMemberships.some(
		(membership) => membership.RoleName === 'Manager'
	);

	$: if (selectedMembership && selectedMembership.RoleName === 'Manager') {
		ensureManagerState(selectedMembership);
	}

	$: selectedManagerSaved =
		selectedMembership && selectedMembership.RoleName === 'Manager'
			? (managerSavedByInstanceId[selectedMembership.InstanceId] ?? null)
			: null;

	$: selectedManagerDraft =
		selectedMembership && selectedMembership.RoleName === 'Manager'
			? (managerDraftByInstanceId[selectedMembership.InstanceId] ?? null)
			: null;

	$: if (!isSavingManagerDraft && !isTogglingInstanceState) {
		syncManagerStates(effectiveMemberships);
	}

	$: hasManagerThemeChanges =
		selectedManagerSaved && selectedManagerDraft
			? !areThemeDraftsEqual(selectedManagerSaved.themes.dark, selectedManagerDraft.themes.dark) ||
				!areThemeDraftsEqual(selectedManagerSaved.themes.light, selectedManagerDraft.themes.light)
			: false;

	$: areAllThemeFieldsAtDefaults =
		selectedManagerDraft !== null
			? areThemeDraftsEqual(selectedManagerDraft.themes.dark, themeDefaults.dark) &&
				areThemeDraftsEqual(selectedManagerDraft.themes.light, themeDefaults.light)
			: true;

	$: hasManagerOptionChanges = Boolean(selectedManagerSaved && selectedManagerDraft &&
		selectedManagerSaved.options.isPublic !== selectedManagerDraft.options.isPublic);

	$: hasManagerDraftChanges =
		selectedManagerSaved && selectedManagerDraft
			? resolveInstanceNameForSave(
					selectedManagerDraft.instanceName,
					selectedManagerSaved.instanceName
				) !== selectedManagerSaved.instanceName ||
				selectedManagerDraft.endpoint?.trim().toLowerCase() !== selectedManagerSaved.endpoint ||
				hasManagerThemeChanges || hasManagerOptionChanges ||
				(selectedMembership !== null && pendingDirectoryImages[selectedMembership.InstanceId] !== undefined)
			: false;
	$: isBootstrapOnlySelectedManager =
		selectedMembership?.RoleName === 'Manager' &&
		(selectedMembership.AccessRoleLabel ?? selectedMembership.RoleName) === 'Bootstrap';

	$: {
		const currentManagerSelectionId =
			selectedMembership && selectedMembership.RoleName === 'Manager'
				? selectedMembership.InstanceId
				: null;
		if (
			currentManagerSelectionId !== null &&
			currentManagerSelectionId !== lastManagerSelectionId
		) {
			managerDraftStatusMessage = '';
			selectedThemeMode = currentThemeMode;
			selectedThemeSection = 'page';
			managerThemesExpanded = false;
			managerOptionsExpanded = false;
			lastManagerSelectionId = currentManagerSelectionId;
			if (open) void refreshMemberships();
		}
	}

	$: {
		const opening = open && !wasOpen;
		const closing = !open && wasOpen;

		if (opening) {
			hasLiveMemberships = false;
			liveMemberships = [];
			currentInstanceId = normalizeInstanceId(activeInstanceId);
			selectedInstanceId = isDirectory ? directorySelectionId : normalizeInstanceId(activeInstanceId);
			selectedThemeMode = currentThemeMode;
			selectedThemeSection = 'page';
			managerThemesExpanded = false;
			managerOptionsExpanded = false;
			lastManagerSelectionId = null;
			showCreateInstanceForm = false;
			newInstanceName = '';
			syncSelectionToCurrentOnRefresh = true;
			actionError = '';
			membershipsError = '';
			managerDraftStatusMessage = '';
			void refreshMemberships();
		}

		if (closing) {
			pendingDirectoryImages = {};
			syncSelectionToCurrentOnRefresh = false;
			stopDragging();
			applyActiveInstanceThemeOrDefault();
			managerDraftStatusMessage = '';
		}

		wasOpen = open;
	}

	$: if (open && selectedThemeMode !== currentThemeMode) {
		selectedThemeMode = currentThemeMode;
	}

	$: if (!open && effectiveMemberships && resolvedCurrentInstanceId !== undefined) {
		applyActiveInstanceThemeOrDefault();
	}

	$: if (open && selectedMembership) {
		if (
			selectedMembership.RoleName === 'Manager' &&
			selectedManagerDraft &&
			isSelectedMembershipActive
		) {
			applyThemeState(selectedManagerDraft);
		} else {
			applyActiveInstanceThemeOrDefault();
		}
	}

	$: if (
		open &&
		!showCreateInstanceForm &&
		selectedInstanceId === null &&
		effectiveMemberships.length > 0
	) {
		selectedInstanceId = resolvedCurrentInstanceId ?? effectiveMemberships[0].InstanceId;
	}

	$: if (
		open &&
		selectedInstanceId !== null &&
		selectedInstanceId !== directorySelectionId &&
		effectiveMemberships.length > 0 &&
		!effectiveMemberships.some((membership) => membership.InstanceId === selectedInstanceId)
	) {
		selectedInstanceId = resolvedCurrentInstanceId ?? effectiveMemberships[0].InstanceId;
	}

	$: modalScrollSyncKey = open
		? [
				effectiveMemberships.length,
				selectedInstanceId ?? '',
				showCreateInstanceForm ? '1' : '0',
				selectedThemeMode,
				selectedThemeSection,
				managerThemesExpanded,
				managerOptionsExpanded,
				actionError,
				managerDraftStatusMessage,
				membershipsLoading ? '1' : '0',
				membershipsError
			].join('|')
		: '';

	$: if (open && modalScrollSyncKey) {
		tick().then(() => {
			updateCustomScrollbar();
			requestAnimationFrame(updateCustomScrollbar);
		});
	}

	onDestroy(() => {
		if (confirmDialog) {
			closeConfirmDialog(confirmDialog.cancelOptionId);
		}
		stopDragging();
		if (typeof document !== 'undefined') {
			document.body.classList.remove('generic-modal-open');
			if (!document.body.dataset.scrollbarDragCount) {
				document.body.classList.remove('scrollbar-dragging');
			}
		}
	});

	onMount(() => {
		const onResize = () => {
			updateCustomScrollbar();
		};
		const stopSettingsRefresh = startSettingsRefresh(async () => {
			if (open && selectedMembership?.RoleName === 'Manager' && !isSavingManagerDraft && !isTogglingInstanceState) {
				await refreshMemberships();
			}
		}, 5_000);
		window.addEventListener('resize', onResize);
		return () => {
			stopSettingsRefresh();
			window.removeEventListener('resize', onResize);
		};
	});
</script>

<svelte:window on:keydown={handleWindowKeydown} />

{#if open}
	<div class="genericModalBackdrop" role="presentation" on:mousedown={handleBackdropMouseDown}>
		<div
			class="genericModal"
			role="dialog"
			aria-modal="true"
			aria-labelledby="instance-setup-title"
			bind:this={modalEl}
		>
			<div class="genericModalScroll" bind:this={modalScrollEl} on:scroll={onModalScroll}>
				<header class="genericModalHeader">
					<div>
						<h2 id="instance-setup-title">Web Portals</h2>
					</div>
					<button class="btn" type="button" on:click={closeModal}>Close</button>
				</header>

				<div class="genericModalBody">
					<HorizontalScrollArea narrowOnly>
						<nav class="genericModalNav" aria-label="Web Portals">
						<button
							type="button"
							class="genericModalNavBtn"
							class:active={selectedInstanceId === directorySelectionId}
							aria-current={selectedInstanceId === directorySelectionId ? 'page' : undefined}
							on:click={() => handleSelectInstance(directorySelectionId)}
						>Web Portal Directory</button>
							{#if membershipsLoading && effectiveMemberships.length === 0}
								<div class="genericModalNavBtn">Loading Web Portals...</div>
							{:else if effectiveMemberships.length === 0}
								<div class="genericModalNavBtn">No Web Portals found.</div>
							{:else}
								{#each effectiveMemberships as membership (membership.InstanceId)}
									<button
										type="button"
										class={`genericModalNavBtn${membership.InstanceId === selectedInstanceId ? ' active' : ''}`}
										aria-current={membership.InstanceId === selectedInstanceId ? 'page' : undefined}
										on:click={() => handleSelectInstance(membership.InstanceId)}
									>
										{displayInstanceName(membership)}{instanceRoleSuffix(membership)}
									</button>
								{/each}
							{/if}
							{#if canCreateInstances}
								<button
									type="button"
									class={`genericModalNavCreateBtn${showCreateInstanceForm ? ' active' : ''}`}
									on:click={openCreateInstanceForm}
									disabled={isCreatingInstance}
									aria-label="Create A New Instance"
									title="Create A New Instance"
								>
									<svg viewBox="0 0 24 24" aria-hidden="true">
										<path d="M12 5v14M5 12h14" />
									</svg>
								</button>
							{/if}
						</nav>
					</HorizontalScrollArea>

					<div class="genericModalPanel">
						<section class="setupSection">
							{#if membershipsError}
								<p class="setupActionAlert" role="alert">{membershipsError}</p>
							{/if}
							{#if showCreateInstanceForm}
								<div class="setupCard managerCustomizationCard">
									<form
										class="setupGrid managerCustomizationGrid"
										on:submit|preventDefault={handleCreateInstance}
									>
										<label class="setupField">
											<span class="setupFieldLabel">Portal Name</span>
											<input
												class="input"
												type="text"
												maxlength="120"
												bind:value={newInstanceName}
												placeholder="Portal Name"
											/>
										</label>
										<button
											class="btn primary managerCreateInstanceBtn"
											type="submit"
											disabled={isCreatingInstance || !newInstanceName.trim()}
										>
											{isCreatingInstance ? 'Creating...' : 'Create'}
										</button>
									</form>
								</div>
							{:else if selectedInstanceId === directorySelectionId}
								<div class="setupGrid">
									{#if signedIn && defaultInstanceId === null}
										<div class="readOnlyField"><span>Default Portal</span></div>
									{:else if signedIn}
										<button class="btn primary readOnlyFieldActionBtn" type="button" on:click={handleMakeDefault} disabled={isSavingDefault}>
											{isSavingDefault ? 'Saving...' : 'Make Default'}
										</button>
									{/if}
									{#if isDirectory}
										<div class="readOnlyField"><span>Active Web Portal</span></div>
									{:else}
										<button class="btn primary readOnlyFieldActionBtn" type="button" on:click={handleViewInstance} disabled={isSwitchingInstance}>
											{isSwitchingInstance ? 'Switching...' : 'View'}
										</button>
									{/if}
								</div>
							{:else if !selectedMembership}
								<p class="setupCardHint">Select a portal to view options.</p>
							{:else}
								<div class="setupGrid">
									{#if signedIn && selectedMembership.IsDefault}
										<div class="readOnlyField">
											<span>Default Portal</span>
										</div>
									{:else if signedIn}
										<button
											type="button"
											class="btn primary readOnlyFieldActionBtn"
											on:click={handleMakeDefault}
											disabled={isSavingDefault}
										>
											{isSavingDefault ? 'Saving...' : 'Make Default'}
										</button>
									{/if}

									{#if isSelectedMembershipActive}
										<div class="readOnlyField">
											<span>Active Web Portal</span>
										</div>
									{:else}
										<button
											type="button"
											class="btn primary readOnlyFieldActionBtn"
											on:click={handleViewInstance}
											disabled={isSwitchingInstance}
										>
											{isSwitchingInstance ? 'Switching...' : 'View'}
										</button>
									{/if}
								</div>

								{#if selectedMembership.RoleName === 'Manager' && selectedManagerDraft}
									<div class="setupCard managerCustomizationCard">
										<div class="setupGrid managerCustomizationGrid">
											<label class="setupField">
												<span class="setupFieldLabel">Portal Name</span>
												<input
													class="input"
													type="text"
													maxlength="120"
													value={selectedManagerDraft.instanceName}
													on:input={(event) => handleManagerTextInput(event, 'instanceName')}
													placeholder="Portal Name"
												/>
											</label>
											<button
												class={`btn managerInstanceToggleBtn ${selectedManagerDraft.isActive ? 'managerInstanceToggleBtnDanger' : 'managerInstanceToggleBtnSuccess'}`}
												type="button"
												on:click={toggleManagerInstanceActive}
												disabled={isTogglingInstanceState ||
													(selectedManagerDraft.isActive && isBootstrapOnlySelectedManager)}
												title={selectedManagerDraft.isActive && isBootstrapOnlySelectedManager
													? 'Bootstrap-only access cannot deactivate this instance.'
													: undefined}
											>
												{isTogglingInstanceState
													? 'Saving...'
													: selectedManagerDraft.isActive
														? 'Deactivate'
														: 'Activate'}
											</button>
											<label class="setupField">
												<span class="setupFieldLabel">Endpoint</span>
												<input
													class="input"
													type="text"
													maxlength="63"
													value={selectedManagerDraft.endpoint}
													on:input={(event) => handleManagerTextInput(event, 'endpoint')}
													spellcheck={false}
													autocapitalize="none"
													autocomplete="off"
													title={`${base}${portalPath(selectedManagerDraft.endpoint ?? '')}`}
												/>
											</label>
											<PortalDirectoryImageEditor
													savedName={selectedMembership.DirectoryImageName ?? (selectedMembership.DirectoryImageVersion ? 'Directory image' : null)}
													pending={pendingDirectoryImages[selectedMembership.InstanceId]}
													disabled={isSavingManagerDraft}
													onChoose={(file) => {
														if (!selectedMembership) return;
														pendingDirectoryImages = { ...pendingDirectoryImages, [selectedMembership.InstanceId]: file };
														managerDraftStatusMessage = '';
													}}
												/>
										</div>
										{#if isSelectedMembershipActive}
											<div class="managerThemesSection">
												<div class="managerThemesContainer" class:expanded={managerThemesExpanded}>
													<button
														type="button"
														class="btn managerThemesCollapseBtn"
														on:click={toggleManagerThemesExpanded}
														aria-expanded={managerThemesExpanded}
													>
														<span>Themes</span>
														<span class="managerThemesChevron" aria-hidden="true">
															{managerThemesExpanded ? '▾' : '▸'}
														</span>
													</button>
													{#if managerThemesExpanded}
														<div class="managerThemesContent">
															<div class="managerThemeSectionSwitch">
																<ThemeToggle
																	theme={selectedThemeMode}
																	onToggle={toggleSelectedThemeMode}
																/>
																<div class="managerThemeTabs" role="tablist" aria-label="Theme Section">
																	<button
																		type="button"
																		role="tab"
																		class={`actionBtn btn${selectedThemeSection === 'page' ? ' primary' : ''}`}
																		aria-selected={selectedThemeSection === 'page'}
																		on:click={() => (selectedThemeSection = 'page')}
																	>
																		Page
																	</button>
																	<button
																		type="button"
																		role="tab"
																class={`actionBtn btn${selectedThemeSection === 'canvas' ? ' primary' : ''}`}
																		aria-selected={selectedThemeSection === 'canvas'}
																		on:click={() => (selectedThemeSection = 'canvas')}
																	>
																		Web Portal
																	</button>
																</div>
																<div class="managerThemeQuickActions">
																	<button
																		type="button"
																		class="btn actionBtn managerThemeDefaultBtn"
																		on:click={handleManagerResetDefaults}
																		disabled={areAllThemeFieldsAtDefaults || isSavingManagerDraft}
																		title={areAllThemeFieldsAtDefaults
																			? 'Already Using Default Theme'
																			: 'Reset Theme Colors To Default Values'}
																	>
																		Default
																	</button>
																	<button
																		type="button"
																		class="btn actionBtn managerThemeRevertBtn"
																		class:dirty={hasManagerThemeChanges}
																		on:click={handleManagerThemeRestoreSaved}
																		disabled={!hasManagerThemeChanges || isSavingManagerDraft}
																		title={hasManagerThemeChanges
																			? 'Revert Theme Colors To Last Saved Values'
																			: 'No Theme Color Changes Have Been Made'}
																	>
																		Revert
																	</button>
																</div>
															</div>

															<div class="managerThemeTableWrap">
																<HorizontalScrollArea>
																	<table class="managerThemeTable">
																		<thead>
																			<tr>
																				<th scope="col">Setting</th>
																				<th scope="col">Color</th>
																				<th scope="col">Setting</th>
																				<th scope="col">Color</th>
																			</tr>
																		</thead>
																		<tbody>
																			{#each activeThemeFieldRows as themeRow}
																				<tr>
																					<th scope="row">{themeRow[0].label}</th>
																					<td class="managerThemeColorCell">
																						<div class="managerThemeField">
																							<ColorPicker
																								id={`manager-theme-${themeRow[0].key}`}
																								label={themeRow[0].label}
																								value={selectedManagerDraft.themes[
																									selectedThemeMode
																								][themeRow[0].key]}
																								on:change={(event) =>
																									handleManagerThemeInput(
																										themeRow[0].key,
																										event.detail
																									)}
																							/>
																						</div>
																					</td>
																					{#if themeRow[1]}
																						<th scope="row" class="managerThemeSettingDivider">
																							{themeRow[1].label}
																						</th>
																						<td class="managerThemeColorCell">
																							<div class="managerThemeField">
																								<ColorPicker
																									id={`manager-theme-${themeRow[1].key}`}
																									label={themeRow[1].label}
																									value={selectedManagerDraft.themes[
																										selectedThemeMode
																									][themeRow[1].key]}
																									on:change={(event) =>
																										handleManagerThemeInput(
																											themeRow[1].key,
																											event.detail
																										)}
																								/>
																							</div>
																						</td>
																					{:else}
																						<td colspan="2"></td>
																					{/if}
																				</tr>
																			{/each}
																		</tbody>
																	</table>
																</HorizontalScrollArea>
															</div>
														</div>
													{/if}
												</div>
												<div
													class="managerThemesContainer managerOptionsContainer"
													class:expanded={managerOptionsExpanded}
												>
													<button
														type="button"
														class="btn managerThemesCollapseBtn"
														on:click={toggleManagerOptionsExpanded}
														aria-expanded={managerOptionsExpanded}
													>
														<span>Options</span>
														<span class="managerThemesChevron" aria-hidden="true">
															{managerOptionsExpanded ? '▾' : '▸'}
														</span>
													</button>
													{#if managerOptionsExpanded}
														<div class="managerThemesContent">
															<div class="managerOptionsGrid">
																<ToggleSwitch
																	id="manager-access"
																	label="Access"
																	checked={selectedManagerDraft.options.isPublic}
																	checkedText="Public"
																	uncheckedText="Private"
																	onChange={handleManagerAccessChange}
																/>
															</div>
														</div>
													{/if}
												</div>
											</div>
										{:else}
											<p class="setupCardHint">
												Switch to this instance to edit its theme settings.
											</p>
										{/if}

										<div class="setupActions managerCustomizationActions">
											<button
												class="btn primary managerSaveBtn"
												type="button"
												on:click={handleManagerSaveDraft}
												disabled={!hasManagerDraftChanges || isSavingManagerDraft}
												title={hasManagerDraftChanges
													? 'Save Instance Changes'
													: 'No changes have been made.'}
											>
												{isSavingManagerDraft ? 'Saving...' : 'Save'}
											</button>
										</div>

										{#if managerDraftStatusMessage}
											<p
												class={`managerStatusMessage managerStatusMessage${
													managerDraftStatusTone === 'success'
														? 'Success'
														: managerDraftStatusTone === 'error'
															? 'Error'
															: 'Info'
												}`}
												role={managerDraftStatusTone === 'error' ? 'alert' : 'status'}
											>
												{managerDraftStatusMessage}
											</p>
										{/if}
									</div>
								{/if}
							{/if}
							{#if actionError}
								<p class="setupActionAlert" role="alert">{actionError}</p>
							{/if}
						</section>
					</div>
				</div>
			</div>
			{#if showCustomScrollbar}
				<div
					class="genericModalScrollRail"
					role="presentation"
					aria-hidden="true"
					bind:this={railEl}
					on:mousedown={handleRailClick}
				>
					<div
						class="genericModalScrollThumb"
						class:dragging={isDraggingScrollbar}
						role="presentation"
						style={`height:${thumbHeightPx}px;transform:translateY(${thumbTopPx}px);`}
						on:mousedown={startThumbDrag}
					></div>
				</div>
			{/if}
		</div>
		<ConfirmDialog
			open={Boolean(confirmDialog)}
			title={confirmDialog?.title ?? ''}
			message={confirmDialog?.message ?? ''}
			options={confirmDialog?.options ?? []}
			cancelOptionId={confirmDialog?.cancelOptionId ?? 'cancel'}
			on:select={(event) => closeConfirmDialog(event.detail)}
		/>
	</div>
{/if}
