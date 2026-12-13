<script lang="ts">
	import { del, get } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import type { Building, Stack } from '#lib/types.ts';
	import Sheet from '../Sheet.svelte';
	import DefenseBlock from '../pvp/DefenseBlock.svelte';
	import ItemRow from '../ItemRow.svelte';
	import Demolish from './Demolish.svelte';

	let { id }: { id: number } = $props();
	let s = $state<(Building & { inventory: Stack[] }) | null>(null);
	let notMine = $state(false);
	// The map already knows whose it is, so another player's storage shows its owner right away.
	const known = $derived(game.buildings.find((x) => x.id === id));
	const theirs = $derived(notMine || (!!known?.owner && known.owner.id !== game.me?.id));

	$effect(() => {
		game.version;
		get<typeof s>(`/api/storage/${id}`).then(
			(d) => (s = d),
			() => (notMine = true)
		);
	});
</script>

<Sheet title={s ? `Storage ${s.level + 1}` : 'Storage'}>
	{#if theirs}
		{#if known?.owner}
			<p class="muted">Owned by {known.owner.avatar} {known.owner.nickname}.</p>
		{:else}
			<p class="muted">Another player's storage.</p>
		{/if}
	{:else if !s}
		{#each { length: 3 } as _, i (i)}<div class="sk"><ItemRow name="wheel" count={0} /></div>{/each}
		<div class="row">
			<button class="secondary sk" disabled>Send from here</button>
			<button class="secondary sk" disabled>Bring here</button>
		</div>
		<button class="danger sk" disabled>Demolish</button>
	{:else}
		{#if s.inventory.length === 0}
			<p class="muted">Empty. Send goods here from a cave, an upgrader or a market.</p>
		{/if}
		{#each s.inventory as i (i.name)}
			<ItemRow name={i.name} count={i.count} />
		{/each}
		<div class="row">
			<button class="secondary" onclick={() => game.open({ kind: 'send', fromId: id })}>🚚 Send from here</button>
			<button class="secondary" onclick={() => game.open({ kind: 'send', toId: id })}>📥 Bring here</button>
		</div>
		<Demolish onConfirm={() => game.act(del(`/api/buildings/${id}`), 'Demolished').then((r) => r && game.close())} />
	{/if}
	<DefenseBlock {id} />
</Sheet>
