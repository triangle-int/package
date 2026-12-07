<script lang="ts">
	import { get } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { emoji, itemLabel, num } from '#lib/format.ts';
	import type { Market } from '#lib/types.ts';
	import Sheet from '../Sheet.svelte';

	type MarketView = Market & { mine: { id: number; name: string; count: number; price: number }[]; listings: number };
	let { id }: { id: number } = $props();
	let m = $state<MarketView | null>(null);
	// Your goods here are already known from your inventory: the skeleton gets the same rows.
	const known = $derived((game.me?.inventory.market ?? []).filter((g) => g.marketId === id));

	$effect(() => {
		game.version;
		get<MarketView>(`/api/market/${id}`).then((d) => (m = d), (e) => game.fail(e));
	});
</script>

<Sheet title={m?.name ?? 'Market'}>
	{#if !m}
		<p class="muted">
			<span class="sk t">Moscow. 12 goods on sale here. Ship goods here by truck to sell them. Goods you buy wait here until you send them on.</span>
		</p>
		<button class="sk" disabled>Open Bazaar</button>
		<h3>Your goods here</h3>
		{#if known.length === 0}<p class="muted">Nothing yet.</p>{/if}
		{#each known as g (g.id)}
			<div class="line sk">
				<span class="e">📦</span>
				<span class="grow"><b>Goods x10</b><small>Not on sale</small></span>
				<button class="secondary small">Prices</button>
			</div>
		{/each}
		<div class="row">
			<button class="secondary sk" disabled>Send out</button>
			<button class="secondary sk" disabled>Ship here</button>
		</div>
		{#if known.length > 0}<button class="secondary sk" disabled>Set prices in My shop</button>{/if}
	{:else}
		<p class="muted">
			{m.city ? `${m.city}. ` : ''}{num(m.listings)} goods on sale here. Ship goods here by truck to sell them. Goods you buy wait here until you
			send them on.
		</p>
		<button onclick={() => game.open({ kind: 'bazaar' })}>🛍️ Open Bazaar</button>
		<h3>Your goods here</h3>
		{#if m.mine.length === 0}<p class="muted">Nothing yet.</p>{/if}
		{#each m.mine as g (g.id)}
			<div class="line">
				<span class="e">{emoji(g.name)}</span>
				<span class="grow">
					<b>{itemLabel(g.name)} x{num(g.count)}</b>
					<small class:on={g.price > 0}>{g.price > 0 ? `On sale for $${num(g.price)}` : 'Not on sale'}</small>
				</span>
				<button class="secondary small" onclick={() => game.open({ kind: 'item', name: g.name, to: id })}>Prices</button>
			</div>
		{/each}
		<div class="row">
			<button class="secondary" disabled={m.mine.length === 0} onclick={() => game.open({ kind: 'send', fromId: id })}>🚚 Send out</button>
			<button class="secondary" onclick={() => game.open({ kind: 'send', toId: id })}>📥 Ship here</button>
		</div>
		{#if m.mine.length > 0}
			<button class="secondary" onclick={() => game.open({ kind: 'bazaar', tab: 'mine' })}>🏷️ Set prices in My shop</button>
		{/if}
	{/if}
</Sheet>

<style>
	h3 {
		margin: var(--s-2) 0 0;
		font-size: var(--t-md);
	}
	.line {
		display: flex;
		align-items: center;
		gap: var(--s-3);
		background: var(--tile);
		box-shadow: var(--tile-shadow);
		border-radius: var(--r-sm);
		padding: var(--s-3);
	}
	.e {
		font-size: 26px;
	}
	.grow {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}
	small {
		color: var(--c-text-2);
		font-size: var(--t-xs);
	}
	small.on {
		color: var(--c-amber);
		font-weight: 700;
	}
	button.small {
		min-height: 32px;
		padding: 0 var(--s-4);
		font-size: var(--t-sm);
	}
</style>
