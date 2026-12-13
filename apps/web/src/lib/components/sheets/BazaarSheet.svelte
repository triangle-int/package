<script lang="ts">
	import { untrack } from 'svelte';
	import { resources } from '@package/game';
	import { get, post } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { emoji, itemLabel, num, until } from '#lib/format.ts';
	import type { FeedPost, MarketOrder, MyPosts, MyShop, Shop } from '#lib/types.ts';
	import Sheet from '../Sheet.svelte';
	import Select from '../Select.svelte';
	import ShopCard from './bazaar/ShopCard.svelte';
	import Steps from './bazaar/Steps.svelte';
	import Stars from './bazaar/Stars.svelte';
	import PostCard from './bazaar/PostCard.svelte';
	import { lastCount, placeholderOrder, placeholderPost, placeholderShop, sawCount } from '#lib/placeholders.ts';

	type Tab = 'feed' | 'shops' | 'orders' | 'mine';
	let { tab: initial }: { tab?: Tab } = $props();
	let tab = $state<Tab>(untrack(() => initial ?? 'feed'));

	// ---- Feed
	let posts = $state<{ city: string | null; items: FeedPost[] } | null>(null);
	let myPosts = $state<MyPosts | null>(null);
	$effect(() => {
		game.version;
		if (tab !== 'feed') return;
		get<{ city: string | null; items: FeedPost[] }>('/api/bazaar/feed').then((d) => {
			posts = d;
			sawCount('bazaar-feed', d.items.length);
		}, (e) => game.fail(e));
		get<MyPosts>('/api/bazaar/posts').then((d) => (myPosts = d), () => {});
	});
	const myLive = $derived((myPosts?.posts ?? []).filter((p) => p.onSale).slice(0, 2));

	// ---- Shops
	type Filter = 'city' | 'following' | 'top' | 'all';
	let filter = $state<Filter>('city');
	let shops = $state<{ city: string | null; shops: Shop[] } | null>(null);
	let top = $state<Shop | null>(null);
	let find = $state('');
	$effect(() => {
		game.version;
		if (tab !== 'shops') return;
		const f = filter;
		shops = null;
		get<{ city: string | null; shops: Shop[] }>(`/api/bazaar/shops?filter=${f}`).then((d) => {
			shops = d;
			sawCount(`bazaar-shops-${f}`, d.shops.length);
		}, (e) => game.fail(e));
	});
	$effect(() => {
		game.version;
		get<{ shops: Shop[] }>('/api/bazaar/shops?filter=top').then((d) => (top = d.shops.find((s) => s.id !== game.me?.id) ?? null), () => {});
	});
	const filters: { id: Filter; label: string }[] = [
		{ id: 'city', label: 'In my city' },
		{ id: 'following', label: 'Following' },
		{ id: 'top', label: 'Top sellers' },
		{ id: 'all', label: 'All' }
	];
	const findOptions = [
		{ value: '', label: 'Find a good' },
		...resources.map((r) => ({ value: r.name, label: itemLabel(r.name), emoji: r.emoji }))
	];

	// ---- Orders
	let orders = $state<MarketOrder[] | null>(null);
	$effect(() => {
		game.version;
		if (tab !== 'orders') return;
		get<MarketOrder[]>('/api/bazaar/orders').then((d) => {
			orders = d;
			sawCount('bazaar-orders', d.filter((o) => !o.arrived).length);
		}, (e) => game.fail(e));
	});
	const onTheWay = $derived((orders ?? []).filter((o) => !o.arrived));
	const toRate = $derived((orders ?? []).filter((o) => o.arrived && o.rating == null && o.seller && o.mode).slice(0, 5));
	const goods = $derived(game.me?.inventory.market ?? []);
	const bids = $derived(game.me?.bids ?? []);
	// Re-read the list when a delivery is due.
	$effect(() => {
		const next = onTheWay.reduce((m, o) => Math.min(m, new Date(o.arrivesAt).getTime()), Infinity);
		if (next !== Infinity && game.now > next + 1500 && game.now % 5000 < 1000) game.version++;
	});

	// ---- My shop
	let mine = $state<MyShop | null>(null);
	let prices = $state<Record<number, number>>({});
	$effect(() => {
		game.version;
		if (tab !== 'mine') return;
		get<MyShop>('/api/bazaar/mine').then((d) => {
			mine = d;
			for (const l of d.listings) prices[l.id] = l.price || l.average || l.min || 1;
		}, (e) => game.fail(e));
	});
	const setPrice = (id: number, price: number, ok: string) =>
		game.act(post(`/api/trades/${id}/price`, { price: Math.max(0, Math.round(price)) }), ok, 'market');
	// Where a price sits between the lowest and highest listed price, 0 to 100.
	const pos = (l: { min: number; max: number }, p: number) => (l.max > l.min ? Math.max(0, Math.min(100, ((p - l.min) / (l.max - l.min)) * 100)) : 50);
	const status = (l: MyShop['listings'][number]) =>
		l.price <= 0
			? { text: 'Not on sale', tone: 'muted' }
			: l.rank === 1
				? { text: 'Cheapest, sells first', tone: 'good' }
				: l.price > l.average
					? { text: 'Above average, slow', tone: 'bad' }
					: { text: `${l.rank} of ${l.sellers} sellers`, tone: 'muted' };
