<script lang="ts" module>
	// When one sheet replaces another (hub tabs, Back, a tap on another building) the new one
	// shows in place instead of sliding up again.
	let lastGone = 0;
	let live = 0;
	// How much of the last sheet showed: a replacing sheet starts there until it's measured.
	let lastPx = '0px';
</script>

<script lang="ts">
	import { onDestroy, onMount, tick, type Snippet } from 'svelte';
	import { Drawer } from 'vaul-svelte';
	import { game, type Panel } from '#lib/game.svelte.ts';
	import Icon from './Icon.svelte';
	import BuildingIcon from './BuildingIcon.svelte';
	import { viewport } from '#lib/viewport.svelte.ts';
	import { hubs, hubTabsFor, type HubTab } from '#lib/hubs.ts';
	import { tutorial } from '#lib/tutorial.svelte.ts';
	import { slidingTabs } from '#lib/tabs.ts';

	// A bottom sheet on vaul-svelte. The drawer is a full-height glass panel; vaul slides it so only
	// its top part shows, and the snap points are pixel heights measured from the content:
	// - plain sheet: one snap point, its content height (capped; the body scrolls past that).
	// - hub and tabbed sheets: a consistent height with the navigation outside the scroll area.
	// - `more`: a compact sheet with two: compact (header + children) and open (plus `more`).
	//   All of it is always rendered, parked below, so nothing pops in.
	// `bare`: no title bar; a round close button floats above the sheet instead (the taxi screen).
	let {
		title,
		children,
		tabs,
		tab,
		closable = true,
		bare = false,
		more,
		height = $bindable(0)
	}: {
		title: string;
		children: Snippet;
		tabs?: Snippet;
		tab?: string;
		closable?: boolean;
		bare?: boolean;
		more?: Snippet;
		height?: number;
	} = $props();

	// Open from the start: until the content is measured the only snap point is 0px (hidden below
	// the edge), so the first real snap point slides it up, which is the opening animation.
	let open = $state(true);
	let level = $state(0);
	let panelH = $state(0);
	let moreH = $state(0);
	let safe = $state(0);
	let winH = $state(typeof window === 'undefined' ? 800 : window.innerHeight);
	const replacing = live > 0 || (typeof performance !== 'undefined' && performance.now() - lastGone < 150);
	let instant = $state(replacing);
	const startPx = replacing ? lastPx : '0px';
	live++;

	// With the keyboard open, sit on top of it: lift the drawer to the visible area's bottom edge.
	viewport.start();
	const kb = $derived(viewport.keyboard);
	const lift = $derived(kb ? Math.max(0, winH - (viewport.top + viewport.height)) : 0);
	// The gap under the sheet (6px, plus the home bar) is part of what shows.
	const gap = $derived(6 + (kb ? 0 : safe));
	const cap = $derived(Math.round((kb ? viewport.height - 12 : winH * 0.74) - gap));
	const points = $derived.by(() => {
		if (!panelH) return [startPx];
		const lo = `${Math.round(panelH + gap)}px`;
		if (!more || moreH < 1) return [lo];
		return [lo, `${Math.round(Math.min(panelH + moreH, cap) + gap)}px`];
	});
	const active = $derived(points[Math.min(level, points.length - 1)]);
	$effect(() => {
		height = panelH ? parseInt(active) - gap : 0;
		if (panelH && open) lastPx = active;
	});

	onMount(() => {
		const probe = document.createElement('div');
		probe.style.cssText = 'position:fixed;visibility:hidden;padding-bottom:env(safe-area-inset-bottom)';
		document.body.append(probe);
		safe = parseFloat(getComputedStyle(probe).paddingBottom) || 0;
		probe.remove();
		const resize = () => (winH = window.innerHeight);
		window.addEventListener('resize', resize);
		const t = replacing ? setTimeout(() => (instant = false), 600) : undefined;
		return () => {
			clearTimeout(t);
			window.removeEventListener('resize', resize);
		};
	});
	onDestroy(() => {
		live--;
		lastGone = performance.now();
	});

	// Closing: vaul slides it down, then the panel goes away (game.close unmounts us).
	let closing = false;
	function close() {
		if (closing || !closable) return;
		closing = true;
		open = false;
		const p = game.panel;
		setTimeout(() => game.panel === p && game.close(), 450);
	}

	// vaul only closes from the lowest snap point on a fast flick; a slow pull well below it
	// closes too.
	let startY: number | null = null;
	function down(e: PointerEvent) {
		startY = e.target instanceof Element && e.target.closest('[data-vaul-no-drag], button, input, textarea, select, a') ? null : e.pageY;
	}
	function up(e: PointerEvent) {
		if (startY === null) return;
		const pulled = e.pageY - startY;
		startY = null;
		if (level === 0 && pulled > 60) setTimeout(close);
	}

	// A hub's sheets (Cargo, Market, Social) swap the title for the hub's tabs.
	const hub = $derived(hubTabsFor(game.panel, game.history.length > 0));
	const tabBadge = (t: HubTab) => (t.kind === 'orders' ? game.contracts.length : t.kind === 'letters' ? game.unread : t.kind === 'support' ? game.supportUnread : 0);
	async function pickTab(t: HubTab, event: MouseEvent) {
		if (t.kind === game.panel?.kind) return;
		if (t.kind === 'talk') {
			game.close();
			game.chatOpen = true;
			return;
		}
		game.replace({ kind: t.kind } as Panel);
		// Replacing a hub rebuilds its buttons. Keep keyboard focus on the selected tab.
		if (event.detail === 0) {
			await tick();
			document.querySelector<HTMLButtonElement>('.vsheet .hub button[aria-current]')?.focus({ preventScroll: true });
		}
	}
