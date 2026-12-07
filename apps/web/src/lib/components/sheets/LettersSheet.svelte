<script lang="ts">
	import { untrack } from 'svelte';
	import { CHAT_FREE_TEXT_LEVEL, LETTER_MAX_LENGTH } from '@package/game';
	import { get, post } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { ago } from '#lib/format.ts';
	import type { Letter, LetterThread } from '#lib/types.ts';
	import Sheet from '../Sheet.svelte';
	import Ava from './bazaar/Ava.svelte';

	// No id: everyone you write with. With an id: your letters with that player.
	let { id }: { id?: string } = $props();

	let threads = $state<LetterThread[] | null>(null);
	let who = $state<{ id: string; nickname: string; avatar: string } | null>(null);
	let list = $state<Letter[]>([]);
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
					game.loadUnread().catch(() => {});
					scrollDown();
				},
				(e) => game.fail(e)
			);
		} else get<{ threads: LetterThread[]; unread: number }>('/api/letters').then((d) => ((threads = d.threads), (game.unread = d.unread)), (e) => game.fail(e));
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
			<p class="muted">Loading...</p>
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
							<small>{t.last.mine ? 'You: ' : ''}{t.last.text}</small>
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
				<div class="letter" class:mine>
					{l.text}
					{#if mine && inAir(l)}<small class="air">✉️ flying...</small>{/if}
				</div>
			{:else}
				<p class="muted">Write the first letter. It flies to them across the map. ✉️</p>
			{/each}
		</div>
		{#if canWrite}
			<form class="write" onsubmit={send}>
				<label for="letter-text" class="hidden">Letter</label>
				<input id="letter-text" bind:value={text} maxlength={LETTER_MAX_LENGTH} placeholder="Write a letter" autocomplete="off" enterkeyhint="send" />
				<button type="submit" disabled={!text.trim() || sending}>Send</button>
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
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.letter.mine {
		align-self: flex-end;
		border-radius: 16px 16px 4px 16px;
		background: #3a2c17;
		color: var(--c-amber-soft);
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
