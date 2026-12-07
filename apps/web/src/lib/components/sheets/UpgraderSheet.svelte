<script lang="ts">
	import {
		recipeInput,
		resources,
		upgraderMaxLevel,
		upgraderMaxTier,
		upgraderPerMinute,
		upgraderUpgradeResources,
		UPGRADE_RATIO
	} from '@package/game';
	import { del, get, post } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { emoji, itemLabel, num } from '#lib/format.ts';
	import type { Building, Owner, Stack } from '#lib/types.ts';
	import Sheet from '../Sheet.svelte';
	import ItemRow from '../ItemRow.svelte';
	import Demolish from './Demolish.svelte';

	// The upgrader replaced the factory: trucks bring it goods, and it turns every 3 of a tier
	// into 1 of the next tier in the same group. The recipe can be changed any time.
	let { id }: { id: number } = $props();
	let u = $state<(Building & { owner: Owner; inventory: Stack[] }) | null>(null);
	let choosing = $state(false);

	$effect(() => {
		game.version;
		get<typeof u>(`/api/upgrader/${id}`).then((d) => (u = d), (e) => game.fail(e));
	});

	const mine = $derived(!!u && u.ownerId === game.me?.id);
	const count = (name: string | null | undefined) => (name ? (u?.inventory.find((i) => i.name === name)?.count ?? 0) : 0);
	const input = $derived(u?.resource ? recipeInput(u.resource) : null);
	const totals = $derived.by(() => {
		const m = new Map<string, number>();
		for (const s of game.me?.inventory.storages ?? []) for (const i of s.items) m.set(i.name, (m.get(i.name) ?? 0) + i.count);
		return m;
	});
	const need = $derived(u && u.level < upgraderMaxLevel ? upgraderUpgradeResources(u.level) : 0);
	const upgrades = $derived(u ? ([u.upgrade1, u.upgrade2, u.upgrade3].filter(Boolean) as string[]) : []);
	const canUpgrade = $derived(upgrades.every((r) => (totals.get(r) ?? 0) >= need));
	// Every output it can make at its level: tier 2 up to its top tier, grouped by tier.
	const outputs = $derived(u ? resources.filter((r) => r.level! >= 2 && r.level! <= upgraderMaxTier(u!.level)) : []);
	// Goods in it that the current recipe doesn't use: ship them on, or switch the recipe.
	const others = $derived(u ? u.inventory.filter((i) => i.count > 0 && i.name !== u!.resource && i.name !== input?.name) : []);

	async function pick(name: string) {
		const r = await game.act(post(`/api/upgrader/${id}/recipe`, { resource: name }), `Now making ${itemLabel(name)}`);
		if (r) choosing = false;
	}
</script>

