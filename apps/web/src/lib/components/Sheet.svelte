<script lang="ts">
	import type { Snippet } from 'svelte';
	import { game } from '#lib/game.svelte.ts';
	import Icon from './Icon.svelte';

	let { title, children, closable = true }: { title: string; children: Snippet; closable?: boolean } = $props();

	// iOS doesn't shrink the layout viewport for the keyboard, so a fixed bottom
	// sheet ends up behind it. Lift the sheet by the part the keyboard covers.
	let keyboard = $state(0);
	$effect(() => {
		const vv = window.visualViewport;
		if (!vv) return;
		const update = () => {
			keyboard = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
			if (keyboard > 0) window.scrollTo(0, 0);
		};
		vv.addEventListener('resize', update);
		vv.addEventListener('scroll', update);
		update();
		return () => {
			vv.removeEventListener('resize', update);
			vv.removeEventListener('scroll', update);
		};
	});
</script>

<svelte:window onkeydown={(e) => closable && e.key === 'Escape' && game.close()} />

<section class="sheet glass" class:kb={keyboard > 0} style:bottom="calc({keyboard}px + var(--sheet-gap))">
	<header>
		{#if closable && game.history.length}
			<button class="icon secondary" onclick={() => game.back()} aria-label="Back"><Icon name="back" size={18} /></button>
		{/if}
		<h2>{title}</h2>
		{#if closable}
			<button class="icon secondary" onclick={() => game.close()} aria-label="Close"><Icon name="close" size={16} /></button>
		{/if}
	</header>
	<div class="body">
		{@render children()}
	</div>
</section>

<style>
	.sheet {
		--sheet-gap: 6px;
		position: fixed;
		left: 6px;
		right: 6px;
		max-width: 520px;
		margin: 0 auto;
		max-height: 74dvh;
		display: flex;
		flex-direction: column;
		border-radius: var(--r-lg);
		transition: bottom 0.15s ease-out;
		z-index: 10;
		animation: rise 0.18s ease-out;
	}
	@keyframes rise {
		from {
			transform: translateY(16px);
			opacity: 0;
		}
	}
	header {
		display: flex;
		align-items: center;
		gap: var(--s-3);
		padding: var(--s-4) var(--s-4) var(--s-1) var(--s-5);
	}
	h2 {
		flex: 1;
		margin: 0;
		font-size: var(--t-lg);
		font-weight: 700;
		background: linear-gradient(180deg, #fff, #a9acb0);
		-webkit-background-clip: text;
		background-clip: text;
		color: transparent;
	}
	.icon {
		width: 34px;
		min-height: 34px;
		height: 34px;
		padding: 0;
		display: grid;
		place-items: center;
	}
	.body {
		overflow-y: auto;
		padding: var(--s-3) var(--s-5) calc(env(safe-area-inset-bottom) + var(--s-5));
		display: flex;
		flex-direction: column;
		gap: var(--s-4);
	}
	.kb .body {
		padding-bottom: var(--s-4);
	}
</style>
