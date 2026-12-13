<script lang="ts">
	import Slider from '../Slider.svelte';
	import { untrack } from 'svelte';
	import { POST_TEMPLATES, PROMO, postText } from '@package/game';
	import { get, post } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { num } from '#lib/format.ts';
	import type { FeedPost, MyPosts, MyShop, PostTemplate, PromoAudience, PromoQuote } from '#lib/types.ts';
	import Sheet from '../Sheet.svelte';
	import PostCard from './bazaar/PostCard.svelte';
	import { placeholderPost } from '#lib/placeholders.ts';

	let { tradeId, id: initialId }: { tradeId?: number; id?: number } = $props();
	let id = $state<number | undefined>(untrack(() => initialId));

	let mine = $state<MyPosts | null>(null);
	let shop = $state<MyShop | null>(null);
	$effect(() => {
		game.version;
		get<MyPosts>('/api/bazaar/posts').then((d) => (mine = d), (e) => game.fail(e));
		if (tradeId) get<MyShop>('/api/bazaar/mine').then((d) => (shop = d), (e) => game.fail(e));
	});

	// ---- Write a post
	const listing = $derived(shop?.listings.find((l) => l.id === tradeId) ?? null);
	let template = $state<PostTemplate>('fresh');
	const templates = Object.keys(POST_TEMPLATES) as PostTemplate[];
	const preview = (t: PostTemplate) =>
		listing ? postText(t, { item: listing.name, market: listing.market, city: listing.city, price: listing.price, count: listing.count }) : '';
	async function publish() {
		if (!tradeId) return;
		const r = await game.act(post<{ id: number }>('/api/bazaar/posts', { tradeId, template }), 'Posted to the feed', 'notification');
		if (r) id = r.id;
	}

	const countryName = (code: string | null) => {
		try {
			return code ? (new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code) : 'Country';
		} catch {
			return code ?? 'Country';
		}
	};

	// ---- Promote it
	const current = $derived<FeedPost | null>(mine?.posts.find((p) => p.id === id) ?? null);
	let hours = $state(3);
	let audience = $state<PromoAudience>('city');
	let quote = $state<PromoQuote | null>(null);
	$effect(() => {
		if (!id) return;
		const h = hours;
		let currentRequest = true;
		get<PromoQuote>(`/api/bazaar/posts/${id}/quote?hours=${h}`).then((q) => {
			if (currentRequest) quote = q;
		}, () => {});
		return () => { currentRequest = false; };
	});
	const audiences = $derived(
		quote
			? [
					{ id: 'city' as const, e: '🏙️', label: quote.city.name ?? 'Your city', hint: 'Everyone in the city', ...quote.city },
					{ id: 'country' as const, e: '🗺️', label: countryName(quote.country.name), hint: 'The whole country', ...quote.country },
					{ id: 'followers' as const, e: '👥', label: 'Followers', hint: `${num(quote.followers.followers)} following you`, ...quote.followers }
				]
			: []
	);
	const picked = $derived(audiences.find((a) => a.id === audience));
	const quoted = $derived(quote?.hours === hours);
	async function promote() {
		if (!id || !quoted) return;
		const r = await game.act(post(`/api/bazaar/posts/${id}/promote`, { audience, hours }), 'Promoted', 'cash');
		if (r) game.open({ kind: 'bazaar', tab: 'feed' });
	}
</script>

<Sheet title={id ? 'Promote post' : 'New post'}>
	{#if !id}
		{#if !listing}
			<p class="muted"><span class="sk t">Pick a line for your goods. Buyers in your city and your followers will see it.</span></p>
			<div class="tpls">
				{#each templates as t (t)}<button class="tpl sk" disabled>Fresh goods in stock at the market</button>{/each}
			</div>
			<button class="sk" disabled>Post</button>
		{:else}
			<p class="muted">Pick a line for your {listing.name.replace(/_/g, ' ')}. Buyers in your city and your followers will see it.</p>
			<div class="tpls">
				{#each templates as t (t)}
					<button class="tpl" class:on={template === t} onclick={() => (template = t)}>{preview(t)}</button>
				{/each}
			</div>
			<button disabled={!mine || mine.left === 0} onclick={publish}>
				{mine && mine.left === 0 ? 'No posts left today' : `Post   ${mine?.left ?? 0} of ${mine?.perDay ?? 0} left today`}
			</button>
		{/if}
	{:else if current}
		<PostCard p={current} own promoteButton={false} />
		<h3>Who sees it on top</h3>
		<div class="aud">
			{#each audiences as a (a.id)}
				<button class="opt" class:on={audience === a.id} onclick={() => (audience = a.id)}>
					<span class="e">{a.e}</span>
					<b>{a.label}</b>
					<small>{a.hint}</small>
					<b class="cost">${num(a.cost)}</b>
					{#if a.running > 0}<small class="busy">{a.running} running</small>{/if}
				</button>
			{/each}
		</div>
		<div class="hours">
			<span>For <b>{hours} h</b></span>
			<Slider label="Promotion hours" min={PROMO.minHours} max={PROMO.maxHours} bind:value={hours} />
		</div>
		<p class="muted small">Price goes up when more shops promote to the same people.</p>
		<button disabled={!quoted || !picked || picked.cost > (game.me?.money ?? 0)} onclick={promote}>
			Promote for ${num(picked?.cost ?? 0)}
		</button>
		<button class="secondary" onclick={() => game.open({ kind: 'bazaar', tab: 'feed' })}>Not now</button>
	{:else}
		<div class="sk box"><PostCard p={placeholderPost} own promoteButton={false} /></div>
		<h3>Who sees it on top</h3>
		<div class="aud">
			{#each { length: 3 } as _, i (i)}
				<div class="opt sk"><span class="e">📣</span><b>City</b><small>Buyers here</small><b class="cost">$100</b></div>
			{/each}
		</div>
		<div class="hours"><span><span class="sk t">For 1 h</span></span><Slider loading label="Loading" /></div>
		<p class="muted small"><span class="sk t">Price goes up when more shops promote to the same people.</span></p>
		<button class="sk" disabled>Promote</button>
		<button class="secondary sk" disabled>Not now</button>
	{/if}
</Sheet>

<style>
	.tpls {
		display: flex;
		flex-direction: column;
		gap: var(--s-2);
	}
	.tpl {
		text-align: left;
		justify-content: flex-start;
		background: var(--tile);
		box-shadow: var(--tile-shadow);
		border: 0;
		border-radius: var(--r-sm);
		color: inherit;
		font-weight: 600;
		padding: var(--s-3);
	}
	.tpl.on,
	.opt.on {
		box-shadow: 0 0 0 2px var(--c-amber);
	}
	h3 {
		margin: var(--s-2) 0 0;
		font-size: var(--t-md);
	}
	.aud {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: var(--s-2);
	}
	.opt {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 2px;
		padding: var(--s-2);
		min-height: 0;
		background: var(--tile);
		box-shadow: var(--tile-shadow);
		border: 0;
		border-radius: var(--r-sm);
		color: inherit;
		font-weight: 400;
		text-align: center;
	}
	.opt .e {
		font-size: 22px;
	}
	.opt b {
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	small {
		color: var(--c-text-2);
		font-size: var(--t-xs);
	}
	.cost {
		color: var(--c-amber);
	}
	.busy {
		color: var(--c-bad);
	}
	.hours {
		display: flex;
		align-items: center;
		gap: var(--s-3);
	}
	.small {
		font-size: var(--t-xs);
		margin: 0;
	}
</style>
