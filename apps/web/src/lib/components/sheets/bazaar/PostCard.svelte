<script lang="ts">
	import { postText } from '@package/game';
	import { post } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { ago, emoji, itemLabel, num } from '#lib/format.ts';
	import type { FeedPost } from '#lib/types.ts';
	import Ava from './Ava.svelte';

	let { p, own = false, promoteButton = true }: { p: FeedPost; own?: boolean; promoteButton?: boolean } = $props();
	const text = $derived(postText(p.template, { item: p.name, market: p.market, city: p.city, price: p.price, count: p.count }));
	const promoLive = $derived(!!p.promoUntil && new Date(p.promoUntil).getTime() > game.now);
	const priceNow = $derived(p.onSale ? (p.livePrice ?? p.price) : null);
</script>

<div class="card post" class:promoted={p.promoted}>
	<div class="head">
		<button class="who" onclick={() => game.open({ kind: 'shop', id: p.author.id })}>
			<Ava avatar={p.author.avatar} size={36} />
			<span class="name">
				<b>{p.author.nickname}</b>
				<small>{p.author.rating ? `⭐ ${p.author.rating}   ` : ''}{p.city ?? ''}   {ago(p.createdAt, game.now)}</small>
			</span>
		</button>
		{#if p.promoted}
			<span class="tag amber">📣 Promoted</span>
		{:else if p.slot === 'newShop'}
			<span class="tag green">🌱 New shop</span>
		{:else if own && promoLive}
			<span class="tag amber">📣 Until {new Date(p.promoUntil!).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</span>
		{:else if !own && !p.author.following}
			<button class="small secondary" onclick={() => game.act(post(`/api/bazaar/shops/${p.author.id}/follow`, { on: true }), 'Following')}>Follow</button>
		{/if}
	</div>
	<p class="text">{text}</p>
	<button class="good" disabled={!p.onSale && !own} onclick={() => game.open({ kind: 'item', name: p.name })}>
		<span class="e">{emoji(p.name)}</span>
		<span class="grow">
			<b>{itemLabel(p.name)}</b>
			<small>{p.market ?? 'Market'}{p.onSale ? `   x${num(p.liveCount)} left` : ''}</small>
		</span>
		{#if priceNow != null}
			<span class="price">
				<b>${num(priceNow)}</b>
				{#if priceNow < p.price}<small class="was">${num(p.price)}</small>{/if}
			</span>
		{:else}
			<small>Sold out</small>
		{/if}
	</button>
	{#if own && promoteButton && !promoLive && p.onSale}
		<button class="secondary" onclick={() => game.open({ kind: 'post', id: p.id })}>📣 Promote</button>
	{/if}
</div>

<style>
	.post {
		display: flex;
		flex-direction: column;
		gap: var(--s-2);
	}
	.promoted {
		box-shadow: 0 0 0 1px color-mix(in srgb, var(--c-amber) 50%, transparent), var(--tile-shadow);
	}
	.head {
		display: flex;
		align-items: center;
		gap: var(--s-2);
	}
	.who {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: var(--s-2);
		background: none;
		box-shadow: none;
		border: 0;
		padding: 0;
		min-height: 0;
		text-align: left;
		color: inherit;
	}
	.name {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}
	small {
		color: var(--c-text-2);
		font-size: var(--t-xs);
		white-space: pre;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.tag {
		flex: none;
		font-size: var(--t-xs);
		font-weight: 800;
		padding: 3px var(--s-2);
		border-radius: var(--r-pill);
		background: var(--c-well);
	}
	.amber {
		color: var(--c-amber);
	}
	.green {
		color: var(--c-good);
	}
	.text {
		margin: 0;
		font-size: var(--t-md);
		font-weight: 600;
	}
	button.small {
		min-height: 30px;
		padding: 0 var(--s-3);
		font-size: var(--t-sm);
		flex: none;
	}
	.good {
		display: flex;
		align-items: center;
		gap: var(--s-3);
		padding: var(--s-2) var(--s-3);
		min-height: 0;
		background: var(--c-well);
		box-shadow: none;
		border: 0;
		border-radius: var(--r-sm);
		color: inherit;
		font-weight: 400;
	}
	.good:disabled {
		opacity: 0.55;
	}
	.e {
		font-size: 26px;
	}
	.grow {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		text-align: left;
	}
	.price {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
	}
	.price b {
		color: var(--c-amber);
	}
	.was {
		text-decoration: line-through;
	}
</style>
