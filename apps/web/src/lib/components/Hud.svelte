<script lang="ts">
	import PlayerBadge from './PlayerBadge.svelte';
	import { sfx } from '#lib/sfx.ts';
	import { game } from '#lib/game.svelte.ts';
	import { avatarImage } from '#lib/images.ts';
	import { duration, emoji, itemLabel, num } from '#lib/format.ts';
	import Gem from './Gem.svelte';
	import Icon, { type IconName } from './Icon.svelte';
	import SayBar from './SayBar.svelte';
	import { hubOf, type Hub } from '#lib/hubs.ts';

	import { onMount } from 'svelte';
	import { walk } from '#lib/walk.svelte.ts';
	import { tutorial } from '#lib/tutorial.svelte.ts';

	onMount(() => walk.resume());

	let { onRecenter }: { onRecenter: () => void } = $props();

	const me = $derived(game.me!);
	const truck = $derived(game.trucks.find((t) => t.ownerId === me.id && t.type === 1 &&
		Date.parse(t.startedAt) <= game.now && Date.parse(t.arrivesAt) > game.now));

	// Four tabs. Cargo, Market and Social are hubs: their sheets have a row of tabs on top (hubs.ts).
	type Tab = { kind: 'travel' | 'inventory' | 'bazaar' | 'letters'; hub: Hub | null; icon: IconName; label: string };
	const tabs: Tab[] = [
		{ kind: 'travel', hub: null, icon: 'taxi', label: 'Travel' },
		{ kind: 'inventory', hub: 'cargo', icon: 'cargo', label: 'Cargo' },
		{ kind: 'bazaar', hub: 'market', icon: 'market', label: 'Market' },
		{ kind: 'letters', hub: 'social', icon: 'chat', label: 'Social' }
	];
	const active = $derived(game.panel?.kind);
	const activeHub = $derived(hubOf(active));
	const isOn = (t: Tab) => (t.hub ? activeHub === t.hub : active === t.kind);
	// The tutorial points at a sheet; light up the dock tab that leads to it.
	const isHint = (t: Tab) => !!tutorial.hint && !isOn(t) && (t.hub ? hubOf(tutorial.hint) === t.hub : tutorial.hint === t.kind);
	const badge = (t: Tab) => (t.hub === 'market' ? game.contracts.length : t.hub === 'social' ? game.unread + game.supportUnread : 0);

	function openTab(t: Tab) {
		// Tapping the tab of the hub you're in closes it, like the other tabs toggle their sheet.
		if (isOn(t)) return game.close();
		if (t.kind === 'inventory') sfx.play('inventory');
		game.close();
		game.open({ kind: t.kind });
	}
</script>

