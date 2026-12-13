<script lang="ts">
	// The title screen, shown on every launch over the live map: the camera tours a few
	// cities, tilted, while the logo waits. Signed out, the card holds the sign-in options;
	// signed in, Play or Continue hands over to player creation or the game, and the map flies down to the character.
	import { onDestroy, onMount } from 'svelte';
	import { inPlayArea, MOSCOW } from '@package/game';
	import { session, supabase } from '#lib/auth.ts';
	import { game } from '#lib/game.svelte.ts';
	import PlayerBadge from './PlayerBadge.svelte';
	import { num } from '#lib/format.ts';
	import Gem from './Gem.svelte';
	import Logo from './Logo.svelte';
	import SignIn from './SignIn.svelte';
	import { viewport } from '#lib/viewport.svelte.ts';
	import { openTelegramLink } from '#lib/telegram.ts';
	import { music } from '#lib/music.svelte.ts';
	import Icon from './Icon.svelte';

	/** The game's Telegram news channel. */
	const NEWS_URL = 'https://t.me/packagegame_news';

	/**
	 * Places the camera can visit. Only the ones inside the play area are shown, so the
	 * menu never tours a city where you can't play (with the whole world open, all of them).
	 */
	const places = [
		{ name: 'Red Square', local: 'Красная площадь', lat: 55.7539, lng: 37.6208 },
		{ name: 'Moscow City', local: 'Москва-Сити', lat: 55.7496, lng: 37.5371 },
		{ name: 'Gorky Park', local: 'Парк Горького', lat: 55.7298, lng: 37.6011 },
		{ name: 'VDNKh', local: 'ВДНХ', lat: 55.8263, lng: 37.6377 },
		{ name: 'Zaryadye', local: 'Зарядье', lat: 55.7512, lng: 37.6286 },
		{ name: 'Luzhniki', local: 'Лужники', lat: 55.7158, lng: 37.5537 },
		{ name: 'Saint Petersburg', local: 'Санкт-Петербург', lat: 59.9358, lng: 30.3259 },
		{ name: 'Kazan', local: 'Казань', lat: 55.7905, lng: 49.1146 },
		{ name: 'Bishkek', local: 'Бишкек', lat: 42.8766, lng: 74.6043 },
		{ name: 'Almaty', local: 'Алматы', lat: 43.2556, lng: 76.9453 },
		{ name: 'London', local: '', lat: 51.5101, lng: -0.1337 }
	];
	// Until the server answers, assume Moscow (the launch area), so no other city flashes by.
	const areas = $derived(game.areasLoaded ? game.areas : [MOSCOW]);
	const cities = $derived.by(() => {
		const inside = places.filter((p) => inPlayArea(areas, p));
		// An area with none of the places above: tour its centre.
		return inside.length ? inside : areas.map((a) => ({ name: a.name, local: '', lat: a.lat, lng: a.lng }));
	});
	/** Bars over each city (a bar is 4 beats, 3.2 s), so cuts land on a downbeat. */
	const BARS = 2;

	let index = $state(Math.floor(Math.random() * 1000));
	let dark = $state(true);
	let leaving = $state(false);
	const city = $derived(cities[index % cities.length]);

	function show(i: number) {
		index = i % cities.length;
		const c = cities[index];
		game.showcase = { lat: c.lat, lng: c.lng, bearing: Math.round(Math.random() * 360) };
	}

	// One frame loop reads the music's position and switches city exactly on every
	// BARS-th downbeat, like the old prototype: a hard cut to black on the beat, then the
	// new city fades in while its tiles load.
	let frame = 0;
	let lastScene = -1;

	function tick() {
		frame = requestAnimationFrame(tick);
		if (leaving) return;
		const scene = Math.floor(music.beats() / (BARS * 4));
		if (lastScene === -1) lastScene = scene;
		else if (scene !== lastScene) {
			lastScene = scene;
			dark = true;
			show(index + 1);
			requestAnimationFrame(() => requestAnimationFrame(() => (dark = false)));
		}
	}

	onMount(() => {
		music.start();
		show(index);
		setTimeout(() => (dark = false), 350);
		frame = requestAnimationFrame(tick);
	});
	onDestroy(() => cancelAnimationFrame(frame));

	// With the keyboard open (typing an email), fit the menu into what's left of the screen.
	viewport.start();
	const kb = $derived(viewport.keyboard);

	/** Signed out and Play was tapped: the card shows the sign-in options. */
	let signing = $state(false);
	$effect(() => {
		if ($session) signing = false;
	});

	const loading = $derived($session === undefined || ($session && game.me === undefined && !game.banned));
	const me = $derived($session ? game.me : null);
	function play() {
		// The menu fades at once; the camera leaves and the ending plays on the next beat.
		const wait = music.untilBeat();
		music.finish(wait);
		leaving = true;
		setTimeout(() => {
			game.showcase = null;
			game.menu = false;
		}, wait * 1000);
	}
