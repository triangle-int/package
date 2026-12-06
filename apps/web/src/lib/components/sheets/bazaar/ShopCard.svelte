<script lang="ts">
	import { post } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { emoji, itemLabel, num } from '#lib/format.ts';
	import type { Shop } from '#lib/types.ts';
	import Ava from './Ava.svelte';

	let { shop, hero = false }: { shop: Shop; hero?: boolean } = $props();
	const mine = $derived(shop.id === game.me?.id);
	const isNew = $derived(Date.now() - new Date(shop.createdAt).getTime() < 7 * 86400_000 || shop.sales < 5);
	const line = $derived(
		[shop.rating ? `⭐ ${shop.rating}` : isNew ? '🌱 New shop' : 'No ratings yet', shop.sales > 0 ? `${num(shop.sales)} sales` : '', shop.city ?? '']
			.filter(Boolean)
			.join('   ')
	);
</script>

<div class="card shop" class:hero class:mine>
	{#if hero}<span class="tag">🏆 Top seller here</span>{/if}
	<div class="head">
		<button class="who" onclick={() => game.open({ kind: 'shop', id: shop.id })}>
			<Ava avatar={shop.avatar} size={hero ? 48 : 40} />
			<span class="name">
				<b>{shop.nickname}{mine ? ' (you)' : ''}</b>
				<small>{line}</small>
			</span>
		</button>
		{#if !mine}
			<button
				class="small"
				class:secondary={shop.following}
				onclick={() => game.act(post(`/api/bazaar/shops/${shop.id}/follow`, { on: !shop.following }), shop.following ? 'Unfollowed' : 'Following')}
			>
				{shop.following ? 'Following' : 'Follow'}
			</button>
		{/if}
	</div>
	<div class="goods">
		{#each shop.goods.slice(0, 3) as g (g.id)}
			<button class="good" onclick={() => game.open({ kind: 'item', name: g.name })}>
				<span class="e">{emoji(g.name)}</span>
				<small>{itemLabel(g.name)}</small>
				<b>${num(g.price)}</b>
			</button>
		{/each}
		{#if shop.listed > 3}
			<button class="good more" onclick={() => game.open({ kind: 'shop', id: shop.id })}>+{shop.listed - 3}<small>more</small></button>
		{/if}
	</div>
</div>

<style>
	.shop {
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
	}
	.hero {
		box-shadow: 0 0 0 1px color-mix(in srgb, var(--c-amber) 50%, transparent), var(--tile-shadow);
	}
	.mine {
		box-shadow: 0 0 0 1px color-mix(in srgb, var(--c-amber) 35%, transparent);
	}
	.tag {
		align-self: flex-start;
		font-size: var(--t-xs);
		font-weight: 800;
		color: var(--c-amber);
	}
	.head {
		display: flex;
		align-items: center;
		gap: var(--s-3);
	}
	.who {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: var(--s-3);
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
	.name b {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	small {
		color: var(--c-text-2);
		font-size: var(--t-xs);
		white-space: pre;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	button.small {
		min-height: 32px;
		padding: 0 var(--s-4);
		font-size: var(--t-sm);
		flex: none;
	}
	.goods {
		display: grid;
		grid-template-columns: repeat(4, 1fr);
		gap: var(--s-2);
	}
	.good {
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
	}
	.good small {
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		max-width: 100%;
	}
	.good .e {
		font-size: 24px;
	}
	.more {
		justify-content: center;
		font-weight: 800;
	}
</style>
