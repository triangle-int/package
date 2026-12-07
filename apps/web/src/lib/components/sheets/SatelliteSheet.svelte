<script lang="ts">
	import { config } from '@package/game';
	import { sfx } from '#lib/sfx.ts';
	import { del, post } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { num } from '#lib/format.ts';
	import type { Building, SatelliteNode } from '#lib/types.ts';
	import Sheet from '../Sheet.svelte';
	import Demolish from './Demolish.svelte';

	let { id }: { id: number } = $props();
	// Keep the last one we saw: a map reload while the sweep moves the camera can briefly
	// leave it out of the list, and the sheet shouldn't drop back to Loading.
	let seen: Building | undefined;
	const b = $derived((seen = game.buildings.find((x) => x.id === id) ?? (seen?.id === id ? seen : undefined)));
	const mine = $derived(b?.owner?.id === game.me?.id);
	let busy = $state(false);

	async function collect() {
		busy = true;
		const r = await game.act(post<{ money: number; businesses: number; tree: SatelliteNode }>(`/api/satellite/${id}/collect`), undefined, 'radar');
		busy = false;
		if (r?.tree) game.satelliteSweep = { tree: r.tree, at: Date.now() };
		if (r) game.toast(`+$${num(r.money)} from ${r.businesses} businesses`, 'good');
	}
</script>

<Sheet title={b ? `Satellite ${'I'.repeat(b.level)}` : 'Satellite'}>
	{#if !b}
		<p class="muted"><span class="sk t">Collects every one of your businesses within 3 rings.</span></p>
		<button class="sk" disabled>Collect all</button>
		<button class="danger sk" disabled>Demolish</button>
	{:else if !mine}
		<p class="muted">Owned by {b.owner?.avatar} {b.owner?.nickname}.</p>
	{:else}
		<p class="muted">
			{b.level === 1
				? `Collects every one of your businesses within ${config.satelliteRadius[0]} rings.`
				: `Triggers your level ${b.level - 1} satellites within ${config.satelliteRadius[b.level - 1]} rings.`}
		</p>
		<button disabled={busy} onclick={collect}>Collect all</button>
		<Demolish onConfirm={() => game.act(del(`/api/buildings/${id}`), 'Demolished').then((r) => r && game.close())} />
	{/if}
</Sheet>
