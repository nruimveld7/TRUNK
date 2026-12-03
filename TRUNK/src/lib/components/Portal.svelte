<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { base } from '$app/paths';
	import {
		backgroundIntegration,
		backgroundIntegrations,
		defaultBackgroundRefreshSeconds,
		integrationSuffix,
		statusIntegration
	} from '$lib/portal';
	import type {
		ApplicationList,
		Catalog,
		CatalogMatch,
		PortalApp,
		PortalBackgroundUpdate,
		BackgroundRefreshInterval,
		PinnedApplication,
		PersonalApplication,
		PortalDirectoryLink,
		Category,
		RegistryIcon,
		Shortcuts
	} from '$lib/portal';
	import { animateCardReflow } from '$lib/utils/card-reflow';
	import {
		animateCardPluck,
		capturePortalPositions,
		cardDropIndex,
		trackCardDrag,
		type DragPoint
	} from '$lib/utils/card-drag';
	import '$lib/styles/portal.css';
	import Icon from './PortalIcon.svelte';
	import Card from './PortalCard.svelte';
	import AddApplicationCard from './AddApplicationCard.svelte';
	import ColorPicker from './ColorPicker.svelte';
	import ThemedToggle from './ThemedToggle.svelte';
	import FileUpload from './FileUpload.svelte';
	import Picker from './Picker.svelte';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import PortalDialog from './PortalDialog.svelte';
	import PersonalLinkAudit from './PersonalLinkAudit.svelte';
	import VerticalScrollArea from './VerticalScrollArea.svelte';
	import BackgroundRefreshSlider from './BackgroundRefreshSlider.svelte';
	import FileServersDialog from './FileServersDialog.svelte';
	import { fileTypes, inferFileType, looksLikeFileLink, parseFileLink } from '$lib/file-links';
	export let instanceId: number | null;
	export let signedIn = false;
	export let role: string | null = null;
	export let refreshToken = 0;
	export let directoryLinks: PortalDirectoryLink[] | null = null;
	export let onAccessUnavailable: () => Promise<void> = async () => {};
	export let onInstanceChange: () => void = () => {};
	const defaultApplicationColor = '#2d6bc4';
	const emptyCatalog: Catalog = { applications: [], categories: [], icons: [] };
	const emptyShortcuts: Shortcuts = { pinnedApplications: [], personalApplications: [] };
	let catalog = emptyCatalog;
	let shortcuts = emptyShortcuts;
	let shortcutsLoading = true;
	let shortcutError = '';
	let shortcutSequence = 0;
	let catalogMatch: CatalogMatch | null = null;
	let loading = true,
		error = '',
		query = '',
		saving = false;
	let filtersOpen = false;
	let directoryQuery = '';
	let filterDrawer: HTMLElement;
	let filterTrigger: HTMLButtonElement;
	let filterClose: HTMLButtonElement;
	let selectedCategoryIds: number[] = [];
	let requestSequence = 0;
	let mounted = false;
	let portalEvents: EventSource | null = null;
	// Browsers allow only six HTTP/1.1 connections per origin, shared by every tab and every
	// app on that origin. Background tabs release their stream so visible pages can load.
	const HIDDEN_STREAM_GRACE_MS = 15_000;
	let streamPaused = false;
	let streamPauseTimer: ReturnType<typeof setTimeout> | undefined;
	let backgroundObserver: IntersectionObserver | null = null;
	const observedBackgrounds = new Map<Element, { id: number; visible: boolean }>();
	let backgroundWatchTimer: ReturnType<typeof setTimeout> | undefined;
	let backgroundWatch = '';
	let backgroundUpdates = new Map<number, PortalBackgroundUpdate>();
	let portalReloadTimer: ReturnType<typeof setTimeout> | undefined;
	let portalReloadPending = false;
	let editor = false,
		categoryEditor = false;
	let dialogError = '';
	let pendingDelete: PortalApp | null = null;
	let personalDraft: PersonalApplication | null = null;
	let pendingPersonalDelete: PersonalApplication | null = null;
	let savingPersonal = false;
	let personalError = '';
	let auditInstanceId: number | null = null;
	let draft: ReturnType<typeof newDraft> = newDraft();
	let statusPrefix = '';
	let backgroundPrefix = '';
	let files: FileList | undefined;
	let localBackgroundSource: 'color' | 'image' | 'file' = 'color';
	let fileServersOpen = false;
	let fileServersPrefill = '';
	let fileServerHosts: string[] | null = null;
	let openingFile = false;
	type FileNotice = { title: string; message: string; edit?: () => void; editLabel?: string };
	let fileNotice: FileNotice | null = null;
	const fileTypeItems = fileTypes.map((type) => ({ value: type.value, label: type.label }));
	function fileLinkState(url: string) {
		return looksLikeFileLink(url) ? parseFileLink(url) : null;
	}
	$: draftFile = fileLinkState(draft.url);
	$: draftFileLink = draftFile && !('error' in draftFile) ? draftFile : null;
	// Leaving file mode restores an ordinary background source.
	$: if (!draftFileLink && draft.bgMode === 'file') draft.bgMode = 'color';
	$: personalFile = personalDraft ? fileLinkState(personalDraft.url) : null;
	$: personalFileLink = personalFile && !('error' in personalFile) ? personalFile : null;
	$: if (personalDraft && !personalFileLink && personalDraft.fileType) personalDraft.fileType = null;
	// When a destination becomes a file path, default to the File Type background and keep the
	// type in step with the file's extension until someone picks a type by hand.
	let draftWasFile = false,
		draftFileTypeAuto = false;
	$: {
		const path = draftFileLink?.path ?? null;
		if (path && !draftWasFile && draft.bgMode === 'color') {
			draft.bgMode = 'file';
			localBackgroundSource = 'file';
			draftFileTypeAuto = true;
		}
		if (path && draft.bgMode === 'file' && (draftFileTypeAuto || !draft.fileType))
			draft.fileType = inferFileType(path);
		draftWasFile = path !== null;
	}
	let personalWasFile = false,
		personalFileTypeAuto = false;
	$: {
		const path = personalFileLink?.path ?? null;
		if (personalDraft && path) {
			if (!personalWasFile && !personalDraft.fileType) personalFileTypeAuto = true;
			if (personalFileTypeAuto) personalDraft.fileType = inferFileType(path);
		}
		personalWasFile = path !== null;
	}
	let integrationHelp = false;
	let categoryDraft = { id: 0, name: '', icon: 'grid' };
	function displayIconName(icon: RegistryIcon | undefined) {
		if (!icon) return '';
		return icon.builtIn ? icon.name.charAt(0).toUpperCase() + icon.name.slice(1) : icon.name;
	}
	$: backgroundSources = [
		{ value: 'color', label: 'Solid Color' },
		{ value: 'image', label: 'Upload Image' },
		...(draftFileLink ? [{ value: 'file', label: 'File Type' }] : [])
	];
	const personalBackgroundSources = [
		{ value: 'color', label: 'Solid Color' },
		{ value: 'file', label: 'File Type' }
	];
	$: iconItems = catalog.icons.map((icon) => ({ value: icon.id, label: displayIconName(icon) }));
	let iconName = '',
		iconFiles: FileList | undefined;
	let showIconUpload = false;
	let iconUploadError = '';
	$: categoryItems = catalog.categories.map((category) => ({
		value: category.id,
		label: category.name
	}));
	let pinBusy = new Set<string>();
	type DragCard =
		| { list: 'catalog'; app: PortalApp }
		| { list: 'pinned'; app: PinnedApplication }
		| { list: 'personal'; app: PersonalApplication };
	type Drag = DragCard & {
		previous: number[];
		reorder: boolean;
		transfer: boolean;
		scope: number | null;
		height: number;
		keyboard: boolean;
		target: ApplicationList | null;
		index: number | null;
	};
	let portalRoot: HTMLElement;
	let drag: Drag | null = null;
	let cancelNativeDrag: (() => void) | null = null;
	let orderSaving = false;
	let dragError = '';
	let layoutVersion = 0;
	$: canEdit = instanceId !== null && directoryLinks === null && signedIn && (role === 'Maintainer' || role === 'Manager');
	$: if (!canEdit) {
		editor = false;
		categoryEditor = false;
	}
	$: if (!canEdit || auditInstanceId !== instanceId) auditInstanceId = null;
	$: pinnedUrls = new Set(shortcuts.pinnedApplications.map((app) => app.url));
	$: displayedPinnedUrls = previewPinnedUrls(pinnedUrls, drag);
	$: personalApplications = [...shortcuts.personalApplications].reverse();
	$: usedCategoryIds = new Set(catalog.applications.map((app) => app.categoryId));
	$: filterCategories = catalog.categories.filter((category) => usedCategoryIds.has(category.id));
	$: catalogResults = catalog.applications
		.filter(
			(a) =>
				(!selectedCategoryIds.length || selectedCategoryIds.includes(a.categoryId)) &&
				`${a.name} ${a.description} ${catalog.categories.find((c) => c.id === a.categoryId)?.name ?? ''}`
					.toLowerCase()
					.includes(query.toLowerCase())
		)
		.reverse();
	$: directoryResults = (directoryLinks ?? []).filter((link) =>
		link.name.toLowerCase().includes(directoryQuery.trim().toLowerCase())
	);
	$: catalogCanReorder = canEdit && catalogResults.length > 1;
	$: pinnedCanReorder = shortcuts.pinnedApplications.length > 1;
	$: personalCanReorder = personalApplications.length > 1;
	$: incomingPin =
		drag?.list === 'catalog' && drag.target === 'pinned'
			? asPinned(drag.app, drag.scope, catalog.categories)
			: undefined;
	$: shownPins = previewCards('pinned', shortcuts.pinnedApplications, drag, incomingPin);
	$: shownPersonal = previewCards('personal', personalApplications, drag);
	$: shownCatalog = previewCards('catalog', catalogResults, drag);
	// Switching portals resets the view. Other instance changes (another user saving the theme,
	// name or roles) only refresh data, so open editors and dialogs survive concurrent edits.
	let loadedInstanceId: number | null | undefined;
	let loadedRefreshToken = refreshToken;
	$: if (mounted && instanceId !== loadedInstanceId) {
		loadedInstanceId = instanceId;
		loadedRefreshToken = refreshToken;
		void load(true, instanceId);
	} else if (mounted && refreshToken !== loadedRefreshToken) {
		loadedRefreshToken = refreshToken;
		schedulePortalReload();
	}
	$: pinnedEventScopes = [...new Set(shortcuts.pinnedApplications.map((app) => app.instanceId))]
		.sort()
		.join(',');
	$: if (mounted)
		connectPortalEvents(instanceId, signedIn, pinnedEventScopes, backgroundWatch, streamPaused);
	$: if (portalReloadPending && !drag && !orderSaving) {
		portalReloadPending = false;
		schedulePortalReload();
	}
	function schedulePortalReload() {
		clearTimeout(portalReloadTimer);
		portalReloadTimer = setTimeout(() => {
			if (drag || orderSaving) portalReloadPending = true;
			else void load();
		}, 75);
	}
	function queueBackgroundWatch() {
		clearTimeout(backgroundWatchTimer);
		backgroundWatchTimer = setTimeout(() => {
			const visible = [...observedBackgrounds.values()]
				.filter((card) => card.visible)
				.map((card) => card.id);
			backgroundWatch = document.hidden
				? ''
				: [...new Set(visible)].slice(0, 400).sort((a, b) => a - b).join(',');
		}, 75);
	}
	function handleVisibilityChange() {
		queueBackgroundWatch();
		clearTimeout(streamPauseTimer);
		if (!document.hidden) {
			// Reconnecting sends `ready`, which reloads anything missed while paused.
			streamPaused = false;
			return;
		}
		streamPauseTimer = setTimeout(() => {
			if (document.hidden) streamPaused = true;
		}, HIDDEN_STREAM_GRACE_MS);
	}
	function observeBackground(node: HTMLElement, id: number) {
		backgroundObserver ??= new IntersectionObserver((entries) => {
			for (const entry of entries) {
				const card = observedBackgrounds.get(entry.target);
				if (card) card.visible = entry.isIntersecting;
			}
			queueBackgroundWatch();
		});
		observedBackgrounds.set(node, { id, visible: false });
		backgroundObserver.observe(node);
		return () => {
			backgroundObserver?.unobserve(node);
			if (observedBackgrounds.delete(node)) queueBackgroundWatch();
		};
	}
	function connectPortalEvents(
		scope: number | null,
		signedIn: boolean,
		pinnedScopes: string,
		backgrounds: string,
		paused: boolean
	) {
		portalEvents?.close();
		portalEvents = null;
		if (paused || (scope === null && (!signedIn || !pinnedScopes))) return;
		const params = new URLSearchParams({ portal: '1' });
		if (scope !== null) params.set('instanceId', String(scope));
		if (backgrounds) params.set('backgrounds', backgrounds);
		const events = new EventSource(`${base}/api/instance/events?${params}`);
		const ids = new Set(backgrounds.split(',').map(Number));
		portalEvents = events;
		events.addEventListener('ready', schedulePortalReload);
		events.addEventListener('portal-change', schedulePortalReload);
		events.addEventListener('instance-change', () => onInstanceChange());
		events.addEventListener('background-change', (event) => {
			if (portalEvents !== events) return;
			const next = new Map([...backgroundUpdates].filter(([id]) => ids.has(id)));
			for (const update of JSON.parse(event.data) as PortalBackgroundUpdate[])
				next.set(update.id, update);
			backgroundUpdates = next;
		});
	}
	function toggleCategoryFilter(id: number) {
		selectedCategoryIds = selectedCategoryIds.includes(id)
			? selectedCategoryIds.filter((selected) => selected !== id)
			: [...selectedCategoryIds, id];
	}
	function closeFilters() {
		if (filterDrawer?.contains(document.activeElement)) {
			filterTrigger?.focus({ preventScroll: true });
		}
		filtersOpen = false;
	}
	async function toggleFilters() {
		if (filtersOpen) {
			closeFilters();
			return;
		}
		filtersOpen = true;
		await tick();
		if (filtersOpen) filterClose?.focus({ preventScroll: true });
	}
	function handleFilterEscape(event: KeyboardEvent) {
		if (event.key !== 'Escape' || event.defaultPrevented || !filtersOpen) return;
		if (
			event.target === filterTrigger ||
			(event.target instanceof Node && filterDrawer.contains(event.target))
		) {
			event.preventDefault();
			closeFilters();
		}
	}
	function newDraft() {
		return {
			id: 0,
			name: '',
			description: '',
			url: '',
			categoryId: 0,
			color: defaultApplicationColor,
			fileType: null as string | null,
			bgMode: 'color' as PortalApp['bgMode'],
			statusApi: false,
			backgroundRefreshSeconds: defaultBackgroundRefreshSeconds as BackgroundRefreshInterval | null,
			version: '',
			hasImage: false
		};
	}
	function api(path = '', selected = instanceId) {
		const scope =
			selected === null ? '' : `${path.includes('?') ? '&' : '?'}instanceId=${selected}`;
		return `${base}/api/portal${path}${scope}`;
	}
	async function responseBody(response: Response) {
		const body = await response
			.json()
			.catch(() => ({ message: `Request failed (${response.status})` }));
		if (!response.ok) throw new Error(body.message ?? `Request failed (${response.status})`);
		return body;
	}
	function writeRequest(path: string, method: string, body?: unknown, scope = instanceId) {
		return fetch(api(path, scope), {
			method,
			headers: { 'content-type': 'application/json' },
			body: body === undefined ? undefined : JSON.stringify(body)
		});
	}
	async function write(path: string, method: string, body?: unknown, scope = instanceId) {
		return responseBody(await writeRequest(path, method, body, scope));
	}
	async function loadShortcuts() {
		if (!signedIn) return;
		const sequence = ++shortcutSequence;
		try {
			const response = await fetch(api('/shortcuts', null), { cache: 'no-store' });
			if (sequence === shortcutSequence && (response.status === 401 || response.status === 403))
				shortcuts = emptyShortcuts;
			const next = await responseBody(response);
			if (sequence === shortcutSequence) {
				if (drag || orderSaving) portalReloadPending = true;
				else {
					shortcuts = next;
					shortcutError = '';
				}
			}
		} catch (e) {
			if (sequence === shortcutSequence)
				shortcutError = e instanceof Error ? e.message : 'Unable to load shortcuts';
		} finally {
			if (sequence === shortcutSequence) shortcutsLoading = false;
		}
	}
	async function load(reset = false, selected = instanceId) {
		if (reset) {
			cancelDrag();
			dragError = '';
		} else if (drag || orderSaving) return;
		void loadShortcuts();
		const sequence = ++requestSequence;
		if (reset) {
			loading = true;
			catalog = emptyCatalog;
			filtersOpen = false;
			selectedCategoryIds = [];
			editor = false;
			pendingDelete = null;
			integrationHelp = false;
			categoryEditor = false;
			error = '';
		}
		if (selected === null) return;
		try {
			const response = await fetch(api('', selected), { cache: 'no-store' });
			if (
				sequence === requestSequence &&
				selected === instanceId &&
				(response.status === 403 || response.status === 404)
			) {
				catalog = emptyCatalog;
				await onAccessUnavailable();
			}
			const next: Catalog = await responseBody(response);
			if (sequence === requestSequence && selected === instanceId) {
				if (drag || orderSaving) {
					portalReloadPending = true;
					return;
				}
				catalog = next;
				error = '';
				selectedCategoryIds = selectedCategoryIds.filter((id) =>
					next.applications.some((app) => app.categoryId === id)
				);
			}
		} catch (e) {
			if (sequence === requestSequence)
				error = e instanceof Error ? e.message : 'Unable to load catalog';
		} finally {
			if (sequence === requestSequence) loading = false;
		}
	}
	function openEditor(app?: PortalApp) {
		draft = app ? { ...app } : newDraft();
		// An existing card keeps its saved background; only newly typed file paths switch it.
		draftWasFile = Boolean(app && looksLikeFileLink(app.url));
		draftFileTypeAuto = false;
		statusPrefix = savedEndpointPrefix(
			app?.statusPath,
			integrationSuffix[statusIntegration(app?.statusPath)]
		);
		backgroundPrefix = savedEndpointPrefix(
			app?.backgroundPath,
			integrationSuffix[backgroundIntegration(app?.backgroundPath)]
		);
		localBackgroundSource =
			draft.bgMode === 'image' ? 'image' : draft.bgMode === 'file' ? 'file' : 'color';
		integrationHelp = false;
		fileServersOpen = false;
		void loadFileServerHosts();
		if (!app) draft.categoryId = catalog.categories[0]?.id ?? 0;
		files = undefined;
		dialogError = '';
		editor = true;
	}
	async function loadFileServerHosts(scope = instanceId) {
		if (scope === null) return;
		try {
			const response = await fetch(api('/file-servers', scope), { cache: 'no-store' });
			if (response.ok && scope === instanceId)
				fileServerHosts = (await response.json()).servers.map((s: { host: string }) => s.host);
		} catch {
			/* the hint is optional; saving still checks the file */
		}
	}
	function openFileServers(host = '') {
		fileServersPrefill = host;
		fileServersOpen = true;
	}
	function showFileProblem(
		response: Response,
		data: { message?: string; code?: string },
		source: 'catalog' | 'personal',
		app: PortalApp | PersonalApplication,
		scope: number | null
	) {
		if (response.status === 401 || response.status === 403) {
			fileNotice = { title: 'Sign in required', message: 'Sign in to TRUNK to download files.' };
			return;
		}
		const missing = response.status === 404 && data.code;
		const message = data.message ?? 'Unable to download this file.';
		if (source === 'personal') {
			fileNotice = {
				title: missing ? 'File not found' : 'Download unavailable',
				message: missing ? `${message} (${app.url})` : message,
				editLabel: 'Edit Link',
				edit: () => openPersonalEditor(app as PersonalApplication)
			};
			return;
		}
		const canFix = canEdit && scope === instanceId && 'categoryId' in app;
		if (missing && !canFix) {
			fileNotice = {
				title: 'File not available',
				message: 'This file is no longer available. Let a maintainer of this portal know.'
			};
			return;
		}
		fileNotice = {
			title: missing ? 'File not found' : 'Download unavailable',
			message: canFix && missing ? `${message} (${app.url})` : message,
			...(canFix ? { editLabel: 'Edit Card', edit: () => openEditor(app as PortalApp) } : {})
		};
	}
	async function openFile(
		source: 'catalog' | 'personal',
		app: PortalApp | PersonalApplication,
		scope: number | null
	) {
		if (openingFile) return;
		if (!signedIn) {
			fileNotice = { title: 'Sign in required', message: 'Sign in to TRUNK to download files.' };
			return;
		}
		openingFile = true;
		try {
			const response = await fetch(
				`${base}/api/files/tickets${source === 'catalog' ? `?instanceId=${scope}` : ''}`,
				{
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ source, id: app.id })
				}
			);
			const data = await response.json().catch(() => ({}));
			if (!response.ok) return showFileProblem(response, data, source, app, scope);
			// A download link keeps the portal open; errors appear in the browser's download list.
			const link = document.createElement('a');
			link.href = data.url;
			link.download = '';
			document.body.append(link);
			link.click();
			link.remove();
		} catch {
			fileNotice = { title: 'Download unavailable', message: 'Unable to reach TRUNK. Try again.' };
		} finally {
			openingFile = false;
		}
	}
	function savedEndpointPrefix(value: string | undefined, suffix: string) {
		return value?.endsWith(suffix) ? value.slice(0, -suffix.length) : '';
	}
	function endpointUrl(value: string, suffix: string) {
		const prefix = value.trim().replace(/\/+$/, '');
		return prefix && !prefix.endsWith(suffix) ? prefix + suffix : prefix;
	}
	function openCategoryEditor() {
		categoryEditor = true;
		showIconUpload = false;
		iconUploadError = '';
		iconName = '';
		iconFiles = undefined;
		dialogError = '';
		categoryDraft = { id: 0, name: '', icon: 'grid' };
		void load();
	}
	function openPersonalEditor(app?: PersonalApplication) {
		personalError = '';
		catalogMatch = null;
		personalWasFile = Boolean(app && looksLikeFileLink(app.url));
		personalFileTypeAuto = false;
		personalDraft = app
			? { ...app }
			: { id: 0, name: '', url: '', color: defaultApplicationColor, fileType: null, version: '' };
	}
	async function savePersonalApplication() {
		if (!personalDraft || savingPersonal) return;
		if (catalogMatch) return pinCatalogMatch(catalogMatch);
		const { id, name, url, color, version } = personalDraft;
		const fileType = personalFileLink ? personalDraft.fileType : null;
		savingPersonal = true;
		personalError = '';
		try {
			const response = await writeRequest(
				id ? `/personal-applications/${id}` : '/personal-applications',
				id ? 'PATCH' : 'POST',
				id ? { name, url, color, fileType, version } : { name, url, color, fileType }
			);
			if (response.status === 409) {
				const conflict = await response
					.clone()
					.json()
					.catch(() => null);
				if (Array.isArray(conflict?.matches) && conflict.matches.length) {
					catalogMatch = conflict.matches[0];
					return;
				}
			}
			await responseBody(response);
			if (mounted) {
				personalDraft = null;
				await loadShortcuts();
			}
		} catch (e) {
			personalError = e instanceof Error ? e.message : 'Unable to save link';
		} finally {
			savingPersonal = false;
		}
	}
	async function pinCatalogMatch(match: CatalogMatch) {
		if (savingPersonal) return;
		savingPersonal = true;
		personalError = '';
		try {
			await write('/pins', 'PUT', { id: match.id, url: match.url, pinned: true }, match.instanceId);
			if (mounted) {
				personalDraft = null;
				await loadShortcuts();
			}
		} catch (e) {
			personalError = e instanceof Error ? e.message : 'Unable to pin application';
		} finally {
			savingPersonal = false;
		}
	}
	async function deletePersonalApplication() {
		if (!pendingPersonalDelete || savingPersonal) return;
		const { id, version } = pendingPersonalDelete;
		pendingPersonalDelete = null;
		savingPersonal = true;
		shortcutError = '';
		try {
			await write(`/personal-applications/${id}?version=${version}`, 'DELETE');
			if (mounted) await loadShortcuts();
		} catch (e) {
			if (mounted) shortcutError = e instanceof Error ? e.message : 'Unable to remove link';
		} finally {
			savingPersonal = false;
		}
	}
	function toggleBackgroundApi(checked: boolean) {
		if (checked) {
			localBackgroundSource =
				draft.bgMode === 'image' ? 'image' : draft.bgMode === 'file' ? 'file' : 'color';
			draft.bgMode = 'api';
		} else draft.bgMode = localBackgroundSource;
	}

	async function saveCard() {
		const scope = instanceId;
		if (scope === null) return;
		const card = draft;
		saving = true;
		dialogError = '';
		try {
			const file = card.bgMode === 'image' ? files?.[0] : undefined;
			if (
				file &&
				(file.size > 3 * 1024 * 1024 ||
					!['image/png', 'image/jpeg', 'image/webp'].includes(file.type))
			)
				throw new Error('Choose a PNG, JPEG or WebP image up to 3 MB.');
			if (card.bgMode === 'image' && !file && !card.hasImage)
				throw new Error('Upload an image or select another background source.');
			const result = await write(
				card.id ? `/applications/${card.id}` : '/applications',
				card.id ? 'PATCH' : 'POST',
				{
					...card,
					fileType:
						card.bgMode === 'file' && draftFileLink
							? (card.fileType ?? inferFileType(draftFileLink.path))
							: null,
					statusPath: endpointUrl(
						statusPrefix.trim().replace(/\/trunk-status\.(?:php|json)\/?$/, ''),
						integrationSuffix.status
					),
					backgroundPath: endpointUrl(
						backgroundPrefix.trim().replace(/\/trunk-bg\.(?:png|html|php)\/?$/, ''),
						integrationSuffix.background
					)
				},
				scope
			);
			const saved = { ...card, id: result.id, version: result.version };
			if (scope === instanceId) draft = saved;
			if (file) {
				const uploaded = await responseBody(
					await fetch(api(`/applications/${saved.id}/image?version=${saved.version}`, scope), {
						method: 'PUT',
						headers: { 'content-type': file.type },
						body: file
					})
				);
				if (scope === instanceId) {
					draft = { ...saved, version: uploaded.version, hasImage: true };
					files = undefined;
				}
			}
			if (scope === instanceId) editor = false;
			await load();
		} catch (e) {
			if (scope === instanceId)
				dialogError = e instanceof Error ? e.message : 'Unable to save card';
		} finally {
			saving = false;
		}
	}
	async function pin(app: PortalApp, source: number | null) {
		if (pinBusy.has(app.url) || orderSaving) return;
		pinBusy = new Set([...pinBusy, app.url]);
		shortcutError = '';
		try {
			await write(
				'/pins',
				'PUT',
				{ id: app.id, url: app.url, pinned: !pinnedUrls.has(app.url) },
				source
			);
			if (mounted) await loadShortcuts();
		} catch (e) {
			shortcutError = e instanceof Error ? e.message : 'Unable to save pin';
		} finally {
			pinBusy = new Set([...pinBusy].filter((url) => url !== app.url));
		}
	}
	function asPinned(app: PortalApp, source: number | null, categories: Category[]): PinnedApplication {
		const category = categories.find((category) => category.id === app.categoryId) ?? {
			id: app.categoryId,
			name: '',
			icon: 'grid'
		};
		return { ...app, instanceId: app.id < 0 ? -app.id : source!, portalName: '', category };
	}
	function previewCards<App extends PersonalApplication>(
		list: ApplicationList,
		cards: App[],
		active: Drag | null,
		incoming?: App
	) {
		if (!active) return cards;
		const plucked = active.list === list && active.target === list && active.index !== null;
		if (!plucked && !incoming) return cards;
		const next = plucked ? cards.filter((card) => card.id !== active.app.id) : [...cards];
		const preview = incoming ?? cards.find((card) => card.id === active.app.id);
		if (preview && active.target === list && active.index !== null)
			next.splice(active.index, 0, preview);
		return next;
	}
	function previewPinnedUrls(urls: Set<string>, active: Drag | null) {
		if (active?.list === 'pinned' && active.target === 'catalog') {
			return new Set([...urls].filter((url) => url !== active.app.url));
		}
		if (active?.list === 'catalog' && active.target === 'pinned' && active.index !== null)
			return new Set([...urls, active.app.url]);
		return urls;
	}
	function isPlucked(list: ApplicationList, id: number, active: Drag | null) {
		return (
			!!active &&
			!active.keyboard &&
			active.list === list &&
			active.app.id === id &&
			active.target !== null &&
			(active.target !== list || active.index === null) &&
			(list !== 'catalog' || (active.reorder && active.target === 'catalog'))
		);
	}
	function isDropPreview(list: ApplicationList, id: number, active: Drag | null) {
		return (
			!!active &&
			!active.keyboard &&
			active.target === list &&
			active.index !== null &&
			active.app.id === id &&
			(active.list !== list || active.index !== active.previous.indexOf(id)) &&
			(active.list !== 'catalog' || active.reorder || list === 'pinned')
		);
	}
	function listCards(list: ApplicationList) {
		if (list === 'catalog') return directoryLinks === null ? catalogResults : directoryResults;
		if (list === 'pinned') return shortcuts.pinnedApplications;
		return personalApplications;
	}
	function gridFor(list: ApplicationList) {
		return portalRoot.querySelector<HTMLElement>(`[data-card-list="${list}"] > .cards`)!;
	}
	function setDrag(next: Drag | null) {
		const animate = capturePortalPositions(portalRoot);
		const version = ++layoutVersion;
		drag = next;
		void tick().then(() => {
			if (version === layoutVersion && mounted) animate();
		});
	}
	function cancelDrag() {
		if (cancelNativeDrag) cancelNativeDrag();
		else if (drag) setDrag(null);
	}
	function newDrag(card: DragCard, reorder: boolean, transfer: boolean, keyboard: boolean): Drag {
		const previous = listCards(card.list).map(({ id }) => id);
		return {
			...card,
			previous,
			reorder,
			transfer,
			keyboard,
			scope: instanceId,
			height: gridFor(card.list).offsetHeight,
			target: keyboard ? card.list : null,
			index: keyboard ? previous.indexOf(card.app.id) : null
		};
	}
	function pointerPreview(active: Drag, point: DragPoint): Drag {
		const section = document
			.elementFromPoint(point.x, point.y)
			?.closest<HTMLElement>('[data-card-list]');
		const target =
			section && portalRoot.contains(section)
				? (section.dataset.cardList as ApplicationList)
				: null;
		let index = null;
		if (target === active.list && active.reorder) {
			index = cardDropIndex(gridFor(target), point, active.previous.length - 1);
		} else if (active.list === 'catalog' && target === 'pinned' && active.transfer) {
			index = cardDropIndex(gridFor(target), point, shortcuts.pinnedApplications.length, true);
		}
		return { ...active, target, index };
	}
	function cardDrag(card: DragCard, reorder: boolean, transfer: boolean, active: Drag | null) {
		const pickedUp =
			!!active?.keyboard && active.app.id === card.app.id && active.list === card.list;
		return {
			reorder,
			pickedUp,
			start(event: DragEvent) {
				if (cancelNativeDrag) return;
				const canChange = !orderSaving && (reorder || transfer);
				if (drag) cancelDrag();
				let leftCatalog = false;
				cancelNativeDrag =
					trackCardDrag(event, portalRoot, {
						start() {
							if (!canChange) return;
							dragError = '';
							setDrag(newDrag(card, reorder, transfer, false));
						},
						move(point) {
							if (!drag) return false;
							const preview = point
								? pointerPreview(drag, point)
								: { ...drag, target: null, index: null };
							if (drag.list === 'catalog' && drag.reorder && drag.target !== preview.target) {
								if (drag.target === 'catalog') leftCatalog = true;
								if (leftCatalog && preview.target === 'catalog') {
									const original = gridFor('catalog').querySelector<HTMLElement>(
										`[data-card-id="${card.app.id}"]`
									);
									animateCardPluck(original, portalRoot);
								}
							}
							if (drag.target !== preview.target || drag.index !== preview.index) setDrag(preview);
							return (
								(preview.target === preview.list && preview.reorder) ||
								(preview.list === 'catalog' && preview.target === 'pinned' && preview.transfer) ||
								(preview.list === 'pinned' && preview.target === 'catalog')
							);
						},
						end(drop) {
							cancelNativeDrag = null;
							if (!drag) return false;
							if (drop) return commitDrop(drag);
							setDrag(null);
							return false;
						}
					}) ?? null;
			},
			key(event: KeyboardEvent) {
				if (event.key === ' ' && reorder && !orderSaving && !cancelNativeDrag) {
					event.preventDefault();
					if (event.repeat) return;
					if (pickedUp && drag) commitDrop(drag);
					else {
						dragError = '';
						setDrag(newDrag(card, reorder, transfer, true));
					}
					return;
				}
				if (!pickedUp || !drag || drag.index === null) return;
				if (event.key === 'Tab') {
					cancelDrag();
					return;
				}
				const columns = getComputedStyle(gridFor(card.list)).gridTemplateColumns.split(' ').length;
				const offsets: Record<string, number> = {
					ArrowLeft: -1,
					ArrowRight: 1,
					ArrowUp: -columns,
					ArrowDown: columns
				};
				const offset = offsets[event.key];
				if (!offset) return;
				event.preventDefault();
				const handle = event.currentTarget as HTMLElement;
				setDrag({
					...drag,
					index: Math.max(0, Math.min(drag.previous.length - 1, drag.index + offset))
				});
				void tick().then(() => handle.focus({ preventScroll: true }));
			}
		};
	}
	function reordered<App extends PersonalApplication>(cards: App[], order: number[]) {
		const byId = new Map(cards.map((card) => [card.id, card]));
		const visible = new Set(order);
		let index = 0;
		return cards.map((card) => (visible.has(card.id) ? byId.get(order[index++])! : card));
	}
	function commitDrop(drop: Drag) {
		const { list, app, target, previous, index, scope } = drop;
		const reorder = list === target && index !== null && index !== previous.indexOf(app.id);
		const addPin =
			list === 'catalog' && target === 'pinned' && index !== null && !pinnedUrls.has(app.url);
		const removePin = list === 'pinned' && target === 'catalog';
		if (scope !== instanceId || (!reorder && !addPin && !removePin)) {
			setDrag(null);
			return false;
		}
		orderSaving = true;
		dragError = '';
		shortcutError = '';
		const oldCatalog = catalog;
		const oldShortcuts = shortcuts;
		let path = '/order';
		let requestScope = list === 'catalog' ? scope : null;
		let body: unknown;
		if (reorder) {
			const order = previous.filter((id) => id !== app.id);
			order.splice(index, 0, app.id);
			body = { list, previous, order };
			if (list === 'catalog') {
				requestSequence++;
				catalog = {
					...catalog,
					applications: reordered([...catalog.applications].reverse(), order).reverse()
				};
			} else if (list === 'personal') {
				shortcuts = {
					...shortcuts,
					personalApplications: reordered(personalApplications, order).reverse()
				};
			} else {
				shortcuts = {
					...shortcuts,
					pinnedApplications: reordered(shortcuts.pinnedApplications, order)
				};
			}
		} else {
			path = '/pins';
			if (addPin) {
				const pins = [...shortcuts.pinnedApplications];
				body = { id: app.id, url: app.url, pinned: true, beforeId: pins[index]?.id ?? null };
				pins.splice(index, 0, asPinned(app, scope, catalog.categories));
				shortcuts = {
					pinnedApplications: pins,
					personalApplications: shortcuts.personalApplications.filter(
						(link) => link.url !== app.url
					)
				};
			} else if (removePin) {
				requestScope = app.id < 0 ? null : app.instanceId;
				body = { id: app.id, url: app.url, pinned: false };
				shortcuts = {
					...shortcuts,
					pinnedApplications: shortcuts.pinnedApplications.filter((link) => link.url !== app.url)
				};
			}
		}
		const optimisticCatalog = catalog;
		const optimisticShortcuts = shortcuts;
		if (oldShortcuts !== optimisticShortcuts) shortcutSequence++;
		layoutVersion++;
		drag = null;
		void persistDrop();
		return true;

		async function persistDrop() {
			try {
				await write(path, 'PUT', body, requestScope);
				if (mounted && (addPin || removePin)) await loadShortcuts();
			} catch (e) {
				if (!mounted || instanceId !== scope) return;
				const animate = capturePortalPositions(portalRoot);
				if (catalog === optimisticCatalog) catalog = oldCatalog;
				if (shortcuts === optimisticShortcuts) shortcuts = oldShortcuts;
				dragError = e instanceof Error ? e.message : 'Unable to save application order';
				await tick();
				animate();
				orderSaving = false;
				await load();
			} finally {
				orderSaving = false;
			}
		}
	}
	function handlePortalEscape(event: KeyboardEvent) {
		if (!event.defaultPrevented && event.key === 'Escape' && drag?.keyboard) {
			event.preventDefault();
			cancelDrag();
		}
		handleFilterEscape(event);
	}
	async function deleteCard() {
		const app = pendingDelete;
		pendingDelete = null;
		if (!app) return;
		saving = true;
		try {
			await write(`/applications/${app.id}?version=${app.version}`, 'DELETE');
			await load();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Unable to delete card';
		} finally {
			saving = false;
		}
	}
	async function uploadIcon() {
		saving = true;
		dialogError = '';
		iconUploadError = '';
		try {
			const file = iconFiles?.[0];
			if (!file) throw new Error('Choose an SVG file');
			if (file.size > 32768) throw new Error('Choose an SVG file up to 32 KiB');
			const icon: RegistryIcon = await write('/icons', 'POST', {
				name: iconName,
				svg: await file.text()
			});
			catalog = { ...catalog, icons: [...catalog.icons, icon] };
			categoryDraft = { ...categoryDraft, icon: icon.id };
			iconName = '';
			iconFiles = undefined;
			showIconUpload = false;
		} catch (e) {
			iconUploadError = e instanceof Error ? e.message : 'Unable to add icon';
		} finally {
			saving = false;
		}
	}
	async function saveCategory() {
		saving = true;
		dialogError = '';
		try {
			await write(
				categoryDraft.id ? `/categories/${categoryDraft.id}` : '/categories',
				categoryDraft.id ? 'PATCH' : 'POST',
				categoryDraft
			);
			categoryDraft = { id: 0, name: '', icon: 'grid' };
			await load();
		} catch (e) {
			dialogError = e instanceof Error ? e.message : 'Unable to save category';
		} finally {
			saving = false;
		}
	}
	async function deleteCategory(category: Category) {
		saving = true;
		dialogError = '';
		try {
			await write(`/categories/${category.id}`, 'DELETE');
			await load();
		} catch (e) {
			dialogError = e instanceof Error ? e.message : 'Unable to delete category';
		} finally {
			saving = false;
		}
	}
	onMount(() => {
		// Tabs opened in the background stay disconnected until first shown.
		streamPaused = document.hidden;
		mounted = true;
		document.addEventListener('visibilitychange', handleVisibilityChange);
		const timer = setInterval(() => {
			if (!document.hidden && !editor && !categoryEditor) void load();
		}, 60000);
		const first = setTimeout(() => {
			if (!editor && !categoryEditor) void load();
		}, 6000);
		return () => {
			mounted = false;
			portalEvents?.close();
			backgroundObserver?.disconnect();
			observedBackgrounds.clear();
			document.removeEventListener('visibilitychange', handleVisibilityChange);
			clearTimeout(backgroundWatchTimer);
			clearTimeout(streamPauseTimer);
			clearTimeout(portalReloadTimer);
			cancelDrag();
			requestSequence++;
			shortcutSequence++;
			clearInterval(timer);
			clearTimeout(first);
		};
	});
