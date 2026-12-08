<script lang="ts">
	import { untrack } from 'svelte';
	import { CHAT_FREE_TEXT_LEVEL, LETTER_MAX_LENGTH, itemByName, soloBuyPrice, soloSellPrice } from '@package/game';
	import { get, post } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { ago, emoji, itemLabel, num } from '#lib/format.ts';
	import type { Letter, LetterThread, MarketGoods } from '#lib/types.ts';
	import Sheet from '../Sheet.svelte';
	import Ava from './bazaar/Ava.svelte';
	import { lastCount, sawCount } from '#lib/placeholders.ts';

	// No id: everyone you write with. With an id: your letters with that player.
	let { id }: { id?: string } = $props();

	let threads = $state<LetterThread[] | null>(null);
	let who = $state<{ id: string; nickname: string; avatar: string } | null>(null);
	let list = $state<Letter[]>([]);
	let loaded = $state(false);
	let text = $state('');
	let sending = $state(false);
	let scroller = $state<HTMLDivElement>();
	const canWrite = $derived((game.me?.level ?? 0) >= CHAT_FREE_TEXT_LEVEL);

	$effect(() => {
		if (id) {
			const other = id;
			get<{ player: typeof who; letters: Letter[] }>(`/api/letters/${other}`).then(
				(d) => {
					who = d.player;
					list = d.letters;
					loaded = true;
					game.loadUnread().catch(() => {});
					scrollDown();
				},
				(e) => game.fail(e)
			);
		} else get<{ threads: LetterThread[]; unread: number }>('/api/letters').then((d) => ((threads = d.threads), (game.unread = d.unread), sawCount('letters', d.threads.length)), (e) => game.fail(e));
	});

	// A letter sent or landed while this conversation is open: add it (theirs once it lands).
	$effect(() => {
		const l = game.lastLetter;
		if (!l || !id) return;
		const mine = l.from.id === game.me?.id;
		if ((mine && l.toId === id) || (!mine && l.from.id === id)) {
			untrack(() => {
				if (!list.some((x) => x.id === l.id)) list = [...list, l];
			});
			scrollDown();
		}
	});

	// A deal answered (by them or me): show its new state.
	$effect(() => {
		const l = game.changedLetter;
		if (!l) return;
		untrack(() => (list = list.map((x) => (x.id === l.id ? l : x))));
	});

	// ---- Offer a deal: goods from your stock in a market, a count and a price.
	let offering = $state(false);
	let pick = $state<MarketGoods | null>(null);
	let count = $state(1);
	let price = $state(1);
	const stock = $derived((game.me?.inventory.market ?? []).filter((g) => g.count > 0));
	const fair = (name: string) => {
		const i = itemByName.get(name);
		return i?.group != null && i.level != null ? Math.round((soloSellPrice(i.group, i.level) + soloBuyPrice(i.group, i.level)) / 2) : 10;
	};
	function choose(g: MarketGoods) {
		pick = g;
		count = g.count;
		price = g.price > 0 ? g.price : fair(g.name);
	}
	const okOffer = $derived(!!pick && count >= 1 && count <= pick.count && price >= 1 && Number.isInteger(count) && Number.isInteger(price));
	async function sendOffer() {
		if (!okOffer || sending || !id || !pick) return;
		sending = true;
		try {
			const l = await post<Letter>(`/api/letters/${id}`, { text: text.trim(), offer: { tradeId: pick.id, count, price } });
			text = '';
			offering = false;
			pick = null;
			if (!list.some((x) => x.id === l.id)) list = [...list, l];
			scrollDown();
		} catch (err) {
			game.fail(err);
		}
		sending = false;
	}
	async function answer(l: Letter, a: 'accept' | 'decline' | 'withdraw') {
		const ok = a === 'accept' ? `🤝 Deal! ${l.offer!.count} ${emoji(l.offer!.name)} on the way to your market` : a === 'decline' ? 'Declined' : 'Offer taken back';
		const r = await game.act(post<Letter>(`/api/letters/offer/${l.id}`, { answer: a }), ok, a === 'accept' ? 'notification' : undefined);
		if (r) list = list.map((x) => (x.id === r.id ? r : x));
	}

	function scrollDown() {
		queueMicrotask(() => requestAnimationFrame(() => scroller?.scrollTo({ top: scroller.scrollHeight })));
	}

	async function send(e: SubmitEvent) {
		e.preventDefault();
		const t = text.trim();
		if (!t || sending || !id) return;
		sending = true;
		try {
			const l = await post<Letter>(`/api/letters/${id}`, { text: t });
			text = '';
			if (!list.some((x) => x.id === l.id)) list = [...list, l];
			scrollDown();
		} catch (err) {
			game.fail(err);
		}
		sending = false;
	}
	let now = $state(Date.now());
	$effect(() => {
		const t = setInterval(() => (now = Date.now()), 500);
		return () => clearInterval(t);
	});
	const inAir = (l: Letter) => l.arrivesAt > now;
