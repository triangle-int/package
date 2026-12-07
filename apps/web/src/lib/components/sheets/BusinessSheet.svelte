<script lang="ts">
	import {
		boostedCost,
		businessIncome,
		businessMaxLevel,
		businessMoneyPerMinute,
		businessUpgradeCost,
		config
	} from '@package/game';
	import { del, get, post } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { duration, itemLabel, num } from '#lib/format.ts';
	import type { Building, Owner } from '#lib/types.ts';
	import Sheet from '../Sheet.svelte';
	import ItemRow from '../ItemRow.svelte';
	import Demolish from './Demolish.svelte';
	import { tutorial } from '#lib/tutorial.svelte.ts';
	import DefenseCard from '../fights/DefenseCard.svelte';

	let { id }: { id: number } = $props();
	let data = $state<{ business: Building; owner: Owner; tax: number } | null>(null);
	let now = $state(Date.now());

	$effect(() => {
		game.version;
		get<typeof data>(`/api/business/${id}`).then((d) => (data = d), (e) => game.fail(e));
	});
	$effect(() => {
		const t = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(t);
	});

	const b = $derived(data?.business);
	// The map already knows whose it is, so the loading skeleton can take the right shape.
	const known = $derived(game.buildings.find((x) => x.id === id));
	const likelyMine = $derived(!known || known.ownerId === game.me?.id);
	const mine = $derived(!!b && b.ownerId === game.me?.id);
	const since = $derived(b ? new Date(b.tickedAt).getTime() : 0);
	const ready = $derived(b && data ? businessIncome(b.level, since, now, data.tax, game.boosters) : 0);
	const capIn = $derived(config.businessFarmLimitHourds * 3600 - (now - since) / 1000);
	const cost = $derived(b && b.level < businessMaxLevel ? boostedCost(game.boosters, businessUpgradeCost(b.level)) : 0);
	const short = $derived((game.me?.money ?? 0) < cost);

	// Tapping your business collects it: there is no Collect button. Once per business opened.
	let collectedFor = -1;
	$effect(() => {
		if (!b || !mine || b.id !== id || collectedFor === id) return;
		collectedFor = id;
		if (ready < 1) return;
		game.act(post<{ money: number }>(`/api/business/${id}/collect`), undefined, 'collect').then((r) => {
			if (!r) return;
			game.toast(`+$${num(r.money)}`, 'good');
			tutorial.mark('collect');
		});
	});
</script>

{#snippet extra()}
	{#if b && data && mine}
		{#if b.level < businessMaxLevel && short}
			<p class="muted">Truck goods to a hub to earn the money for the next level.</p>
		{/if}
		<DefenseCard {id} mine={true} />
		<Demolish onConfirm={() => game.act(del(`/api/buildings/${id}`), 'Demolished').then((r) => r && game.close())} />
	{/if}
{/snippet}

<!-- While it loads, the same layout holds skeletons, so nothing jumps when the data comes in. -->
<Sheet title="Business" more={extra}>
	{#if !b || !data}
		<div class="stats"><span class="sk t">Level 1</span><span class="sk t">$1,000/min</span><span class="sk t">Tax 10%</span></div>
	{:else}
		<div class="stats">
			<span>Level <b>{b.level}</b>{b.level >= businessMaxLevel ? ' (max)' : ''}</span>
			<span>${num(businessMoneyPerMinute(b.level))}/min</span>
			<span>Tax {Math.round(data.tax * 100)}%</span>
		</div>
	{/if}
	{#if b && data ? !mine : !likelyMine}
		{#if data}
			<p class="muted">Owned by {data.owner.avatar} {data.owner.nickname}</p>
		{:else}
			<p class="muted"><span class="sk t">Owned by Nickname</span></p>
		{/if}
		<DefenseCard {id} mine={false} />
	{:else if !b || !data}
		<p class="muted"><span class="sk t">Tap it on the map to collect. Full in 2h</span></p>
		<div class="up">
			<span class="sk t grow">Level 2: $30/min</span>
			<button class="sk" disabled>Upgrade for $1,000</button>
		</div>
	{:else}
		<p class="muted">
			{capIn > 0 ? `Tap it on the map to collect. Full in ${duration(capIn)}` : 'Full: tap it on the map to collect'}
		</p>
		{#if b.level < businessMaxLevel}
			<div class="up">
				<span class="grow next">Level {b.level + 1}: <b>${num(businessMoneyPerMinute(b.level + 1))}/min</b></span>
				<button disabled={short} onclick={() => game.act(post(`/api/business/${id}/upgrade`), 'Upgraded', 'upgradeBusiness')}>
					Upgrade for ${num(cost)}
				</button>
			</div>
		{/if}
	{/if}
</Sheet>

<style>
	.up {
		display: flex;
		gap: var(--s-3);
		align-items: stretch;
	}
	.up > :global(.item) {
		flex: 1;
		min-width: 0;
	}
	.up > .grow {
		flex: 1;
		min-width: 0;
	}
	.next {
		align-self: center;
		font-size: 13px;
		color: var(--c-text-2);
	}
	.up > button {
		min-height: 40px;
		padding: 0 var(--s-4);
		white-space: nowrap;
	}
</style>
