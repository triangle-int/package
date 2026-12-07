<script lang="ts">
	import { config } from '@package/game';
	import { sfx } from '#lib/sfx.ts';
	import { game } from '#lib/game.svelte.ts';
	import { avatarImage } from '#lib/images.ts';
	import { duration, emoji, itemLabel, num } from '#lib/format.ts';
	import Gem from './Gem.svelte';
	import Icon, { type IconName } from './Icon.svelte';
	import SayBar from './SayBar.svelte';

	import { onMount } from 'svelte';
	import { walk } from '#lib/walk.svelte.ts';
	import { tutorial } from '#lib/tutorial.svelte.ts';

	onMount(() => walk.resume());

	let { onRecenter }: { onRecenter: () => void } = $props();

	const me = $derived(game.me!);
	const need = $derived(config.expreienceForLevel[me.level] ?? 0);
	const progress = $derived(need ? Math.min(1, Math.max(0, me.experience / need)) : 1);

	type Tab = { kind: 'travel' | 'inventory' | 'routes' | 'bazaar' | 'solo' | 'boosters'; icon: IconName; label: string };
	const tabs: Tab[] = [
		{ kind: 'travel', icon: 'taxi', label: 'Travel' },
		{ kind: 'inventory', icon: 'cargo', label: 'Cargo' },
		{ kind: 'routes', icon: 'truck', label: 'Trucks' },
		{ kind: 'bazaar', icon: 'market', label: 'Bazaar' },
		{ kind: 'solo', icon: 'bank', label: 'State' },
		{ kind: 'boosters', icon: 'bolt', label: 'Shop' }
	];
	const active = $derived(game.panel?.kind);

	function openTab(kind: Tab['kind']) {
		if (kind === 'inventory' && active !== 'inventory') sfx.play('inventory');
		game.open({ kind });
	}
</script>

<div class="top glass">
	<button class="profile" onclick={() => game.open({ kind: 'profile' })} aria-label="Profile">
		<span class="ava"><img src={avatarImage(me.avatar)} alt="" /></span>
		<span class="who">
			<span class="name"><b>{me.nickname}</b> <span class="lvl">Lvl {me.level + 1}</span></span>
			<span class="bar"><span style:width="{progress * 100}%"></span></span>
		</span>
	</button>
	<span class="money" aria-label="Money">${num(me.money)}</span>
	<span class="sep"></span>
	<span class="gems" aria-label="Gems"><Gem size={15} /> {num(me.gems)}</span>
</div>

