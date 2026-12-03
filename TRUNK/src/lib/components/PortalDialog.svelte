<script lang="ts">
	import VerticalScrollArea from './VerticalScrollArea.svelte';

	export let titleId: string;
	export let onDismiss: () => void;
	export let dialogClass = '';

	function modal(node: HTMLDialogElement) {
		const previous = document.activeElement as HTMLElement | null;
		let startedOutside = false;
		const outside = (event: MouseEvent) => {
			const box = node.getBoundingClientRect();
			return (
				event.target === node &&
				(event.clientX < box.left ||
					event.clientX > box.right ||
					event.clientY < box.top ||
					event.clientY > box.bottom)
			);
		};
		const down = (event: PointerEvent) => {
			// Check before the pickers' outside-interaction handlers close their popovers.
			startedOutside = outside(event) && !node.querySelector('[data-dialog-popover-open]');
		};
		const click = (event: MouseEvent) => {
			if (startedOutside && outside(event)) onDismiss();
			startedOutside = false;
		};
		window.addEventListener('pointerdown', down, true);
		node.addEventListener('click', click);
		node.showModal();
		return {
			destroy() {
				window.removeEventListener('pointerdown', down, true);
				node.removeEventListener('click', click);
				node.close();
				previous?.focus();
			}
		};
	}
</script>

<dialog
	class={`dialog ${dialogClass}`}
	use:modal
	on:cancel={(event) => {
		if (event.target !== event.currentTarget) return;
		event.preventDefault();
		onDismiss();
	}}
	aria-labelledby={titleId}
>
	<VerticalScrollArea>
		<slot />
	</VerticalScrollArea>
</dialog>
