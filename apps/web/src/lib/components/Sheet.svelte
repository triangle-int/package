<script lang="ts">
	import { flushSync, type Snippet } from 'svelte';
	import { game, type Panel } from '#lib/game.svelte.ts';
	import Icon from './Icon.svelte';
	import { viewport } from '#lib/viewport.svelte.ts';
	import { hubs, hubTabsFor, type HubTab } from '#lib/hubs.ts';
	import { tutorial } from '#lib/tutorial.svelte.ts';
	import { slidingTabs } from '#lib/tabs.ts';

	// `bare`: no title bar; a round close button floats above the sheet instead (the taxi screen).
	let {
		title,
		children,
		closable = true,
		bare = false,
		more,
		height = $bindable(0)
	}: { title: string; children: Snippet; closable?: boolean; bare?: boolean; more?: Snippet; height?: number } = $props();

	// `more`: a compact sheet you can drag. The `more` part is always there, hanging below the
	// compact part (out of layout, so its height never moves the sheet) and off the screen edge;
	// dragging slides the whole sheet up with the finger, and it snaps open or shut on release.
	// Dragging down from shut closes it. Shut needs no measuring at all: content loading into
	// either part can't make the sheet jump.
	let open = $state(false);
	let drag = $state<number | null>(null);
	let moreH = $state(0);
	let safe = $state(0);
	let moreEl = $state<HTMLElement>();
	let startY = 0;
	let pointer = -1;
	let moved = false;
	// The `more` height, applied before the browser paints (a ResizeObserver runs after layout and
	// before paint, and flushSync puts the new offset on right there), so an open sheet whose
	// content grows doesn't show a frame at the old offset.
	function measure(el: HTMLElement) {
		const ro = new ResizeObserver(() => flushSync(() => (moreH = el.offsetHeight)));
		ro.observe(el);
		return { destroy: () => ro.disconnect() };
	}
	// Only a release or a handle tap animates; content loading in must never move the sheet on its own.
	let snapping = $state(false);
	let snapTimer: ReturnType<typeof setTimeout> | undefined;
	function snap(to: boolean) {
		snapping = true;
		open = to;
		clearTimeout(snapTimer);
		snapTimer = setTimeout(() => (snapping = false), 300);
	}
	// How far the sheet rises to open: all of `more` except the safe area it already sits above.
	const hide = $derived(Math.max(0, moreH - safe));
	const base = $derived(open ? 0 : hide);
	// Above fully open it only stretches a little. `offset` counts from fully open; the sheet sits
	// shut at rest, so it moves by `offset - hide`.
	const offset = $derived(drag === null ? base : drag < 0 ? -Math.sqrt(-drag) * 2 : drag);
	const shift = $derived(offset - hide);
	$effect(() => {
		if (!more) return;
		const probe = document.createElement('div');
		probe.style.cssText = 'position:fixed;visibility:hidden;padding-bottom:env(safe-area-inset-bottom)';
		document.body.append(probe);
		safe = parseFloat(getComputedStyle(probe).paddingBottom) || 0;
		probe.remove();
	});
	function down(e: PointerEvent) {
		if (!more || (e.target as Element).closest('button, input, select, a')) return;
		// Inside a scrolled `more`, the finger scrolls it instead.
		if (open && moreEl?.contains(e.target as Node) && moreEl.scrollTop > 0) return;
		pointer = e.pointerId;
		startY = e.clientY;
		moved = false;
	}
	function move(e: PointerEvent) {
		if (e.pointerId !== pointer) return;
		const d = e.clientY - startY;
		if (!moved && Math.abs(d) < 6) return;
		if (!moved) (e.currentTarget as Element).setPointerCapture(e.pointerId);
		moved = true;
		drag = base + d;
	}
	function up(e: PointerEvent) {
		if (e.pointerId !== pointer) return;
		pointer = -1;
		if (moved && drag !== null) {
			// Snap the way the finger went; pulled well past shut, close.
			const d = drag - base;
			if (drag > hide + 60 && closable) game.close();
			else snap(d < -40 ? true : d > 40 ? false : open);
		}
		moved = false;
		drag = null;
	}

	// A hub's sheets (Cargo, Market, Social) swap the title for the hub's tabs.
	const hub = $derived(hubTabsFor(game.panel, game.history.length > 0));
	const tabBadge = (t: HubTab) => (t.kind === 'orders' ? game.contracts.length : t.kind === 'letters' ? game.unread : t.kind === 'support' ? game.supportUnread : 0);
	function pickTab(t: HubTab) {
		if (t.kind === game.panel?.kind) return;
		if (t.kind === 'talk') {
			game.close();
			game.chatOpen = true;
			return;
		}
		game.replace({ kind: t.kind } as Panel);
	}

	// With the keyboard open, sit on top of it: anchor to the visible area, not the layout viewport.
	viewport.start();
	const kb = $derived(viewport.keyboard);
</script>

