<script lang="ts">
	import { untrack } from 'svelte';
	import { get as read } from 'svelte/store';
	import { SUPPORT_MAX_LENGTH } from '@package/game';
	import { get, post } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { ago } from '#lib/format.ts';
	import { telegram } from '#lib/telegram.ts';
	import { isStandalone } from '#lib/push.ts';
	import type { SupportMessage } from '#lib/types.ts';
	import Sheet from '../Sheet.svelte';

	// A chat with the Package team. Messages go to the team's Telegram; answers come back here.
	let list = $state<SupportMessage[] | null>(null);
	let text = $state('');
	let sending = $state(false);
	let scroller = $state<HTMLDivElement>();

	$effect(() => {
		get<{ messages: SupportMessage[] }>('/api/support').then(
			(d) => {
				list = d.messages;
				game.supportUnread = 0;
				scrollDown();
			},
			(e) => game.fail(e)
		);
	});

	// An answer that came in while this is open.
	$effect(() => {
		const m = game.lastSupport;
		if (!m) return;
		untrack(() => {
			if (list && !list.some((x) => x.id === m.id)) list = [...list, m];
			// Seen here, so it's read; the server marks it on the next open.
			game.supportUnread = 0;
		});
		scrollDown();
	});

	function scrollDown() {
		queueMicrotask(() => requestAnimationFrame(() => scroller?.scrollTo({ top: scroller.scrollHeight })));
	}

	/** What helps the team find the problem: the device and where the app runs, nothing personal. */
	function context() {
		const ua = navigator.userAgent;
		const platform = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : 'Other';
		return {
			page: location.host,
			platform: `${platform}${isStandalone() ? ', installed' : ''}`,
			screen: `${window.innerWidth}x${window.innerHeight}`,
			telegram: read(telegram).active ? 'yes' : 'no',
			lang: navigator.language
		};
	}

	async function send(e: SubmitEvent) {
		e.preventDefault();
		const t = text.trim();
		if (!t || sending) return;
		sending = true;
		try {
			const m = await post<SupportMessage>('/api/support', { text: t, context: context() });
			text = '';
			const box = document.getElementById('support-text');
			if (box) box.style.height = '';
			list = [...(list ?? []), m];
			scrollDown();
		} catch (err) {
			game.fail(err);
		}
		sending = false;
	}
	// The box grows with the text, up to its max height.
	function grow(e: Event) {
		const el = e.currentTarget as HTMLTextAreaElement;
		el.style.height = 'auto';
		el.style.height = `${el.scrollHeight}px`;
	}
	const when = (ms: number) => ago(new Date(ms).toISOString());
</script>

<Sheet title="Help">
	<div class="talk" bind:this={scroller}>
		<div class="msg team intro">
			<small class="who">📦 Package team</small>
			<span class="words">Hi! Found a bug or stuck? Write to us here. We'll answer soon and you'll get a notification.</span>
		</div>
		{#if !list}
			{#each ['My truck is stuck', 'Thanks, we are looking into it'] as w, i (i)}
				<div class="msg sk" class:mine={i === 0}><span class="words">{w}</span></div>
			{/each}
		{:else}
			{#each list as m (m.id)}
				<div class="msg" class:mine={!m.team} class:team={m.team}>
					{#if m.team}<small class="who">📦 Package team</small>{/if}
					<span class="words">{m.text}</span>
					<small class="at">{when(m.createdAt)}</small>
				</div>
			{/each}
		{/if}
	</div>
	<form class="write" onsubmit={send}>
		<label for="support-text" class="hidden">Message</label>
		<textarea id="support-text" bind:value={text} maxlength={SUPPORT_MAX_LENGTH} rows="1" placeholder="Describe the problem" oninput={grow} onkeydown={(e) => e.key === 'Enter' && !e.shiftKey && (e.preventDefault(), e.currentTarget.form?.requestSubmit())}></textarea>
		<button type="submit" disabled={!text.trim() || sending}>Send</button>
	</form>
	<p class="muted foot">
		Have an idea for the game? <button class="link" onclick={() => game.replace({ kind: 'ideas' })}>Suggest it on the board</button>
	</p>
</Sheet>

<style>
	.talk {
		display: flex;
		flex-direction: column;
		gap: var(--s-2);
		/* A fixed height: the sheet keeps still while the messages load. */
		height: min(42vh, 400px);
		overflow-y: auto;
		padding: var(--s-1) 0 var(--s-3);
	}
	:global(.sheet.tabbed) .talk {
		flex: 1;
		min-height: 100px;
	}
	.msg {
		align-self: flex-start;
		display: flex;
		flex-direction: column;
		gap: 2px;
		max-width: 82%;
		padding: 8px 11px;
		border-radius: 16px 16px 16px 4px;
		background: var(--c-raised-hi);
		font-size: var(--t-md);
		line-height: 1.35;
	}
	.msg.team {
		background: #54425a;
		color: var(--c-amber-soft);
	}
	.msg.mine {
		align-self: flex-end;
		border-radius: 16px 16px 4px 16px;
	}
	.who {
		font-size: var(--t-xs);
		font-weight: 600;
	}
	.words {
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.at {
		align-self: flex-end;
		font-size: var(--t-xs);
		color: var(--c-text-3);
	}
	.write {
		display: flex;
		gap: var(--s-2);
		align-items: flex-end;
		padding: 4px 4px 4px 14px;
		border-radius: 20px;
		background: var(--c-well);
	}
	.write textarea {
		flex: 1;
		min-width: 0;
		height: 38px;
		min-height: 38px;
		box-shadow: none;
		max-height: 120px;
		resize: none;
		box-sizing: border-box;
		background: none;
		border: 0;
		color: var(--c-text);
		font: 16px var(--font);
		line-height: 1.35;
		padding: 9px 0;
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
