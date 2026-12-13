<script lang="ts">
	import { untrack } from 'svelte';
	import { get, post } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { duration, emoji, itemLabel, num } from '#lib/format.ts';
	import type { Bid, ItemOffers, Market, Offer } from '#lib/types.ts';
	import Sheet from '../Sheet.svelte';
	import Select from '../Select.svelte';
	import Ava from './bazaar/Ava.svelte';

	type Tab = 'sellers' | 'bids';
	let { name, to: initialTo, tab: initialTab }: { name: string; to?: number; tab?: Tab } = $props();
	let to = $state<number | undefined>(untrack(() => initialTo));
	let tab = $state<Tab>(untrack(() => initialTab ?? 'sellers'));
	let data = $state<ItemOffers | null>(null);
	let markets = $state<Market[]>([]);
	let picked = $state<number | null>(null);
	let count = $state(1);

	$effect(() => {
		get<Market[]>('/api/bazaar/home').then((m) => (markets = m), () => {});
	});
	$effect(() => {
		game.version;
		const q = to ? `?to=${to}` : '';
		get<ItemOffers>(`/api/bazaar/items/${encodeURIComponent(name)}${q}`).then(
			(d) => {
				data = d;
				if (picked == null || !d.offers.some((o) => o.id === picked)) picked = d.offers.find((o) => o.seller.id !== game.me?.id)?.id ?? null;
				if (pickedBid == null || !d.bids.some((b) => b.id === pickedBid && b.lot)) pickedBid = d.bids.find((b) => b.lot)?.id ?? null;
				if (bidPrice == null) bidPrice = Math.max(1, d.bids.reduce((m, b) => Math.max(m, b.price), 0) || d.average || d.statePrice || 1);
			},
			(e) => game.fail(e)
		);
	});

	const groups = $derived.by(() => {
		const offers = data?.offers ?? [];
		return [
			{ mode: 'here', title: '📍 Here', hint: 'Ready now', list: offers.filter((o) => o.mode === 'here') },
			{ mode: 'truck', title: '🚚 Elsewhere in the city', hint: 'Delivered by truck, free', list: offers.filter((o) => o.mode === 'truck') },
			{ mode: 'plane', title: '✈️ Other cities', hint: 'Flown in, free but slow', list: offers.filter((o) => o.mode === 'plane') }
		].filter((g) => g.list.length > 0);
	});
	const offer = $derived(data?.offers.find((o) => o.id === picked) ?? null);
	const maxCount = $derived(offer ? Math.min(offer.count, Math.floor((game.me?.money ?? 0) / Math.max(1, offer.price))) : 0);
	$effect(() => {
		if (offer && count > offer.count) count = offer.count;
		if (count < 1) count = 1;
	});
	const marketOptions = $derived(
		markets.map((m) => ({ value: String(m.id), label: m.name, building: 'market', hint: m.metres != null ? `${(m.metres / 1000).toFixed(1)} km` : undefined }))
	);
	const vs = (o: Offer) => (data && data.average > 0 ? Math.round(((o.price - data.average) / data.average) * 100) : 0);

	// ---- Buy offers: ask for goods at your price, or sell into someone else's.
	let pickedBid = $state<number | null>(null);
	let sellCount = $state(1);
	let bidCount = $state(10);
	let bidPrice = $state<number | null>(null);
	const myBids = $derived((data?.bids ?? []).filter((b) => b.buyer.id === game.me?.id));
	const otherBids = $derived((data?.bids ?? []).filter((b) => b.buyer.id !== game.me?.id));
	const topBid = $derived(otherBids[0]?.price ?? 0);
	const bidTotal = $derived(Math.max(0, Math.round(bidCount || 0)) * Math.max(0, Math.round(bidPrice ?? 0)));
	const bid = $derived(otherBids.find((b) => b.id === pickedBid) ?? null);
	const sellMax = $derived(bid?.lot ? Math.min(bid.count, bid.lot.count) : 0);
	$effect(() => {
		if (bid && sellCount > sellMax) sellCount = Math.max(1, sellMax);
		if (sellCount < 1) sellCount = 1;
	});
	const haveHere = $derived((game.me?.inventory.market ?? []).filter((g) => g.name === name).reduce((s, g) => s + g.count, 0));

	async function placeBid() {
		if (!data || bidTotal <= 0) return;
		await game.act(
			post('/api/bids', { name, count: Math.round(bidCount), price: Math.round(bidPrice ?? 0), marketId: data.to.id }),
			`📥 Offer placed, $${num(bidTotal)} held`,
			'cash'
		);
	}
	const cancelBid = (b: Bid) => game.act(post(`/api/bids/${b.id}/cancel`, {}), `Offer cancelled, $${num(b.count * b.price)} back`);
	async function sellToBid() {
		if (!bid?.lot) return;
		await game.act(
			post(`/api/bids/${bid.id}/sell`, { tradeId: bid.lot.tradeId, count: sellCount }),
			`💵 Sold ${num(sellCount)} for $${num(sellCount * bid.price)}`,
			'cash'
		);
	}

	async function buy() {
		if (!offer || !data) return;
		const r = await game.act(
			post(`/api/trades/${offer.id}/buy`, { count, toMarketId: data.to.id }),
			offer.mode === 'here' ? `Bought ${count} ${itemLabel(name)}` : `Ordered, arrives in ${duration(offer.seconds)}`,
			'cash'
		);
		if (r && offer.mode !== 'here') game.open({ kind: 'bazaar', tab: 'orders' });
	}
