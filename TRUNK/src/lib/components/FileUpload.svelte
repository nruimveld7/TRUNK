<script lang="ts">
	export let files: FileList | undefined = undefined;
	export let accept = '';
	export let label = 'Image File';
	export let disabled = false;
	let input: HTMLInputElement;
</script>

<div class="file-upload">
	<input
		hidden
		type="file"
		bind:this={input}
		bind:files
		{accept}
		aria-label={label}
		{disabled}
		on:cancel|stopPropagation
	/>
	<button type="button" class="file-upload-button" {disabled} on:click={() => input.click()}
		>Choose File</button
	>
	<span class="file-upload-name" title={files?.[0]?.name ?? ''}
		>{files?.[0]?.name ?? 'No File Selected'}</span
	>
</div>

<style>
	.file-upload {
		display: flex;
		align-items: center;
		gap: 10px;
		min-width: 0;
	}
	.file-upload-button {
		flex-shrink: 0;
		min-height: 36px;
		padding: 8px 12px;
		border: 1px solid var(--interactive-border);
		border-radius: 7px;
		background: var(--interactive-bg);
		color: var(--text);
		font: inherit;
		font-weight: 650;
		cursor: pointer;
	}
	.file-upload-button:hover:enabled {
		background: var(--interactive-bg-hover);
		border-color: var(--interactive-border-hover);
	}
	.file-upload-button:focus-visible {
		outline: none;
		box-shadow: var(--focus-ring);
	}
	.file-upload-button:disabled {
		opacity: 0.55;
		cursor: wait;
	}
	.file-upload-name {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--muted);
		font-size: 12px;
	}
</style>
