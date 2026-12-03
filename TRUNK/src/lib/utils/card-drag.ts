export type DragPoint = { x: number; y: number };

type DragCallbacks = {
	start: () => void;
	move: (point: DragPoint | null) => boolean;
	end: (drop: boolean) => boolean;
};

const clickMaxDuration = 250;
const clickMaxDistance = 12;

function copyCard(card: HTMLElement, root: HTMLElement, box: DOMRect) {
	const copy = card.cloneNode(true) as HTMLElement;
	copy.classList.add('card-drag-copy');
	copy.inert = true;
	copy.setAttribute('aria-hidden', 'true');
	copy.style.width = `${box.width}px`;
	copy.style.height = `${box.height}px`;
	root.append(copy);
	return copy;
}

export function trackCardDrag(event: DragEvent, root: HTMLElement, callbacks: DragCallbacks) {
	const link = event.currentTarget as HTMLAnchorElement;
	const transfer = event.dataTransfer;
	if (!transfer) return;
	const card = link.closest<HTMLElement>('.tile')!;
	const canvas = root.querySelector<HTMLElement>('.portal-canvas')!;
	const viewport = canvas.querySelector<HTMLElement>('.verticalScrollViewport')!;
	const origin = card.getBoundingClientRect();
	transfer.setData('text/uri-list', link.href);
	transfer.setData('text/plain', link.href);
	transfer.effectAllowed = 'all';
	transfer.setDragImage(card, event.clientX - origin.left, event.clientY - origin.top);

	const listeners = new AbortController();
	const { signal } = listeners;
	let point: DragPoint | null = null;
	let frame = 0;
	let lastFrame = 0;
	let stayedNearStart = true;
	const isInCanvas = (target: EventTarget | null) =>
		target instanceof Node && canvas.contains(target);

	function scroll(time: number) {
		const elapsed = Math.min(time - (lastFrame || time), 32);
		lastFrame = time;
		if (point) {
			const box = viewport.getBoundingClientRect();
			const edge = Math.min(65, box.height / 4);
			if (
				edge > 0 &&
				point.x >= box.left &&
				point.x <= box.right &&
				point.y >= box.top &&
				point.y <= box.bottom
			) {
				const top = Math.max(0, 1 - (point.y - box.top) / edge);
				const bottom = Math.max(0, 1 - (box.bottom - point.y) / edge);
				viewport.scrollTop += (bottom - top) * elapsed * 0.8;
			}
		}
		frame = requestAnimationFrame(scroll);
	}

	function update(next: DragEvent) {
		stayedNearStart &&=
			Math.hypot(next.clientX - event.clientX, next.clientY - event.clientY) <= clickMaxDistance;
		point = isInCanvas(next.target) ? { x: next.clientX, y: next.clientY } : null;
		root.classList.toggle('card-drag-active', !!point);
		return callbacks.move(point);
	}

	function isClickCandidate(next: DragEvent) {
		return (
			stayedNearStart &&
			next.timeStamp - event.timeStamp <= clickMaxDuration &&
			next.clientX >= origin.left &&
			next.clientX < origin.right &&
			next.clientY >= origin.top &&
			next.clientY < origin.bottom
		);
	}

	function finish(drop: boolean) {
		listeners.abort();
		cancelAnimationFrame(frame);
		root.classList.remove('card-drag-active');
		return callbacks.end(drop);
	}

	document.addEventListener(
		'dragover',
		(next) => {
			const valid = update(next);
			if (!point) return;
			next.preventDefault();
			if (next.dataTransfer) {
				// The browser only delivers a drop when the target accepts it.
				next.dataTransfer.dropEffect = valid ? 'move' : isClickCandidate(next) ? 'link' : 'none';
			}
		},
		{ signal, capture: true }
	);
	document.addEventListener(
		'drop',
		(next) => {
			const valid = update(next);
			const activateLink = point && isClickCandidate(next);
			if (point) next.preventDefault();
			const changed = finish(valid);
			if (activateLink && !changed) link.click();
		},
		{ signal, capture: true }
	);
	document.addEventListener(
		'dragleave',
		(next) => {
			if (next.relatedTarget || isInCanvas(document.elementFromPoint(next.clientX, next.clientY)))
				return;
			point = null;
			root.classList.remove('card-drag-active');
			callbacks.move(null);
		},
		{ signal }
	);
	link.addEventListener('dragend', () => finish(false), { signal });
	viewport.addEventListener(
		'scroll',
		() => {
			if (point) callbacks.move(point);
		},
		{ signal }
	);
	callbacks.start();
	frame = requestAnimationFrame(scroll);
	return () => {
		finish(false);
	};
}

