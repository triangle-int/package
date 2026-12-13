<script lang="ts">
	import { game } from '#lib/game.svelte.ts';
	import Sheet from '../Sheet.svelte';
	import BuildingIcon from '../BuildingIcon.svelte';
	import ItemRow from '../ItemRow.svelte';

	const inv = $derived(game.me?.inventory);
	// Goods in markets, one card per market.
	const marketGroups = $derived.by(() => {
		const m = new Map<number, { id: number; name: string; items: { name: string; count: number }[] }>();
		for (const g of inv?.market ?? []) {
			if (g.count <= 0) continue;
			const e = m.get(g.marketId) ?? { id: g.marketId, name: g.market ?? 'Market', items: [] };
			e.items.push({ name: g.name, count: g.count });
			m.set(g.marketId, e);
		}
		return [...m.values()];
	});
</script>

<Sheet title="Inventory">
	{#if !inv || inv.storages.length === 0}
		<p class="muted">Build a storage to keep goods. Tap inside the yellow circle on the map to build.</p>
	{/if}
	{#each inv?.storages ?? [] as s (s.id)}
		<div class="card">
			<div class="row">
				<BuildingIcon kind="storage" size={32} />
				<b>Storage {s.slot + 1}</b>
				<button class="link" onclick={() => game.open({ kind: 'building', id: s.id, type: 'storage' })}>Open</button>
			</div>
			{#if s.items.length === 0}<p class="muted">Empty</p>{/if}
			{#each s.items as i (i.name)}<ItemRow name={i.name} count={i.count} />{/each}
		</div>
	{/each}
	{#each marketGroups as g (g.id)}
		<div class="card">
			<div class="row">
				<BuildingIcon kind="market" size={32} />
				<b>{g.name}</b>
				<button class="link" onclick={() => game.open({ kind: 'building', id: g.id, type: 'market' })}>Open</button>
			</div>
			{#each g.items as i (i.name)}<ItemRow name={i.name} count={i.count} />{/each}
		</div>
	{/each}
</Sheet>

<style>
	.row b { flex: 1; overflow-wrap: anywhere; }
	.row .link { flex: none; min-height: 36px; color: var(--c-good); }
</style>
