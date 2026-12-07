<script lang="ts">
	import { sfx } from '#lib/sfx.ts';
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
	import { duration, num } from '#lib/format.ts';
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
	const mine = $derived(!!b && b.ownerId === game.me?.id);
	const since = $derived(b ? new Date(b.tickedAt).getTime() : 0);
	const ready = $derived(b && data ? businessIncome(b.level, since, now, data.tax, game.boosters) : 0);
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
</script>

<Sheet title="Business">
	{#if !b || !data}
		<p class="muted">Loading...</p>
	{:else}
		<div class="stats">
			<span>Level <b>{b.level}</b>{b.level >= businessMaxLevel ? ' (max)' : ''}</span>
			<span>${num(businessMoneyPerMinute(b.level))}/min</span>
			<span>Tax {Math.round(data.tax * 100)}%</span>
		</div>
		{#if !mine}
			<p class="muted">Owned by {data.owner.avatar} {data.owner.nickname}</p>
			{#if game.fights}<DefenseCard {id} mine={false} />{/if}
		{:else}
			<div class="card">
				<div class="row">
					<span>Ready to collect</span><b>${num(ready)}</b>
				</div>
				<p class="muted">
					{capIn > 0 ? `Stops filling in ${duration(capIn)}` : 'Full: collect to keep earning'}
				</p>
				<button disabled={ready <= 0} onclick={() => game.act(post(`/api/business/${id}/collect`), `+$${num(ready)}`, 'collect').then((r) => r && tutorial.mark('collect'))}>
					Collect
				</button>
			</div>
			{#if b.level < businessMaxLevel && b.upgrade1}
				<div class="card">
					<span>Upgrade to level {b.level + 1}</span>
					<ItemRow name={b.upgrade1}><span class:err={have < need}>{num(have)} / {num(need)}</span></ItemRow>
					<button disabled={have < need} onclick={() => game.act(post(`/api/business/${id}/upgrade`), 'Upgraded', 'upgradeBusiness')}>
						Upgrade
					</button>
					{#if have < need}<p class="muted">Bring the resource to any of your storages.</p>{/if}
				</div>
			{/if}
			{#if game.fights}<DefenseCard {id} mine={true} />{/if}
			<Demolish onConfirm={() => game.act(del(`/api/buildings/${id}`), 'Demolished').then((r) => r && game.close())} />
		{/if}
	{/if}
</Sheet>
