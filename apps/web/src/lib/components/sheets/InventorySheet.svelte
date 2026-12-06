<script lang="ts">
	import { game } from '#lib/game.svelte.ts';
	import Sheet from '../Sheet.svelte';
	import ItemRow from '../ItemRow.svelte';

	const inv = $derived(game.me?.inventory);
</script>

<Sheet title="Inventory">
	{#if !inv || inv.storages.length === 0}
		<p class="muted">Build a storage to keep goods. Tap inside the yellow circle on the map to build.</p>
	{/if}
	{#each inv?.storages ?? [] as s (s.id)}
		<div class="card">
			<div class="row">
				<b>Storage {s.slot + 1}</b>
				<button class="link" onclick={() => game.open({ kind: 'building', id: s.id, type: 'storage' })}>Open</button>
			</div>
			{#if s.items.length === 0}<p class="muted">Empty</p>{/if}
			{#each s.items as i (i.name)}<ItemRow name={i.name} count={i.count} />{/each}
		</div>
	{/each}
	{#if inv?.market.length}
		<div class="card">
			<b>At the markets</b>
			<p class="muted">Bought from players. Send them to a storage from any market.</p>
			{#each inv.market as i (i.name)}<ItemRow name={i.name} count={i.count} />{/each}
		</div>
	{/if}
</Sheet>
