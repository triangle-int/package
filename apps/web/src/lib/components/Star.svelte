<script lang="ts" module>
	let n = 0;
</script>

<script lang="ts">
	/** A Telegram Star, the price unit of gem packs. */
	let { size = 16 }: { size?: number } = $props();
	const id = `star${n++}`;
</script>

<svg class="star" aria-hidden="true" width={size} height={size} viewBox="0 0 24 24">
	<defs>
		<linearGradient {id} x1="0" y1="0" x2="0" y2="1">
			<stop offset="0" stop-color="#ffe680" />
			<stop offset="1" stop-color="#f5a300" />
		</linearGradient>
	</defs>
	<path d="M12 1.8l3 6.4 7 .9-5.1 4.8 1.3 6.9L12 17.4 5.8 20.8l1.3-6.9L2 9.1l7-.9z" fill="url(#{id})" />
</svg>

<style>
	.star {
		flex: none;
		display: inline-block;
		vertical-align: -0.12em;
	}
</style>
