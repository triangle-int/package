<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import { Drawer } from 'vaul-svelte';
	import { game } from '#lib/game.svelte.ts';
	import Icon from './Icon.svelte';

	// Trial of vaul-svelte in place of Sheet.svelte's own drag code (same props as a `more` Sheet).
	// The drawer is a full-height glass panel; vaul slides it so only the top part shows. Two snap
	// points: compact (header + children) and open (plus `more`). Everything is always rendered,
	// so nothing pops in; the snap points are pixel heights we measure from the two parts.
	let {
		title,
		children,
		closable = true,
		more,
		height = $bindable(0)
	}: { title: string; children: Snippet; closable?: boolean; more?: Snippet; height?: number } = $props();

	// Open from the start: until the parts are measured the only snap point is 0px (hidden below the
	// edge), so the first real snap point slides it up, which is the opening animation.
	let open = $state(true);
	let level = $state(0);
	let compactH = $state(0);
	let moreH = $state(0);
	let safe = $state(0);
	let winH = $state(typeof window === 'undefined' ? 800 : window.innerHeight);

	// The gap under the sheet (6px, plus the home bar) is part of what shows.
	const gap = $derived(6 + safe);
	const points = $derived.by(() => {
		if (!compactH) return ['0px'];
		const lo = `${Math.round(compactH + gap)}px`;
		if (!more || moreH < 1) return [lo];
		const hi = Math.round(Math.min(compactH + moreH, winH * 0.74) + gap);
		return [lo, `${hi}px`];
	});
	$effect(() => {
		height = compactH ? parseInt(points[Math.min(level, points.length - 1)]) : 0;
	});

	onMount(() => {
		const probe = document.createElement('div');
		probe.style.cssText = 'position:fixed;visibility:hidden;padding-bottom:env(safe-area-inset-bottom)';
		document.body.append(probe);
		safe = parseFloat(getComputedStyle(probe).paddingBottom) || 0;
		probe.remove();
		const resize = () => (winH = window.innerHeight);
		window.addEventListener('resize', resize);
		return () => window.removeEventListener('resize', resize);
	});

	// Closing: vaul slides it down, then the panel goes away (game.close unmounts us).
	let closing = false;
	function close() {
		if (closing) return;
		closing = true;
		open = false;
		setTimeout(() => game.close(), 450);
	}

	// vaul only closes from the lowest snap point on a fast flick; like our own Sheet, a slow pull
	// well below the compact size closes it too.
	let startY: number | null = null;
	function down(e: PointerEvent) {
		startY = e.target instanceof Element && e.target.closest('[data-vaul-no-drag]') ? null : e.pageY;
	}
	function up(e: PointerEvent) {
		if (startY === null) return;
		const pulled = e.pageY - startY;
		startY = null;
		if (closable && level === 0 && pulled > 60) setTimeout(close);
	}
</script>

<Drawer.Root
	bind:open
	snapPoints={points}
	bind:activeSnapPoint={
		() => points?.[Math.min(level, points.length - 1)] ?? null,
		(v) => {
			const i = points?.indexOf(v as string) ?? -1;
			if (i >= 0) level = i;
		}
	}
	modal={false}
	dismissible={closable}
	noBodyStyles
	fadeFromIndex={2}
	onOpenChange={(o) => !o && close()}
>
	<Drawer.Content
		class="vsheet glass"
		trapFocus={false}
		escapeKeydownBehavior={closable ? 'close' : 'ignore'}
		aria-describedby={undefined}
		onpointerdown={down}
		onpointerup={up}
	>
		<div class="compact" bind:offsetHeight={compactH}>
			<Drawer.Handle class="vhandle" />
			<header>
				<Drawer.Title class="vtitle">{title}</Drawer.Title>
				{#if closable}
					<button class="icon secondary" data-vaul-no-drag onclick={close} aria-label="Close"><Icon name="close" size={16} /></button>
				{/if}
			</header>
			<div class="body">
				{@render children()}
			</div>
		</div>
		{#if more}
			<div class="body more" bind:offsetHeight={moreH} inert={level === 0}>
				{@render more()}
			</div>
		{/if}
	</Drawer.Content>
</Drawer.Root>

<style>
	:global(.vsheet) {
		position: fixed;
		left: 6px;
		right: 6px;
		bottom: 0;
		max-width: 520px;
		margin: 0 auto;
		height: 100dvh;
		display: flex;
		flex-direction: column;
		border-radius: var(--r-lg) var(--r-lg) 0 0;
		border-bottom: 0;
		z-index: 10;
		outline: none;
		user-select: none !important;
		-webkit-user-select: none !important;
	}
	/* vaul's ::after copies the background below the drawer for overdrag; the glass covers it. */
	:global(.vsheet::after) {
		display: none;
	}
	.compact {
		flex-shrink: 0;
	}
	:global(.vhandle) {
		margin: 7px auto 5px !important;
		width: 36px !important;
		height: 4px !important;
		background: var(--c-line-strong, rgba(255, 255, 255, 0.25)) !important;
		opacity: 1 !important;
	}
	header {
		display: flex;
		align-items: center;
		gap: var(--s-3);
		padding: 0 var(--s-4) 0 var(--s-5);
	}
	:global(.vtitle) {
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
		padding: var(--s-2) var(--s-5) var(--s-4);
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
	}
	.body > :global(*) {
		flex-shrink: 0;
	}
	/* Nothing in `more` (someone else's building): no second snap point. */
	.body.more:empty {
		display: none;
	}
	.body.more {
		flex-shrink: 0;
		max-height: 60dvh;
		overflow-y: auto;
		padding-top: 0;
	}
</style>
