<script lang="ts">
	import { get } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import type { Building, Stack } from '#lib/types.ts';
	import Sheet from '../Sheet.svelte';
	import ItemRow from '../ItemRow.svelte';

	let { id }: { id: number } = $props();
	let m = $state<(Building & { resources: string[]; inventory: Stack[] }) | null>(null);

	$effect(() => {
		game.version;
		get<typeof m>(`/api/market/${id}`).then((d) => (m = d), (e) => game.fail(e));
	});
</script>

<Sheet title="Market">
	{#if !m}
		<p class="muted">Loading...</p>
	{:else}
		<p class="muted">
			Trades {m.resources.length} resources. Goods you ship here are listed for other players to buy.
			Goods you buy from players wait here until you send them to a storage.
		</p>
		<div class="chips">
			{#each m.resources as r (r)}<ItemRow name={r} />{/each}
		</div>
		<h3>Yours at the markets</h3>
		{#if m.inventory.length === 0}<p class="muted">Nothing yet.</p>{/if}
		{#each m.inventory as i (i.name)}<ItemRow name={i.name} count={i.count} />{/each}
		<div class="row">
			<button class="secondary" disabled={m.inventory.length === 0} onclick={() => game.open({ kind: 'send', fromId: id })}>
				🚚 Send to storage
			</button>
			<button class="secondary" onclick={() => game.open({ kind: 'send', toId: id })}>📤 Sell here</button>
		</div>
		<button class="secondary" onclick={() => game.open({ kind: 'trades' })}>Open the player market</button>
	{/if}
</Sheet>

<style>
	.chips {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 6px;
	}
	h3 {
		margin: 4px 0 0;
		font-size: 15px;
	}
</style>
