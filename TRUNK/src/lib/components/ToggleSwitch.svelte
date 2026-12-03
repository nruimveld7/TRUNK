<script lang="ts">
	export let id: string;
	export let label: string;
	export let checked = false;
	export let checkedText = 'On';
	export let uncheckedText = 'Off';
	export let onChange: (checked: boolean) => void = () => {};
</script>

<div class="toggleSwitchField">
	<label class="toggleSwitchLabel" for={id}>{label}</label>

	<label class="toggleSwitchControl" for={id}>
		<input {id} type="checkbox" role="switch" bind:checked on:change={() => onChange(checked)} />

		<span class="toggleSwitchTrack" aria-hidden="true">
			<span class="toggleSwitchThumb"></span>
		</span>
	</label>

	<span class="toggleSwitchState" aria-live="polite">
		{checked ? checkedText : uncheckedText}
	</span>
</div>

<style>
	.toggleSwitchField {
		display: flex;
		min-width: 0;
		flex-direction: column;
		align-items: center;
		gap: 8px;
		text-align: center;
	}

	.toggleSwitchLabel {
		width: 100%;
		color: var(--text);
		font-size: 13px;
		font-weight: 800;
		line-height: 1.25;
		cursor: pointer;
	}

	.toggleSwitchControl {
		display: inline-flex;
		cursor: pointer;
	}

	.toggleSwitchControl input {
		position: absolute;
		width: 1px;
		height: 1px;
		margin: -1px;
		padding: 0;
		overflow: hidden;
		clip: rect(0 0 0 0);
		clip-path: inset(50%);
		white-space: nowrap;
		border: 0;
	}

	.toggleSwitchTrack {
		display: inline-flex;
		width: 52px;
		height: 28px;
		align-items: center;
		padding: 3px;
		border: 1px solid rgba(255, 122, 122, 0.72);
		border-radius: 999px;
		background: linear-gradient(180deg, #c93c3c, #9f2929);
		box-shadow:
			inset 0 1px 2px rgba(0, 0, 0, 0.24),
			0 2px 7px rgba(0, 0, 0, 0.18);
		transition:
			background 180ms ease,
			border-color 180ms ease,
			box-shadow 180ms ease;
	}

	.toggleSwitchThumb {
		display: block;
		width: 20px;
		height: 20px;
		border-radius: 50%;
		background: #ffffff;
		box-shadow: 0 2px 5px rgba(0, 0, 0, 0.34);
		transform: translateX(0);
		transition: transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1);
	}

	.toggleSwitchControl input:checked + .toggleSwitchTrack {
		border-color: rgba(98, 230, 154, 0.76);
		background: linear-gradient(180deg, #2ebc68, #178347);
		box-shadow:
			inset 0 1px 2px rgba(0, 0, 0, 0.2),
			0 2px 8px rgba(23, 131, 71, 0.28);
	}

	.toggleSwitchControl input:checked + .toggleSwitchTrack .toggleSwitchThumb {
		transform: translateX(24px);
	}

	.toggleSwitchControl input:focus-visible + .toggleSwitchTrack {
		outline: none;
		box-shadow: var(--focus-ring);
	}

	.toggleSwitchControl:hover .toggleSwitchTrack {
		filter: brightness(1.08);
	}

	.toggleSwitchState {
		color: var(--muted);
		font-size: 12px;
		font-weight: 750;
		line-height: 1;
	}

	@media (prefers-reduced-motion: reduce) {
		.toggleSwitchTrack,
		.toggleSwitchThumb {
			transition: none;
		}
	}
</style>
