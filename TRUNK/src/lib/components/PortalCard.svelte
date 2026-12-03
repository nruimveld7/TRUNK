<script lang="ts" generics="App extends Pick<PersonalApplication, 'id' | 'name' | 'url' | 'color'> & { fileType?: string | null }">
	import { base } from '$app/paths';
	import { fileTypeImagePath, looksLikeFileLink } from '$lib/file-links';
	import type { Category, PersonalApplication, PortalApp, PortalBackgroundUpdate } from '$lib/portal';
	import Icon from './PortalIcon.svelte';
	export let app: App;
	export let category: Category | undefined = undefined;
	export let instanceId: number | null = null;
	export let portalName = '';
	export let imageUrl: string | null = null;
	export let openInCurrentTab = false;
	export let pinned = false,
		canPin = false,
		busy = false;
	export let orderSaving = false;
	export let onPin: ((app: App) => void) | undefined = undefined;
	export let onEdit: ((app: App) => void) | undefined = undefined;
	export let onRemove: ((app: App) => void) | undefined = undefined;
	/** File links download through TRUNK instead of navigating. */
	export let onOpenFile: ((app: App) => void) | undefined = undefined;
	export let cardDrag:
		| {
				start: (event: DragEvent) => void;
				key: (event: KeyboardEvent) => void;
				pickedUp: boolean;
				reorder: boolean;
		  }
		| undefined = undefined;
	export let dropPreview = false;
	export let plucked = false;
	export let backgroundUpdate: PortalBackgroundUpdate | undefined = undefined;
	export let observeBackground: ((node: HTMLElement, id: number) => () => void) | undefined = undefined;
	$: catalogApp = 'bgMode' in app ? (app as App & PortalApp) : undefined;
	$: isFile = looksLikeFileLink(app.url);
	$: bgMode = imageUrl
		? 'image'
		: catalogApp?.bgMode ?? (isFile && app.fileType ? 'file' : 'color');
	$: backgroundState = bgMode === 'api' && backgroundUpdate && backgroundUpdate.version === catalogApp?.version
		? backgroundUpdate : catalogApp;
	$: isHtml = bgMode === 'api' && backgroundState?.backgroundType === 'text/html';
	$: background = imageUrl ?? (bgMode === 'file'
		? fileTypeImagePath(base, app.fileType)
		: backgroundState?.backgroundHash
		? `${base}/api/portal/applications/${app.id}/${isHtml ? 'background-html' : 'image'}?instanceId=${instanceId}&v=${backgroundState.backgroundHash}`
		: '');
	const fileStatusLabels: Record<string, string> = {
		operational: 'Available',
		offline: 'Unreachable',
		missing: 'Missing'
	};
	function statusLabel(status: string) {
		if (isFile && fileStatusLabels[status]) return fileStatusLabels[status];
		return status.charAt(0).toUpperCase() + status.slice(1);
	}

	function trackBackground(node: HTMLElement, id: number | null) {
		let unwatch = id === null ? undefined : observeBackground?.(node, id);
		return {
			update(next: number | null) {
				if (next === id) return;
				unwatch?.();
				id = next;
				unwatch = id === null ? undefined : observeBackground?.(node, id);
			},
			destroy() { unwatch?.(); }
		};
	}
</script>

<article
	class="tile"
	class:drop-preview={dropPreview}
	class:card-plucked={plucked}
	class:card-keyboard-drag={cardDrag?.pickedUp}
	class:order-locked={orderSaving && !busy}
	inert={dropPreview}
	data-card-id={app.id}
	data-kind={bgMode}
	use:trackBackground={bgMode === 'api' && !dropPreview ? app.id : null}
	style:background-color={bgMode === 'color'
		? app.color
		: 'var(--card-background-fallback, #394454)'}
	style:background-image={background && !isHtml ? `url("${background}")` : 'none'}
>
	{#if background && isHtml}
		<iframe
			class="tile-background"
			src={background}
			title={`${app.name} dashboard`}
			sandbox=""
			referrerpolicy="no-referrer"
			tabindex="-1"
		></iframe>
	{/if}
	<a
		class="tile-link"
		href={app.url}
		target={openInCurrentTab || isFile ? undefined : '_blank'}
		rel={openInCurrentTab || isFile ? undefined : 'noopener noreferrer'}
		on:click={(event) => {
			if (!isFile) return;
			event.preventDefault();
			onOpenFile?.(app);
		}}
		data-sveltekit-preload-data={openInCurrentTab ? 'off' : undefined}
		aria-keyshortcuts={cardDrag?.reorder ? 'Space' : undefined}
		aria-describedby={cardDrag?.reorder ? 'portal-card-reorder-help' : undefined}
		on:dragstart={(event) => {
			if (cardDrag) cardDrag.start(event);
		}}
		on:keydown={cardDrag?.key}
		aria-label={isFile
			? `Download ${app.name}`
			: `Open ${app.name}${openInCurrentTab ? '' : ' (New Tab)'}`}
	>
		<span class="tile-link-label">{app.name}</span>
		<span
			class="tile-logo"
			title={category?.name}
			role={category ? 'img' : undefined}
			aria-label={category?.name}
			><Icon name={category?.icon ?? 'grid'} size={22} registry={!!category} /></span
		>
	</a>
	<div class="tile-top">
		<div class="tile-tools">
			{#if onEdit}<button
					class="mini"
					disabled={busy || orderSaving}
					aria-label={`Edit ${app.name}`}
					on:click={() => onEdit?.(app)}><Icon name="edit" size={14} /></button
				>{/if}
			{#if canPin}<button
					class="mini"
					class:pinned
					aria-pressed={pinned}
					disabled={busy || orderSaving}
					aria-label={`${pinned ? 'Unpin' : 'Pin'} ${app.name}`}
					on:click={() => onPin?.(app)}><Icon name="pin" size={14} /></button
				>{/if}
			{#if onRemove}<button
					class="mini"
					disabled={busy || orderSaving}
					aria-label={`Remove ${app.name}`}
					on:click={() => onRemove?.(app)}><Icon name="trash" size={14} /></button
				>{/if}
		</div>
	</div>
	<div class="tile-bottom">
		<div class="tile-text">
			<div class="tile-name">{app.name}</div>
			{#if portalName}<div class="tile-desc" title={portalName}>{portalName}</div>{/if}
			{#if catalogApp}
				<div class="tile-desc" title={catalogApp.description}>{catalogApp.description}</div>
			{/if}
		</div>
		{#if catalogApp?.statusApi}
			<span
				class={`status ${catalogApp.status.status}`}
				title={`${catalogApp.status.message}${catalogApp.status.updatedAt ? ` · ${new Date(catalogApp.status.updatedAt).toLocaleString()}` : ''}`}
				><span class="dot"></span>{statusLabel(catalogApp.status.status)}</span
			>
		{/if}
	</div>
</article>