<div class="top">
	<button class="profile glass" onclick={() => game.open({ kind: 'profile' })} aria-label="Profile">
		<PlayerBadge {me} />
	</button>
	<span class="money glass" aria-label="Money"><Icon name="coin" size={24} />${num(me.money)}</span>
	<button class="gems glass" onclick={() => game.open({ kind: 'boosters' })} aria-label="Gems, open the shop">
		<Gem size={23} /> {num(me.gems)}
		<span class="add-gems" aria-hidden="true">
			<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round">
				<path d="M3 8h10M8 3v10" />
			</svg>
		</span>
		{#if game.boosters.size}<i>{game.boosters.size}</i>{/if}
	</button>
</div>

{#if game.taxi && !game.travel}
	<div class="trip">
		<button class="secondary" onclick={() => game.open({ kind: 'travel' })}>
			<Icon name="taxi" size={16} />
			{#if game.taxi.here}
				Getting in
			{:else}
				Taxi arrives in <span class="eta">{duration((game.taxi.arrivesAt - game.now) / 1000)}</span>
			{/if}
		</button>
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

{#if game.alarms.length && !game.panel && !game.landed}
	{@const a = game.alarms.reduce((x, y) => (y.arrivesAt < x.arrivesAt ? y : x))}
	<button class="landed glass alarm" onclick={() => game.open({ kind: 'raid', id: a.raidId })}>
		<span class="ava siren">🚨</span>
		<span class="who">
			<b>Raid coming from {a.attacker}</b>
			<small>{a.size} raiders arrive in {duration(Math.max(0, (a.arrivesAt - game.now) / 1000))}. Tap to get ready.</small>
		</span>
	</button>
{/if}

{#if !game.connected}
	<div class="offline glass"><i></i>Reconnecting...</div>
{/if}

{#if game.offMe && !game.panel}
	<button class="recenter secondary" onclick={onRecenter} aria-label="Go to my character"><Icon name="locate" /></button>
{/if}

{#if game.chatOpen && !game.panel}
	<SayBar />
{/if}

{#if !game.panel}
	<a class="credit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OSM</a>
{/if}

{#if truck && !game.panel && !game.watching && !game.chatOpen}
	{@const end = Date.parse(truck.arrivesAt)}
	{@const start = Date.parse(truck.startedAt)}
	<button class="delivery glass" onclick={() => game.open({ kind: 'routes' })}>
		<Icon name="truck" size={48} />
		<span class="load"><small>In transit</small><b>{itemLabel(truck.resource)} <span>x{num(truck.count)}</span></b></span>
		<span class="eta">{duration((end - game.now) / 1000)}</span>
		<span class="distance" style:width="{100 * (game.now - start) / (end - start)}%"></span>
	</button>
{/if}

<nav class="dock glass" aria-label="Game menu">
	{#each tabs as t (t.kind)}
		<button class="tab" aria-pressed={isOn(t)} class:on={isOn(t)} class:hint={isHint(t)} data-tut={isHint(t) ? 'hint' : undefined} onclick={() => openTab(t)} aria-label={t.label}>
			<Icon name={t.icon} size={32} />
			<span>{t.label}</span>
			{#if badge(t)}<i>{badge(t)}</i>{/if}
		</button>
	{/each}
</nav>

<style>
	.top {
		position: fixed;
		top: calc(var(--safe-top) + var(--hud-edge));
		left: var(--hud-edge);
		right: var(--hud-edge);
		display: flex;
		align-items: center;
		gap: var(--hud-gap);
		pointer-events: none;
		z-index: 5;
	}
	.profile, .money, .gems {
		display: flex;
		align-items: center;
		color: var(--c-text);
		border-radius: var(--r-pill);
		pointer-events: auto;
	}
	.profile {
		margin-right: auto;
		min-width: 0;
		max-width: 260px;
		gap: 12px;
		padding: 7px 20px 7px 7px;
	}
	.money, .gems {
		position: relative;
		flex: none;
		box-sizing: border-box;
		height: 50px;
		gap: 8px;
		padding: 0 16px;
		font-size: 19px;
		font-weight: 950;
		white-space: nowrap;
	}
	.ava {
		width: 40px;
		height: 40px;
		flex: none;
		border-radius: 50%;
		background: var(--avatar);
		display: grid;
		place-items: center;
	}
	.ava img { width: 32px; }
	.who {
		display: flex;
		flex-direction: column;
		min-width: 0;
		flex: 1;
	}
	.eta {
		white-space: nowrap;
		color: var(--c-good);
		font-weight: 900;
	}
	@media (max-width: 600px) {
		.profile {
			--avatar-size: 38px;
			--name-size: 15px;
			--level-size: 11px;
			padding: 5px 12px 5px 5px;
			gap: 7px;
		}
		.money, .gems {
			gap: 4px;
			height: 44px;
			font-size: 15px;
			padding: 0 10px;
		}
		.money :global(img), .gems :global(img) { width: 19px; height: 19px; }
	}
	.gems {
		padding-right: 7px;
	}
	@media (max-width: 380px) {
		.top { gap: 5px; }
		.money, .gems { font-size: 13px; padding: 0 6px; gap: 3px; }
		.money :global(img), .gems :global(img) { width: 16px; height: 16px; }
		.profile { --avatar-size: 32px; padding-right: 8px; gap: 5px; }
	}
	.add-gems {
		display: grid;
		place-items: center;
		width: 1.6em;
		aspect-ratio: 1;
		margin-left: 2px;
		border-radius: 50%;
		color: #103d39;
		background: var(--mint);
		box-shadow: inset 0 2px 3px #e0fff5a6, inset 0 -2px 3px #127f6b55,
			0 2px 0 #1b7462, 0 4px 5px #10132c66;
	}
	.add-gems svg {
		width: 60%;
	}
	.gems i {
		position: absolute;
		top: -5px;
		right: -5px;
		min-width: 16px;
		height: 16px;
		border-radius: 8px;
		background: #ff866a;
		box-shadow: 0 0 0 2px var(--c-surface-hi);
		color: var(--c-bg);
		font-style: normal;
		font-size: 10px;
		font-weight: 700;
		display: grid;
		place-items: center;
	}
	.credit {
		position: fixed;
		left: 12px;
		bottom: calc(var(--safe-bottom) + var(--dock-clearance));
		font-size: 11px;
		text-shadow: 0 1px 3px var(--c-bg);
		color: var(--c-text-2);
		text-decoration: none;
		z-index: 5;
	}
	.trip {
		position: fixed;
		top: calc(var(--safe-top) + var(--hud-clearance));
		left: 0;
		right: 0;
		width: fit-content;
		margin: 0 auto;
		display: flex;
		gap: var(--s-2);
		z-index: 5;
	}
	.trip.below {
		top: calc(var(--safe-top) + var(--hud-clearance) + 46px);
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
		top: calc(var(--safe-top) + var(--hud-clearance));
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
		bottom: calc(var(--safe-bottom) + var(--dock-clearance));
		width: 44px;
		height: 44px;
		padding: 0;
		display: grid;
		place-items: center;
		z-index: 5;
	}
	.alarm {
		border: 1px solid var(--c-red, #e5484d);
	}
	.siren {
		display: grid;
		place-items: center;
		font-size: 22px;
		animation: blink 1s steps(2) infinite;
	}
	@keyframes blink {
		50% {
			opacity: 0.4;
		}
	}
	.landed {
		position: fixed;
		top: calc(var(--safe-top) + var(--hud-clearance));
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
		bottom: calc(var(--safe-bottom) + var(--hud-edge) + 4px);
		max-width: 410px;
		margin: 0 auto;
		display: flex;
		justify-content: space-between;
		gap: 2px;
		padding: 7px;
		border-radius: var(--r-lg);
		z-index: 5;
	}
	.tab {
		position: relative;
		flex: 1;
		min-width: 0;
		min-height: 62px;
		padding: 0;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 2px;
		border-radius: var(--r-md);
		background: none;
		box-shadow: none;
		color: var(--c-text-2);
		font-size: 13px;
		font-weight: 900;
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
		top: 0;
		right: calc(50% - 28px);
		min-width: 16px;
		height: 16px;
		border-radius: 8px;
		background: #ff866a;
		box-shadow: 0 0 0 2px var(--c-surface-hi);
		color: var(--c-bg);
		font-style: normal;
		font-size: 10px;
		font-weight: 700;
		display: grid;
		place-items: center;
	}
	.delivery {
		position: fixed;
		bottom: calc(var(--safe-bottom) + var(--hud-edge) + 4px);
		left: var(--hud-edge);
		width: max-content;
		max-width: min(310px, 50vw - 250px);
		z-index: 5;
		display: flex;
		gap: 12px;
		align-items: center;
		padding: 14px 18px;
		border-radius: var(--r-lg);
		color: var(--c-text);
		overflow: hidden;
	}
	.load {
		display: grid;
		min-width: 0;
		text-align: left;
		font-size: 18px;
	}
	.load small {
		text-transform: uppercase;
		letter-spacing: .1em;
		font-size: 11px;
		color: var(--c-good);
	}
	.load b {
		text-transform: capitalize;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.load b span { text-transform: none; }
	.distance {
		position: absolute;
		bottom: 0;
		left: 0;
		height: 4px;
		background: var(--mint);
	}
	@media (max-width: 999px) {
		.delivery {
			bottom: calc(var(--safe-bottom) + var(--dock-clearance));
			max-width: calc(100vw - 116px);
			padding: 6px 14px;
			left: 50%;
			translate: -50% 0;
			gap: 8px;
		}
		.delivery :global(img) { width: 34px; height: 34px; }
		.load { font-size: 14px; }
		.load small { font-size: 9px; }
	}
	@media (max-height: 500px) {
		.delivery { display: none; }
		.profile { --avatar-size: 34px; --name-size: 15px; }
		.tab { min-height: 50px; }
		.tab :global(img) { width: 24px; height: 24px; }
	}
	@media (min-width: 601px) {
		.credit { left: auto; right: var(--hud-edge); bottom: calc(var(--safe-bottom) + 10px); }
	}
	@media (hover: hover) {
		.tab:hover { background: #ffffff0d; color: var(--c-text); }
	}
	@media (prefers-reduced-motion: reduce) {
		.tab.hint, .siren, .landed { animation: none; }
	}
</style>
