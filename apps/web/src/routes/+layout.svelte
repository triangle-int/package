<script lang="ts">
	import '@fontsource-variable/inter';
	import '#lib/styles/theme.css';
	import { onMount } from 'svelte';
	import { initTelegram, telegram } from '#lib/telegram.ts';
	import type { LayoutProps } from './$types';
	let { children }: LayoutProps = $props();

	onMount(() => {
		if (!location.pathname.startsWith('/auth/telegram')) initTelegram();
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
