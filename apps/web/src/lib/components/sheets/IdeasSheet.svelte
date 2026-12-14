<script lang="ts">
	import { untrack } from 'svelte';
	import { IDEA_BODY_MAX, IDEA_COMMENT_MAX, IDEA_LEVEL, IDEA_STATUS_LABEL, IDEA_TITLE_MAX, IDEA_TITLE_MIN } from '@package/game';
	import { get, post } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { ago } from '#lib/format.ts';
	import { lastCount, sawCount } from '#lib/placeholders.ts';
	import { track } from '#lib/analytics.ts';
	import type { Idea, IdeaComment } from '#lib/types.ts';
	import Sheet from '../Sheet.svelte';
	import Ava from './bazaar/Ava.svelte';

	// The ideas board. No id: the list. `write`: suggest a new idea. An id: one idea with its comments.
	type Tab = 'top' | 'new' | 'planned' | 'done';
	let { id, tab: initial, write = false }: { id?: number; tab?: Tab | 'mine'; write?: boolean } = $props();
	let tab = $state<Tab>(untrack(() => (initial && initial !== 'mine' ? initial : 'top')));
	const TABS: [Tab, string][] = [
		['top', 'Top'],
		['new', 'New'],
		['planned', 'Planned'],
		['done', 'Done']
	];
	const canPost = $derived((game.me?.level ?? 0) >= IDEA_LEVEL);
	const when = (ms: number) => ago(new Date(ms).toISOString());

	// ---- The list
	let ideas = $state<Idea[] | null>(null);
	$effect(() => {
		if (id || write) return;
		const t = tab;
		ideas = null;
		get<Idea[]>(`/api/ideas?tab=${t}`).then(
			(d) => {
				if (t !== tab) return;
				ideas = d;
				sawCount(`ideas-${t}`, d.length);
			},
			(e) => game.fail(e)
		);
	});

	// ---- One idea
	let one = $state<Idea | null>(null);
	let comments = $state<IdeaComment[]>([]);
	let comment = $state('');
	$effect(() => {
		if (!id) return;
		const i = id;
		get<{ idea: Idea; comments: IdeaComment[] }>(`/api/ideas/${i}`).then(
			(d) => ((one = d.idea), (comments = d.comments)),
			(e) => game.fail(e)
		);
	});

	let busy = $state(false);
	async function vote(i: Idea) {
		if (busy) return;
		busy = true;
		const on = !i.voted;
		// Show it right away; the server's count replaces the guess.
		const apply = (votes: number, voted: boolean) => {
			if (one?.id === i.id) one = { ...one, votes, voted };
			if (ideas) ideas = ideas.map((x) => (x.id === i.id ? { ...x, votes, voted } : x));
			similar = similar.map((x) => (x.id === i.id ? { ...x, votes, voted } : x));
		};
		apply(i.votes + (on ? 1 : -1), on);
		try {
			const r = await post<{ votes: number; voted: boolean }>(`/api/ideas/${i.id}/vote`, { on });
			apply(r.votes, r.voted);
		} catch (e) {
			apply(i.votes, i.voted);
			game.fail(e);
		}
		busy = false;
	}

	async function sendComment(e: SubmitEvent) {
		e.preventDefault();
		const text = comment.trim();
		if (!text || busy || !one) return;
		busy = true;
		try {
			const c = await post<IdeaComment>(`/api/ideas/${one.id}/comments`, { text });
			comments = [...comments, c];
			one = { ...one, comments: one.comments + 1 };
			comment = '';
		} catch (err) {
			game.fail(err);
		}
		busy = false;
	}

	// ---- Suggest an idea. While typing a title, ideas like it show up to vote for instead.
	let title = $state('');
	let body = $state('');
	let similar = $state<Idea[]>([]);
	let searchTimer: ReturnType<typeof setTimeout> | undefined;
	$effect(() => {
		if (!write) return;
		const q = title.trim();
		clearTimeout(searchTimer);
		if (q.length < 4) {
			similar = [];
			return;
		}
		searchTimer = setTimeout(() => {
			get<Idea[]>(`/api/ideas?q=${encodeURIComponent(q)}`).then(
				(d) => q === title.trim() && (similar = d),
				() => {}
			);
		}, 400);
	});
	const okTitle = $derived(title.trim().length >= IDEA_TITLE_MIN);
	async function submit(e: SubmitEvent) {
		e.preventDefault();
		if (!okTitle || busy) return;
		busy = true;
		try {
			const i = await post<Idea>('/api/ideas', { title: title.trim(), body: body.trim() });
			game.toast('💡 Idea posted. Tell your friends to vote!', 'good');
			track('idea_posted_ui', {});
			game.replace({ kind: 'ideas', id: i.id });
		} catch (err) {
			game.fail(err);
		}
		busy = false;
	}

	const sheetTitle = $derived(write ? 'Suggest an idea' : id ? 'Idea' : 'Ideas');
</script>

