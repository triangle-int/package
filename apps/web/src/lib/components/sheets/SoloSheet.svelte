<script lang="ts">
	import { slidingTabs } from '#lib/tabs.ts';
	import { soloCatalog } from '@package/game';
	import { sfx } from '#lib/sfx.ts';
	import { get, post } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { emoji, itemLabel, num } from '#lib/format.ts';
	import Sheet from '../Sheet.svelte';

	type Line = ReturnType<typeof soloCatalog>[number] & { bazaar?: number };

	// Prices are fixed and known on the client; the server adds Bazaar going rates.
	let catalog = $state<Line[]>(soloCatalog());
	$effect(() => {
		const ctl = new AbortController();
		get<Line[]>('/api/solo', ctl.signal).then(
			(c) => (catalog = c),
			() => {}
		);
		return () => ctl.abort();
	});

	const GROUPS = [
		{ id: 1, label: 'Vehicles' },
		{ id: 2, label: 'Music' },
		{ id: 3, label: 'Electronics' },
		{ id: 4, label: 'Boats' },
		{ id: 5, label: 'Food' }
	];

	// The city buys only at hubs (markets): what you can sell here is what already sits in one.
	// Each sale comes out of your biggest stack of that good.
	const stacks = $derived.by(() => {
		const m = new Map<string, { marketId: number; count: number }>();
		for (const g of game.me?.inventory.market ?? []) {
			const cur = m.get(g.name);
			if (!cur || g.count > cur.count) m.set(g.name, { marketId: g.marketId, count: g.count });
		}
		return m;
	});
	const have = (name: string) => stacks.get(name)?.count ?? 0;
	const money = $derived(game.me?.money ?? 0);

	// Open on the first category where you own something, with that item's row open on Sell.
	const firstOwned = (g?: number) => catalog.find((c) => (g == null || c.group === g) && have(c.name) > 0);
	const start = firstOwned();
	let group = $state(start?.group ?? 1);
	let picked = $state<string | null>(start?.name ?? null);
	let mode = $state<'sell' | 'buy'>(start ? 'sell' : 'buy');
	let amount = $state(start ? have(start.name) : 1);
	let busy = $state(false);

	const items = $derived(catalog.filter((c) => c.group === group).sort((a, b) => a.level - b.level));
	const sel = $derived(items.find((c) => c.name === picked) ?? null);

	const most = $derived(sel ? (mode === 'sell' ? have(sel.name) : Math.floor(money / sel.buyPrice)) : 0);
	const unit = $derived(sel ? (mode === 'sell' ? sel.sellPrice : sel.buyPrice) : 0);
	const n = $derived(Math.max(1, Math.round(amount || 1)));
	const total = $derived(unit * n);
	const presets = $derived([1, 10, 100].filter((v) => v < most));
	const short = $derived(sel ? (mode === 'sell' ? have(sel.name) < n : money < total) : true);

	function open(name: string | null) {
		picked = name;
		const h = name ? have(name) : 0;
		mode = h > 0 ? 'sell' : 'buy';
		amount = h > 0 ? h : 1;
	}
	function pick(name: string) {
		sfx.play('tab');
		open(name === picked ? null : name);
	}
	function pickGroup(g: number) {
		if (g === group) return;
		group = g;
		open(firstOwned(g)?.name ?? null);
		sfx.play('tab');
	}
	function setMode(m: 'sell' | 'buy') {
		if (m === mode) return;
		mode = m;
		amount = m === 'sell' ? Math.max(1, sel ? have(sel.name) : 1) : 1;
	}

	async function go() {
		if (!sel) return;
		busy = true;
		const ok = await game.act(
			post(`/api/solo/${mode}`, { resource: sel.name, count: n, marketId: stacks.get(sel.name)?.marketId }),
			mode === 'sell' ? `Sold ${num(n)} ${itemLabel(sel.name)} for $${num(total)}` : `Bought ${num(n)} ${itemLabel(sel.name)}`,
			'cash'
		);
		busy = false;
		if (ok && mode === 'sell') amount = 1;
	}

	// Point at the Bazaar when it's the better deal: players pay more than the state, or sell for less.
	const better = $derived.by(() => {
		const b = sel?.bazaar ?? 0;
		if (!sel || !b) return null;
		if (mode === 'sell' && b > sel.sellPrice) return { text: `Players pay about $${num(b)} on the Bazaar.`, action: 'Sell there' };
		if (mode === 'buy' && b < sel.buyPrice) return { text: `Players sell it for about $${num(b)} on the Bazaar.`, action: 'Buy there' };
		return null;
	});
	function toBazaar() {
		if (!sel) return;
		if (mode === 'sell') game.open({ kind: 'bazaar', tab: 'mine' });
		else game.open({ kind: 'item', name: sel.name });
	}
</script>

