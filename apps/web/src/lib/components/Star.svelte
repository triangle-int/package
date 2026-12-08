<script lang="ts">
	/** A Telegram Star, the price unit of gem packs, shown as the ⭐ emoji. */
	let { size = 16 }: { size?: number } = $props();
</script>

<span class="star" aria-hidden="true" style:font-size="{size}px">⭐</span>

<style>
	.star {
		flex: none;
		display: inline-block;
		line-height: 1;
		font-family: 'Apple Color Emoji', 'Package Emoji', 'Segoe UI Emoji', 'Noto Color Emoji', sans-serif;
		font-weight: 400;
		letter-spacing: 0;
		vertical-align: -0.12em;
	}
</style>