<Sheet title="Upgrader">
	{#if !u}
		<div class="stats"><span class="sk t">Level 1</span><span class="sk t">Up to tier 2</span><span class="sk t">31/min</span></div>
		<div class="card">
			<div class="recipe">
				<div class="sk"><ItemRow name="wheel" count={0} /></div>
				<div class="sk"><ItemRow name="kick_scooter" count={0} /></div>
			</div>
			<p class="muted"><span class="sk t">Making kick scooter from wheel.</span></p>
			<div class="row">
				<button class="secondary sk" disabled>Bring goods</button>
				<button class="secondary sk" disabled>Send from here</button>
			</div>
			<button class="secondary sk" disabled>Change what it makes</button>
		</div>
		<div class="card">
			<span><span class="sk t">Upgrade to level 2</span></span>
			{#each { length: 3 } as _, i (i)}<div class="sk"><ItemRow name="wheel"><span>0 / 0</span></ItemRow></div>{/each}
			<button class="sk" disabled>Upgrade</button>
		</div>
		<button class="danger sk" disabled>Demolish</button>
	{:else if !mine}
		<p class="muted">
			Owned by {u.owner.avatar} {u.owner.nickname}. Level {u.level}{u.resource ? `, makes ${emoji(u.resource)} ${itemLabel(u.resource)}` : ''}.
		</p>
	{:else}
		<div class="stats">
			<span>Level <b>{u.level}</b></span>
			<span>Up to tier <b>{upgraderMaxTier(u.level)}</b></span>
			<span>{num(upgraderPerMinute(u.level, game.boosters))}/min</span>
		</div>
		{#if !u.resource || choosing}
			<p class="lead">Pick what it makes. It takes {UPGRADE_RATIO} of the tier below for each one.</p>
			<div class="grid">
				{#each outputs as r (r.name)}
					{@const from = recipeInput(r.name)}
					<button class="pick" class:on={r.name === u.resource} aria-pressed={r.name === u.resource} onclick={() => pick(r.name)}>
						<span>{UPGRADE_RATIO} {from?.emoji}</span>
						<span class="arrow" aria-hidden="true"></span>
						<span>{r.emoji}</span>
					</button>
				{/each}
			</div>
			{#if u.resource}<button class="secondary" onclick={() => (choosing = false)}>Keep {itemLabel(u.resource)}</button>{/if}
		{:else}
			<div class="card">
				<div class="recipe">
					<ItemRow name={input?.name ?? ''} count={count(input?.name)} />
					<ItemRow name={u.resource} count={count(u.resource)} />
				</div>
				<p class="muted">
					{#if count(input?.name) < UPGRADE_RATIO}
						Waiting for {itemLabel(input?.name ?? '')}. Send {UPGRADE_RATIO} for each {itemLabel(u.resource)}.
					{:else}
						Making {itemLabel(u.resource)} from {itemLabel(input?.name ?? '')}, {UPGRADE_RATIO} for 1.
					{/if}
				</p>
				<div class="row">
					<button class="secondary" onclick={() => game.open({ kind: 'send', toId: id })}>📥 Bring goods</button>
					<button class="secondary" onclick={() => game.open({ kind: 'send', fromId: id })}>🚚 Send from here</button>
				</div>
				<button class="secondary" onclick={() => (choosing = true)}>Change what it makes</button>
			</div>
			{#each others as i (i.name)}
				<ItemRow name={i.name} count={i.count} />
			{/each}
		{/if}
		{#if u.level < upgraderMaxLevel}
			<div class="card">
				<span>Upgrade to level {u.level + 1}</span>
				{#each upgrades as r (r)}
					<ItemRow name={r}>
						<span class:err={(totals.get(r) ?? 0) < need}>{num(totals.get(r) ?? 0)} / {num(need)}</span>
					</ItemRow>
				{/each}
				<button disabled={!canUpgrade} onclick={() => game.act(post(`/api/upgrader/${id}/upgrade`), 'Upgraded', 'upgradeUpgrader')}>
					Upgrade
				</button>
			</div>
		{/if}
		<Demolish onConfirm={() => game.act(del(`/api/buildings/${id}`), 'Demolished').then((r) => r && game.close())} />
	{/if}
</Sheet>

<style>
	.lead {
		margin: 0;
		font-size: 13px;
		color: var(--c-text-2);
	}
	.grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(92px, 1fr));
		gap: 6px;
	}
	.pick {
		min-height: 0;
		border-radius: var(--r-md);
		padding: 8px 4px;
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		background: var(--tile);
		box-shadow: var(--tile-shadow);
		color: var(--c-text);
		font-weight: 400;
		font-size: 15px;
		white-space: nowrap;
	}
	.pick.on {
		box-shadow:
			inset 0 0 0 1.5px var(--c-amber),
			var(--tile-shadow);
	}
	/* A small drawn chevron between input and output (no arrow characters in the UI). */
	.arrow {
		width: 6px;
		height: 6px;
		border-top: 1.5px solid var(--c-text-2);
		border-right: 1.5px solid var(--c-text-2);
		transform: rotate(45deg);
	}
	.recipe {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
</style>
