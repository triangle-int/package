<script lang="ts">
	import type { Snippet } from 'svelte';
	import { game } from '#lib/game.svelte.ts';
	import Icon from './Icon.svelte';
	import { viewport } from '#lib/viewport.svelte.ts';

	// `bare`: no title bar; a round close button floats above the sheet instead (the taxi screen).
	let {
		title,
		children,
		closable = true,
		bare = false,
		height = $bindable(0)
	}: { title: string; children: Snippet; closable?: boolean; bare?: boolean; height?: number } = $props();

	// With the keyboard open, sit on top of it: anchor to the visible area, not the layout viewport.
	viewport.start();
	const kb = $derived(viewport.keyboard);
</script>

<svelte:window onkeydown={(e) => closable && e.key === 'Escape' && game.close()} />

<section
	class="sheet glass"
	bind:offsetHeight={height}
	class:kb
	style:top={kb ? `${viewport.top + viewport.height - 6}px` : null}
	style:max-height={kb ? `${viewport.height - 12}px` : null}
>
	{#if bare}
		{#if closable}
			<button class="icon float secondary" onclick={() => game.close()} aria-label="Close">
				<Icon name="close" size={16} />
			</button>
		{/if}
	{:else}
	<header>
		{#if closable && game.history.length}
			<button class="back secondary" onclick={() => game.back()}>Back</button>
		{/if}
		<h2>{title}</h2>
		{#if closable}
			<button class="icon secondary" onclick={() => game.close()} aria-label="Close"><Icon name="close" size={16} /></button>
		{/if}
	</header>
	{/if}
	<div class="body" class:bare>
		{@render children()}
	</div>
</section>

<style>
	.sheet {
		position: fixed;
		left: 6px;
		right: 6px;
		bottom: 6px;
		max-width: 520px;
		margin: 0 auto;
		max-height: 74dvh;
		display: flex;
		flex-direction: column;
		border-radius: var(--r-lg);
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
	.back {
		min-height: 34px;
		height: 34px;
		padding: 0 var(--s-3);
		font-size: var(--t-sm, 14px);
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
	.body.bare {
		padding-top: var(--s-3);
		gap: var(--s-3);
	}
	.float {
		position: absolute;
		left: 4px;
		top: -54px;
		width: 44px;
		height: 44px;
		border-radius: 50%;
	}
	.sheet.kb {
		bottom: auto;
		transform: translateY(-100%);
		animation: none;
	}
	.kb .body {
		padding-bottom: var(--s-4);
	}
</style>
