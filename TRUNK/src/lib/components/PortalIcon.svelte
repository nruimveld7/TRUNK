<script lang="ts">
	import { base } from '$app/paths';
	export let name = 'grid';
	export let size = 17;
	export let registry = false;
	$: registryUrl = `${base}/api/portal/icons/${encodeURIComponent(name)}`;
	const shapes: Record<string, string> = {
		info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v.1"/>',
		calendar:
			'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18m-12 4h3m4 0h2m-11 4h3"/>',
		wrench: '<path d="M14 6a6 6 0 0 0-8 8L2 18a2.8 2.8 0 0 0 4 4l4-4a6 6 0 0 0 8-8l-4 4-4-4z"/>',
		people:
			'<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2M17 5a3 3 0 0 1 0 6m1 3a5 5 0 0 1 3 5v1"/>',
		file: '<path d="M5 2h9l5 5v15H5zM14 2v5h5M8 12h8m-8 4h8"/>',
		chart: '<path d="M4 20V4m0 16h17M7 16l5-6 4 3 5-8"/>',
		factory: '<path d="M3 21V10l6 4V9l6 4V4h6v17zM7 18h2m3 0h2m3 0h2"/>',
		grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
		pin: '<path d="m16 3 5 5-3 1-4 4v4l-2 2-3-6-6-3 2-2h4l4-4zM9 15l-5 5"/>',
		search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
		filter: '<path d="M3 4h18l-7 8v6l-4 2v-8z"/>',
		edit: '<path d="m4 16 11-11 4 4L8 20l-5 1zM13 7l4 4"/>',
		plus: '<path d="M12 5v14M5 12h14"/>',
		close: '<path d="M5 5l14 14M19 5 5 19"/>',
		refresh:
			'<path d="M20 7V3l-4 4h4M4 17v4l4-4H4"/><path d="M6 10a7 7 0 0 1 12-4M18 14a7 7 0 0 1-12 4"/>',
		check: '<path d="m4 12 5 5L20 6"/>',
		copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
		drive:
			'<path d="M3 13 6 5.6A2 2 0 0 1 7.9 4h8.2a2 2 0 0 1 1.9 1.6L21 13"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 16.5h.01M10 16.5h.01M14 16.5h3"/>',
		trash: '<path d="M4 7h16M9 7V4h6v3m3 0-1 14H7L6 7m4 4v6m4-6v6"/>'
	};
</script>

{#if registry}
	<span
		aria-hidden="true"
		class="registry-icon"
		style:width={`${size}px`}
		style:height={`${size}px`}
		style:mask-image={`url("${registryUrl}")`}
		style:-webkit-mask-image={`url("${registryUrl}")`}
	></span>
{:else}
	<svg
		width={size}
		height={size}
		viewBox="0 0 24 24"
		fill="none"
		stroke="currentColor"
		stroke-width="1.7"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
		style="flex-shrink:0">{@html shapes[name] ?? shapes.grid}</svg
	>
{/if}

<style>
	.registry-icon {
		display: inline-block;
		flex-shrink: 0;
		background: currentColor;
		mask-size: contain;
		mask-position: center;
		mask-repeat: no-repeat;
		-webkit-mask-size: contain;
		-webkit-mask-position: center;
		-webkit-mask-repeat: no-repeat;
	}
</style>
