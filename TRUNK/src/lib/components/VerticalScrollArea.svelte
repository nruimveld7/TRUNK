<script lang="ts">
	import { onMount } from 'svelte';

	export let as: 'div' | 'main' = 'div';
	export let label = 'Scrollable content';
	export let fill = false;

	let viewport: HTMLElement;
	let content: HTMLDivElement;
	let rail: HTMLDivElement;
	let scrollRange = 0;
	let thumbHeight = 0;
	let thumbTop = 0;
	let dragPointer: number | null = null;
	let dragOffset = 0;

	function updateScrollbar() {
		if (!viewport || !rail) return;
		const { clientHeight, scrollHeight, scrollTop } = viewport;
		const railHeight = rail.clientHeight;
		scrollRange = scrollHeight - clientHeight;
		thumbHeight = scrollRange
			? Math.max(Math.min(24, railHeight / 2), (railHeight * clientHeight) / scrollHeight)
			: 0;
		thumbTop = scrollRange ? (scrollTop / scrollRange) * (railHeight - thumbHeight) : 0;
	}

	function moveThumb(event: PointerEvent) {
		if (event.pointerId !== dragPointer) return;
		const travel = rail.clientHeight - thumbHeight;
		if (travel <= 0) return;
		const top = event.clientY - rail.getBoundingClientRect().top - dragOffset;
		viewport.scrollTop = (top / travel) * scrollRange;
	}

	function startDrag(event: PointerEvent) {
		if (event.button !== 0 || dragPointer !== null) return;
		event.preventDefault();
		dragPointer = event.pointerId;
		dragOffset =
			event.target === rail
				? thumbHeight / 2
				: event.clientY - rail.getBoundingClientRect().top - thumbTop;
		rail.setPointerCapture(event.pointerId);
		moveThumb(event);
	}

	onMount(() => {
		const observer = new ResizeObserver(updateScrollbar);
		observer.observe(viewport);
		observer.observe(content);
		observer.observe(rail);
		return () => observer.disconnect();
	});
</script>

<div class="verticalScrollArea" class:fill>
	<svelte:element
		this={as}
		class={as === 'main' ? 'verticalScrollViewport workspace' : 'verticalScrollViewport'}
		role={as === 'div' ? 'group' : undefined}
		aria-label={label}
		tabindex={as === 'main' || scrollRange ? 0 : undefined}
		bind:this={viewport}
		on:scroll={updateScrollbar}
	>
		<div bind:this={content}>
			<slot />
		</div>
	</svelte:element>
	<div
		class="appScrollRail"
		style:visibility={scrollRange ? 'visible' : 'hidden'}
		aria-hidden="true"
		bind:this={rail}
		on:pointerdown={startDrag}
		on:pointermove={moveThumb}
		on:lostpointercapture={() => (dragPointer = null)}
	>
		<div
			class="appScrollThumb"
			class:dragging={dragPointer !== null}
			style:height={`${thumbHeight}px`}
			style:transform={`translateY(${thumbTop}px)`}
		></div>
	</div>
</div>

<style>
	.verticalScrollArea {
		position: relative;
		display: flex;
		flex-direction: column;
		min-width: 0;
		min-height: 0;
	}
	.verticalScrollArea.fill {
		flex: 1;
		height: 100%;
	}
	.verticalScrollViewport {
		flex: 1 1 auto;
		min-height: 0;
		max-height: var(--scroll-area-max-height, none);
		overflow: hidden auto;
		overscroll-behavior-y: contain;
		scrollbar-width: none;
	}
	.workspace {
		background: var(--canvas-background);
	}
	.verticalScrollViewport::-webkit-scrollbar {
		display: none;
	}
	.verticalScrollViewport:focus-visible {
		outline-offset: -2px;
	}
	.appScrollRail {
		touch-action: none;
		user-select: none;
	}
</style>
