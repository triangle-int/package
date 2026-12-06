<script lang="ts">
	import { boosterItems, config } from '@package/game';
	import { post } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { until } from '#lib/format.ts';
	import Sheet from '../Sheet.svelte';
	import { buyGems, haptic, telegram, telegramInfo, type GemPack } from '#lib/telegram.ts';

	// Gem packs for Telegram Stars, only inside the Telegram Mini App.
	let packs = $state<GemPack[]>([]);
	$effect(() => {
		if ($telegram.active) telegramInfo().then((i) => (packs = i.payments ? i.packs : []));
	});
	async function buy(p: GemPack) {
		try {
			const status = await buyGems(p.id);
			if (status === 'paid') {
				haptic('success');
				game.toast(`+◆ ${p.gems}`, 'good');
				setTimeout(() => game.loadMe().catch(() => {}), 1500);
			} else if (status === 'failed') game.toast('Payment failed', 'error');
		} catch (e) {
			game.fail(e);
		}
	}

	const owned = (name: string) =>
		(game.me?.inventory.storages ?? []).reduce((s, st) => s + (st.items.find((i) => i.name === name)?.count ?? 0), 0);
	const active = (name: string) => game.me?.boosters.find((b) => b.type === name && new Date(b.endsAt).getTime() > Date.now());
</script>

<Sheet title="Boosters">
	{#if packs.length}
		<div class="card">
			<div class="row"><span class="grow">Get gems with Telegram Stars</span></div>
			<div class="packs">
				{#each packs as p (p.id)}
					<button class="secondary" onclick={() => buy(p)}>◆ {p.gems} · ⭐ {p.stars}</button>
				{/each}
			</div>
		</div>
	{/if}
	<p class="muted">Each lasts {config.boosterDuration} hours. Activating another adds time.</p>
	{#each boosterItems as b (b.name)}
		{@const on = active(b.name)}
		<div class="card">
			<div class="row">
				<span class="e">{b.emoji}</span>
				<span class="grow">{(b.description ?? '').replace('{duration}', `${config.boosterDuration}h`)}</span>
			</div>
			{#if on}<p class="good">Active, {until(on.endsAt)} left</p>{/if}
			<div class="row">
				<button class="secondary" onclick={() => game.act(post('/api/boosters/buy', { name: b.name }), 'Bought: it’s in your storage')}>
					Buy for ◆ {b.price}
				</button>
				<button disabled={owned(b.name) < 1} onclick={() => game.act(post('/api/boosters/activate', { name: b.name }), 'Activated')}>
					Activate ({owned(b.name)})
				</button>
			</div>
		</div>
	{/each}
</Sheet>

<style>
	.e {
		flex: none !important;
		font-size: 26px;
	}
	.grow {
		flex: 1;
		font-size: 14px;
	}
	.packs {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.good {
		color: var(--c-good);
		margin: 0;
		font-size: 13px;
	}
</style>
