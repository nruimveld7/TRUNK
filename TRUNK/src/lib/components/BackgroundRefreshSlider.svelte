<script lang="ts">
	import {
		backgroundRefreshIntervals,
		defaultBackgroundRefreshSeconds,
		type BackgroundRefreshInterval
	} from '$lib/portal';

	export let value: BackgroundRefreshInterval | null;
	export let disabled = false;

	const lastStop = backgroundRefreshIntervals.length - 1;
	let track: HTMLDivElement;
	let thumb: HTMLSpanElement;
	let drag: { pointerId: number; offset: number; position: number } | null = null;

	$: seconds = value ?? defaultBackgroundRefreshSeconds;
	$: position = backgroundRefreshIntervals.indexOf(seconds);
	$: thumbPosition = ((drag?.position ?? position) / lastStop) * 100;
	$: readout = seconds < 60 ? `${seconds}s` : `${seconds / 60}m`;
	$: duration =
		seconds < 60
			? `${seconds} ${seconds === 1 ? 'second' : 'seconds'}`
			: `${seconds / 60} ${seconds === 60 ? 'minute' : 'minutes'}`;

	function positionAt(x: number) {
		const bounds = track.getBoundingClientRect();
		const fraction = (x - bounds.left) / bounds.width;
		return Math.min(lastStop, Math.max(0, fraction * lastStop));
	}

	function startDrag(event: PointerEvent & { currentTarget: HTMLInputElement }) {
		if (disabled || drag || event.button !== 0 || !event.isPrimary) return;
		event.preventDefault();
		const input = event.currentTarget;
		const bounds = thumb.getBoundingClientRect();
		const onThumb = event.clientX >= bounds.left && event.clientX <= bounds.right;
		const offset = onThumb ? event.clientX - (bounds.left + bounds.width / 2) : 0;
		const next = positionAt(event.clientX - offset);

		if (!onThumb) value = backgroundRefreshIntervals[Math.round(next)];
		input.focus({ preventScroll: true });
		input.setPointerCapture(event.pointerId);
		drag = { pointerId: event.pointerId, offset, position: next };
	}

	function moveThumb(event: PointerEvent) {
		if (drag?.pointerId !== event.pointerId) return;
		const previous = drag.position;
		const next = positionAt(event.clientX - drag.offset);

		// Select the last stop crossed in the direction of travel. Reversing between stops
		// keeps the current selection until the pointer crosses another stop.
		const reached = next > previous ? Math.floor(next) : Math.ceil(next);
		if ((next > previous && reached > previous) || (next < previous && reached < previous)) {
			value = backgroundRefreshIntervals[reached];
		}

		drag = { ...drag, position: next };
	}

	function endDrag(event: PointerEvent) {
		if (drag?.pointerId !== event.pointerId) return;
		if (event.type === 'pointerup') moveThumb(event);
		drag = null;
	}
</script>

<div class="refresh-field">
	<label for="portal-background-refresh">Refresh interval</label>
	<div class="slider" class:dragging={drag !== null} class:disabled>
		<div class="track" bind:this={track} aria-hidden="true">
			<div class="marker" style:left={`${thumbPosition}%`}>
				<span class="thumb" bind:this={thumb}></span>
				<span class="readout">{readout}</span>
			</div>
		</div>
		<input
			id="portal-background-refresh"
			type="range"
			min="0"
			max={lastStop}
			step="1"
			value={position}
			{disabled}
			aria-valuetext={duration}
			on:input={(event) => {
				value = backgroundRefreshIntervals[event.currentTarget.valueAsNumber];
			}}
			on:pointerdown={startDrag}
			on:pointermove={moveThumb}
			on:pointerup={endDrag}
			on:pointercancel={endDrag}
			on:lostpointercapture={endDrag}
		/>
	</div>
</div>

<style>
	.refresh-field {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		gap: 8px;
		margin-bottom: 4px;
	}
	label {
		color: var(--muted);
		font-size: 11px;
		font-weight: 650;
		line-height: 20px;
		white-space: nowrap;
	}
	.slider {
		position: relative;
		height: 33px;
	}
	.track {
		position: absolute;
		inset: 8px 14px auto;
		height: 4px;
		border-radius: 2px;
		background: var(--edge);
		pointer-events: none;
	}
	.marker {
		position: absolute;
		top: 50%;
		transition: left 160ms ease-out;
	}
	.dragging .marker {
		transition: none;
	}
	.thumb {
		position: absolute;
		left: 0;
		width: 16px;
		height: 16px;
		border-radius: 50%;
		background: var(--accent, currentColor);
		transform: translate(-50%, -50%);
	}
	.readout {
		position: absolute;
		top: 10px;
		left: 0;
		transform: translateX(-50%);
		font-size: 12px;
		font-weight: 650;
		line-height: 14px;
		white-space: nowrap;
	}
	input {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		margin: 0;
		opacity: 0;
		cursor: grab;
		touch-action: pan-y;
	}
	.dragging input {
		cursor: grabbing;
	}
	input:disabled {
		cursor: default;
	}
	.slider.disabled {
		opacity: 0.5;
	}
	.slider:has(input:focus-visible) .thumb {
		outline: 2px solid var(--accent, currentColor);
		outline-offset: 2px;
	}
	@media (prefers-reduced-motion: reduce) {
		.marker {
			transition: none;
		}
	}
</style>