</script>

<svelte:window on:keydown={handlePortalEscape} />

<div class="trunk-body" role="region" aria-label="Application Portal" bind:this={portalRoot}>
	<span id="portal-card-reorder-help" hidden>
		Press Space to pick up this card, use the arrow keys to move it, then press Space to save.
	</span>
	<aside
		class="catalog-filter-drawer"
		class:open={filtersOpen}
		id="portal-filters"
		aria-labelledby="portal-filter-title"
		inert={!filtersOpen}
		bind:this={filterDrawer}
	>
		<div class="catalog-filter-panel">
			<div class="dialog-head">
				<h3 id="portal-filter-title">Filters</h3>
				<button
					type="button"
					class="mini"
					aria-label="Close Filters"
					bind:this={filterClose}
					on:click={closeFilters}><Icon name="close" /></button
				>
			</div>
			<VerticalScrollArea label="Filter options" fill>
				<section class="dialog-body" aria-labelledby="portal-filter-categories-title">
					<div class="filter-section-head">
						<h4 id="portal-filter-categories-title">Categories</h4>
						{#if canEdit}
							<button
								type="button"
								class="mini"
								aria-label="Manage Categories"
								title="Manage Categories"
								aria-haspopup="dialog"
								on:click={openCategoryEditor}><Icon name="edit" size={14} /></button
							>
						{/if}
					</div>
					<div class="filters">
						{#each filterCategories as category (category.id)}
							<button
								type="button"
								class="filter"
								class:active={selectedCategoryIds.includes(category.id)}
								aria-pressed={selectedCategoryIds.includes(category.id)}
								on:click={() => toggleCategoryFilter(category.id)}>{category.name}</button
							>
						{:else}
							<span>{loading ? 'Loading categories…' : 'No categories in use.'}</span>
						{/each}
					</div>
				</section>
			</VerticalScrollArea>
		</div>
	</aside>
	<div class="portal-canvas">
		<VerticalScrollArea as="main" label="Web Portal Workspace" fill>
			<div class="content">
				{#if error}<div class="error" role="alert">
						{error} <button class="btn" on:click={() => load()}>Retry</button>
					</div>{/if}
				{#if dragError}<div class="error" role="alert">{dragError}</div>{/if}
				{#if signedIn}
					{#if shortcutError}<div class="error" role="alert">
							{shortcutError} <button class="btn" on:click={loadShortcuts}>Retry</button>
						</div>{/if}
					<section
						class="section"
						class:card-drop-target={drag?.list === 'catalog' && drag.transfer && !drag.keyboard}
						class:card-drop-hover={drag?.list === 'catalog' &&
							drag.transfer &&
							drag.target === 'pinned'}
						data-card-list="pinned"
						aria-label="Pinned Applications"
					>
						<div class="card-drop-outline" aria-hidden="true"></div>
						<div class="sectionhead">
							<span class="sectionname"><Icon name="pin" />Pinned Applications</span>
						</div>
						<div
							class="cards"
							style:min-height={drag?.list === 'pinned' &&
							drag.target !== 'catalog' &&
							!drag.keyboard
								? `${drag.height}px`
								: undefined}
							use:animateCardReflow={{ drawer: filterDrawer, open: filtersOpen }}
						>
							{#each shownPins as app (app.url)}<Card
									{app}
									{observeBackground}
									backgroundUpdate={backgroundUpdates.get(app.id)}
									category={app.id < 0 ? undefined : app.category}
								imageUrl={app.imageUrl}
								openInCurrentTab={app.id < 0}
									instanceId={app.instanceId}
									portalName={app.instanceId === instanceId ? '' : app.portalName}
									pinned
									canPin
									busy={pinBusy.has(app.url)}
									{orderSaving}
									onOpenFile={(app) => openFile('catalog', app, app.instanceId)}
									dropPreview={isDropPreview('pinned', app.id, drag)}
									plucked={isPlucked('pinned', app.id, drag)}
									cardDrag={cardDrag({ list: 'pinned', app }, pinnedCanReorder, true, drag)}
									onPin={(app) => pin(app, app.id < 0 ? null : app.instanceId)}
									onEdit={app.id > 0 && canEdit && app.instanceId === instanceId ? openEditor : undefined}
								/>
							{/each}
							{#if !shownPins.length || (shownPins.length === 1 && drag?.list === 'pinned' && drag.target === 'catalog')}
								<div class="empty">
									{shortcutsLoading ? 'Loading Applications...' : 'No pinned applications yet.'}
								</div>
							{/if}
						</div>
					</section>
					<section class="section" data-card-list="personal" aria-label="My Applications">
						<div class="sectionhead">
							<span class="sectionname"><Icon name="file" />My Applications</span>
						</div>
						<div
							class="cards"
							style:min-height={drag?.list === 'personal' && !drag.keyboard
								? `${drag.height}px`
								: undefined}
							use:animateCardReflow={{ drawer: filterDrawer, open: filtersOpen }}
						>
							<AddApplicationCard
								onAdd={openPersonalEditor}
								disabled={shortcutsLoading || savingPersonal}
								{orderSaving}
							/>
							{#each shownPersonal as app (app.id)}
								<Card
									{app}
									busy={savingPersonal}
									{orderSaving}
									dropPreview={isDropPreview('personal', app.id, drag)}
									plucked={isPlucked('personal', app.id, drag)}
									cardDrag={cardDrag({ list: 'personal', app }, personalCanReorder, false, drag)}
									onEdit={openPersonalEditor}
									onOpenFile={(app) => openFile('personal', app, null)}
									onRemove={(app) => (pendingPersonalDelete = app)}
								/>
							{:else}
								{#if shortcutsLoading}<div class="empty">Loading Applications...</div>{/if}
							{/each}
						</div>
					</section>
				{/if}
				{#if instanceId !== null || directoryLinks !== null}
					<section
						class="section"
						class:card-drop-target={drag?.list === 'pinned' && !drag.keyboard}
						class:card-drop-hover={drag?.list === 'pinned' &&
							!drag.keyboard &&
							drag.target === 'catalog'}
						data-card-list="catalog"
						aria-label={directoryLinks === null ? 'Application Catalog' : 'Web Portals'}
					>
						<div class="card-drop-outline" aria-hidden="true"></div>
						<div class="sectionhead">
							<span class="sectionname">
								{#if canEdit}
									<button
										type="button"
										class="mini catalog-audit-trigger"
										aria-label="Audit My Applications links"
										aria-haspopup="dialog"
										title="Audit My Applications links"
										on:click={() => (auditInstanceId = instanceId)}><Icon name="grid" /></button
									>
								{:else}
									<Icon name="grid" />
								{/if}
								{directoryLinks === null ? 'Application Catalog' : 'Web Portals'}
							</span>
							{#if directoryLinks === null}
								<span class="count">{catalogResults.length} Applications</span>
							{:else}
								<span class="count">{directoryResults.length} Web Portals</span>
							{/if}
						</div>
						<div class="catalog-search">
							{#if directoryLinks === null}
								<button
										type="button"
										class="btn filter-trigger"
										class:primary={selectedCategoryIds.length > 0}
										aria-label="Filters"
										aria-controls="portal-filters"
										aria-expanded={filtersOpen}
										title="Filters"
										bind:this={filterTrigger}
										on:click={toggleFilters}><Icon name="filter" /></button
									>
							{/if}
							<label class="search"
								><Icon name="search" /><input
									bind:value={
										() => directoryLinks === null ? query : directoryQuery,
										(value) => {
											if (directoryLinks === null) query = value;
											else directoryQuery = value;
										}
									}
									type="search"
									placeholder={directoryLinks === null ? 'Search Applications...' : 'Search Web Portals...'}
									aria-label={directoryLinks === null ? 'Search Applications' : 'Search Web Portals'}
								/></label
							>
						</div>
						<div
							class="cards"
							style:min-height={drag?.list === 'catalog' && drag.reorder && !drag.keyboard
								? `${drag.height}px`
								: undefined}
							use:animateCardReflow={{ drawer: filterDrawer, open: filtersOpen }}
						>
							{#if directoryLinks !== null}
								{#each directoryResults as app (app.id)}
									<Card
										{app}
										imageUrl={app.imageUrl}
										openInCurrentTab
										pinned={displayedPinnedUrls.has(app.url)}
										canPin={signedIn}
										busy={!mounted || shortcutsLoading || pinBusy.has(app.url)}
										{orderSaving}
										cardDrag={cardDrag(
											{ list: 'catalog', app }, false,
											signedIn && !displayedPinnedUrls.has(app.url), drag
										)}
										onPin={(app) => pin(app, null)}
									/>
								{:else}
									<div class="empty">
										{directoryQuery.trim() ? 'No web portals match your search.' : 'No web portals are available to your account.'}
									</div>
								{/each}
							{:else}
								{#if canEdit}<AddApplicationCard onAdd={openEditor} {orderSaving} />{/if}
								{#each shownCatalog as app (app.id)}<Card
										{app}
										{observeBackground}
										backgroundUpdate={backgroundUpdates.get(app.id)}
										category={catalog.categories.find((c) => c.id === app.categoryId)}
										{instanceId}
										pinned={displayedPinnedUrls.has(app.url)}
										canPin={signedIn}
										busy={pinBusy.has(app.url)}
										{orderSaving}
										onOpenFile={(app) => openFile('catalog', app, instanceId)}
										dropPreview={isDropPreview('catalog', app.id, drag)}
										plucked={isPlucked('catalog', app.id, drag)}
										cardDrag={cardDrag(
											{ list: 'catalog', app },
											catalogCanReorder,
											signedIn && !displayedPinnedUrls.has(app.url),
											drag
										)}
										onPin={(app) => {
											if (instanceId !== null) void pin(app, instanceId);
										}}
										onEdit={canEdit ? openEditor : undefined}
									/>
								{:else}
									{#if loading || query || selectedCategoryIds.length || !canEdit}
										<div class="empty">
											{loading
												? 'Loading Applications...'
												: query || selectedCategoryIds.length
													? 'No applications match your search.'
													: 'No applications yet. A maintainer can add applications to this portal.'}
										</div>
									{/if}
								{/each}
							{/if}
						</div>
					</section>
				{:else}
					<slot />
				{/if}
			</div>
		</VerticalScrollArea>
	</div>
	{#if auditInstanceId !== null}
		<PersonalLinkAudit
			url={api('/personal-applications/audit', auditInstanceId)}
			onDismiss={() => (auditInstanceId = null)}
		/>
	{/if}
	{#if personalDraft}
		<PortalDialog
			titleId="portal-personal-editor-title"
			onDismiss={() => {
				if (!savingPersonal) personalDraft = null;
			}}
		>
			<div class="dialog-head">
				<h3 id="portal-personal-editor-title">{personalDraft.id ? 'Edit Link' : 'Add Link'}</h3>
				<button
					class="mini"
					disabled={savingPersonal}
					aria-label="Close Link Editor"
					on:click={() => (personalDraft = null)}><Icon name="close" /></button
				>
			</div>
			<form on:submit|preventDefault={savePersonalApplication}>
				<div class="dialog-body">
					{#if personalError}<div class="error" role="alert">{personalError}</div>{/if}
					<label class="field"
						>Name<input
							bind:value={personalDraft.name}
							required
							maxlength="48"
							disabled={savingPersonal}
						/></label
					>
					<div class="field">
						<label for="portal-personal-url">URL</label>
						<input
							id="portal-personal-url"
							bind:value={personalDraft.url}
							on:input={() => (catalogMatch = null)}
							type="text"
							inputmode="url"
							required
							maxlength="2048"
							placeholder="https://app.example or \\server\share\file.pdf"
							spellcheck="false"
							autocomplete="off"
							disabled={savingPersonal}
						/>
						{#if personalFile && 'error' in personalFile}
							<div class="field-note problem">{personalFile.error}</div>
						{:else if personalFileLink}
							<div class="field-note">
								Downloads through TRUNK from <strong>{personalFileLink.host}</strong>
							</div>
						{/if}
					</div>
					{#if personalFileLink}
						<div class="field">
							<label for="portal-personal-background">Background Source</label>
							<Picker
								id="portal-personal-background"
								label="Background Source"
								items={personalBackgroundSources}
								selectedValue={personalDraft.fileType ? 'file' : 'color'}
								selectedLabel={personalDraft.fileType ? 'File Type' : 'Solid Color'}
								fullWidth
								floating
								on:select={(e) => {
									personalFileTypeAuto = e.detail === 'file';
									if (personalDraft && personalFileLink)
										personalDraft.fileType =
											e.detail === 'file' ? inferFileType(personalFileLink.path) : null;
								}}
							/>
						</div>
					{/if}
					{#if personalFileLink && personalDraft.fileType}
						<div class="field">
							<label for="portal-personal-file-type">File Type</label>
							<Picker
								id="portal-personal-file-type"
								label="File Type"
								items={fileTypeItems}
								selectedValue={personalDraft.fileType}
								selectedLabel={fileTypes.find((t) => t.value === personalDraft?.fileType)?.label ?? ''}
								fullWidth
								floating
								on:select={(e) => {
									personalFileTypeAuto = false;
									if (personalDraft) personalDraft.fileType = String(e.detail);
								}}
							/>
						</div>
					{:else}
						<div class="field">
							<ColorPicker
								label="Background Color"
								value={personalDraft.color}
								disabled={savingPersonal}
								on:change={(e) => {
									if (personalDraft) personalDraft.color = e.detail;
								}}
							/>
						</div>
					{/if}
				</div>
				<div class="dialog-foot personal-link-footer">
					<div class="personal-link-message" role="status">
						{#if catalogMatch}Link is already included in an available catalog!{/if}
					</div>
					<button
						type="button"
						class="btn"
						disabled={savingPersonal}
						on:click={() => (personalDraft = null)}>Cancel</button
					><button type="submit" class="btn primary" disabled={savingPersonal}
						>{catalogMatch
							? 'Pin Link'
							: savingPersonal
								? personalFileLink
									? 'Checking...'
									: 'Saving...'
								: 'Save Link'}</button
					>
				</div>
			</form>
		</PortalDialog>
	{/if}
	{#if editor}
		<PortalDialog
			titleId="portal-editor-title"
			onDismiss={() => {
				if (!saving) editor = false;
			}}
		>
			<div class="dialog-head">
				<h3 id="portal-editor-title">{draft.id ? 'Edit' : 'Add'} Application Card</h3>
				<button
					class="mini"
					disabled={saving}
					aria-label="Close Card Editor"
					on:click={() => (editor = false)}><Icon name="close" /></button
				>
			</div>
			<form on:submit|preventDefault={saveCard}>
				<div class="dialog-body">
					{#if dialogError}<div class="error" role="alert">{dialogError}</div>{/if}
					<label class="field">Name<input bind:value={draft.name} required maxlength="48" /></label>
					<div class="field">
						<label for="portal-category-picker">Category</label>
						<Picker
							id="portal-category-picker"
							label="Category"
							items={categoryItems}
							selectedValue={draft.categoryId}
							selectedLabel={catalog.categories.find((c) => c.id === draft.categoryId)?.name ??
								'Select Category'}
							fullWidth
							floating
							on:select={(e) => (draft.categoryId = Number(e.detail))}
						/>
					</div>
					<label class="field"
						>Description<input bind:value={draft.description} maxlength="300" /></label
					>
					<div class="field">
						<label for="portal-destination">Destination URL</label>
						<div class="destination-row">
							<input
								id="portal-destination"
								bind:value={draft.url}
								type="text"
								inputmode="url"
								required
								maxlength="2048"
								placeholder="https://app.example or \\server\share\file.pdf"
								spellcheck="false"
								autocomplete="off"
							/>
							<button
								type="button"
								class="mini field-action"
								aria-label="File Servers"
								title="File Servers"
								aria-haspopup="dialog"
								disabled={saving}
								on:click={() => openFileServers()}><Icon name="drive" /></button
							>
						</div>
						{#if draftFile && 'error' in draftFile}
							<div class="field-note problem">{draftFile.error}</div>
						{:else if draftFileLink && fileServerHosts && !fileServerHosts.includes(draftFileLink.host)}
							<div class="field-note problem">
								No file server for <strong>{draftFileLink.host}</strong> ·
								<button
									type="button"
									class="link-button"
									on:click={() => draftFileLink && openFileServers(draftFileLink.host)}>Add</button
								>
							</div>
						{:else if draftFileLink}
							<div class="field-note">
								Downloads through TRUNK from <strong>{draftFileLink.host}</strong> (SFTP)
							</div>
						{/if}
					</div>
					<div class="formsection">
						<span>Integration</span><button
							class="mini info-button"
							type="button"
							aria-label="Integration Instructions"
							on:click={() => (integrationHelp = true)}><Icon name="info" /></button
						>
					</div>
					<div class="integration-toggles">
						<div class="integration-toggle">
							<span>Status API</span><ThemedToggle
								label="Status API"
								showState={false}
								bind:checked={draft.statusApi}
								disabled={saving}
							/>
						</div>
						<div class="integration-toggle">
							<span>Background API</span><ThemedToggle
								label="Background API"
								showState={false}
								checked={draft.bgMode === 'api'}
								disabled={saving}
								on:change={(e) => toggleBackgroundApi(e.detail.checked)}
							/>
						</div>
					</div>
					{#if draft.statusApi && draftFileLink}
						<p class="help">TRUNK checks every 15 minutes that the file still exists.</p>
					{:else if draft.statusApi}
						<div class="field">
							<label for="portal-status-endpoint">Status Endpoint URL</label>
							<div class="integration-endpoint">
								<input
									id="portal-status-endpoint"
									bind:value={statusPrefix}
									type="url"
									required
									maxlength={2048 - integrationSuffix.status.length}
									placeholder="https://publisher.example/reports"
									aria-describedby="portal-status-formats"
								/>
								<div class="integration-formats-cell">
									<div class="integration-formats" id="portal-status-formats">
										<code>{integrationSuffix.statusPhp}</code>
										<code id="portal-status-suffix">{integrationSuffix.status}</code>
									</div>
								</div>
							</div>
						</div>
					{/if}
					{#if draft.bgMode === 'api'}
						<div class="field">
							<label for="portal-background-endpoint">Background Endpoint URL</label>
							<div class="integration-endpoint">
								<input
									id="portal-background-endpoint"
									bind:value={backgroundPrefix}
									type="url"
									required
									maxlength={2048 - integrationSuffix.background.length}
									placeholder="https://publisher.example/reports"
									aria-describedby="portal-background-formats"
								/>
								<div class="integration-formats-cell">
									<div class="integration-formats" id="portal-background-formats">
										{#each backgroundIntegrations as format}
											<code>{integrationSuffix[format]}</code>
										{/each}
									</div>
								</div>
							</div>
						</div>
						<BackgroundRefreshSlider bind:value={draft.backgroundRefreshSeconds} disabled={saving} />
					{:else}
						<div class="formsection">Background</div>
						<div class="field">
							<label for="portal-background-picker">Background Source</label>
							<Picker
								id="portal-background-picker"
								label="Background Source"
								items={backgroundSources}
								selectedValue={draft.bgMode}
								selectedLabel={backgroundSources.find((source) => source.value === draft.bgMode)
									?.label ?? ''}
								fullWidth
								floating
								on:select={(e) => {
									draft.bgMode = e.detail as 'color' | 'image' | 'file';
									localBackgroundSource = draft.bgMode;
									// Choosing File Type picks the type from the path's extension.
									draftFileTypeAuto = draft.bgMode === 'file';
									if (draft.bgMode === 'file' && draftFileLink)
										draft.fileType = inferFileType(draftFileLink.path);
								}}
							/>
						</div>
						{#if draft.bgMode === 'color'}<div class="field">
								<ColorPicker
									label="Color"
									value={draft.color}
									on:change={(e) => (draft.color = e.detail)}
								/>
							</div>
						{:else if draft.bgMode === 'file'}<div class="field">
								<label for="portal-file-type">File Type</label>
								<Picker
									id="portal-file-type"
									label="File Type"
									items={fileTypeItems}
									selectedValue={draft.fileType ?? 'file'}
									selectedLabel={fileTypes.find((t) => t.value === draft.fileType)?.label ??
										'Other File'}
									fullWidth
									floating
									on:select={(e) => {
										draftFileTypeAuto = false;
										draft.fileType = String(e.detail);
									}}
								/>
							</div>
						{:else}<div class="field">
								<FileUpload
									bind:files
									accept="image/png,image/jpeg,image/webp"
									label="Image File"
									disabled={saving}
								/>
							</div>
						{/if}
					{/if}
				</div>
				<div class="dialog-foot">
					{#if draft.id}<button
							type="button"
							class="btn danger"
							disabled={saving}
							on:click={() => {
								pendingDelete = catalog.applications.find((a) => a.id === draft.id) ?? null;
								editor = false;
							}}>Remove Card</button
						>{/if}
					<button type="button" class="btn" disabled={saving} on:click={() => (editor = false)}
						>Cancel</button
					><button type="submit" class="btn primary" disabled={saving || !draft.categoryId}
						>{saving ? (draftFileLink ? 'Checking file...' : 'Saving...') : 'Save Card'}</button
					>
				</div>
			</form>
		</PortalDialog>
	{/if}

	{#if fileServersOpen && editor && instanceId !== null}
		<FileServersDialog
			{instanceId}
			prefillHost={fileServersPrefill}
			onClose={() => (fileServersOpen = false)}
			onChanged={(hosts) => (fileServerHosts = hosts)}
		/>
	{/if}

	{#if integrationHelp && editor}
		<PortalDialog
			dialogClass="integration-instructions"
			titleId="portal-integration-title"
			onDismiss={() => (integrationHelp = false)}
		>
			<div class="dialog-head">
				<h3 id="portal-integration-title">Application Integrations</h3>
				<button
					type="button"
					class="mini"
					aria-label="Close Integration Instructions"
					on:click={() => (integrationHelp = false)}><Icon name="close" /></button
				>
			</div>
			<div class="dialog-body">
				<p>
					Enter the publisher's origin and optional directory. TRUNK appends the integration
					filename. Each integration can use its own host and directory.
				</p>
				<h4>Status API</h4>
				<code>GET {integrationSuffix.statusPhp}</code>
				<code>GET {integrationSuffix.status}</code>
				<p>
					TRUNK uses the JSON filename if the PHP endpoint returns 404 or 410. Return HTTP 200 with
					Content-Type application/json and these fields.
				</p>
				<pre>{JSON.stringify(
						{
							status: 'operational',
							message: 'All services available',
							updatedAt: '2026-01-01T12:00:00Z'
						},
						null,
						2
					)}</pre>
				<p>
					Use operational, degraded, maintenance or offline. Set updatedAt to the current ISO 8601
					timestamp when checking status; message can contain up to 500 characters. Disabling this
					integration removes the status badge entirely.
				</p>
				<h4>File links</h4>
				<p>
					A destination such as \\server\share\folder\file.pdf makes a file card. TRUNK
					downloads the file over SFTP using the portal's File Servers; saving checks that the
					file exists. With Status API on, TRUNK checks every 15 minutes and shows Available,
					Missing or Unreachable.
				</p>
				<h4>Background API</h4>
				<p>TRUNK tries .html first, then .php, then .png.</p>
				<p>Existing PNG fallback uses 15 minutes until you choose an interval.</p>
				<code>GET {integrationSuffix.background}</code>
				<p>
					Return HTTP 200 with PNG bytes and Content-Type image/png. The image must be no larger
					than 3 MiB. Return only artwork: TRUNK supplies the card text, category icon, status badge
					and contrast overlay.
				</p>
				<code>GET {integrationSuffix.backgroundHtml}</code>
				<code>GET {integrationSuffix.backgroundPhp}</code>
				<p>
					Return HTTP 200 with UTF-8 text/html, up to 64 KiB. Use self-contained HTML and embedded
					CSS, including CSS keyframes. TRUNK blocks scripts and external assets. The publisher runs
					PHP and returns the rendered HTML.
				</p>
				<h4>Connecting TRUNK</h4>
				<p>
					The TRUNK backend fetches the URLs without user cookies or Entra tokens. Use URLs without
					credentials, queries, or fragments. Redirects are rejected, and HTTPS certificates must be
					trusted.
				</p>
				<p>
					TRUNK checks status once per minute. Visible cards sharing a background publisher use the
					fastest selected refresh interval, with one refresh in progress at a time. Each fetch has
					a five-second timeout. Failed status requests show Offline. Background refresh failures keep
					the last successful background, or use the portal's Card Background Fallback theme color
					if no background is available yet.
				</p>
				<p>
					Private publishers must be reachable from TRUNK. Loopback, link-local and metadata
					addresses are blocked.
				</p>
			</div>
			<div class="dialog-foot">
				<button type="button" class="btn" on:click={() => (integrationHelp = false)}>Done</button>
			</div>
		</PortalDialog>
	{/if}

	{#if categoryEditor}
		<PortalDialog
			titleId="portal-categories-title"
			onDismiss={() => {
				if (!saving) categoryEditor = false;
			}}
		>
			<div class="dialog-head">
				<h3 id="portal-categories-title">Manage Categories</h3>
				<button
					class="mini"
					disabled={saving}
					aria-label="Close Category Manager"
					on:click={() => (categoryEditor = false)}><Icon name="close" /></button
				>
			</div>
			<div class="dialog-body">
				{#if dialogError}<div class="error" role="alert">{dialogError}</div>{/if}
				{#each catalog.categories as category}<div class="category-row">
						<Icon name={category.icon} registry /><span>{category.name}</span><button
							class="btn"
							disabled={saving}
							aria-label={`Edit Category ${category.name}`}
							on:click={() => (categoryDraft = { ...category })}>Edit</button
						><button
							class="btn danger"
							disabled={saving || catalog.applications.some((a) => a.categoryId === category.id)}
							title="Only Empty Categories Can Be Removed"
							aria-label={`Remove Category ${category.name}`}
							on:click={() => deleteCategory(category)}>Remove</button
						>
					</div>{/each}
				<form on:submit|preventDefault={saveCategory}>
					<div class="formsection">{categoryDraft.id ? 'Edit Category' : 'Add Category'}</div>
					<label class="field"
						>Category Name<input bind:value={categoryDraft.name} required maxlength="80" /></label
					>
					<div class="field">
						<label for="portal-icon-picker">SVG Icon</label>
						<Picker
							id="portal-icon-picker"
							label="SVG Icon"
							items={iconItems}
							selectedValue={categoryDraft.icon}
							selectedLabel={displayIconName(
								catalog.icons.find((icon) => icon.id === categoryDraft.icon)
							) || categoryDraft.icon}
							fullWidth
							floating
							on:select={(e) => (categoryDraft.icon = String(e.detail))}
						>
							<svelte:fragment slot="item-icon" let:item
								><Icon name={String(item.value)} registry size={20} /></svelte:fragment
							>
							<svelte:fragment slot="selected-icon" let:item
								>{#if item}<Icon
										name={String(item.value)}
										registry
										size={18}
									/>{/if}</svelte:fragment
							>
						</Picker>
					</div>
					<div class="introbtns">
						<button class="btn primary" disabled={saving}>Save Category</button
						>{#if categoryDraft.id}<button
								class="btn"
								type="button"
								on:click={() => (categoryDraft = { id: 0, name: '', icon: 'grid' })}
								>Cancel Edit</button
							>{/if}
					</div>
				</form>
				<div class="formsection">Shared Icon Registry</div>
				<div class="help">
					Choose an icon above or add your own. Uploaded icons are available in every portal and use
					the current theme color.
				</div>
				<button
					class="btn"
					type="button"
					disabled={saving}
					on:click={() => {
						iconUploadError = '';
						showIconUpload = !showIconUpload;
					}}>{showIconUpload ? 'Cancel Upload' : 'Add Custom SVG'}</button
				>
				{#if showIconUpload}
					<form on:submit|preventDefault={uploadIcon} style="margin-top:12px">
						<label class="field"
							>Custom Icon Name<input bind:value={iconName} required maxlength="80" /></label
						>
						<div class="field">
							<FileUpload
								bind:files={iconFiles}
								accept=".svg,image/svg+xml"
								label="SVG File"
								disabled={saving}
							/>
						</div>
						<div class="help">
							Static SVG paths and shapes, up to 32 KiB. Scripts, styles and external resources are
							not supported.
						</div>
						{#if iconUploadError}<div class="error" role="alert">{iconUploadError}</div>{/if}
						<button class="btn primary" disabled={saving}
							>{saving ? 'Adding...' : 'Add Icon To Registry'}</button
						>
					</form>
				{/if}
			</div>
			<div class="dialog-foot">
				<button class="btn" disabled={saving} on:click={() => (categoryEditor = false)}>Done</button
				>
			</div>
		</PortalDialog>
	{/if}
</div>
<ConfirmDialog
	open={!!fileNotice}
	title={fileNotice?.title ?? ''}
	message={fileNotice?.message ?? ''}
	options={[
		{ id: 'close', label: 'Close' },
		...(fileNotice?.edit
			? [{ id: 'edit', label: fileNotice.editLabel ?? 'Edit', tone: 'primary' as const }]
			: [])
	]}
	cancelOptionId="close"
	on:select={(e) => {
		const notice = fileNotice;
		fileNotice = null;
		if (e.detail === 'edit') notice?.edit?.();
	}}
/>
<ConfirmDialog
	open={!!(pendingPersonalDelete || pendingDelete)}
	title={pendingPersonalDelete ? 'Remove Link?' : 'Remove Application?'}
	message={pendingPersonalDelete
		? `Remove ${pendingPersonalDelete.name} from My Applications?`
		: `Remove ${pendingDelete?.name ?? ''} and its saved pins and image?`}
	options={[
		{ id: 'cancel', label: 'Cancel' },
		{ id: 'remove', label: 'Remove', tone: 'danger' }
	]}
	on:select={(e) => {
		if (e.detail === 'remove') {
			if (pendingPersonalDelete) void deletePersonalApplication();
			else void deleteCard();
		} else {
			pendingPersonalDelete = null;
			pendingDelete = null;
		}
	}}
/>
