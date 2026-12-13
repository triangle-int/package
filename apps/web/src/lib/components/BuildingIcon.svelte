<script lang="ts">
	import names from '#lib/map/buildingNames.json';
	import atlas from '#lib/map/buildings.webp';

	let { kind, size = 36 }: { kind: string; size?: number } = $props();
	const index = $derived(names.indexOf(kind));
</script>

{#if index >= 0}
	<span
		aria-hidden="true"
		style:width="{size}px"
		style:height="{size}px"
		style:background-image="url({atlas})"
		style:background-position="{index % 4 * 100 / 3}% {Math.floor(index / 4) * 100 / 3}%"
	></span>
{/if}

<style>
	span {
		display: inline-block;
		flex: none;
		background-size: 400% 400%;
		vertical-align: middle;
		filter: drop-shadow(0 2px 2px #12162c66);
	}
</style>
