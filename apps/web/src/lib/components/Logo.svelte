<script lang="ts">
	/** The game's mark: our own 3D 📦 box (static/logo.png), shown at `size` px. */
	let { size = 88 }: { size?: number } = $props();
</script>

<img class="logo" src="/logo.png" alt="" aria-hidden="true" width={size} height={size} draggable="false" />

<style>
	.logo {
		display: inline-block;
		object-fit: contain;
		user-select: none;
	}
</style>