export function cardDropIndex(
	grid: HTMLElement,
	point: DragPoint,
	count: number,
	inserting = false
) {
	const box = grid.getBoundingClientRect();
	if (!count || (inserting && point.y >= box.bottom)) return count;
	if (inserting && point.y < box.top) return 0;
	const style = getComputedStyle(grid);
	const columns = style.gridTemplateColumns.split(' ').map(parseFloat);
	const width = columns[0];
	if (!width) return count;
	const gap = parseFloat(style.rowGap);
	const rows = style.gridTemplateRows.split(' ').map(parseFloat);
	let row = 0;
	let rowOffset = point.y - box.top;
	// Above the grid, the pointer still selects a column in the first row.
	while (row < rows.length - 1 && rowOffset >= rows[row] + gap / 2) {
		rowOffset -= rows[row] + gap;
		row++;
	}
	const stepX = width + parseFloat(style.columnGap);
	const leading = Number(!!grid.querySelector(':scope > .addcard'));
	const column = Math.min(
		columns.length - 1,
		Math.max(0, Math.floor((point.x - box.left) / stepX))
	);
	const slot = row * columns.length + column - leading;
	if (inserting && slot === count - 1) {
		const fraction =
			columns.length === 1
				? rowOffset / (rows[row] + gap)
				: (point.x - box.left - column * stepX) / stepX;
		if (fraction > 0.7) return count;
	}
	return Math.max(0, Math.min(count, slot));
}

const reflowMotion = new WeakMap<HTMLElement, Animation>();

export function animateCardPluck(card: HTMLElement | null, root: HTMLElement) {
	if (!card || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
	const box = card.getBoundingClientRect();
	const departing = copyCard(card, root, box);
	departing.style.top = `${box.top}px`;
	departing.style.left = `${box.left}px`;
	const animation = departing.animate(
		[
			{ opacity: 1, scale: 1 },
			{ opacity: 0, scale: 0.96 }
		],
		{ duration: 125, easing: 'ease-out' }
	);
	animation.finished.then(
		() => departing.remove(),
		() => departing.remove()
	);
}

export function capturePortalPositions(root: HTMLElement) {
	if (matchMedia('(prefers-reduced-motion: reduce)').matches) return () => {};
	const elements = root.querySelectorAll<HTMLElement>(
		'.portal-canvas .content > *, [data-card-list] > .cards > :not(.card-plucked), .card-drop-outline'
	);
	const positions = Array.from(elements, (element) => ({
		element,
		before: element.getBoundingClientRect()
	}));

	return () => {
		for (const { element } of positions) reflowMotion.get(element)?.cancel();
		const retained = positions.filter(
			({ element }) => element.isConnected && !element.classList.contains('card-plucked')
		);
		const changes = new Map(
			retained.map(({ element, before }) => {
				const after = element.getBoundingClientRect();
				return [
					element,
					{
						x: before.left - after.left,
						y: before.top - after.top,
						oldHeight: before.height,
						newHeight: after.height
					}
				];
			})
		);

		for (const [element, change] of changes) {
			// A moving section carries its header, controls and grid. Cards only animate
			// the part of their movement that is relative to that section.
			const section = element.parentElement?.closest<HTMLElement>('[data-card-list]');
			const parent = section ? changes.get(section) : undefined;
			const x = change.x - (parent?.x ?? 0);
			const y = change.y - (parent?.y ?? 0);
			const resize =
				element.classList.contains('card-drop-outline') &&
				Math.abs(change.oldHeight - change.newHeight) >= 1;
			if (!resize && Math.abs(x) < 1 && Math.abs(y) < 1) continue;
			const from: Keyframe = { translate: `${x}px ${y}px` };
			const to: Keyframe = { translate: '0px 0px' };
			if (resize) {
				from.height = `${change.oldHeight}px`;
				to.height = `${change.newHeight}px`;
			}
			reflowMotion.set(
				element,
				element.animate([from, to], {
					duration: 180,
					easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)'
				})
			);
		}
	};
}
