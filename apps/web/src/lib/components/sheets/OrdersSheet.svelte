<script lang="ts">
	import { untrack } from 'svelte';
	import { BOARDS, CONTRACT, type Board } from '@package/game';
	import { get } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { avatarImage } from '#lib/images.ts';
	import { ago, emoji, itemLabel, num, until } from '#lib/format.ts';
	import type { Contract, Leaderboard, WonContract } from '#lib/types.ts';
	import Sheet from '../Sheet.svelte';
	import Gem from '../Gem.svelte';
	import { lastCount, sawCount } from '#lib/placeholders.ts';

	// City orders (delivery races) and the weekly leaderboards.
	let { tab: initial }: { tab?: 'orders' | 'board' } = $props();
	let tab = $state(untrack(() => initial ?? 'orders'));
	let board = $state<Board>('orders');
	let data = $state<{ open: Contract[]; won: WonContract[]; seasonEndsAt: string } | null>(null);
	let lb = $state<Leaderboard | null>(null);
	let now = $state(Date.now());

	$effect(() => {
		game.version;
		if (tab !== 'orders') return;
		get<typeof data>('/api/contracts').then((d) => {
			data = d;
			game.contracts = d!.open;
			sawCount('won', d!.won.length);
		}, (e) => game.fail(e));
	});
	$effect(() => {
		game.version;
		if (tab !== 'board') return;
		const b = board;
		get<Leaderboard>(`/api/season?board=${b}`).then((d) => {
			lb = d;
			sawCount(`board-${b}`, d.rows.length);
		}, (e) => game.fail(e));
	});
	$effect(() => {
		const t = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(t);
	});

	// The map already has the open orders: show them right away, then the fresh list.
	const open = $derived((data?.open ?? game.contracts).filter((c) => new Date(c.endsAt).getTime() > now));
	const medal = (place: number) => ['🥇', '🥈', '🥉'][place - 1] ?? `${place}`;
	const info = $derived(BOARDS.find((b) => b.id === board)!);
	const UNIT: Record<Board, string> = { orders: 'points', growth: 'XP', raids: 'stolen', defense: 'held' };
	const HOW: Record<Board, string> = {
		orders: 'Win a city order to get on the board.',
		growth: 'Earn experience to get on the board.',
		raids: 'Win a raid to get on the board.',
		defense: 'Hold off a raid to get on the board.'
	};

	function race(c: Contract) {
		game.open({ kind: 'send', toId: c.marketId, contractId: c.id });
	}
	function show(c: { lat: number; lng: number }) {
		game.close();
		game.lookAt = { lat: c.lat, lng: c.lng, zoom: 15 };
	}
</script>