<svelte:window onkeydown={(e) => closable && e.key === 'Escape' && game.close()} />

<!-- svelte-ignore a11y_no_static_element_interactions -->
<section
	class="sheet glass"
	bind:offsetHeight={height}
	class:kb
	class:drag={!!more}
	class:snapping
	class:open
	class:moving={drag !== null || snapping}
	style:transform={more && shift ? `translateY(${shift}px)` : null}
	onpointerdown={down}
	onpointermove={move}
	onpointerup={up}
	onpointercancel={up}
	style:top={kb ? `${viewport.top + viewport.height - 6}px` : null}
	style:max-height={kb ? `${viewport.height - 12}px` : null}
>
	{#if more}
		<div class="grab">
			<button class="handle" onclick={() => snap(!open)} aria-label={open ? 'Show less' : 'Show more'}></button>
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
		<div class="body more" bind:this={moreEl} use:measure inert={!open}>
			{@render more()}
		</div>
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
		{#if hub}
			<nav class="hub" aria-label={title} use:slidingTabs={`hub-${hub}`}>
				{#each hubs[hub] as t (t.kind)}
					<button
						class:on={t.kind === game.panel?.kind}
						class:hint={tutorial.hint === t.kind && t.kind !== game.panel?.kind}
						data-tut={tutorial.hint === t.kind && t.kind !== game.panel?.kind ? 'hint' : undefined}
						aria-current={t.kind === game.panel?.kind ? 'page' : undefined}
						onclick={() => pickTab(t)}
					>
						{t.label}
						{#if tabBadge(t)}<i>{tabBadge(t)}</i>{/if}
					</button>
				{/each}
			</nav>
		{:else}
			<h2>{title}</h2>
		{/if}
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
	/* Hub tabs in place of the title: a pill track, the open one raised. */
	.hub {
		flex: 1;
		min-width: 0;
		display: flex;
		gap: 2px;
		padding: 3px;
		border-radius: var(--r-pill);
		background: var(--c-well);
		box-shadow: inset 0 0 0 1px var(--c-line);
	}
	.hub button {
		position: relative;
		flex: 1;
		min-width: 0;
		min-height: 30px;
		height: 30px;
		padding: 0 var(--s-2);
		border-radius: var(--r-pill);
		background: none;
		box-shadow: none;
		color: var(--c-text-2);
		font-size: 13px;
		font-weight: 600;
		white-space: nowrap;
	}
	.hub button.on {
		background: var(--raised);
		box-shadow: var(--raised-shadow);
		color: var(--c-text);
	}
	.hub:global(.slide) button.on {
		background: none;
		box-shadow: none;
	}
	.hub button {
		transition: color 0.2s ease;
	}
	.hub button.hint {
		color: var(--c-amber);
		box-shadow: inset 0 0 0 1px var(--c-amber);
	}
	.hub i {
		position: absolute;
		top: -4px;
		right: 2px;
		min-width: 16px;
		height: 16px;
		border-radius: 8px;
		background: var(--c-amber);
		color: #000;
		font-style: normal;
		font-size: 10px;
		font-weight: 700;
		display: grid;
		place-items: center;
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
	/* Rows keep their content height: when a sheet's content outgrows it, the body scrolls
	   instead of squashing every row until its lines overlap. */
	.body > :global(*) {
		flex-shrink: 0;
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
		/* The compact part alone sets the size; it sits where the parked `more` used to leave it. */
		bottom: calc(6px + var(--safe-bottom));
		animation: fade 0.18s ease-out;
		touch-action: none;
		user-select: none;
		-webkit-user-select: none;
		/* The glass is drawn by ::before, reaching past the screen edge to back `more` too. */
		background: none;
		border-color: transparent;
		box-shadow: none;
		-webkit-backdrop-filter: none;
		backdrop-filter: none;
	}
	.sheet.drag::before {
		content: '';
		position: absolute;
		inset: 0 0 -100vh;
		z-index: -1;
		border-radius: var(--r-lg);
		background: linear-gradient(180deg, var(--c-surface-hi), var(--c-surface-lo) 320px);
		border: 1px solid var(--c-line);
		box-shadow: var(--surface-shadow);
		-webkit-backdrop-filter: var(--blur);
		backdrop-filter: var(--blur);
		pointer-events: none;
	}
	.sheet.snapping {
		transition: transform 0.25s cubic-bezier(0.2, 0.8, 0.2, 1);
	}
	@keyframes fade {
		from {
			opacity: 0;
		}
	}
	.grab {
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
	.body.more {
		position: absolute;
		top: 100%;
		left: 0;
		right: 0;
		max-height: 60dvh;
		padding-top: 0;
		gap: var(--s-3);
	}
	/* Shut and still, its top would peek out under the compact part. */
	.sheet:not(.open):not(.moving) .body.more {
		visibility: hidden;
	}
	.open .body.more {
		touch-action: pan-y;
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
