<script lang="ts">
	import Icon from './PortalIcon.svelte';

	export let onAdd: () => void;
	export let disabled = false;
	export let orderSaving = false;
</script>

<button
	type="button"
	class="addcard"
	class:order-locked={orderSaving && !disabled}
	disabled={disabled || orderSaving}
	on:click={() => onAdd()}
>
	<Icon name="plus" size={23} />Add Application
</button>
