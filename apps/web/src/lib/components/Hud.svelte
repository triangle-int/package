<script lang="ts">
	import { config } from '@package/game';
	import { game } from '#lib/game.svelte.ts';
	import { avatarImage } from '#lib/images.ts';
	import { duration, num } from '#lib/format.ts';

	import { onMount } from 'svelte';
	import { walk } from '#lib/walk.svelte.ts';

	onMount(() => walk.resume());

	let { onRecenter }: { onRecenter: () => void } = $props();

	const me = $derived(game.me!);
	const need = $derived(config.expreienceForLevel[me.level] ?? 0);
	const progress = $derived(need ? Math.min(1, Math.max(0, me.experience / need)) : 1);
</script>

<div class="top">
	<button class="profile" onclick={() => game.open({ kind: 'profile' })}>
		<img src={avatarImage(me.avatar)} alt="" />
		<span class="who">
			<b>{me.nickname}</b>
			<span class="lvl">Level {me.level + 1}</span>
			<span class="bar"><span style:width="{progress * 100}%"></span></span>
		</span>
	</button>
	<div class="wallet">
		<span>💵 {num(me.money)}</span>
		<span>💎 {num(me.gems)}</span>
	</div>
</div>

<nav class="side">
	<button onclick={onRecenter} aria-label="Go to my character">◎</button>
	<button onclick={() => game.open({ kind: 'travel' })} aria-label="Travel">🚕</button>
	<button onclick={() => game.open({ kind: 'inventory' })} aria-label="Inventory">📦</button>
	<button onclick={() => game.open({ kind: 'routes' })} aria-label="Deliveries">🚚</button>
	<button onclick={() => game.open({ kind: 'trades' })} aria-label="Player market">🏪</button>
	<button onclick={() => game.open({ kind: 'solo' })} aria-label="State market">🏛</button>
	<button onclick={() => game.open({ kind: 'boosters' })} aria-label="Boosters">
		⚡{#if game.boosters.size}<i>{game.boosters.size}</i>{/if}
	</button>
</nav>

{#if game.travel}
	<button class="trip" onclick={() => game.open({ kind: 'travel' })}>
		On your way · {duration((game.travel.arrivesAt - game.now) / 1000)}
	</button>
{/if}

{#if !game.connected}
	<div class="offline">Reconnecting…</div>
{/if}

<style>
	.top {
		position: fixed;
		top: calc(env(safe-area-inset-top) + 10px);
		left: 10px;
		right: 10px;
		display: flex;
		gap: 8px;
		align-items: stretch;
		z-index: 5;
	}
	.profile {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 8px;
		background: rgba(24, 26, 34, 0.88);
		color: var(--text);
		padding: 6px 10px 6px 6px;
		border-radius: 14px;
		text-align: left;
		font-weight: 400;
	}
	.profile img {
		width: 36px;
		height: 36px;
	}
	.who {
		display: flex;
		flex-direction: column;
		min-width: 0;
		flex: 1;
		font-size: 13px;
	}
	.who b {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.lvl {
		opacity: 0.7;
		font-size: 11px;
	}
	.bar {
		height: 4px;
		background: #3a3f52;
		border-radius: 2px;
		overflow: hidden;
		margin-top: 2px;
	}
	.bar span {
		display: block;
		height: 100%;
		background: var(--accent);
	}
	.wallet {
		display: flex;
		flex-direction: column;
		justify-content: center;
		gap: 2px;
		background: rgba(24, 26, 34, 0.88);
		padding: 6px 12px;
		border-radius: 14px;
		font-size: 14px;
		font-variant-numeric: tabular-nums;
	}
	.side {
		position: fixed;
		right: 10px;
		top: calc(env(safe-area-inset-top) + 76px);
		display: flex;
		flex-direction: column;
		gap: 8px;
		z-index: 5;
	}
	.side button {
		position: relative;
		width: 46px;
		height: 46px;
		padding: 0;
		border-radius: 50%;
		background: rgba(24, 26, 34, 0.88);
		color: var(--text);
		font-size: 20px;
	}
	.side i {
		position: absolute;
		top: -2px;
		right: -2px;
		background: var(--accent);
		color: #181a22;
		font-style: normal;
		font-size: 11px;
		border-radius: 8px;
		padding: 1px 5px;
	}
	.trip {
		position: fixed;
		top: calc(env(safe-area-inset-top) + 74px);
		left: 50%;
		transform: translateX(-50%);
		width: auto;
		padding: 6px 14px;
		border-radius: 14px;
		font-size: 14px;
		z-index: 5;
	}
	.offline {
		position: fixed;
		bottom: calc(env(safe-area-inset-bottom) + 12px);
		left: 50%;
		transform: translateX(-50%);
		background: rgba(24, 26, 34, 0.88);
		padding: 6px 12px;
		border-radius: 12px;
		font-size: 13px;
		z-index: 4;
	}
</style>