</script>

<Sheet title={itemLabel(name)} {tab}>
	{#snippet tabs()}
		<button class:on={tab === 'sellers'} aria-pressed={tab === 'sellers'} onclick={() => (tab = 'sellers')}>Sellers</button>
		<button class:on={tab === 'bids'} aria-pressed={tab === 'bids'} onclick={() => (tab = 'bids')}>Buy offers</button>
	{/snippet}

	<div class="hero">
		<span class="e">{emoji(name)}</span>
		<div class="grow">
			{#if data}
				<b>{data.offers.length > 0 ? `from $${num(data.min)}` : 'Nobody sells this yet'}</b>
				<small>
					{data.average > 0 ? `avg $${num(data.average)}` : ''}{data.statePrice ? `   state buys at $${num(data.statePrice)}` : ''}
				</small>
			{:else}
				<b><span class="sk t">from $100</span></b>
				<small><span class="sk t">avg $100</span></small>
			{/if}
		</div>
	</div>
	{#if data}
		<Select
			label="Deliver to"
			value={String(data.to.id)}
			options={marketOptions.length ? marketOptions : [{ value: String(data.to.id), label: data.to.name, building: 'market' }]}
			onchange={(v) => (to = Number(v))}
		/>
	{/if}
	{#if !data}
		<div class="sk"><Select label="Deliver to" value="" options={[{ value: '', label: 'Market', building: 'market' }]} onchange={() => {}} /></div>
	{/if}
	{#if tab === 'sellers'}
		{#if !data}
			<div class="group"><h3><span class="sk t">Here</span></h3><small><span class="sk t">Ready now</span></small></div>
			{#each { length: 3 } as _, i (i)}
				<div class="offer sk">
					<span class="ph"></span>
					<span class="grow"><b>Seller</b><small>Market</small></span>
					<span class="price"><b>$100</b><small>x10</small></span>
				</div>
			{/each}
			<div class="buybar">
				<div class="qty">
					<button class="secondary sk" disabled>-</button>
					<input class="sk" type="number" disabled />
					<button class="secondary sk" disabled>+</button>
					<button class="link sk t" disabled>Max</button>
				</div>
				<button class="buy sk" disabled>Buy</button>
				<small class="when"><span class="sk t">Yours right away at this market</span></small>
			</div>
		{/if}
		{#each groups as g (g.mode)}
			<div class="group">
				<h3>{g.title}</h3>
				<small>{g.hint}</small>
			</div>
			{#each g.list as o (o.id)}
				{@const own = o.seller.id === game.me?.id}
				<button class="offer" class:on={picked === o.id} disabled={own} onclick={() => (picked = o.id)}>
					<Ava avatar={o.seller.avatar} size={36} />
					<span class="grow">
						<b>{o.seller.nickname}{own ? ' (you)' : ''}</b>
						<small>
							{o.seller.rating ? `⭐ ${o.seller.rating}  ` : ''}{o.market ?? 'Market'}{o.city && o.mode === 'plane' ? `, ${o.city}` : ''}
						</small>
					</span>
					<span class="price">
						<b>${num(o.price)}</b>
						<small>{o.mode === 'here' ? `x${num(o.count)}` : `x${num(o.count)}  ${duration(o.seconds)}`}</small>
						{#if vs(o) <= -10}<small class="good">{vs(o)}%</small>{/if}
					</span>
				</button>
			{/each}
		{/each}
		{#if data && data.offers.length === 0}
			<p class="muted">No player sells {itemLabel(name)} right now. Check back later or follow shops to see new goods first.</p>
		{/if}
		{#if offer}
			<div class="buybar">
				<div class="qty">
					<button class="secondary" onclick={() => (count = Math.max(1, count - 1))}>-</button>
					<input type="number" min="1" max={offer.count} aria-label="Buy quantity" bind:value={count} />
					<button class="secondary" onclick={() => (count = Math.min(offer.count, count + 1))}>+</button>
					<button class="link" onclick={() => (count = Math.max(1, maxCount))}>Max</button>
				</div>
				<button class="buy" disabled={count < 1 || count * offer.price > (game.me?.money ?? 0)} onclick={buy}>
					Buy {num(count)} for ${num(count * offer.price)}
				</button>
				<small class="when">
					{offer.mode === 'here' ? 'Yours right away at this market' : `Arrives at ${data?.to.name} in ${duration(offer.seconds)}`}
				</small>
			</div>
		{/if}
	{:else}
		{#if !data}
			<div class="group"><h3><span class="sk t">Who's buying</span></h3><small><span class="sk t">Best price first</span></small></div>
			{#each { length: 2 } as _, i (i)}
				<div class="offer sk">
					<span class="ph"></span>
					<span class="grow"><b>Buyer</b><small>Market</small></span>
					<span class="price"><b>$100</b><small>wants 10</small></span>
				</div>
			{/each}
			<div class="card sk">
				<b>Place a buy offer</b>
				<small class="hint">Sellers fill it at your price. The money is held now, and you get back whatever is left if you cancel.</small>
				<div class="form"><label>How many<input type="number" disabled /></label><label>Price each, $<input type="number" disabled /></label></div>
				<div class="chips"><button class="chip" disabled>Avg $100</button></div>
				<button class="buy" disabled>Place offer, hold $1,000</button>
				<small class="when">Goods come to Market</small>
			</div>
		{:else}
			<div class="group">
				<h3>Who's buying</h3>
				<small>{haveHere > 0 ? `You have ${num(haveHere)} in markets` : 'Best price first'}</small>
			</div>
			{#if otherBids.length === 0}
				<p class="muted">Nobody wants {itemLabel(name)} right now. Place an offer below and sellers will come to you.</p>
			{/if}
			{#each otherBids as b (b.id)}
				<button class="offer" class:on={pickedBid === b.id} onclick={() => (pickedBid = b.id)}>
					<Ava avatar={b.buyer.avatar} size={36} />
					<span class="grow">
						<b>{b.buyer.nickname}</b>
						<small>{b.market ?? 'Market'}{b.city ? `, ${b.city}` : ''}</small>
					</span>
					<span class="price">
						<b>${num(b.price)}</b>
						<small>wants {num(b.count)}</small>
					</span>
				</button>
			{/each}
			{#if bid}
				<div class="buybar flat">
					{#if bid.lot}
						<div class="qty">
							<button class="secondary" onclick={() => (sellCount = Math.max(1, sellCount - 1))}>-</button>
							<input type="number" min="1" max={sellMax} aria-label="Sell quantity" bind:value={sellCount} />
							<button class="secondary" onclick={() => (sellCount = Math.min(sellMax, sellCount + 1))}>+</button>
							<button class="link" onclick={() => (sellCount = Math.max(1, sellMax))}>Max</button>
						</div>
						<button class="buy" disabled={sellCount < 1 || sellCount > sellMax} onclick={sellToBid}>
							Sell {num(sellCount)} for ${num(sellCount * bid.price)}
						</button>
						<small class="when">
							From {bid.lot.market ?? 'your market'}{bid.lot.mode === 'here' ? ', handed over at once' : `, arrives in ${duration(bid.lot.seconds)}`}. Paid now.
						</small>
					{:else}
						<small class="when">You have no {itemLabel(name)} in a market. Ship some to one by truck to sell into offers.</small>
					{/if}
				</div>
			{/if}
			{#if myBids.length}
				<div class="group"><h3>Your offers</h3></div>
				{#each myBids as b (b.id)}
					<div class="offer mine">
						<span class="e2">📥</span>
						<span class="grow">
							<b>{num(b.total - b.count)} of {num(b.total)} bought</b>
							<small>${num(b.price)} each, to {b.market ?? 'Market'}</small>
						</span>
						<button class="secondary small" onclick={() => cancelBid(b)}>Cancel</button>
					</div>
				{/each}
			{/if}
			<div class="card">
				<b>📥 Place a buy offer</b>
				<small class="hint">Sellers fill it at your price. The money is held now, and you get back whatever is left if you cancel.</small>
				<div class="form">
					<label>How many<input type="number" min="1" bind:value={bidCount} /></label>
					<label>Price each, $<input type="number" min="1" bind:value={bidPrice} /></label>
				</div>
				<div class="chips">
					{#if topBid > 0}<button class="chip" onclick={() => (bidPrice = topBid + 1)}>Top offer +1</button>{/if}
					{#if data.average > 0}<button class="chip" onclick={() => (bidPrice = data!.average)}>Avg ${num(data.average)}</button>{/if}
					{#if data.min > 0}<button class="chip" onclick={() => (bidPrice = data!.min)}>Lowest ${num(data.min)}</button>{/if}
				</div>
				<button class="buy" disabled={bidTotal <= 0 || bidTotal > (game.me?.money ?? 0)} onclick={placeBid}>
					Place offer, hold ${num(bidTotal)}
				</button>
				<small class="when">Goods come to {data.to.name}</small>
			</div>
		{/if}
	{/if}
</Sheet>

<style>
	.hero {
		display: flex;
		align-items: center;
		gap: var(--s-3);
	}
	.hero .e {
		font-size: 40px;
	}
	.hero b {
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
	small.good {
		color: var(--c-good);
		font-weight: 800;
	}
	.group {
		display: flex;
		align-items: baseline;
		gap: var(--s-2);
		margin-top: var(--s-2);
	}
	h3 {
		margin: 0;
		font-size: var(--t-md);
	}
	.offer {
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
	.offer.on {
		box-shadow: 0 0 0 2px var(--c-amber);
	}
	.offer:disabled {
		opacity: 0.55;
	}
	.ph {
		flex: none;
		width: 36px;
		height: 36px;
	}
	.price {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
	}
	.buybar {
		position: sticky;
		bottom: 0;
		display: flex;
		flex-direction: column;
		gap: var(--s-2);
		padding-top: var(--s-2);
		background: linear-gradient(transparent, var(--c-surface-lo) 30%);
	}
	.qty {
		display: flex;
		align-items: center;
		gap: var(--s-2);
	}
	.qty button {
		min-height: 36px;
		width: 40px;
		padding: 0;
	}
	.qty button.link {
		width: auto;
	}
	.qty input {
		flex: 1;
		text-align: center;
		font-weight: 800;
	}
	.when {
		text-align: center;
		white-space: normal;
	}
	.card {
		display: flex;
		flex-direction: column;
		gap: var(--s-2);
		padding: var(--s-3);
		background: var(--tile);
		box-shadow: var(--tile-shadow);
		border-radius: var(--r-sm);
	}
	.hint {
		white-space: normal;
	}
	.form {
		display: flex;
		gap: var(--s-2);
	}
	.form label {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: var(--s-1);
		font-size: var(--t-xs);
		color: var(--c-text-2);
	}
	.form input {
		width: 100%;
		min-width: 0;
		box-sizing: border-box;
		text-align: center;
		font-weight: 800;
	}
	.e2 {
		font-size: 26px;
		width: 36px;
		text-align: center;
	}
	.buybar.flat {
		position: static;
		background: none;
	}
	.offer.mine {
		cursor: default;
	}
</style>