{#if game.taxi && !game.travel}
	<div class="trip">
		<button class="secondary" onclick={() => game.open({ kind: 'travel' })}>
			<Icon name="taxi" size={16} />
			{#if game.taxi.here}
				Your taxi is here
			{:else}
				Taxi arrives in <span class="eta">{duration((game.taxi.arrivesAt - game.now) / 1000)}</span>
			{/if}
		</button>
		{#if game.taxi.here}
			<button class="stop" onclick={() => game.boardTaxi()}>Get in</button>
		{/if}
	</div>
{:else if game.travel}
	<div class="trip">
	<button class="secondary" onclick={() => game.open({ kind: 'travel' })}>
		{#if game.travel.flight && game.now < game.travel.departsAt}
			<Icon name="airport" size={16} /> Boarding
			<span class="eta">{duration((game.travel.departsAt - game.now) / 1000)}</span>
		{:else}
			<Icon name={game.travel.mode === 'plane' ? 'plane' : game.travel.mode === 'walk' ? 'walk' : 'taxi'} size={16} />
			{game.travel.flight ? 'Flying' : game.travel.mode === 'walk' ? 'Walking' : 'On your way'}
			<span class="eta">{duration((game.travel.arrivesAt - game.now) / 1000)}</span>
		{/if}
	</button>
	{#if game.travel.mode === 'walk'}
		<button class="stop secondary" onclick={() => game.stopWalk()}>Stop</button>
	{/if}
	</div>
{/if}

{#if game.watching}
	{@const o = game.watching}
	<div class="trip" class:below={game.taxi || game.travel}>
		<button class="secondary" onclick={() => (game.watching = { ...o })} aria-label="Follow it again">
			{emoji(o.name)} {num(o.count)} {itemLabel(o.name)}
			<span class="eta">{duration((new Date(o.arrivesAt).getTime() - game.now) / 1000)}</span>
		</button>
		<button class="stop secondary" onclick={() => (game.watching = null)}>Done</button>
	</div>
{/if}

{#if game.landed && !game.panel}
	{@const l = game.landed}
	<button class="landed glass" onclick={() => ((game.landed = null), game.open({ kind: 'letters', id: l.from.id }))}>
		<span class="ava"><img src={avatarImage(l.from.avatar)} alt="" /></span>
		<span class="who">
			<b>{l.offer ? '🤝 Offer' : '✉️ Letter'} from {l.from.nickname}</b>
			<small>{l.offer ? `${l.offer.count} ${emoji(l.offer.name)} for $${l.offer.price} each` : l.text}</small>
		</span>
	</button>
{/if}

{#if game.fightDone && !game.panel && !game.landed && Date.now() - game.fightDone.at < 10 * 60_000}
	{@const f = game.fightDone}
	<button class="landed glass" onclick={() => ((game.fightDone = null), game.open({ kind: 'fight', id: f.id }))}>
		<span class="who">
			<b>{f.text}</b>
			<small>Tap to watch the fight</small>
		</span>
	</button>
{/if}

{#if !game.connected}
	<div class="offline glass"><i></i>Reconnecting...</div>
{/if}

<button class="recenter secondary" onclick={onRecenter} aria-label="Go to my character"><Icon name="locate" /></button>

{#if !game.panel}
	{#if game.chatOpen}
		<SayBar />
	{:else}
		<button class="talk secondary" onclick={() => (game.chatOpen = true)} aria-label="Talk"><Icon name="chat" /></button>
		<button class="orders secondary" onclick={() => game.open({ kind: 'orders' })} aria-label="City orders">
			<Icon name="flag" />
			{#if game.contracts.length}<i>{game.contracts.length}</i>{/if}
		</button>
		<button class="mail secondary" onclick={() => game.open({ kind: 'letters' })} aria-label="Letters">
			<Icon name="letter" />
			{#if game.unread}<i>{game.unread}</i>{/if}
		</button>
		<button class="fighters secondary" onclick={() => game.open({ kind: 'fighters' })} aria-label="Team">👥</button>
	{/if}
{/if}

<nav class="dock glass" aria-label="Game menu">
	{#each tabs as t (t.kind)}
		<button class="tab" class:on={active === t.kind} class:hint={tutorial.hint === t.kind && active !== t.kind} onclick={() => openTab(t.kind)} aria-label={t.label}>
			<Icon name={t.icon} />
			<span>{t.label}</span>
			{#if t.kind === 'boosters' && game.boosters.size}<i>{game.boosters.size}</i>{/if}
		</button>
	{/each}
</nav>

<style>
	.top {
		position: fixed;
		top: calc(var(--safe-top) + 8px);
		left: 8px;
		right: 8px;
		max-width: 520px;
		margin: 0 auto;
		height: 52px;
		box-sizing: border-box;
		display: flex;
		align-items: center;
		gap: var(--s-3);
		padding: 0 var(--s-4) 0 6px;
		border-radius: var(--r-md);
		z-index: 5;
	}
	.profile {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: var(--s-3);
		min-height: 0;
		padding: 0;
		background: none;
		box-shadow: none;
		color: var(--c-text);
		text-align: left;
	}
	.ava {
		width: 40px;
		height: 40px;
		flex: none;
		border-radius: var(--r-sm);
		background: linear-gradient(160deg, #3a3d44, #0d0e10);
		box-shadow:
			inset 0 1px 0 rgba(255, 255, 255, 0.25),
			inset 0 -2px 0 rgba(0, 0, 0, 0.5);
		display: grid;
		place-items: center;
	}
	.ava img {
		width: 30px;
		height: 30px;
	}
	.who {
		display: flex;
		flex-direction: column;
		gap: 5px;
		min-width: 0;
		flex: 1;
	}
	.name {
		font-size: 14px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.lvl {
		margin-left: 4px;
		color: var(--c-text-2);
	}
	.eta {
		color: var(--c-text-2);
		font-variant-numeric: tabular-nums;
	}
	.bar {
		height: 4px;
		border-radius: 2px;
		background: rgba(255, 255, 255, 0.08);
		box-shadow: inset 0 1px 1px rgba(0, 0, 0, 0.6);
		overflow: hidden;
	}
	.bar span {
		display: block;
		height: 100%;
		border-radius: 2px;
		background: linear-gradient(90deg, var(--c-chrome-lo), #fff);
		box-shadow: 0 0 8px rgba(255, 255, 255, 0.5);
	}
	.money,
	.gems {
		font-size: 14px;
		font-weight: 600;
		white-space: nowrap;
	}
	.money {
		color: var(--c-amber-soft);
	}
	.gems {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		color: var(--c-text);
	}
	.sep {
		width: 1px;
		height: 20px;
		background: var(--c-line);
	}
	.trip {
		position: fixed;
		top: calc(var(--safe-top) + 68px);
		left: 0;
		right: 0;
		width: fit-content;
		margin: 0 auto;
		display: flex;
		gap: var(--s-2);
		z-index: 5;
	}
	.trip.below {
		top: calc(var(--safe-top) + 112px);
	}
	.trip button {
		display: flex;
		align-items: center;
		gap: var(--s-2);
		min-height: 36px;
		font-size: var(--t-sm);
		white-space: nowrap;
	}
	.offline {
		position: fixed;
		top: calc(var(--safe-top) + 68px);
		right: 8px;
		display: flex;
		align-items: center;
		gap: var(--s-2);
		padding: 6px 10px;
		border-radius: var(--r-pill);
		font-size: 12px;
		color: var(--c-text-2);
		z-index: 5;
	}
	.offline i {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: var(--c-amber);
		box-shadow: 0 0 8px var(--c-amber);
	}
	.recenter {
		position: fixed;
		right: 10px;
		bottom: calc(var(--safe-bottom) + 86px);
		width: 44px;
		height: 44px;
		padding: 0;
		display: grid;
		place-items: center;
		z-index: 5;
	}
	.talk {
		position: fixed;
		right: 10px;
		bottom: calc(var(--safe-bottom) + 138px);
		width: 44px;
		height: 44px;
		padding: 0;
		display: grid;
		place-items: center;
		z-index: 5;
	}
	.orders {
		position: fixed;
		right: 10px;
		bottom: calc(var(--safe-bottom) + 242px);
		width: 44px;
		height: 44px;
		padding: 0;
		display: grid;
		place-items: center;
		z-index: 5;
	}
	.mail {
		position: fixed;
		right: 10px;
		bottom: calc(var(--safe-bottom) + 190px);
		width: 44px;
		height: 44px;
		padding: 0;
		display: grid;
		place-items: center;
		z-index: 5;
	}
	.fighters {
		position: fixed;
		right: 10px;
		bottom: calc(var(--safe-bottom) + 294px);
		width: 44px;
		height: 44px;
		padding: 0;
		display: grid;
		place-items: center;
		z-index: 5;
		font-size: 20px;
	}
	.orders i,
	.mail i {
		position: absolute;
		top: -4px;
		right: -4px;
		min-width: 18px;
		height: 18px;
		box-sizing: border-box;
		padding: 0 5px;
		border-radius: var(--r-pill);
		background: var(--c-amber);
		color: #000;
		font: 700 11px/18px var(--font);
		font-style: normal;
	}
	.landed {
		position: fixed;
		top: calc(var(--safe-top) + 68px);
		left: 8px;
		right: 8px;
		max-width: 520px;
		margin: 0 auto;
		display: flex;
		align-items: center;
		gap: var(--s-3);
		padding: 8px 12px 8px 8px;
		border-radius: var(--r-md);
		text-align: left;
		color: var(--c-text);
		z-index: 6;
		animation: drop 0.25s ease-out;
	}
	.landed .who {
		gap: 2px;
	}
	.landed small {
		color: var(--c-text-2);
		font-size: var(--t-sm);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	@keyframes drop {
		from {
			transform: translateY(-12px);
			opacity: 0;
		}
	}
	.dock {
		position: fixed;
		left: 8px;
		right: 8px;
		bottom: calc(var(--safe-bottom) + 8px);
		max-width: 440px;
		margin: 0 auto;
		display: flex;
		justify-content: space-between;
		gap: 2px;
		padding: 5px;
		border-radius: var(--r-lg);
		z-index: 5;
	}
	.tab {
		position: relative;
		flex: 1;
		min-width: 0;
		min-height: 52px;
		padding: 0;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 3px;
		border-radius: var(--r-md);
		background: none;
		box-shadow: none;
		color: var(--c-text-2);
		font-size: 10px;
		font-weight: 500;
	}
	/* The tutorial points here. */
	.tab.hint {
		color: var(--c-amber);
		animation: hint 1.4s ease-in-out infinite;
	}
	@keyframes hint {
		0%,
		100% {
			box-shadow: inset 0 0 0 1px rgba(255, 196, 107, 0.35);
		}
		50% {
			box-shadow:
				inset 0 0 0 1px var(--c-amber),
				0 0 14px rgba(255, 196, 107, 0.45);
		}
	}
	.tab.on {
		background: var(--raised);
		box-shadow: var(--raised-shadow);
		color: var(--c-text);
	}
	.tab i {
		position: absolute;
		top: 4px;
		right: calc(50% - 18px);
		min-width: 16px;
		height: 16px;
		border-radius: 8px;
		background: var(--c-amber);
		color: #000;
		font-style: normal;
		font-size: 10px;
		font-weight: 700;
		display: grid;
		place-items: center;
	}
</style>
