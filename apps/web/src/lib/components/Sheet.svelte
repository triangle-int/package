<script lang="ts">
	import type { Snippet } from 'svelte';
	import { game } from '#lib/game.svelte.ts';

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

<section class="sheet" class:kb={keyboard > 0} style:bottom="{keyboard}px">
	<header>
		{#if closable && game.history.length}
			<button class="icon" onclick={() => game.back()} aria-label="Back">‹</button>
		{/if}
		<h2>{title}</h2>
		{#if closable}
			<button class="icon" onclick={() => game.close()} aria-label="Close">✕</button>
		{/if}
	</header>
	<div class="body">
		{@render children()}
	</div>
</section>

<style>
	.sheet {
		position: fixed;
		left: 0;
		right: 0;
		bottom: 0;
		max-height: 72dvh;
		display: flex;
		flex-direction: column;
		background: var(--panel);
		border-radius: 18px 18px 0 0;
		box-shadow: 0 -4px 24px rgba(0, 0, 0, 0.45);
		transition: bottom 0.15s ease-out;
		z-index: 10;
	}
	.sheet.kb {
		border-radius: 18px;
	}
	header {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 12px 12px 4px 16px;
	}
	h2 {
		flex: 1;
		margin: 0;
		font-size: 18px;
	}
	.icon {
		background: var(--panel-2);
		color: var(--text);
		width: 34px;
		height: 34px;
		padding: 0;
		border-radius: 50%;
		font-size: 18px;
		font-weight: 400;
	}
	.body {
		overflow-y: auto;
		padding: 8px 16px calc(env(safe-area-inset-bottom) + 16px);
		display: flex;
		flex-direction: column;
		gap: 12px;
	}
	.kb .body {
		padding-bottom: 12px;
	}
</style>
