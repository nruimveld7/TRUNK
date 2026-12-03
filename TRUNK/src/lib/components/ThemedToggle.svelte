<script lang="ts">
	import { createEventDispatcher } from 'svelte';

	export let label = '';
	export let checked = false;
	export let disabled = false;
	export let showState = true;
	export let onText = 'Enabled';
	export let offText = 'Disabled';

	const dispatch = createEventDispatcher<{ change: { checked: boolean } }>();

	function toggle() {
		if (disabled) return;
		checked = !checked;
		dispatch('change', { checked });
	}

	function onKeyDown(event: KeyboardEvent) {
		if (disabled) return;
		if (event.key === ' ' || event.key === 'Enter') {
			event.preventDefault();
			toggle();
		}
	}
</script>

<div class={`themedToggle${disabled ? ' disabled' : ''}${checked ? ' on' : ' off'}`}>
	{#if showState}<div class="themedToggleState" aria-hidden="true">
			{checked ? onText : offText}
		</div>{/if}
	<button
		type="button"
		class="themedToggleTrack"
		role="switch"
		aria-checked={checked}
		aria-label={label || 'Toggle'}
		{disabled}
		on:click={toggle}
		on:keydown={onKeyDown}
	>
		<span class="themedToggleThumb"></span>
	</button>
</div>

<style>
	.themedToggle {
		display: grid;
		gap: 8px;
		justify-items: center;
		text-align: center;
	}

	.themedToggleState {
		font-size: 12px;
		font-weight: 700;
		transition: color 0.22s ease;
	}

	.themedToggle.on .themedToggleState {
		color: #3fd071;
	}

	.themedToggle.off .themedToggleState {
		color: #ff5c5c;
	}

	.themedToggleTrack {
		--track-width: 56px;
		--track-height: 30px;
		--pad: 3px;
		--thumb-size: calc(var(--track-height) - (var(--pad) * 2));
		width: var(--track-width);
		height: var(--track-height);
		padding: var(--pad);
		border-radius: 999px;
		border: 1px solid var(--interactive-border);
		background: color-mix(in srgb, var(--surface-1) 75%, var(--bg-2));
		display: flex;
		align-items: center;
		justify-content: flex-start;
		cursor: pointer;
		transition:
			background-color 0.24s ease,
			border-color 0.24s ease,
			box-shadow 0.24s ease;
	}

	.themedToggle.on .themedToggleTrack {
		background: color-mix(in srgb, #3fd071 30%, var(--surface-1));
		border-color: color-mix(in srgb, #3fd071 72%, var(--interactive-border));
	}

	.themedToggleTrack:hover:not(:disabled) {
		border-color: var(--interactive-border-hover);
	}

	.themedToggleTrack:focus-visible {
		outline: none;
		box-shadow: var(--focus-ring);
	}

	.themedToggleThumb {
		width: var(--thumb-size);
		height: var(--thumb-size);
		border-radius: 999px;
		background: linear-gradient(180deg, rgba(255, 255, 255, 0.95), rgba(220, 224, 231, 0.95));
		box-shadow:
			0 1px 2px rgba(0, 0, 0, 0.35),
			0 0 0 1px rgba(0, 0, 0, 0.16);
		transform: translateX(-1px);
		transition: transform 0.24s cubic-bezier(0.2, 0.8, 0.2, 1);
	}

	.themedToggle.on .themedToggleThumb {
		transform: translateX(calc(var(--track-width) - var(--track-height) - 1px));
	}

	.themedToggle.disabled {
		opacity: 0.55;
	}

	.themedToggleTrack:disabled {
		cursor: not-allowed;
	}
</style>
