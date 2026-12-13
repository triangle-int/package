<script lang="ts">
	import { CHAT_FREE_TEXT_LEVEL, CHAT_MAX_LENGTH, HEAR_RADIUS_M, QUICK_LINES, type QuickLine } from '@package/game';
	import { game } from '#lib/game.svelte.ts';
	import { viewport } from '#lib/viewport.svelte.ts';

	// Talk on the map: one-tap lines for everyone, your own words from Level 3.
	// What you say floats over your character; players within HEAR_RADIUS_M read it.
	const quick = Object.entries(QUICK_LINES) as [QuickLine, string][];
	const canType = $derived((game.me?.level ?? 0) >= CHAT_FREE_TEXT_LEVEL);
	let text = $state('');
	let sending = $state(false);
	let input = $state<HTMLInputElement>();

	viewport.start();
	const kb = $derived(viewport.keyboard);

	async function sayQuick(q: QuickLine) {
		if (sending) return;
		sending = true;
		await game.say({ quick: q });
		sending = false;
	}
	async function send(e: SubmitEvent) {
		e.preventDefault();
		const t = text.trim();
		if (!t || sending) return;
		sending = true;
		if (await game.say({ text: t })) text = '';
		sending = false;
		input?.focus();
	}
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && (game.chatOpen = false)} />

<div class="say" class:kb style:top={kb ? `${viewport.top + viewport.height - 8}px` : null}>
	<div class="quick">
		{#each quick as [id, line] (id)}
			<button class="secondary" onclick={() => sayQuick(id)} disabled={sending}>{line}</button>
		{/each}
	</div>
	{#if canType}
		<form class="field glass" onsubmit={send}>
			<label for="say-text" class="hidden">Say something nearby</label>
			<input
				id="say-text"
				bind:this={input}
				bind:value={text}
				maxlength={CHAT_MAX_LENGTH}
				placeholder="Say something nearby"
				autocomplete="off"
				enterkeyhint="send"
			/>
			<button type="submit" disabled={!text.trim() || sending}>Say</button>
			<button type="button" class="secondary close" onclick={() => (game.chatOpen = false)} aria-label="Close">✖️</button>
		</form>
	{:else}
		<div class="field glass note">
			<span>💬 Players within {HEAR_RADIUS_M} m see this. Type your own words from Level {CHAT_FREE_TEXT_LEVEL + 1}.</span>
			<button type="button" class="secondary close" onclick={() => (game.chatOpen = false)} aria-label="Close">✖️</button>
		</div>
	{/if}
</div>

<style>
	.say {
		position: fixed;
		left: 8px;
		right: 8px;
		bottom: calc(var(--safe-bottom) + var(--dock-clearance));
		max-width: 520px;
		margin: 0 auto;
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
		z-index: 6;
	}
	.say.kb {
		bottom: auto;
		transform: translateY(-100%);
	}
	.quick {
		display: flex;
		gap: var(--s-2);
		overflow-x: auto;
		scrollbar-width: none;
	}
	.quick button {
		flex: none;
		min-height: 34px;
		padding: 0 12px;
		font-size: var(--t-sm);
		border-radius: var(--r-pill);
	}
	.field {
		display: flex;
		align-items: center;
		gap: var(--s-2);
		padding: 5px 5px 5px 14px;
		border-radius: var(--r-pill);
	}
	.field input {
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
	.field button {
		min-height: 38px;
		padding: 0 16px;
		border-radius: var(--r-pill);
	}
	.field .close {
		width: 38px;
		padding: 0;
		font-size: 13px;
	}
	.note span {
		flex: 1;
		font-size: var(--t-sm);
		color: var(--c-text-2);
	}
	.hidden {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
	}
</style>