{#snippet voteBtn(i: Idea, big = false)}
	<button class="vote secondary" class:on={i.voted} class:big disabled={i.status === 'done' || i.status === 'declined'} aria-pressed={i.voted} aria-label={i.voted ? 'Take back your vote' : 'Vote for this idea'} onclick={(e) => (e.stopPropagation(), vote(i))}>
		<span class="thumb">👍</span>
		<b>{i.votes}</b>
	</button>
{/snippet}

{#snippet status(i: Idea)}
	{#if i.status !== 'open'}
		{@const s = IDEA_STATUS_LABEL[i.status]}
		<span class="status {i.status}">{s.emoji} {s.en}</span>
	{/if}
{/snippet}

{#snippet row(i: Idea)}
	<div class="idea" role="button" tabindex="0" onclick={() => game.open({ kind: 'ideas', id: i.id })} onkeydown={(e) => e.key === 'Enter' && game.open({ kind: 'ideas', id: i.id })}>
		{@render voteBtn(i)}
		<span class="mid">
			<b class="title">{i.title}</b>
			<small class="meta">
				{@render status(i)}
				<span>💬 {i.comments}</span>
				<span class="by">{i.author.nickname}</span>
			</small>
		</span>
	</div>
{/snippet}

<Sheet title={sheetTitle} tab={id || write ? undefined : tab}>
	{#snippet tabs()}
		{#each TABS as [t, label] (t)}
			<button class:on={tab === t} aria-pressed={tab === t} onclick={() => (tab = t)}>{label}</button>
		{/each}
	{/snippet}

	{#if write}
		<form class="write-idea" onsubmit={submit}>
			<p class="muted">One idea per post, in a few words. Other players vote, and the most wanted ones get built first.</p>
			<label for="idea-title" class="hidden">Title</label>
			<input id="idea-title" bind:value={title} maxlength={IDEA_TITLE_MAX} placeholder="Your idea, e.g. Trucks that carry two goods" autocomplete="off" disabled={!canPost} />
			<label for="idea-body" class="hidden">Details</label>
			<textarea id="idea-body" bind:value={body} maxlength={IDEA_BODY_MAX} rows="4" placeholder="Why it would make the game better (optional)" disabled={!canPost}></textarea>
			{#if body.length > IDEA_BODY_MAX * 0.8}<small class="muted count">{body.length} / {IDEA_BODY_MAX}</small>{/if}
			{#if similar.length}
				<div class="similar">
					<small class="muted">Already suggested? Vote for it instead:</small>
					{#each similar as i (i.id)}{@render row(i)}{/each}
				</div>
			{/if}
			{#if canPost}
				<button type="submit" disabled={!okTitle || busy}>💡 Post idea</button>
			{:else}
				<p class="muted">You can post ideas from level {IDEA_LEVEL + 1}. Until then, vote for the ones you like.</p>
			{/if}
		</form>
	{:else if id}
		<!-- One scrolling box of a fixed height, so the sheet keeps still while the idea loads. -->
		<div class="detail">
			{#if one}
				<div class="head">
					{@render voteBtn(one, true)}
					<div class="mid">
						<h3>{one.title}</h3>
						<small class="meta">
							{@render status(one)}
							<span class="by">{one.author.nickname}, {when(one.createdAt)}</span>
						</small>
					</div>
				</div>
				{#if one.body}<p class="body">{one.body}</p>{/if}
			{:else}
				<div class="head sk">
					<button class="vote secondary big" disabled><span class="thumb">👍</span><b>10</b></button>
					<div class="mid"><h3>An idea for the game</h3><small class="meta">Player, 1d ago</small></div>
				</div>
			{/if}
			<div class="comments">
				{#each comments as c (c.id)}
					<div class="comment" class:team={c.team} class:mine={c.mine}>
						{#if c.team}
							<span class="team-ava">📦</span>
						{:else}
							<Ava avatar={c.author!.avatar} size={28} />
						{/if}
						<span class="mid">
							<small class="who">{c.team ? 'Package team' : c.author!.nickname} <span>{when(c.createdAt)}</span></small>
							<span class="words">{c.text}</span>
						</span>
					</div>
				{:else}
					{#if one}<p class="muted">No comments yet.</p>{/if}
				{/each}
			</div>
		</div>
		{#if canPost}
			<form class="write" onsubmit={sendComment}>
				<label for="idea-comment" class="hidden">Comment</label>
				<input id="idea-comment" bind:value={comment} maxlength={IDEA_COMMENT_MAX} placeholder="Add a comment" autocomplete="off" enterkeyhint="send" />
				<button type="submit" disabled={!comment.trim() || busy || !one}>Send</button>
			</form>
		{/if}
	{:else}
		<button class="suggest" onclick={() => game.open({ kind: 'ideas', write: true })}>💡 Suggest an idea</button>
		<div class="list">
			{#if !ideas}
				{#each { length: lastCount(`ideas-${tab}`) } as _, i (i)}
					<div class="idea sk">
						<button class="vote secondary" disabled><span class="thumb">👍</span><b>10</b></button>
						<span class="mid"><b class="title">An idea for the game</b><small class="meta"><span>💬 1</span></small></span>
					</div>
				{/each}
			{:else}
				{#each ideas as i (i.id)}{@render row(i)}{:else}
					<p class="muted">
						{tab === 'planned' ? 'Nothing planned yet. Vote for what you want most.' : tab === 'done' ? 'Nothing here yet.' : 'No ideas yet. Be the first!'}
					</p>
				{/each}
			{/if}
		</div>
		<p class="muted foot">Found a bug or stuck? <button class="link" onclick={() => game.replace({ kind: 'support' })}>Write to support</button></p>
	{/if}
</Sheet>

<style>
	.list,
	.similar,
	.comments {
		display: flex;
		flex-direction: column;
		gap: var(--s-2);
	}
	.list {
		margin-top: var(--s-2);
	}
	.suggest {
		margin-top: var(--s-3);
		width: 100%;
	}
	.idea {
		display: flex;
		align-items: center;
		gap: var(--s-3);
		padding: var(--s-3);
		border-radius: var(--r-md);
		background: var(--tile);
		box-shadow: var(--tile-shadow);
		cursor: pointer;
	}
	.mid {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.title {
		font-size: var(--t-md);
		line-height: 1.3;
		/* One line: a title that wraps once loaded would move the sheet. */
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.meta {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 10px;
		font-size: var(--t-xs);
		color: var(--c-text-2);
	}
	.by {
		color: var(--c-text-3);
	}
	.vote {
		flex: none;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 2px;
		width: 48px;
		min-height: 52px;
		padding: 4px 0;
		border-radius: var(--r-sm);
	}
	.vote .thumb {
		font-size: 16px;
		line-height: 1;
		filter: grayscale(1);
		opacity: 0.7;
	}
	.vote b {
		font-size: var(--t-sm);
		font-variant-numeric: tabular-nums;
	}
	.vote.on {
		box-shadow: inset 0 0 0 2px var(--c-amber);
		color: var(--c-amber);
	}
	.vote.on .thumb {
		filter: none;
		opacity: 1;
	}
	.vote.big {
		width: 58px;
		min-height: 62px;
	}
	.status {
		padding: 1px 8px;
		border-radius: var(--r-pill);
		background: var(--c-well);
		color: var(--c-text);
		white-space: nowrap;
	}
	.status.planned,
	.status.started {
		background: #54425a;
		color: var(--c-amber-soft);
	}
	.status.done {
		color: var(--c-good);
	}
	.head {
		display: flex;
		align-items: center;
		gap: var(--s-3);
	}
	h3 {
		margin: 0;
		font-size: var(--t-lg);
		line-height: 1.25;
		overflow-wrap: anywhere;
	}
	.count {
		align-self: flex-end;
	}
	.body {
		margin: var(--s-3) 0 0;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		line-height: 1.4;
	}
	.detail {
		height: min(44vh, 420px);
		overflow-y: auto;
		margin-bottom: var(--s-3);
	}
	.comments {
		margin-top: var(--s-4);
	}
	.comment {
		display: flex;
		gap: var(--s-2);
		align-items: flex-start;
	}
	.comment .mid {
		padding: 6px 10px;
		border-radius: 4px 14px 14px 14px;
		background: var(--c-raised-hi);
		gap: 2px;
	}
	.comment.team .mid {
		background: #54425a;
		color: var(--c-amber-soft);
	}
	.team-ava {
		flex: none;
		display: grid;
		place-items: center;
		width: 28px;
		height: 28px;
		border-radius: 50%;
		background: var(--c-well);
		font-size: 16px;
	}
	.who {
		font-size: var(--t-xs);
		font-weight: 600;
	}
	.who span {
		font-weight: 400;
		color: var(--c-text-3);
		margin-left: 4px;
	}
	.words {
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		font-size: var(--t-sm);
		line-height: 1.35;
	}
	.write-idea {
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
	}
	.write-idea p {
		margin: 0;
	}
	textarea {
		font: inherit;
		font-size: 16px;
		padding: var(--s-3) var(--s-4);
		border-radius: var(--r-sm);
		border: 1px solid var(--c-line);
		background: var(--c-well);
		box-shadow: var(--well-shadow);
		color: inherit;
		resize: none;
		box-sizing: border-box;
	}
	textarea:focus {
		outline: none;
		border-color: var(--c-line-strong);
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
		min-height: 38px;
		background: none;
		border: 0;
		box-shadow: none;
		padding: 0;
		outline: none;
	}
	.write button {
		min-height: 38px;
		padding: 0 16px;
		border-radius: var(--r-pill);
	}
	.foot {
		margin: var(--s-3) 0 0;
		text-align: center;
	}
	.foot .link {
		font-size: var(--t-sm);
		color: var(--c-text);
		text-decoration: underline;
	}
	.hidden {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
	}
</style>
