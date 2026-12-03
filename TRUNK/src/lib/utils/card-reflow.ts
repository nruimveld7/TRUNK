type CardLayout = { left: number; top: number; width: number };
type CardMotion = CardLayout & { animation: Animation };
type DrawerState = { drawer: HTMLElement; open: boolean };

export function animateCardReflow(grid: HTMLElement, drawerState: DrawerState) {
	const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
	const animations = new Map<HTMLElement, CardMotion>();
	let previous = new Map<HTMLElement, CardLayout>();
	let previousColumns = 0;
	let previousWidth = 0;
	let frame = 0;

	function cancelAnimations() {
		for (const { animation } of animations.values()) animation.cancel();
		animations.clear();
	}

	function measure() {
		const tracks = getComputedStyle(grid).gridTemplateColumns.split(' ');
		const width = grid.clientWidth;
		const columnWidth = parseFloat(tracks[0]);
		const next = new Map<HTMLElement, CardLayout>();
		for (const card of grid.querySelectorAll<HTMLElement>(':scope > .tile, :scope > .addcard')) {
			next.set(card, { left: card.offsetLeft, top: card.offsetTop, width: columnWidth });
		}

		// A drawer or window resize changes the track count in a single layout pass.
		// Ease from the previous boxes while the new tracks keep resizing normally.
		if (previousColumns && tracks.length !== previousColumns) {
			// Keep cards from sweeping across the canvas on abrupt viewport changes.
			if (reduceMotion.matches || Math.abs(width - previousWidth) > columnWidth) {
				cancelAnimations();
			} else {
				for (const [card, target] of next) {
					const origin = previous.get(card);
					if (!origin) continue;
					const motion = animations.get(card);
					const remaining = 1 - (motion?.animation.effect?.getComputedTiming().progress ?? 1);
					const left = origin.left - target.left + (motion?.left ?? 0) * remaining;
					const top = origin.top - target.top + (motion?.top ?? 0) * remaining;
					const startWidth =
						origin.width + ((motion?.width ?? origin.width) - origin.width) * remaining;

					motion?.animation.cancel();
					const animation = card.animate(
						[
							{ translate: `${left}px ${top}px`, width: `${startWidth}px` },
							{ translate: '0px 0px', width: '100%' }
						],
						{ duration: 220, easing: 'cubic-bezier(0.3, 0, 0.4, 1)' }
					);
					animation.currentTime = 0;
					animations.set(card, { animation, left, top, width: startWidth });
					animation.onfinish = () => {
						if (animations.get(card)?.animation === animation) animations.delete(card);
					};
				}
			}
		}

		previous = next;
		previousColumns = tracks.length;
		previousWidth = width;
	}

	function followDrawer({ drawer }: DrawerState) {
		cancelAnimationFrame(frame);
		if (!drawer || reduceMotion.matches) return;
		// Read the grid before each drawer frame paints so it cannot flash the new layout.
		function beforePaint() {
			measure();
			if (drawer.getAnimations().length) frame = requestAnimationFrame(beforePaint);
		}
		frame = requestAnimationFrame(beforePaint);
	}

	const resize = new ResizeObserver(measure);
	resize.observe(grid);
	const children = new MutationObserver(measure);
	children.observe(grid, { childList: true });
	window.addEventListener('resize', measure);
	reduceMotion.addEventListener('change', cancelAnimations);
	followDrawer(drawerState);

	return {
		update: followDrawer,
		destroy() {
			cancelAnimationFrame(frame);
			resize.disconnect();
			children.disconnect();
			window.removeEventListener('resize', measure);
			reduceMotion.removeEventListener('change', cancelAnimations);
			cancelAnimations();
		}
	};
}