</script>

<div
	class="menu"
	class:leaving
	class:kb
	style:top={kb ? `${viewport.top}px` : null}
	style:height={kb ? `${viewport.height}px` : null}
>
	<div class="shade"></div>
	<div class="cut" class:on={dark}></div>

	<div class="corner">
		<button class="icon glass" onclick={() => openTelegramLink(NEWS_URL)} aria-label="News channel"><Icon name="news" size={18} /></button>
		<button class="icon glass" onclick={() => music.toggle()} aria-label={music.on ? 'Turn sound off' : 'Turn sound on'} aria-pressed={music.on}>
			<Icon name={music.on ? 'sound' : 'muted'} size={18} />
		</button>
	</div>

	<div class="title">
		<span class="logo"><Logo size={88} /></span>
		<h1>Package</h1>
		<p>Build, produce and ship across real cities</p>
	</div>

	<div class="bottom">
		<div class="city glass" aria-live="polite"><i></i>{city.name}{#if city.local}<span class="local">{city.local}</span>{/if}</div>
		{#if me || signing}
			<div class="card glass">
				{#if me}
					<div class="player">
						<PlayerBadge {me} />
						<span class="wallet">
							<span class="money"><Icon name="coin" size={18} /> ${num(me.money)}</span>
							<span class="gems"><Gem size={17} /> {num(me.gems)}</span>
						</span>
					</div>
				{/if}
				{#if signing}
					<SignIn onBack={() => (signing = false)} />
				{:else}
					<button class="play" disabled={loading} onclick={play}>{loading ? 'Loading...' : 'Continue'}</button>
				{/if}
			</div>
		{:else}
			<button class="play solo" disabled={loading} onclick={() => ($session === null ? (signing = true) : play())}>
				{loading ? 'Loading...' : 'Play'}
			</button>
		{/if}
		{#if $session}
			<button class="link" onclick={() => supabase.auth.signOut()}>Sign out</button>
		{/if}
	</div>
</div>

<style>
	.menu {
		position: fixed;
		inset: 0;
		z-index: 50;
		display: flex;
		flex-direction: column;
		align-items: center;
		padding: calc(var(--safe-top) + 10dvh) 16px calc(var(--safe-bottom) + 16px);
		box-sizing: border-box;
		overflow-y: auto;
		transition: opacity 0.38s ease;
	}
	.menu.kb {
		bottom: auto;
		padding-top: var(--s-4);
		padding-bottom: var(--s-4);
	}
	.menu.kb .title,
	.menu.kb .city {
		display: none;
	}
	.menu.leaving {
		opacity: 0;
		pointer-events: none;
	}
	.shade,
	.cut {
		position: fixed;
		inset: 0;
		pointer-events: none;
	}
	.shade {
		background:
			radial-gradient(ellipse at 50% 24%, #12152f70, transparent 56%),
			linear-gradient(180deg, #10132cba, #19193626 48%, #12152de6);
	}
	.cut {
		background: var(--c-bg);
		opacity: 0;
		transition: opacity 0.5s ease-out;
	}
	.cut.on {
		opacity: 1;
		transition: none;
	}
	.title,
	.bottom {
		position: relative;
		display: flex;
		flex-direction: column;
		align-items: center;
	}
	.title {
		gap: 12px;
		padding-bottom: 24px;
		text-align: center;
		animation: rise 0.9s cubic-bezier(0.2, 0.8, 0.2, 1) both;
	}
	.logo {
		position: relative;
		display: block;
		filter: drop-shadow(0 9px 10px #0b0d2499);
		transform: rotate(-9deg);
	}
	.logo::before {
		content: '';
		position: absolute;
		inset: 10% 5% -10%;
		border-radius: 50%;
		background: radial-gradient(closest-side, rgba(255, 196, 107, 0.28), transparent);
		z-index: -1;
	}
	h1 {
		margin: 0;
		font-size: clamp(56px, 8dvh, 84px);
		font-weight: 1000;
		letter-spacing: -.045em;
		line-height: 1;
		color: var(--c-text);
		text-shadow: 0 2px #f1d9bc, 0 5px #6a5262, 0 8px #232542, 0 12px 20px #101128;
	}
	.title p {
		color: var(--c-text);
		font-size: 16px;
		font-weight: 800;
		text-shadow: 0 2px 4px #080a1e, 0 0 14px #080a1e;
	}
	.bottom {
		margin-top: auto;
		width: 100%;
		max-width: 400px;
		gap: var(--s-4);
		animation: rise 0.9s 0.15s cubic-bezier(0.2, 0.8, 0.2, 1) both;
	}
	.city {
		display: flex;
		align-items: center;
		gap: var(--s-2);
		font-size: 13px;
		font-weight: 850;
		padding: 7px 14px;
		border-radius: var(--r-pill);
		box-shadow: var(--raised-shadow);
	}
	.city .local {
		color: var(--c-text-3);
	}
	.city i {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: var(--c-good);
		box-shadow: 0 0 8px var(--c-good);
	}
	.card {
		width: 100%;
		box-sizing: border-box;
		border-radius: var(--r-lg);
		padding: 18px;
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	.player {
		display: flex;
		align-items: center;
		gap: var(--s-4);
		padding: 0 var(--s-1) var(--s-1);
	}
	.wallet {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		margin-left: auto;
		font-weight: 900;
		font-size: var(--t-sm);
		white-space: nowrap;
	}
	.money {
		display: flex;
		align-items: center;
		gap: 4px;
		font-size: var(--t-md);
	}
	.gems {
		display: flex;
		align-items: center;
		gap: 4px;
		color: var(--c-text-2);
	}
	.play {
		min-height: 54px;
		font-weight: 950;
		font-size: 20px;
	}
	.corner {
		position: absolute;
		top: calc(var(--safe-top) + 12px);
		right: 12px;
		display: flex;
		gap: var(--s-2);
		z-index: 1;
	}
	.icon {
		width: 46px;
		min-height: 46px;
		padding: 0;
		display: grid;
		place-items: center;
		color: var(--c-text);
	}
	.icon[aria-pressed='false'] {
		color: var(--c-text-2);
	}
	@media (max-height: 590px) {
		.menu { padding-top: calc(var(--safe-top) + 12px); }
		.title { gap: 6px; padding-bottom: 12px; }
		.title h1 { font-size: 42px; }
		.logo, .title p { display: none; }
		.bottom { gap: 8px; }
	}
	@media (max-height: 590px) and (max-width: 480px) {
		.menu { padding-top: calc(var(--safe-top) + 64px); }
	}
	.play.solo {
		width: 100%;
	}
	.menu.kb .corner {
		display: none;
	}
	@keyframes rise {
		from {
			opacity: 0;
			transform: translateY(40px) scale(0.92);
		}
		to {
			opacity: 1;
			transform: none;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.title,
		.bottom,
		.logo {
			animation: none;
		}
	}
</style>
