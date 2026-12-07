<script lang="ts">
	import { get, post } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { emoji, itemLabel, num } from '#lib/format.ts';
	import type { ShopProfile } from '#lib/types.ts';
	import Sheet from '../Sheet.svelte';
	import Ava from './bazaar/Ava.svelte';

	let { id }: { id: string } = $props();
	let s = $state<ShopProfile | null>(null);
	$effect(() => {
		game.version;
		get<ShopProfile>(`/api/bazaar/shops/${id}`).then((d) => (s = d), (e) => game.fail(e));
	});
	const mine = $derived(id === game.me?.id);
	const badges = {
		fairPrices: { e: '🏷️', label: 'Fair prices' },
		ownFactory: { e: '🏭', label: 'Makes its own goods' },
		club1k: { e: '🏅', label: '1000+ sold' }
	};
</script>

<Sheet title={s?.nickname ?? 'Shop'}>
	{#if !s}
		<div class="head">
			<span class="sk round" style:width="56px" style:height="56px"></span>
			<div class="grow">
				<b class="nick"><span class="sk t">Nickname</span></b>
				<small><span class="sk t">Level 1  Moscow</span></small>
			</div>
		</div>
		<div class="stats">
			{#each ['ratings', 'sales', 'followers', 'vs avg price'] as l (l)}<div class="tile sk"><b>10</b><small>{l}</small></div>{/each}
		</div>
		<h3>On sale</h3>
		<div class="goods">
			{#each { length: 3 } as _, i (i)}
				<div class="good sk"><span class="e">📦</span><span class="grow"><b>Goods</b><small>x10  Market</small></span><b class="price">$100</b></div>
			{/each}
		</div>
	{:else}
		<div class="head">
			<Ava avatar={s.avatar} size={56} />
			<div class="grow">
				<b class="nick">{s.nickname}{mine ? ' (you)' : ''}</b>
				<small>Level {s.level + 1}{s.city ? `  ${s.city}` : ''}</small>
			</div>
			{#if !mine}
				<button
					class:secondary={s.following}
					onclick={() => game.act(post(`/api/bazaar/shops/${id}/follow`, { on: !s!.following }), s!.following ? 'Unfollowed' : 'Following')}
				>
					{s.following ? 'Following' : 'Follow'}
				</button>
			{/if}
		</div>
		<div class="stats">
			<div class="tile"><b>{s.rating ? `⭐ ${s.rating}` : 'none'}</b><small>{s.ratings} ratings</small></div>
			<div class="tile"><b>{num(s.sales)}</b><small>sales</small></div>
			<div class="tile"><b>{num(s.followers)}</b><small>followers</small></div>
			<div class="tile">
				<b class:lo={s.vsAverage < 0} class:hi={s.vsAverage > 10}>{s.vsAverage > 0 ? '+' : ''}{s.vsAverage}%</b>
				<small>vs avg price</small>
			</div>
		</div>
		{#if s.badges.length}
			<div class="badges">
				{#each s.badges as b (b)}<span class="badge">{badges[b].e} {badges[b].label}</span>{/each}
			</div>
		{/if}
		{#if s.review}
			<div class="card review">
				<div class="line">
					<Ava avatar={s.review.buyer.avatar} size={28} />
					<b>{s.review.buyer.nickname}</b>
					<span>{'⭐'.repeat(s.review.rating)}</span>
				</div>
				<small>Bought {num(s.review.count)} {itemLabel(s.review.name)}</small>
			</div>
		{/if}
		<h3>On sale</h3>
		{#if s.goods.length === 0}<p class="muted">Nothing on sale right now.</p>{/if}
		<div class="goods">
			{#each s.goods as g (g.id)}
				<button class="good" onclick={() => game.open({ kind: 'item', name: g.name })}>
					<span class="e">{emoji(g.name)}</span>
					<span class="grow">
						<b>{itemLabel(g.name)}</b>
						<small>x{num(g.count)}  {g.market ?? 'Market'}{g.city ? `, ${g.city}` : ''}</small>
					</span>
					<b class="price">${num(g.price)}</b>
				</button>
			{/each}
		</div>
	{/if}
</Sheet>

<style>
	.head {
		display: flex;
		align-items: center;
		gap: var(--s-3);
	}
	.nick {
		font-size: var(--t-lg);
	}
	.grow {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		text-align: left;
	}
	small {
		color: var(--c-text-2);
		font-size: var(--t-xs);
		white-space: pre;
	}
	.stats {
		display: grid;
		grid-template-columns: repeat(4, 1fr);
		gap: var(--s-2);
	}
	.tile {
		background: var(--tile);
		box-shadow: var(--tile-shadow);
		border-radius: var(--r-sm);
		padding: var(--s-2);
		display: flex;
		flex-direction: column;
		align-items: center;
	}
	b.lo {
		color: var(--c-good);
	}
	b.hi {
		color: var(--c-bad);
	}
	.badges {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-2);
	}
	.badge {
		font-size: var(--t-xs);
		font-weight: 700;
		padding: 4px var(--s-3);
		border-radius: var(--r-pill);
		background: var(--c-well);
	}
	.review .line {
		display: flex;
		align-items: center;
		gap: var(--s-2);
	}
	h3 {
		margin: var(--s-2) 0 0;
		font-size: var(--t-md);
	}
	.goods {
		display: flex;
		flex-direction: column;
		gap: var(--s-2);
	}
	.good {
		display: flex;
		align-items: center;
		gap: var(--s-3);
		padding: var(--s-3);
		min-height: 0;
		background: var(--tile);
		box-shadow: var(--tile-shadow);
		border: 0;
		border-radius: var(--r-sm);
		color: inherit;
		font-weight: 400;
	}
	.good .e {
		font-size: 26px;
	}
	.price {
		color: var(--c-amber);
	}
</style>