<Sheet title="🏛️ State market">
	<p class="muted sub">Fixed prices. The city buys at hubs: send goods to a market by truck and they sell when it arrives.</p>
	<div class="chips scroll">
		{#each GROUPS as g (g.id)}
			<button class="chip" class:on={group === g.id} onclick={() => pickGroup(g.id)}>
				<span class="ce">{emoji(catalog.find((c) => c.group === g.id && c.level === 1)?.name)}</span>{g.label}
			</button>
		{/each}
	</div>

	<div class="cols" aria-hidden="true"><span>Item</span><span>State pays</span><span>State sells</span></div>
	<div class="list">
		{#each items as c (c.name)}
			<div class="item" class:open={c === sel}>
				<button class="line" onclick={() => pick(c.name)} aria-expanded={c === sel}>
					<span class="e">{emoji(c.name)}</span>
					<span class="grow">
						<b>{itemLabel(c.name)}</b>
						<small class:none={have(c.name) === 0}>{num(have(c.name))} at a hub</small>
					</span>
					<span class="p good">${num(c.sellPrice)}</span>
					<span class="p">${num(c.buyPrice)}</span>
				</button>
				{#if c === sel}
					<div class="trade">
						<div class="tabs" use:slidingTabs>
							<button class:on={mode === 'sell'} onclick={() => setMode('sell')}>Sell</button>
							<button class:on={mode === 'buy'} onclick={() => setMode('buy')}>Buy</button>
						</div>
						<div class="amounts">
							{#each presets as v (v)}
								<button class="chip" class:on={n === v} onclick={() => (amount = v)}>{v}</button>
							{/each}
							<button class="chip" class:on={n === most && most > 0} disabled={most < 1} onclick={() => (amount = most)}>All {num(most)}</button>
							<input type="number" inputmode="numeric" min="1" bind:value={amount} aria-label="Amount" />
						</div>
						<button class="go" disabled={busy || short} onclick={go}>
							{#if mode === 'sell'}
								{have(c.name) === 0 ? `No ${itemLabel(c.name)} at a hub` : short ? `Only ${num(have(c.name))} at a hub` : `Sell ${num(n)} for $${num(total)}`}
							{:else}
								{short ? `Need $${num(total)}` : `Buy ${num(n)} for $${num(total)}`}
							{/if}
						</button>
						{#if better}
							<p class="tip">{better.text} <button class="link" onclick={toBazaar}>{better.action}</button></p>
						{:else if mode === 'sell' && have(c.name) === 0}
							<p class="tip">Goods in your storages sell when a truck brings them to a hub. <button class="link" onclick={() => game.open({ kind: 'send' })}>Send a truck</button></p>
						{:else if mode === 'buy'}
							<p class="tip">Bought goods go to your first storage.</p>
						{/if}
					</div>
				{/if}
			</div>
		{/each}
	</div>
</Sheet>

<style>
	.sub {
		margin: 0;
	}
	.scroll {
		flex: none;
		flex-wrap: nowrap;
		overflow-x: auto;
		scrollbar-width: none;
		margin: 0 calc(-1 * var(--s-5));
		padding: 0 var(--s-5);
	}
	.scroll::-webkit-scrollbar {
		display: none;
	}
	.chip {
		flex: none;
		display: flex;
		align-items: center;
		gap: var(--s-1);
	}
	.ce {
		font-size: 16px;
	}
	.cols {
		display: flex;
		gap: var(--s-3);
		padding: 0 var(--s-4);
		margin-bottom: calc(-1 * var(--s-2));
		font-size: 11px;
		color: var(--c-text-2);
	}
	.cols span:first-child {
		flex: 1;
	}
	.cols span:not(:first-child) {
		width: 68px;
		text-align: right;
	}
	.list {
		display: flex;
		flex-direction: column;
		gap: var(--s-2);
	}
	.item {
		border-radius: var(--r-md);
		background: var(--tile);
		box-shadow: var(--tile-shadow);
	}
	.item.open {
		box-shadow:
			inset 0 0 0 1.5px var(--c-amber),
			var(--tile-shadow);
	}
	.line {
		width: 100%;
		min-height: 0;
		padding: var(--s-3) var(--s-4);
		display: flex;
		align-items: center;
		gap: var(--s-3);
		background: none;
		box-shadow: none;
		border-radius: var(--r-md);
		color: var(--c-text);
		text-align: left;
	}
	.e {
		font-size: 24px;
		line-height: 1;
	}
	.grow {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}
	.grow b {
		font-size: 14px;
		font-weight: 600;
		text-transform: capitalize;
	}
	.grow small {
		font-size: 11px;
		font-weight: 400;
		color: var(--c-text-2);
	}
	.grow small.none {
		color: var(--c-text-3);
	}
	.p {
		width: 68px;
		text-align: right;
		font-size: 15px;
		font-weight: 800;
		font-variant-numeric: tabular-nums;
	}
	.good {
		color: var(--c-good);
	}
	.trade {
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
		padding: 0 var(--s-4) var(--s-4);
	}
	.amounts {
		display: flex;
		gap: var(--s-2);
		align-items: center;
	}
	.amounts input {
		flex: 1;
		width: 0;
		min-height: 36px;
		padding: 0 var(--s-2);
		text-align: center;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
	}
	.go {
		width: 100%;
	}
	.tip {
		margin: 0;
		font-size: 12px;
		color: var(--c-text-2);
	}
	.tip .link {
		display: inline;
		min-height: 0;
		color: var(--c-amber);
		font-size: 12px;
		font-weight: 600;
		padding: 0;
	}
</style>
