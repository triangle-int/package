<script lang="ts">
	import { resources } from '@package/game';
	import { sfx } from '#lib/sfx.ts';
	import { get, post } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { emoji, itemLabel, num } from '#lib/format.ts';
	import type { MyTrade, Trade } from '#lib/types.ts';
	import Sheet from '../Sheet.svelte';
	import ItemRow from '../ItemRow.svelte';
	import Select from '../Select.svelte';

	let tab = $state<'buy' | 'sell'>('buy');
	let filter = $state('');
	let page = $state(0);
	let trades = $state<Trade[] | null>(null);
	let mine = $state<MyTrade[] | null>(null);
	let amounts = $state<Record<number, number>>({});
	let prices = $state<Record<number, number>>({});

	$effect(() => {
		game.version;
		const q = new URLSearchParams({ page: String(page), resources: filter });
		if (tab === 'buy') get<Trade[]>(`/api/trades?${q}`).then((t) => (trades = t), (e) => game.fail(e));
		else
			get<MyTrade[]>('/api/trades/mine').then((t) => {
				mine = t;
				for (const x of t) prices[x.id] ??= x.price || x.average || 1;
			}, (e) => game.fail(e));
	});

	const buy = (t: Trade) => {
		const n = Math.min(t.count, Math.max(1, amounts[t.id] ?? 1));
		return game.act(post(`/api/trades/${t.id}/buy`, { count: n }), `Bought ${n} ${emoji(t.name)}. It waits at the markets.`, 'cash');
	};
</script>

<Sheet title="Player market">
	<div class="tabs">
		<button class:on={tab === 'buy'} onclick={() => tab !== 'buy' && ((tab = 'buy'), sfx.play('tab'))}>Buy</button>
		<button class:on={tab === 'sell'} onclick={() => tab !== 'sell' && ((tab = 'sell'), sfx.play('tab'))}>My listings</button>
	</div>
	{#if tab === 'buy'}
		<Select
			bind:value={filter}
			label="Resource"
			options={[{ value: '', label: 'All resources' }, ...resources.map((r) => ({ value: r.name, label: itemLabel(r.name), emoji: r.emoji }))]}
			onchange={() => (page = 0)}
		/>
		{#if !trades}<p class="muted">Loading...</p>{:else if trades.length === 0}<p class="muted">No listings.</p>{/if}
		{#each trades ?? [] as t (t.id)}
			<ItemRow name={t.name} count={t.count}>
				<span class="price">${num(t.price)}</span>
			</ItemRow>
			{#if t.owner.id !== game.me?.id}
				<div class="row buyrow">
					<small class="muted">{t.owner.avatar} {t.owner.nickname}</small>
					<input type="number" min="1" max={t.count} placeholder="1" bind:value={amounts[t.id]} />
					<button onclick={() => buy(t)}>Buy</button>
				</div>
			{/if}
		{/each}
		<div class="row">
			<button class="secondary" disabled={page === 0} onclick={() => page--}>Prev</button>
			<button class="secondary" disabled={(trades?.length ?? 0) < 20} onclick={() => page++}>Next</button>
		</div>
	{:else}
		<p class="muted">Ship goods to a market by truck to list them here. Set a price to start selling.</p>
		{#each mine ?? [] as t (t.id)}
			<ItemRow name={t.name} count={t.count} />
			<div class="row buyrow">
				<small class="muted">min {num(t.min)}</small>
				<small class="muted">avg {num(t.average)}</small>
				<input type="number" min="1" bind:value={prices[t.id]} />
				<button onclick={() => game.act(post(`/api/trades/${t.id}/price`, { price: Math.max(1, Math.round(prices[t.id] ?? 1)) }), 'Price set')}>
					Set
				</button>
			</div>
		{/each}
	{/if}
</Sheet>

<style>
	.price {
		font-variant-numeric: tabular-nums;
	}
	.buyrow {
		margin-top: -6px;
	}
	.buyrow small {
		flex: 1;
	}
	.buyrow input {
		width: 80px;
		flex: 0 0 auto;
	}
</style>