</script>

<Drawer.Root
	bind:open
	snapPoints={points}
	bind:activeSnapPoint={
		() => active,
		(v) => {
			const i = points.indexOf(v as string);
			if (i >= 0) level = i;
		}
	}
	modal={false}
	dismissible={closable}
	noBodyStyles
	repositionInputs={false}
	fadeFromIndex={points.length}
	onOpenChange={(o) => !o && close()}
>
	<Drawer.Content
		class="vsheet glass{instant ? ' instant' : ''}"
		style={lift ? `bottom:${lift}px` : undefined}
		trapFocus={false}
		escapeKeydownBehavior={closable ? 'close' : 'ignore'}
		aria-describedby={undefined}
		onpointerdown={down}
		onpointerup={up}
	>
		{#if bare && closable}
			<button class="icon float secondary" data-vaul-no-drag onclick={close} aria-label="Close">
				<Icon name="close" size={16} />
			</button>
		{/if}
		<div
			class="sheet"
			class:fill={!more}
			class:tabbed={!!hub || tab !== undefined}
			class:bare
			style:max-height={more ? null : `${cap}px`}
			bind:offsetHeight={panelH}
		>
			{#if !bare}
				<Drawer.Handle class="vhandle" />
				<header>
					{#if closable && game.history.length && !more}
						<button class="icon secondary" aria-label="Back" onclick={() => game.back()}><Icon name="back" size={18} /></button>
					{/if}
					{#if hub && !more}
						<nav class="hub" aria-label={title} use:slidingTabs={`hub-${hub}`}>
							{#each hubs[hub] as t (t.kind)}
								<button
									class:on={t.kind === game.panel?.kind}
									class:hint={tutorial.hint === t.kind && t.kind !== game.panel?.kind}
									data-tut={tutorial.hint === t.kind && t.kind !== game.panel?.kind ? 'hint' : undefined}
									aria-current={t.kind === game.panel?.kind ? 'page' : undefined}
									onclick={(event) => pickTab(t, event)}
								>
									{t.label}
									{#if tabBadge(t)}<i>{tabBadge(t)}</i>{/if}
								</button>
							{/each}
						</nav>
						<Drawer.Title class="vtitle hidden">{title}</Drawer.Title>
					{:else}
						{#if game.panel?.kind === 'building'}
							<BuildingIcon kind={game.panel.type} size={38} />
						{/if}
						<Drawer.Title class="vtitle">{title}</Drawer.Title>
					{/if}
					{#if closable}
						<button class="icon secondary" onclick={close} aria-label="Close"><Icon name="close" size={16} /></button>
					{/if}
				</header>
			{:else}
				<Drawer.Title class="vtitle hidden">{title}</Drawer.Title>
			{/if}
			{#if tabs && tab !== undefined}
				<nav class="tabs" aria-label={title} use:slidingTabs>
					{@render tabs()}
				</nav>
			{/if}
			<!-- Give each tab a fresh scroll position without moving the tab buttons. -->
			{#key tab}
				<div class="body" class:compact={!!more} class:bare>
					{@render children()}
				</div>
			{/key}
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
	/* A sheet replacing another shows in place, no slide. */
	:global(.vsheet.instant) {
		transition: none !important;
	}
	/* vaul's ::after copies the background below the drawer for overdrag; the glass covers it. */
	:global(.vsheet::after) {
		display: none;
	}
	/* Inputs keep normal text selection. */
	:global(.vsheet input, .vsheet textarea) {
		user-select: text;
		-webkit-user-select: text;
	}
	.sheet {
		flex-shrink: 0;
		display: flex;
		flex-direction: column;
		min-height: 0;
	}
	/* The viewport cap still applies on short screens and above the keyboard. */
	.sheet.tabbed {
		height: 580px;
	}
	.sheet.tabbed.bare {
		/* Travel leaves room for picking a destination on the map. */
		height: 380px;
	}
	.sheet > .tabs {
		flex: none;
		margin: var(--s-3) var(--s-5) var(--s-1);
	}
	.sheet.bare > .tabs {
		margin-top: var(--s-5);
	}
	:global(.vhandle) {
		flex-shrink: 0;
		margin: 9px auto 8px !important;
		width: 42px !important;
		height: 4px !important;
		background: var(--c-line-strong, rgba(255, 255, 255, 0.25)) !important;
		opacity: 1 !important;
	}
	header {
		flex-shrink: 0;
		display: flex;
		align-items: center;
		gap: var(--s-3);
		padding: 0 var(--s-4) var(--s-1) var(--s-5);
	}
	:global(.vtitle) {
		flex: 1;
		margin: 0;
		font-size: 21px;
		font-weight: 950;
		color: var(--c-text);
		overflow-wrap: anywhere;
	}
	:global(.vtitle.hidden) {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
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
		box-shadow: var(--well-shadow);
	}
	.hub button {
		position: relative;
		flex: 1;
		min-width: 0;
		min-height: 36px;
		padding: 0 var(--s-2);
		border-radius: var(--r-pill);
		background: none;
		box-shadow: none;
		color: var(--c-text-2);
		font-size: 13px;
		font-weight: 850;
		white-space: nowrap;
		transition: color 0.2s ease;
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
	@media (max-width: 355px) {
		.hub button { padding: 0 2px; font-size: 12px; }
	}
	.icon {
		width: 38px;
		min-height: 38px;
		height: 38px;
		padding: 0;
		display: grid;
		place-items: center;
	}
	.body {
		overflow-y: auto;
		touch-action: pan-y;
		padding: var(--s-3) var(--s-5) var(--s-5);
		display: flex;
		flex-direction: column;
		gap: var(--s-4);
	}
	.fill > .body {
		flex: 1;
		min-height: 0;
	}
	/* Rows keep their content height: when a sheet's content outgrows it, the body scrolls
	   instead of squashing every row until its lines overlap. */
	.body > :global(*) {
		flex-shrink: 0;
	}
	.body.bare {
		padding-top: var(--s-4);
		gap: var(--s-3);
	}
	.body.compact {
		padding: var(--s-2) var(--s-5) var(--s-4);
		gap: var(--s-3);
		overflow: visible;
	}
	.body.more {
		flex-shrink: 0;
		max-height: 60dvh;
		padding-top: 0;
		gap: var(--s-3);
	}
	/* Nothing in `more` (someone else's building): no second snap point. */
	.body.more:empty {
		display: none;
	}
	.float {
		position: absolute;
		left: 4px;
		top: -54px;
		width: 44px;
		height: 44px;
		border-radius: 50%;
	}
</style>
