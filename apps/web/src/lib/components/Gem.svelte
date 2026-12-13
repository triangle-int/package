<script lang="ts">
	let { size = 16 }: { size?: number } = $props();
</script>

<img src="/img/clay/gem.svg" alt="" width={size} height={size} draggable="false" />

<style>
	img {
		flex: none;
		vertical-align: middle;
		filter: drop-shadow(0 2px 2px #09235166);
	}
</style>
