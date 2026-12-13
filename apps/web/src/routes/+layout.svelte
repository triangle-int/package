<script lang="ts">
	import '@fontsource-variable/nunito';
	import '#lib/styles/emoji.css';
	import '#lib/styles/theme.css';
	import { onMount } from 'svelte';
	import { initTelegram, telegram } from '#lib/telegram.ts';
	import { initAnalytics } from '#lib/analytics.ts';
	import { initHorizontalScroll } from '#lib/hscroll.ts';
	import type { LayoutProps } from './$types';
	let { children }: LayoutProps = $props();

	// iOS ignores user-scalable=no, so stop page pinch-zoom here; MapLibre uses touch events, not these.
	onMount(() => {
		const block = (e: Event) => e.preventDefault();
		for (const t of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(t, block, { passive: false });
		return () => {
			for (const t of ['gesturestart', 'gesturechange', 'gestureend']) document.removeEventListener(t, block);
		};
	});
	// Mouse wheel and drag for horizontal pickers on desktop.
	onMount(initHorizontalScroll);
	onMount(() => {
		(window as unknown as { __booted?: boolean }).__booted = true;
		document.getElementById('boot-error')?.remove();
		if (!location.pathname.startsWith('/auth/telegram')) initTelegram();
		initAnalytics().catch((e) => console.warn('[analytics]', e));
	});
</script>

{@render children()}

{#if $telegram.signingIn}
	<div class="tg-signin">Signing in with Telegram...</div>
{/if}

<style>
	.tg-signin {
		position: fixed;
		inset: 0;
		display: grid;
		place-items: center;
		background: var(--c-bg);
		color: var(--c-text-2);
		z-index: 1000;
	}
</style>
