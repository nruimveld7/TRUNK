<script lang="ts">
	import { onMount } from 'svelte';
	import type { PersonalLinkUsage } from '$lib/portal';
	import Icon from './PortalIcon.svelte';
	import PortalDialog from './PortalDialog.svelte';

	export let url: string;
	export let onDismiss: () => void;

	let links: PersonalLinkUsage[] = [];
	let loading = true;
	let loadError = '';
	let copiedUrl: string | null = null;
	let copyError = '';
	let copyAttempt = 0;

	onMount(() => {
		const controller = new AbortController();
		void load(controller.signal);
		return () => controller.abort();
	});

	async function load(signal: AbortSignal) {
		try {
			const response = await fetch(url, { signal, cache: 'no-store' });
			if (!response.ok) throw new Error();
			links = await response.json();
		} catch {
			if (!signal.aborted) loadError = 'Unable to load My Applications links.';
		} finally {
			if (!signal.aborted) loading = false;
		}
	}

	async function copy(link: string) {
		const attempt = ++copyAttempt;
		copiedUrl = null;
		copyError = '';
		try {
			await navigator.clipboard.writeText(link);
			if (attempt === copyAttempt) copiedUrl = link;
		} catch {
			if (attempt === copyAttempt) copyError = 'Unable to copy the link.';
		}
	}
</script>

<PortalDialog titleId="personal-link-audit-title" {onDismiss}>
	<div class="dialog-head">
		<h3 id="personal-link-audit-title">My Applications Link Audit</h3>
		<button type="button" class="mini" aria-label="Close Link Audit" on:click={onDismiss}
			><Icon name="close" /></button
		>
	</div>
	<div class="dialog-body">
		{#if loading}
			<div class="empty" role="status">Loading links…</div>
		{:else if loadError}
			<div class="error" role="alert">{loadError}</div>
		{:else if links.length}
			{#if copyError}<div class="error" role="alert">{copyError}</div>{/if}
			<div class="copy-status" role="status">{copiedUrl ? 'Link copied to clipboard.' : ''}</div>
			<table aria-labelledby="personal-link-audit-title">
				<tbody>
					{#each links as link (link.url)}
						<tr>
							<td class="link-url">{link.url}</td>
							<td class="user-count">
								{link.userCount}
								{link.userCount === 1 ? 'user' : 'users'}
							</td>
							<td>
								<button
									type="button"
									class="mini"
									aria-label={`Copy link ${link.url}`}
									title={copiedUrl === link.url ? 'Copied' : 'Copy link'}
									on:click={() => copy(link.url)}
									><Icon name={copiedUrl === link.url ? 'check' : 'copy'} /></button
								>
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		{:else}
			<div class="empty">No My Applications links saved.</div>
		{/if}
	</div>
</PortalDialog>

<style>
	table {
		width: 100%;
		font-size: 13px;
		border: 1px solid var(--edge);
		border-radius: 8px;
		border-collapse: separate;
		border-spacing: 0;
	}
	td {
		padding: 8px 10px;
	}
	tr + tr td {
		border-top: 1px solid var(--edge);
	}
	.link-url {
		width: 100%;
		overflow-wrap: anywhere;
	}
	.user-count {
		color: var(--muted);
		font-variant-numeric: tabular-nums;
		text-align: right;
		white-space: nowrap;
	}
	.copy-status {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
	}
</style>
