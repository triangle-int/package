<script lang="ts">
	import { sfx } from '#lib/sfx.ts';
	import {
		boostedCost,
		factoryDailyFee,
		factoryLimit,
		factoryMaxLevel,
		factoryPerMinute,
		factoryUpgradeResources,
		resourceOf,
		resourcesOfLevel,
		soloSellPrice,
		maxResourceLevel
	} from '@package/game';
	import { del, get, post } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { emoji, itemLabel, num } from '#lib/format.ts';
	import type { Building, Owner, Stack } from '#lib/types.ts';
	import Sheet from '../Sheet.svelte';
	import ItemRow from '../ItemRow.svelte';
	import Demolish from './Demolish.svelte';
	import { tutorial } from '#lib/tutorial.svelte.ts';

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
	const starters = resourcesOfLevel(1);
	// In the tutorial, start on what your first business needs.
	let pick = $state(starters.find((r) => r.name === tutorial.suggest)?.name ?? starters[0]?.name);
	const picked = $derived(starters.find((r) => r.name === pick) ?? starters[0]);
	const chain = $derived(
		Array.from({ length: maxResourceLevel }, (_, i) => resourceOf(picked.group!, i + 1)).filter((r) => !!r)
	);
	const canUpgrade = $derived(upgrades.every((u) => (totals.get(u) ?? 0) >= need));
</script>

<Sheet title="Factory">
	{#if !f}
		<div class="stats"><span class="sk t">Level 1</span><span class="sk t">Goods 10/min</span><span class="sk t">Fee $1,000/day</span></div>
		<div class="card">
			<div class="sk"><ItemRow name="wheel" count={0} /></div>
			<p class="muted"><span class="sk t">Holds up to 1,000. Send goods out by truck.</span></p>
			<div class="row">
				<button class="secondary sk" disabled>Send from here</button>
				<button class="secondary sk" disabled>Stop</button>
			</div>
		</div>
		<div class="card">
			<span><span class="sk t">Upgrade to level 2</span></span>
			<div class="sk"><ItemRow name="wheel"><span>0 / 0</span></ItemRow></div>
			<button class="sk" disabled>Upgrade</button>
		</div>
		<button class="danger sk" disabled>Demolish</button>
	{:else if !mine}
		<p class="muted">Owned by {f.owner.avatar} {f.owner.nickname}. Level {f.level}, makes {emoji(f.resource)}.</p>
	{:else if !f.resource}
		<p class="lead">Pick what this factory makes. It's permanent, but upgrades move it up the chain.</p>
		<div class="strip">
			{#each starters as r (r.name)}
				<button class="pick" class:on={r === picked} aria-pressed={r === picked} onclick={() => (pick = r.name)}>
					<span>{r.emoji}</span><small>{itemLabel(r.name)}</small>
				</button>
			{/each}
		</div>
		<div class="chain" aria-label="Upgrade chain">
			{#each chain as c, i (c.name)}
				<span class:now={i === 0} title={itemLabel(c.name)}>{c.emoji}</span>
			{/each}
		</div>
		<div class="detail">
			<small>Sells for <b>${num(soloSellPrice(picked.group!, 1))}</b> each, up to ${num(soloSellPrice(picked.group!, maxResourceLevel))} at the top of the chain.</small>
			<button onclick={() => game.act(post(`/api/factory/${id}/resource`, { resource: picked.name }), 'Factory started')}>
				Make {itemLabel(picked.name)}
			</button>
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
				<button disabled={!canUpgrade} onclick={() => game.act(post(`/api/factory/${id}/upgrade`), 'Upgraded', 'upgradeFactory')}>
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
	.strip {
		display: flex;
		gap: 6px;
		overflow-x: auto;
		margin: 0 calc(-1 * var(--s-5));
		padding: 2px var(--s-5) 4px;
		/* Snap stops keep the same inset as the padding, so the first card isn't pulled to the edge. */
		scroll-padding-inline: var(--s-5);
		scrollbar-width: none;
	}
	.strip::-webkit-scrollbar {
		display: none;
	}
	.pick {
		flex: 1 0 62px;
		min-height: 0;
		border-radius: var(--r-md);
		padding: 8px 4px;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 2px;
		background: var(--tile);
		box-shadow: var(--tile-shadow);
		color: var(--c-text);
		font-weight: 400;
	}
	.pick.on {
		box-shadow:
			inset 0 0 0 1.5px var(--c-amber),
			var(--tile-shadow);
	}
	.pick span {
		font-size: 24px;
	}
	.pick small {
		font-size: 11px;
		text-transform: capitalize;
		white-space: nowrap;
	}
	.chain {
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: 6px 10px;
		border-radius: var(--r-md);
		background: var(--tile);
		box-shadow: var(--tile-shadow);
		font-size: 18px;
	}
	.chain span {
		opacity: 0.55;
	}
	.chain span.now {
		opacity: 1;
	}
	.detail {
		display: flex;
		align-items: center;
		gap: 10px;
	}
	.detail small {
		flex: 1;
		font-size: 12px;
		color: var(--c-text-2);
		line-height: 1.35;
	}
	.detail b {
		color: var(--c-amber);
		font-weight: 600;
	}
	.detail button {
		flex: none;
		white-space: nowrap;
		text-transform: capitalize;
	}
</style>
