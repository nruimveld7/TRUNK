<script lang="ts">
	export let savedName: string | null;
	export let pending: File | null | undefined;
	export let disabled = false;
	export let onChoose: (file: File | null | undefined) => void;
	let input: HTMLInputElement;

	$: filename = pending === null ? 'Choose file' : pending?.name ?? savedName ?? 'Choose file';

	function chooseFile() {
		const file = input.files?.[0];
		if (file) onChoose(file);
		input.value = '';
	}
</script>

<div class="setupField">
	<span class="setupFieldLabel">Directory Image</span>
	<div class="input filePicker">
		<input
			hidden
			type="file"
			bind:this={input}
			accept="image/png,image/jpeg,image/webp"
			aria-label="Directory Image File"
			{disabled}
			on:change={chooseFile}
			on:cancel|stopPropagation
		/>
		<button
			class="choose"
			type="button"
			{disabled}
			aria-label="Choose directory image"
			title={filename}
			on:click={() => input.click()}
		>{filename}</button>
		{#if pending !== undefined || savedName}
			<button
				class="clear"
				type="button"
				{disabled}
				aria-label={pending !== undefined ? 'Undo directory image change' : 'Remove directory image'}
				on:click={() => onChoose(pending === undefined ? null : undefined)}
			>×</button>
		{/if}
	</div>
</div>

<style>
	.setupField {
		min-width: 0;
	}
	.filePicker {
		display: flex;
		padding: 0;
	}
	.filePicker:has(button:focus-visible) {
		border-color: var(--border-accent-focus);
		box-shadow: var(--focus-ring);
	}
	button {
		border: 0;
		background: transparent;
		color: inherit;
		cursor: pointer;
	}
	button:disabled {
		opacity: 0.55;
		cursor: default;
	}
	button:hover:enabled {
		background: var(--interactive-bg-hover);
	}
	.choose:only-of-type {
		border-radius: 9px;
	}
	.choose {
		flex: 1;
		min-width: 0;
		padding: 8px 10px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		text-align: left;
		border-radius: 9px 0 0 9px;
	}
	.clear {
		padding: 0 8px;
		border-radius: 0 9px 9px 0;
	}
</style>
