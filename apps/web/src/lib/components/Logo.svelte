<script lang="ts">
	/** The game's mark: the 📦 emoji with a warm glow. */
	let { size = 88 }: { size?: number } = $props();
</script>

<span class="logo" aria-hidden="true" style:font-size="{size}px">📦</span>

<style>
	.logo {
		display: inline-block;
		line-height: 1;
		font-family: 'Apple Color Emoji', 'Segoe UI Emoji', 'Noto Color Emoji', sans-serif;
	}
</style>