</script>

<Sheet title="Bazaar" {tab}>
	{#snippet tabs()}
		<button class:on={tab === 'feed'} aria-pressed={tab === 'feed'} onclick={() => (tab = 'feed')}>Feed</button>
		<button class:on={tab === 'shops'} aria-pressed={tab === 'shops'} onclick={() => (tab = 'shops')}>Shops</button>
		<button class:on={tab === 'orders'} aria-pressed={tab === 'orders'} onclick={() => (tab = 'orders')}>Orders</button>
		<button class:on={tab === 'mine'} aria-pressed={tab === 'mine'} onclick={() => (tab = 'mine')}>My shop</button>
	{/snippet}

	{#if tab === 'feed'}
		{#if !posts}
			{#each { length: lastCount('bazaar-feed') } as _, i (i)}<div class="sk box"><PostCard p={placeholderPost} /></div>{/each}
		{/if}
		{#if posts && posts.items.length === 0}
			<p class="muted">
				No posts {posts.city ? `in ${posts.city} ` : ''}yet. Put goods on sale in My shop and post about them to be the first.
			</p>
		{/if}
		{#each posts?.items ?? [] as p (p.id)}
			<PostCard {p} />
		{/each}
		{#if myLive.length}
			<h3>Your posts</h3>
			{#each myLive as p (p.id)}<PostCard {p} own />{/each}
		{/if}
	{:else if tab === 'shops'}
		<Select
			label="Find a good"
			bind:value={find}
			options={findOptions}
			onchange={(v) => {
				if (v) game.open({ kind: 'item', name: v });
				find = '';
			}}
		/>
		{#if top && filter === 'city'}
			<ShopCard shop={top} hero />
		{/if}
		<div class="chips scroll">
			{#each filters as f (f.id)}
				<button class="chip" class:on={filter === f.id} onclick={() => (filter = f.id)}>{f.label}</button>
			{/each}
		</div>
		{#if !shops}
			{#each { length: lastCount(`bazaar-shops-${filter}`) } as _, i (i)}<div class="sk box"><ShopCard shop={placeholderShop} /></div>{/each}
		{:else if shops.shops.length === 0}
			<p class="muted">
				{filter === 'city'
					? shops.city
						? `Nobody sells in ${shops.city} yet. Ship goods to a market and set a price to be the first.`
						: "You're not in a city right now."
					: filter === 'following'
						? 'Follow shops to see them here.'
						: 'No shops yet.'}
			</p>
		{/if}
		{#each (shops?.shops ?? []).filter((s) => !(top && filter === 'city' && s.id === top.id)) as s (s.id)}
			<ShopCard shop={s} />
		{/each}
	{:else if tab === 'orders'}
		{#if !orders}
			{#if lastCount('bazaar-orders', 1)}<p class="muted"><span class="sk t">Tap an order to watch it on the map.</span></p>{/if}
			{#each { length: lastCount('bazaar-orders', 1) } as _, i (i)}
				<button class="card watch sk" tabindex="-1" aria-hidden="true">
					<div class="line">
						<span class="e">📦</span>
						<span class="grow"><b>10 Goods from Shop</b><small>Market to your market</small></span>
						<span class="eta"><b>9m</b><small>by truck</small></span>
					</div>
					<Steps order={placeholderOrder} now={0} />
				</button>
			{/each}
		{/if}
		{#if onTheWay.length}<p class="muted">Tap an order to watch it on the map.</p>{/if}
		{#each onTheWay as o (o.id)}
			<button class="card watch" onclick={() => game.watchOrder(o)} aria-label="Show on the map">
				<div class="line">
					<span class="e">{emoji(o.name)}</span>
					<span class="grow">
						<b>{num(o.count)} {itemLabel(o.name)} from {o.seller?.nickname ?? 'a seller'}</b>
						<small>{o.from ?? 'Market'}{o.fromCityName ? `, ${o.fromCityName}` : ''} to {o.to ?? 'your market'}</small>
					</span>
					<span class="eta"><b>{until(o.arrivesAt, game.now)}</b><small>{o.mode === 'plane' ? 'by plane' : 'by truck'}</small></span>
				</div>
				<Steps order={o} now={game.now} />
			</button>
		{/each}
		{#each toRate as o (o.id)}
			<div class="card">
				<div class="line">
					<span class="e">{emoji(o.name)}</span>
					<span class="grow"><b>{num(o.count)} {itemLabel(o.name)} arrived</b><small>Rate {o.seller?.nickname}'s shop</small></span>
				</div>
				<Stars onpick={(r) => game.act(post(`/api/bazaar/orders/${o.id}/rate`, { rating: r }), 'Thanks for the rating')} />
			</div>
		{/each}
		<h3>Your goods in markets</h3>
		{#if goods.length === 0}<p class="muted">Nothing yet. Goods you buy wait in the market they arrive at.</p>{/if}
		{#each goods as g (g.id)}
			<div class="line tile">
				<span class="e">{emoji(g.name)}</span>
				<span class="grow"><b>{itemLabel(g.name)} x{num(g.count)}</b><small>{g.market ?? 'Market'}{g.price > 0 ? `, on sale for $${num(g.price)}` : ''}</small></span>
				<button class="secondary small" onclick={() => game.open({ kind: 'send', fromId: g.marketId })}>🚚 Send</button>
				<button class="secondary small" onclick={() => (tab = 'mine')}>🏷️ Sell</button>
			</div>
		{/each}
	{:else}
		{#if !mine}
			<div class="stats2">
				{#each ['Earned today', 'Sold today', 'Rating'] as l (l)}<div class="tile sk"><small>{l}</small><b>10</b></div>{/each}
			</div>
			<!-- One listing per lot of goods you have in markets. -->
			{#if goods.length === 0}
				<p class="muted">Ship goods to a market by truck, then set a price here to sell them. Buyers in the same city get them first.</p>
			{/if}
			{#each goods.slice(0, 4) as g (g.id)}
				<div class="card sk">
					<div class="line">
						<span class="e">📦</span>
						<span class="grow"><b>Goods x10</b><small>Not on sale</small><small>Market</small></span>
						<label class="price"><span>$</span><input type="number" disabled /></label>
					</div>
					<div class="bar"><span></span></div>
					<div class="ends muted"><span>lowest $1</span><span>avg $1</span><span>high $1</span></div>
					<div class="acts">
						<button class="secondary small">Lowest</button>
						<span class="grow"></span>
						<button class="small">Sell</button>
					</div>
				</div>
			{/each}
		{:else}
			<div class="stats2">
				<div class="tile earned"><small>Earned today</small><b>${num(mine.earnedToday)}</b></div>
				<div class="tile"><small>Sold today</small><b>{num(mine.soldToday)}</b></div>
				<div class="tile"><small>Rating</small><b>{mine.rating ? `⭐ ${mine.rating}` : 'none yet'}</b></div>
			</div>
		{/if}
		{#if mine && mine.listings.length === 0}
			<p class="muted">Ship goods to a market by truck, then set a price here to sell them. Buyers in the same city get them first.</p>
		{/if}
		{#each mine?.listings ?? [] as l (l.id)}
			{@const st = status(l)}
			<div class="card">
				<div class="line">
					<span class="e">{emoji(l.name)}</span>
					<span class="grow">
						<b>{itemLabel(l.name)} x{num(l.count)}</b>
						{#if l.bid > 0}
							<button class="wanted" onclick={() => game.open({ kind: 'item', name: l.name, tab: 'bids' })}>
								📥 Wanted at ${num(l.bid)}, tap to sell
							</button>
						{:else}
							<small class={st.tone}>{st.text}</small>
						{/if}
						<small>{l.market ?? 'Market'}{l.city ? `, ${l.city}` : ''}</small>
					</span>
					<label class="price"><span>$</span><input type="number" min="1" bind:value={prices[l.id]} /></label>
				</div>
				{#if l.sellers > 0}
					<div class="bar"><span style:left="{pos(l, prices[l.id] ?? l.price)}%"></span></div>
					<div class="ends muted"><span>lowest ${num(l.min)}</span><span>avg ${num(l.average)}</span><span>high ${num(l.max)}</span></div>
				{/if}
				<div class="acts">
					{#if l.min > 0}<button class="secondary small" onclick={() => (prices[l.id] = Math.max(1, l.rank === 1 ? l.min : l.min - 1))}>Lowest</button>{/if}
					{#if l.average > 0}<button class="secondary small" onclick={() => (prices[l.id] = l.average)}>Avg</button>{/if}
					{#if l.price > 0}<button class="secondary small" onclick={() => setPrice(l.id, 0, 'Taken off sale')}>Stop</button>{/if}
					{#if l.price > 0}<button class="secondary small" onclick={() => game.open({ kind: 'post', tradeId: l.id })}>📣 Post</button>{/if}
					<span class="grow"></span>
					<button class="small" onclick={() => setPrice(l.id, prices[l.id] ?? 1, l.price > 0 ? 'Price set' : 'On sale')}>{l.price > 0 ? 'Save' : 'Sell'}</button>
				</div>
			</div>
		{/each}
		{#if bids.length}
			<h3>Your buy offers</h3>
			{#each bids as b (b.id)}
				<button class="line tile offerline" onclick={() => game.open({ kind: 'item', name: b.name, tab: 'bids' })}>
					<span class="e">{emoji(b.name)}</span>
					<span class="grow">
						<b>{itemLabel(b.name)}, {num(b.total - b.count)} of {num(b.total)} bought</b>
						<small>${num(b.price)} each, to {b.market ?? 'Market'}</small>
					</span>
				</button>
			{/each}
		{/if}
	{/if}
</Sheet>

<style>
	.scroll {
		flex-wrap: nowrap;
		overflow-x: auto;
		scrollbar-width: none;
	}
	.chip {
		flex: none;
	}
	h3 {
		margin: var(--s-2) 0 0;
		font-size: var(--t-md);
	}
	.line {
		display: flex;
		align-items: center;
		gap: var(--s-3);
	}
	.tile {
		background: var(--tile);
		box-shadow: var(--tile-shadow);
		border-radius: var(--r-sm);
		padding: var(--s-3);
	}
	.e {
		font-size: 26px;
	}
	.grow {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}
	small {
		color: var(--c-text-2);
		font-size: var(--t-xs);
	}
	small.good {
		color: var(--c-good);
		font-weight: 700;
	}
	small.bad {
		color: var(--c-bad);
		font-weight: 700;
	}
	.wanted {
		min-height: 0;
		padding: 0;
		border: 0;
		background: none;
		box-shadow: none;
		color: var(--c-good);
		font-size: var(--t-xs);
		line-height: inherit;
		font-weight: 700;
		text-align: left;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	button.offerline {
		width: 100%;
		min-height: 0;
		border: 0;
		text-align: left;
		font-weight: inherit;
		font-size: inherit;
		color: inherit;
	}
	button.offerline b,
	button.offerline small {
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	button.card.watch {
		width: 100%;
		min-height: 0;
		text-align: left;
		font-weight: inherit;
		font-size: inherit;
		color: inherit;
		background: var(--tile);
		box-shadow: var(--tile-shadow);
		border: 1px solid rgba(255, 255, 255, 0.05);
		padding: var(--s-4);
		border-radius: var(--r-md);
	}
	/* Names are one line each (long market names get "..."), so every order card is as tall as
	   the loading one. */
	.watch .grow > * {
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.eta {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
	}
	button.small {
		min-height: 32px;
		padding: 0 var(--s-4);
		font-size: var(--t-sm);
		flex: none;
	}
	.stats2 {
		display: grid;
		grid-template-columns: 1.3fr 1fr 1fr;
		gap: var(--s-2);
	}
	.stats2 .tile {
		display: flex;
		flex-direction: column;
	}
	/* Keep emoji fallback fonts from changing the row height when prices load. */
	.stats2 b, .card .grow small, .wanted {
		line-height: 1.5;
	}
	.stats2 b {
		font-size: var(--t-lg);
	}
	.earned b {
		color: var(--c-amber);
	}
	.price {
		display: flex;
		align-items: center;
		gap: 2px;
		background: var(--c-well);
		border-radius: var(--r-xs);
		padding: 0 var(--s-3);
	}
	.price span {
		color: var(--c-text-2);
	}
	.price input {
		width: 72px;
		background: none;
		border: 0;
		box-shadow: none;
		text-align: right;
		font-weight: 800;
		padding: 8px 0;
	}
	.bar {
		position: relative;
		height: 6px;
		border-radius: var(--r-pill);
		background: linear-gradient(90deg, var(--c-good), var(--c-amber) 55%, var(--c-bad));
	}
	.bar span {
		position: absolute;
		top: -4px;
		width: 4px;
		height: 14px;
		margin-left: -2px;
		border-radius: 2px;
		background: #fff;
		box-shadow: 0 0 0 2px var(--c-well);
	}
	.ends {
		display: flex;
		justify-content: space-between;
		font-size: var(--t-xs);
	}
	/* One row, scrolling sideways if the buttons don't fit: a second row would make the card's
	   height depend on its price, so the loading card couldn't match it. */
	.acts {
		display: flex;
		overflow-x: auto;
		scrollbar-width: none;
		align-items: center;
		gap: var(--s-2);
	}
	.acts .grow {
		flex: 1;
	}
	.acts button {
		flex: none;
		padding: 0 8px;
	}
	@media (max-width: 370px) {
		.acts { gap: 4px; }
		.acts button { font-size: 12px; padding: 0 5px; }
	}
</style>
