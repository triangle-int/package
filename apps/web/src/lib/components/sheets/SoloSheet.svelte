<script lang="ts">
	import { soloCatalog } from '@package/game';
	import { sfx } from '#lib/sfx.ts';
	import { post } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { emoji, itemLabel, num } from '#lib/format.ts';
	import Sheet from '../Sheet.svelte';

	const catalog = soloCatalog();
	let group = $state(1);
	let amounts = $state<Record<string, number>>({});
	const totals = $derived.by(() => {
		const m = new Map<string, number>();
		for (const s of game.me?.inventory.storages ?? []) for (const i of s.items) m.set(i.name, (m.get(i.name) ?? 0) + i.count);
		return m;
	});
	const n = (name: string) => Math.max(1, Math.round(amounts[name] ?? 1));
</script>

<Sheet title="State market">
	<p class="muted">Fixed prices, any time. Bought goods go to your first storage.</p>
	<div class="tabs">
		{#each [1, 2, 3, 4, 5] as g (g)}
			<button class:on={group === g} onclick={() => group !== g && ((group = g), sfx.play('tab'))}>{emoji(catalog.find((c) => c.group === g)?.name)}</button>
		{/each}
	</div>
	{#each catalog.filter((c) => c.group === group) as c (c.name)}
		<div class="line">
			<span class="e">{emoji(c.name)}</span>
			<span class="grow"><b>{itemLabel(c.name)}</b><small>have {num(totals.get(c.name) ?? 0)}</small></span>
			<input type="number" min="1" placeholder="1" bind:value={amounts[c.name]} />
			<button onclick={() => game.act(post('/api/solo/buy', { resource: c.name, count: n(c.name) }), 'Bought', 'cash')}>
				Buy {num(c.buyPrice * n(c.name))}
			</button>
			<button
				class="secondary"
				disabled={(totals.get(c.name) ?? 0) < n(c.name)}
				onclick={() => game.act(post('/api/solo/sell', { resource: c.name, count: n(c.name) }), 'Sold', 'cash')}
			>
				Sell {num(c.sellPrice * n(c.name))}
			</button>
		</div>
	{/each}
</Sheet>

<style>
	.line {
		display: flex;
		align-items: center;
		gap: 6px;
		background: var(--tile);
		box-shadow: var(--tile-shadow);
		padding: 6px 8px;
		border-radius: var(--r-sm);
	}
	.e {
		font-size: 22px;
	}
	.grow {
		flex: 1;
		display: flex;
		flex-direction: column;
		font-size: 13px;
		text-transform: capitalize;
		min-width: 0;
	}
	small {
		opacity: 0.7;
		font-size: 11px;
	}
	input {
		width: 56px;
		flex: 0 0 auto;
		padding: 8px;
	}
	button {
		padding: 8px;
		font-size: 12px;
	}
</style>
