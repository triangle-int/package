<script lang="ts">
	import '@fontsource-variable/inter';
	// The game's own design tokens, so the site and the game look the same.
	import '../../../web/src/lib/styles/theme.css';
	import type { Snippet } from 'svelte';
	let { children }: { children: Snippet } = $props();
</script>

{@render children()}

<style>
	/* The game is one fixed screen; this is a page that scrolls. */
	:global(html),
	:global(body) {
		height: auto;
		min-height: 100%;
		overscroll-behavior: auto;
		touch-action: auto;
	}
	:global(a) {
		color: inherit;
		text-decoration: none;
	}
</style>
