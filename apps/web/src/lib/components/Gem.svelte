<script lang="ts" module>
	let n = 0;
</script>

<script lang="ts">
	/** The gem currency, drawn as a faceted stone. Width is `size`, height 0.9 of it. */
	let { size = 16 }: { size?: number } = $props();
	const id = `gem${n++}`;
</script>

<svg class="gem" aria-hidden="true" width={size} height={Math.round(size * 0.9)} viewBox="0 0 40 36">
	<defs>
		<linearGradient id="{id}a" x1="0" y1="0" x2="1" y2="1">
			<stop offset="0" stop-color="#f4fdff" />
			<stop offset=".5" stop-color="#9fe3ff" />
			<stop offset="1" stop-color="#3a8fd0" />
		</linearGradient>
		<linearGradient id="{id}b" x1="1" y1="0" x2="0" y2="1">
			<stop offset="0" stop-color="#d9f6ff" />
			<stop offset="1" stop-color="#2a6aa8" />
		</linearGradient>
	</defs>
	<path d="M8 2h24l8 10-20 24L0 12z" fill="url(#{id}a)" />
	<path d="M0 12h40L20 36z" fill="url(#{id}b)" />
	<path d="M8 2l4 10h16l4-10M12 12l8 24 8-24" fill="none" stroke="rgba(255,255,255,.55)" stroke-width=".8" />
	<path d="M10 4l3 6h6l-3-6z" fill="rgba(255,255,255,.7)" />
</svg>

<style>
	.gem {
		flex: none;
		display: inline-block;
		vertical-align: -0.12em;
	}
</style>
