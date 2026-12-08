<script lang="ts">
	/** The gem currency, shown as the 💎 emoji. `size` is its width in px. */
	let { size = 16 }: { size?: number } = $props();
</script>

<span class="gem" aria-hidden="true" style:font-size="{size}px">💎</span>

<style>
	.gem {
		flex: none;
		display: inline-block;
		line-height: 1;
		font-family: 'Apple Color Emoji', 'Package Emoji', 'Segoe UI Emoji', 'Noto Color Emoji', sans-serif;
		font-weight: 400;
		letter-spacing: 0;
	}
</style>
