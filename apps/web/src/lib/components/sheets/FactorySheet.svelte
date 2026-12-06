<script lang="ts">
	import {
		boostedCost,
		factoryDailyFee,
		factoryLimit,
		factoryMaxLevel,
		factoryPerMinute,
		factoryUpgradeResources,
		resourcesOfLevel
	} from '@package/game';
	import { del, get, post } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { emoji, itemLabel, num } from '#lib/format.ts';
	import type { Building, Owner, Stack } from '#lib/types.ts';
	import Sheet from '../Sheet.svelte';
	import ItemRow from '../ItemRow.svelte';
	import Demolish from './Demolish.svelte';

	let { id }: { id: number } = $props();
	let f = $state<(Building & { owner: Owner; inventory: Stack[] }) | null>(null);

	$effect(() => {
		game.version;
		get<typeof f>(`/api/factory/${id}`).then((d) => (f = d), (e) => game.fail(e));
	});

	const mine = $derived(!!f && f.ownerId === game.me?.id);
	const stock = $derived(f?.inventory.find((i) => i.name === f?.resource)?.count ?? 0);
	const totals = $derived.by(() => {
		const m = new Map<string, number>();
		for (const s of game.me?.inventory.storages ?? []) for (const i of s.items) m.set(i.name, (m.get(i.name) ?? 0) + i.count);
		return m;
	});
	const need = $derived(f && f.level < factoryMaxLevel ? factoryUpgradeResources(f.level) : 0);
	const upgrades = $derived(f ? [f.upgrade1, f.upgrade2, f.upgrade3].filter(Boolean) as string[] : []);
	const canUpgrade = $derived(upgrades.every((u) => (totals.get(u) ?? 0) >= need));
</script>

<Sheet title="Factory">
	{#if !f}
		<p class="muted">Loading…</p>
	{:else if !mine}
		<p class="muted">Owned by {f.owner.avatar} {f.owner.nickname}. Level {f.level}, makes {emoji(f.resource)}.</p>
	{:else if !f.resource}
		<p>Pick what this factory makes. You can’t change it later, but upgrades move it up the chain.</p>
		<div class="grid">
			{#each resourcesOfLevel(1) as r (r.name)}
				<button
					class="pick"
					onclick={() => game.act(post(`/api/factory/${id}/resource`, { resource: r.name }), 'Factory started')}
				>
					<span>{r.emoji}</span><small>{itemLabel(r.name)}</small>
				</button>
			{/each}
		</div>
	{:else}
		<div class="stats">
			<span>Level <b>{f.level}</b></span>
			<span>{emoji(f.resource)} {num(factoryPerMinute(f.level, game.boosters))}/min</span>
			<span>Fee ${num(boostedCost(game.boosters, factoryDailyFee(f.level)))}/day</span>
		</div>
		<div class="card">
			<ItemRow name={f.resource} count={stock} />
			<p class="muted">Holds up to {num(factoryLimit(game.boosters))}. Send goods out by truck.</p>
			<div class="row">
				<button class="secondary" onclick={() => game.open({ kind: 'send', fromId: id })}>🚚 Send from here</button>
				<button
					class:secondary={f.enabled}
					onclick={() => game.act(post(`/api/factory/${id}/toggle`, { on: !f!.enabled }), f!.enabled ? 'Stopped' : 'Started')}
				>
					{f.enabled ? 'Stop' : 'Start'}
				</button>
			</div>
			{#if !f.enabled}<p class="muted">Stopped: no production and no fee.</p>{/if}
		</div>
		{#if f.level < factoryMaxLevel}
			<div class="card">
				<span>Upgrade to level {f.level + 1}</span>
				{#each upgrades as u (u)}
					<ItemRow name={u}>
						<span class:err={(totals.get(u) ?? 0) < need}>{num(totals.get(u) ?? 0)} / {num(need)}</span>
					</ItemRow>
				{/each}
				<button disabled={!canUpgrade} onclick={() => game.act(post(`/api/factory/${id}/upgrade`), 'Upgraded')}>
					Upgrade
				</button>
			</div>
		{/if}
		<Demolish onConfirm={() => game.act(del(`/api/buildings/${id}`), 'Demolished').then((r) => r && game.close())} />
	{/if}
</Sheet>

<style>
	.grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(72px, 1fr));
		gap: 8px;
	}
	.pick {
		border-radius: var(--r-md);
		padding: 10px 4px;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 4px;
		background: var(--tile);
		box-shadow: var(--tile-shadow);
		color: var(--c-text);
		font-weight: 400;
	}
	.pick span {
		font-size: 26px;
	}
	.pick small {
		font-size: 11px;
		text-transform: capitalize;
	}
</style>
