<script lang="ts">
	import {
		boostedCost,
		businessIncome,
		businessMaxLevel,
		businessMoneyPerMinute,
		businessUpgradeResources,
		config
	} from '@package/game';
	import { del, get, post } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { duration, itemLabel, num } from '#lib/format.ts';
	import type { Building, Owner } from '#lib/types.ts';
	import Sheet from '../Sheet.svelte';
	import VaulSheet from '../VaulSheet.svelte';
	import DefenseBlock from '../pvp/DefenseBlock.svelte';
	import ItemRow from '../ItemRow.svelte';
	import Demolish from './Demolish.svelte';
	import { tutorial } from '#lib/tutorial.svelte.ts';

	let { id }: { id: number } = $props();
	// Trial: the business sheet runs on vaul-svelte. Open the game with ?sheet=old to compare
	// with our own Sheet (remembered until ?sheet=vaul).
	const S = (() => {
		const q = new URLSearchParams(location.search).get('sheet');
		if (q) localStorage.setItem('sheet', q);
		return (q ?? localStorage.getItem('sheet')) === 'old' ? Sheet : VaulSheet;
	})();
	let data = $state<{ business: Building; owner: Owner } | null>(null);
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
	const ready = $derived(b && data ? businessIncome(b.level, since, now, game.boosters) : 0);
	const capIn = $derived(config.businessFarmLimitHourds * 3600 - (now - since) / 1000);
	const need = $derived(b ? boostedCost(game.boosters, businessUpgradeResources(b.level) ?? 0) : 0);
	const have = $derived(
		b?.upgrade1
			? (game.me?.inventory.storages ?? []).reduce(
					(s, st) => s + (st.items.find((i) => i.name === b.upgrade1)?.count ?? 0),
					0
				)
			: 0
	);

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
		{#if b.level < businessMaxLevel && b.upgrade1 && have < need}
			<p class="muted">Bring {itemLabel(b.upgrade1)} to any of your storages to upgrade.</p>
		{/if}
		<Demolish onConfirm={() => game.act(del(`/api/buildings/${id}`), 'Demolished').then((r) => r && game.close())} />
	{/if}
{/snippet}

<!-- While it loads, the same layout holds skeletons, so nothing jumps when the data comes in. -->
<S title="Business" more={extra}>
	{#if !b || !data}
		<div class="stats"><span class="sk t">Level 1</span><span class="sk t">$1,000/min</span></div>
	{:else}
		<div class="stats">
			<span>Level <b>{b.level}</b>{b.level >= businessMaxLevel ? ' (max)' : ''}</span>
			<span>${num(businessMoneyPerMinute(b.level))}/min</span>
		</div>
	{/if}
	{#if b && data ? !mine : !likelyMine}
		{#if data}
			<p class="muted">Owned by {data.owner.avatar} {data.owner.nickname}</p>
		{:else}
			<p class="muted"><span class="sk t">Owned by Nickname</span></p>
		{/if}
	{:else if !b || !data}
		<p class="muted"><span class="sk t">Tap it on the map to collect. Full in 2h</span></p>
		<div class="up">
			<div class="sk grow"><ItemRow name="wheel"><span>0 / 0</span></ItemRow></div>
			<button class="sk" disabled>Level 2</button>
		</div>
	{:else}
		<p class="muted">
			{capIn > 0 ? `Tap it on the map to collect. Full in ${duration(capIn)}` : 'Full: tap it on the map to collect'}
		</p>
		{#if b.level < businessMaxLevel && b.upgrade1}
			<div class="up">
				<ItemRow name={b.upgrade1}><span class:err={have < need}>{num(have)} / {num(need)}</span></ItemRow>
				<button disabled={have < need} data-tut="business-upgrade" onclick={() => game.act(post(`/api/business/${id}/upgrade`), 'Upgraded', 'upgradeBusiness')}>
					Level {b.level + 1}
				</button>
			</div>
		{/if}
	{/if}
	<DefenseBlock {id} />
</S>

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
	.up > button {
		min-height: 40px;
		padding: 0 var(--s-4);
		white-space: nowrap;
	}
</style>