</script>

<Sheet title={id ? (who?.nickname ?? 'Letters') : 'Letters'}>
	{#if !id}
		{#if !threads}
			<div class="threads">
				{#each { length: lastCount('letters') } as _, i (i)}
					<button class="thread secondary sk" disabled>
						<span class="ava-wrap"><span class="ph"></span></span>
						<span class="mid"><b>Player</b><small>Last letter</small></span>
						<span class="end"><small>5m</small></span>
					</button>
				{/each}
			</div>
		{:else if !threads.length}
			<p class="muted">No letters yet. Tap a player on the map and send them one. ✉️</p>
		{:else}
			<div class="threads">
				{#each threads as t (t.player.id)}
					<button class="thread secondary" onclick={() => game.open({ kind: 'letters', id: t.player.id })}>
						<span class="ava-wrap">
							<Ava avatar={t.player.avatar} size={40} />
							{#if t.online}<i class="dot"></i>{/if}
						</span>
						<span class="mid">
							<b>{t.player.nickname}</b>
							<small>{t.last.mine ? 'You: ' : ''}{t.last.text || '🤝 Offer'}</small>
						</span>
						<span class="end">
							<small>{ago(new Date(t.last.sentAt).toISOString())}</small>
							{#if t.unread}<i class="badge">{t.unread}</i>{/if}
						</span>
					</button>
				{/each}
			</div>
		{/if}
	{:else}
		<div class="talk" bind:this={scroller}>
			{#each list as l (l.id)}
				{@const mine = l.from.id === game.me?.id}
				<div class="letter" class:mine class:deal={!!l.offer}>
					{#if l.offer}
						{@const o = l.offer}
						<div class="offer">
							<span class="big">{emoji(o.name)}</span>
							<span class="what">
								<b>{num(o.count)} {itemLabel(o.name)}</b>
								<small>${num(o.price)} each, in {o.market ?? 'a market'}</small>
							</span>
							<b class="total">${num(o.count * o.price)}</b>
						</div>
						{#if o.status === 'open' && !mine && !inAir(l)}
							<div class="answer">
								<button onclick={() => answer(l, 'accept')}>🤝 Buy for ${num(o.count * o.price)}</button>
								<button class="secondary" onclick={() => answer(l, 'decline')}>Decline</button>
							</div>
							<small class="note">The goods travel to your market.</small>
						{:else if o.status === 'open' && mine}
							<small class="note">Waiting for their answer <button class="link" onclick={() => answer(l, 'withdraw')}>Take back</button></small>
						{:else if o.status === 'accepted'}
							<small class="note ok">✅ Deal done</small>
						{:else if o.status === 'declined'}
							<small class="note">Declined</small>
						{:else if o.status === 'withdrawn'}
							<small class="note">Taken back</small>
						{/if}
					{/if}
					{#if l.text}<span class="words">{l.text}</span>{/if}
					{#if mine && inAir(l)}<small class="air">✉️ flying...</small>{/if}
				</div>
			{:else}
				{#if loaded}
					<p class="muted">Write the first letter. It flies to them across the map. ✉️</p>
				{:else}
					{#each ['Hi there', 'Hello, want some wheels?', 'Sure, how many?'] as w, i (i)}
						<div class="letter sk" class:mine={i === 1}>{w}</div>
					{/each}
				{/if}
			{/each}
		</div>
		{#if canWrite && offering}
			<div class="composer">
				{#if !stock.length}
					<p class="muted">You have no goods in markets yet. Send a truck to a market first. 🚚</p>
				{:else}
					<div class="goods">
						{#each stock as g (g.id)}
							<button class="good secondary" class:on={pick?.id === g.id} onclick={() => choose(g)}>
								<span class="big">{emoji(g.name)}</span>
								<small>{num(g.count)}</small>
							</button>
						{/each}
					</div>
					{#if pick}
						<p class="picked">{emoji(pick.name)} {itemLabel(pick.name)} <span class="muted">in {pick.market ?? 'a market'}</span></p>
						<div class="nums">
							<label><span>Count</span><input type="number" min="1" max={pick.count} bind:value={count} /></label>
							<label><span>$ each</span><input type="number" min="1" bind:value={price} /></label>
							<span class="sum"><span>Total</span><b>${num((count || 0) * (price || 0))}</b></span>
						</div>
					{:else}
						<p class="muted">Pick what to offer.</p>
					{/if}
				{/if}
				<div class="answer">
					<button disabled={!okOffer || sending} onclick={sendOffer}>🤝 Send offer</button>
					<button class="secondary" onclick={() => ((offering = false), (pick = null))}>Cancel</button>
				</div>
			</div>
		{/if}
		{#if canWrite}
			<form class="write" onsubmit={offering ? (e) => (e.preventDefault(), sendOffer()) : send}>
				{#if !offering}<button type="button" class="deal-btn secondary" aria-label="Offer a deal" onclick={() => (offering = true)}>🤝</button>{/if}
				<label for="letter-text" class="hidden">Letter</label>
				<input id="letter-text" bind:value={text} maxlength={LETTER_MAX_LENGTH} placeholder={offering ? 'Add a note (optional)' : 'Write a letter'} autocomplete="off" enterkeyhint="send" />
				{#if !offering}<button type="submit" disabled={!text.trim() || sending}>Send</button>{/if}
			</form>
		{:else}
			<p class="muted">You can write letters from Level {CHAT_FREE_TEXT_LEVEL + 1}.</p>
		{/if}
		<div class="links">
			<button class="link" onclick={() => game.open({ kind: 'player', id: id! })}>Their card</button>
			<button class="link" onclick={() => game.open({ kind: 'letters' })}>All letters</button>
		</div>
	{/if}
</Sheet>

<style>
	.threads {
		display: flex;
		flex-direction: column;
		gap: var(--s-2);
	}
	.thread {
		display: flex;
		align-items: center;
		gap: var(--s-4);
		padding: var(--s-3);
		text-align: left;
		font-weight: 400;
	}
	.ph {
		display: block;
		width: 40px;
		height: 40px;
	}
	.ava-wrap {
		position: relative;
		flex: none;
	}
	.dot {
		position: absolute;
		right: 0;
		bottom: 0;
		width: 10px;
		height: 10px;
		border-radius: 50%;
		background: var(--c-good);
		box-shadow: 0 0 0 2px #111;
	}
	.mid {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.mid small {
		color: var(--c-text-2);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: var(--t-sm);
	}
	.end {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		gap: 4px;
	}
	.end small {
		color: var(--c-text-3);
		font-size: var(--t-xs);
	}
	.badge {
		font-style: normal;
		font-weight: 700;
		font-size: var(--t-xs);
		color: #000;
		background: var(--c-amber);
		border-radius: var(--r-pill);
		padding: 1px 7px;
	}
	.talk {
		display: flex;
		flex-direction: column;
		gap: var(--s-2);
		max-height: 38vh;
		overflow-y: auto;
		padding: var(--s-1) 0 var(--s-3);
	}
	.letter {
		align-self: flex-start;
		max-width: 80%;
		padding: 8px 11px;
		border-radius: 16px 16px 16px 4px;
		background: var(--c-raised-hi);
		font-size: var(--t-md);
		line-height: 1.35;
		overflow-wrap: anywhere;
	}
	.letter.mine {
		align-self: flex-end;
		border-radius: 16px 16px 4px 16px;
		background: #3a2c17;
		color: var(--c-amber-soft);
	}
	.letter.deal {
		min-width: 230px;
	}
	.offer {
		display: flex;
		align-items: center;
		gap: var(--s-3);
	}
	.big {
		font-size: 26px;
		line-height: 1;
	}
	.what {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 1px;
	}
	.what small,
	.note {
		color: var(--c-text-2);
		font-size: var(--t-xs);
	}
	.total {
		color: var(--c-amber);
	}
	.note {
		display: block;
		margin-top: 6px;
	}
	.note.ok {
		color: var(--c-good);
	}
	.note .link {
		font-size: var(--t-xs);
		color: var(--c-text);
		text-decoration: underline;
		margin-left: 6px;
	}
	.words {
		display: block;
		white-space: pre-wrap;
	}
	.deal .words {
		margin-top: 6px;
	}
	.answer {
		display: flex;
		gap: var(--s-2);
		margin-top: var(--s-2);
	}
	.answer button {
		flex: 1;
		min-height: 38px;
		border-radius: var(--r-pill);
	}
	.answer button.secondary {
		flex: none;
		padding: 0 14px;
	}
	.composer {
		padding: var(--s-3);
		margin-bottom: var(--s-2);
		border-radius: var(--r-lg, 16px);
		background: var(--tile);
	}
	.goods {
		display: flex;
		gap: var(--s-2);
		overflow-x: auto;
		padding-bottom: 2px;
	}
	.good {
		flex: none;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 2px;
		width: 56px;
		padding: 6px 0;
	}
	.good small {
		font-size: var(--t-xs);
		color: var(--c-text-2);
	}
	.good.on {
		box-shadow: inset 0 0 0 2px var(--c-amber);
	}
	.picked {
		margin: var(--s-2) 0 var(--s-1);
		font-weight: 600;
	}
	.nums {
		display: flex;
		gap: var(--s-2);
		align-items: flex-end;
	}
	.nums label,
	.sum {
		display: flex;
		flex-direction: column;
		gap: 2px;
		font-size: var(--t-xs);
		color: var(--c-text-2);
	}
	.nums input {
		width: 84px;
	}
	.sum {
		margin-left: auto;
		align-items: flex-end;
	}
	.sum b {
		font-size: var(--t-md);
		color: var(--c-amber);
	}
	/* .write .deal-btn so it beats `.write button` (padding 0 16px), which pushed the emoji off-center. */
	.write .deal-btn {
		flex: none;
		display: grid;
		place-items: center;
		width: 38px;
		height: 38px;
		min-height: 38px;
		padding: 0;
		margin-left: -10px;
		border-radius: 50%;
		font-size: 18px;
		line-height: 1;
	}
	.air {
		display: block;
		margin-top: 2px;
		font-size: var(--t-xs);
		color: var(--c-text-2);
	}
	.write {
		display: flex;
		gap: var(--s-2);
		align-items: center;
		padding: 4px 4px 4px 14px;
		border-radius: var(--r-pill);
		background: var(--c-well);
	}
	.write input {
		flex: 1;
		min-width: 0;
		background: none;
		border: 0;
		box-shadow: none;
		color: var(--c-text);
		font: 16px var(--font);
		outline: none;
		padding: 0;
	}
	.write button {
		min-height: 38px;
		padding: 0 16px;
		border-radius: var(--r-pill);
	}
	.links {
		display: flex;
		justify-content: center;
		gap: var(--s-5);
		margin-top: var(--s-3);
	}
	.links .link {
		color: var(--c-text-2);
		font-size: var(--t-sm);
	}
	.hidden {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
	}
</style>