<Sheet title={tab === 'orders' ? 'City orders' : 'Leaderboard'} {tab}>
	{#snippet tabs()}
		<button class:on={tab === 'orders'} aria-pressed={tab === 'orders'} onclick={() => (tab = 'orders')}>🏁 Orders</button>
		<button class:on={tab === 'board'} aria-pressed={tab === 'board'} onclick={() => (tab = 'board')}>🏆 This week</button>
	{/snippet}

	{#if tab === 'orders'}
		<p class="muted">
			The city needs goods at its markets. The first truck there with the goods wins the money and season points. New orders every
			{CONTRACT.everyMs / 60_000} minutes.
		</p>
		{#if !data && open.length === 0}
			{#each { length: 1 } as _, i (i)}
				<div class="order sk">
					<span class="big">📦</span>
					<span class="grow">
						<b>10 Goods</b>
						<button class="link where" tabindex="-1">Market</button>
						<span class="facts"><span>$12K</span><span>🏁 +10</span><span>⏱ 29m 59s</span><span>🚚 1 racing</span></span>
					</span>
					<button class="small">Race</button>
				</div>
			{/each}
		{/if}
		{#if data && open.length === 0}<p class="muted">No open orders right now. New ones soon.</p>{/if}
		{#each open as c (c.id)}
			<div class="order">
				<span class="big">{emoji(c.resource)}</span>
				<span class="grow">
					<b>{num(c.count)} {itemLabel(c.resource)}</b>
					<button class="link where" onclick={() => show(c)}>📍 {c.market ?? 'Market'}</button>
					<span class="facts">
						<span class="pay">${num(c.reward)}</span>
						<span>🏁 +{c.points}</span>
						<span>⏱ {until(c.endsAt, now)}</span>
						{#if c.racers}<span>🚚 {c.racers} racing</span>{/if}
					</span>
					{#if c.myEta}
						<small class="mine">Your truck: {new Date(c.myEta).getTime() > now ? `there in ${until(c.myEta, now)}` : 'arriving'}</small>
					{/if}
				</span>
				<button class="small" onclick={() => race(c)}>Race</button>
			</div>
		{/each}

		{#if !data}
			<!-- Winners load with the fresh list: hold their place so the sheet doesn't grow under the thumb. -->
			{#if lastCount('won', 6)}<h3 class="sk">Latest winners</h3>{/if}
			{#each { length: lastCount('won', 6) } as _, i (i)}
				<div class="line sk">
					<span class="ava"></span>
					<span class="grow"><b>Player</b><small class="one">$10K, 10 📦 to Market</small></span>
					<small>1h ago</small>
				</div>
			{/each}
		{/if}
		{#if data?.won.length}
			<h3>Latest winners</h3>
			{#each data.won as w (w.id)}
				<button class="line" onclick={() => (w.mine ? null : game.open({ kind: 'player', id: w.winnerId }))}>
					<img class="ava" src={avatarImage(w.avatar)} alt="" />
					<span class="grow">
						<b>{w.mine ? 'You' : w.nickname}</b>
						<small class="one">${num(w.reward)}, {num(w.count)} {emoji(w.resource)} to {w.market ?? 'a market'}</small>
					</span>
					<small>{ago(w.wonAt, now)}</small>
				</button>
			{/each}
		{/if}
	{:else}
		<div class="chips">
			{#each BOARDS.filter((b) => !b.pvp || game.me?.pvp) as b (b.id)}
				<button class="chip" class:on={board === b.id} onclick={() => (board = b.id)}>{b.emoji} {b.title}</button>
			{/each}
		</div>
		{#if !lb || lb.board !== board}
			<p class="muted"><span class="sk t">Ranked by points. The week ends in 3d 5h, and the top 3 win gems.</span></p>
			<div class="you sk"><b>You</b></div>
			{#each { length: lastCount(`board-${board}`, 5) } as _, i (i)}
				<div class="line sk">
					<span class="place">1</span>
					<span class="ava"></span>
					<span class="grow"><b>Player</b><small>Lvl 1</small></span>
					<span class="score">10</span>
				</div>
			{/each}
		{:else}
			<p class="muted">
				Ranked by {info.what}. The week ends in {until(lb.endsAt, now)}, and the top {lb.prizes.length} win gems.
			</p>
			<div class="you">
				{#if lb.me}
					<b>You: {medal(lb.me.place)}{lb.me.place > 3 ? ' place' : ''}</b>
					<span>{board === 'raids' ? '$' : ''}{num(lb.me.score)} {UNIT[board]}</span>
				{:else}
					<span class="muted">{HOW[board]}</span>
				{/if}
			</div>
			{#if lb.rows.length === 0}<p class="muted">Nobody yet this week. Be the first.</p>{/if}
			{#each lb.rows as r (r.id)}
				<button class="line" class:me={r.id === game.me?.id} onclick={() => r.id !== game.me?.id && game.open({ kind: 'player', id: r.id })}>
					<span class="place">{medal(r.place)}</span>
					<img class="ava" src={avatarImage(r.avatar)} alt="" />
					<span class="grow">
						<b>{r.nickname}</b>
						<small>Lvl {r.level + 1}{board === 'orders' ? `, ${r.wins} won` : ''}</small>
					</span>
					<span class="score">{num(r.score)}</span>
					{#if lb.prizes[r.place - 1]}<span class="prize"><Gem size={12} /> {lb.prizes[r.place - 1]}</span>{/if}
				</button>
			{/each}
			{#if lb.last.length}
				<h3>Last week</h3>
				{#each lb.last as r (r.place)}
					<div class="line">
						<span class="place">{medal(r.place)}</span>
						<img class="ava" src={avatarImage(r.avatar)} alt="" />
						<span class="grow"><b>{r.nickname}</b></span>
						<span class="score">{num(r.score)}</span>
						<span class="prize"><Gem size={12} /> {r.gems}</span>
					</div>
				{/each}
			{/if}
		{/if}
	{/if}
</Sheet>

<style>
	h3 {
		margin: var(--s-2) 0 0;
		font-size: var(--t-md);
	}
	.order,
	.line {
		display: flex;
		align-items: center;
		gap: var(--s-3);
		background: var(--tile);
		box-shadow: var(--tile-shadow);
		border-radius: var(--r-sm);
		padding: var(--s-3);
		color: var(--c-text);
		font-weight: 400;
		text-align: left;
		min-height: 0;
		width: 100%;
		box-sizing: border-box;
	}
	.line.me {
		box-shadow:
			inset 0 0 0 1.5px var(--c-amber),
			var(--tile-shadow);
	}
	.big {
		font-size: 30px;
	}
	.grow {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.grow b {
		text-transform: capitalize;
	}
	/* Long market names ("Рыбный торговый комплекс ...") stay on one line. */
	.where {
		align-self: flex-start;
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		padding: 0;
		min-height: 0;
		font-size: var(--t-xs);
		color: var(--c-text-2);
		text-align: left;
	}
	/* One line whatever the numbers: a ticking timer must not wrap the row and move the sheet. */
	.facts {
		display: flex;
		gap: 4px 10px;
		white-space: nowrap;
		overflow: hidden;
		font-variant-numeric: tabular-nums;
		font-size: var(--t-xs);
		color: var(--c-text-2);
	}
	.pay {
		color: var(--c-amber);
		font-weight: 700;
	}
	.grow b {
		overflow-wrap: anywhere;
	}
	/* One line, cut with an ellipsis: long market names don't make some rows taller. */
	small.one {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	small {
		color: var(--c-text-2);
		font-size: var(--t-xs);
	}
	small.mine {
		color: var(--c-amber);
		font-weight: 700;
	}
	button.small {
		min-height: 36px;
		padding: 0 var(--s-4);
	}
	.ava {
		width: 32px;
		height: 32px;
		border-radius: 50%;
		object-fit: cover;
		flex: none;
	}
	.place {
		width: 26px;
		text-align: center;
		font-weight: 700;
		flex: none;
	}
	.score {
		font-weight: 700;
	}
	.prize {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		font-size: var(--t-xs);
		color: var(--c-text-2);
		min-width: 40px;
		justify-content: flex-end;
	}
	.you {
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: var(--s-2) var(--s-3);
		border-radius: var(--r-sm);
		background: var(--c-well);
		font-size: var(--t-sm);
	}
</style>
