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
		more,
		height = $bindable(0)
	}: { title: string; children: Snippet; closable?: boolean; bare?: boolean; more?: Snippet; height?: number } = $props();

	// `more`: a compact sheet you can drag. Swipe up shows the extra part, swipe down hides it, then closes.
	let open = $state(false);
	let dy = $state(0);
	let dragging = $state(false);
	let startY = 0;
	let pointer = -1;
	function down(e: PointerEvent) {
		if (!more || (e.target as Element).closest('button, input, select, a')) return;
		pointer = e.pointerId;
		startY = e.clientY;
	}
	function move(e: PointerEvent) {
		if (e.pointerId !== pointer) return;
		const d = e.clientY - startY;
		if (!dragging && Math.abs(d) < 6) return;
		if (!dragging) (e.currentTarget as Element).setPointerCapture(e.pointerId);
		dragging = true;
		// Up is a short rubber band; down follows the finger.
		dy = d < 0 ? -Math.min(40, Math.sqrt(-d) * 4) : d;
	}
	function up(e: PointerEvent) {
		if (e.pointerId !== pointer) return;
		pointer = -1;
		const d = e.clientY - startY;
		if (dragging) {
			if (d < -24) open = true;
			else if (d > 60) {
				if (open) open = false;
				else if (closable) game.close();
			}
		}
		dragging = false;
		dy = 0;
	}

	// With the keyboard open, sit on top of it: anchor to the visible area, not the layout viewport.
	viewport.start();
	const kb = $derived(viewport.keyboard);
</script>

<svelte:window onkeydown={(e) => closable && e.key === 'Escape' && game.close()} />

<section
	class="sheet glass"
	bind:offsetHeight={height}
	class:kb
	class:drag={!!more}
	class:dragging
	class:open
	style:transform={dy ? `translateY(${dy}px)` : null}
	style:top={kb ? `${viewport.top + viewport.height - 6}px` : null}
	style:max-height={kb ? `${viewport.height - 12}px` : null}
>
	{#if more}
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div class="grab" onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up}>
			<button class="handle" onclick={() => (open = !open)} aria-label={open ? 'Show less' : 'Show more'}></button>
			<header>
				<h2>{title}</h2>
				{#if closable}
					<button class="icon secondary" onclick={() => game.close()} aria-label="Close"><Icon name="close" size={16} /></button>
				{/if}
			</header>
			<div class="body compact">
				{@render children()}
			</div>
		</div>
		{#if open}
			<div class="body more">
				{@render more()}
			</div>
		{/if}
	{:else if bare}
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
	{#if !more}
		<div class="body" class:bare>
			{@render children()}
		</div>
	{/if}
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
		padding: var(--s-3) var(--s-5) calc(var(--safe-bottom) + var(--s-5));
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
	.sheet.drag {
		transition: transform 0.2s ease-out;
	}
	.sheet.dragging {
		transition: none;
	}
	.grab {
		touch-action: none;
		user-select: none;
		-webkit-user-select: none;
		flex-shrink: 0;
	}
	.handle {
		display: block;
		width: 100%;
		min-height: 0;
		height: 16px;
		padding: 0;
		background: none;
		box-shadow: none;
		border: 0;
		position: relative;
	}
	.handle::after {
		content: '';
		position: absolute;
		left: 50%;
		top: 7px;
		width: 36px;
		height: 4px;
		margin-left: -18px;
		border-radius: 2px;
		background: var(--c-line-strong, rgba(255, 255, 255, 0.25));
	}
	.drag header {
		padding: 0 var(--s-4) 0 var(--s-5);
	}
	.body.compact {
		padding: var(--s-2) var(--s-5) var(--s-4);
		gap: var(--s-3);
		overflow: visible;
	}
	.drag:not(.open) .body.compact {
		padding-bottom: calc(var(--safe-bottom) + var(--s-4));
	}
	.body.more {
		padding-top: 0;
		gap: var(--s-3);
		animation: rise 0.18s ease-out;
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
