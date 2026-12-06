<script lang="ts">
	// The title screen, shown on every launch over the live map: the camera tours a few
	// cities, tilted, while the logo waits. Signed out, the card holds the sign-in options;
	// signed in, Play or Continue hands over to player creation or the game, and the map flies down to the character.
	import { onDestroy, onMount } from 'svelte';
	import { config } from '@package/game';
	import { session, supabase } from '#lib/auth.ts';
	import { game } from '#lib/game.svelte.ts';
	import { avatarImage } from '#lib/images.ts';
	import { num } from '#lib/format.ts';
	import Gem from './Gem.svelte';
	import Logo from './Logo.svelte';
	import SignIn from './SignIn.svelte';
	import { viewport } from '#lib/viewport.svelte.ts';
	import { openTelegramLink } from '#lib/telegram.ts';
	import { BEAT, HITS, music } from '#lib/music.svelte.ts';
	import Icon from './Icon.svelte';

	/** The game's Telegram news channel. */
	const NEWS_URL = 'https://t.me/packagegame_news';

	const cities = [
		{ name: 'Moscow', local: 'Москва', lat: 55.7517, lng: 37.6178 },
		{ name: 'Saint Petersburg', local: 'Санкт-Петербург', lat: 59.9358, lng: 30.3259 },
		{ name: 'Kazan', local: 'Казань', lat: 55.7905, lng: 49.1146 },
		{ name: 'Bishkek', local: 'Бишкек', lat: 42.8766, lng: 74.6043 },
		{ name: 'Almaty', local: 'Алматы', lat: 43.2556, lng: 76.9453 },
		{ name: 'London', local: '', lat: 51.5101, lng: -0.1337 }
	];
	/** Bars over each city (a bar is 4 beats, 3.2 s), so cuts land on a downbeat. */
	const BARS = 4;
	/** The cut to black starts this many beats before the downbeat. */
	const LEAD = 0.6;

	let index = $state(Math.floor(Math.random() * cities.length));
	let dark = $state(true);
	let leaving = $state(false);
	const city = $derived(cities[index]);
	let logo: HTMLElement;
	let dot: HTMLElement;

	function show(i: number) {
		index = i;
		const c = cities[i];
		game.showcase = { lat: c.lat, lng: c.lng, bearing: Math.round(Math.random() * 360) };
	}

	// One frame loop reads the music's position and fires what falls on the grid:
	// the logo and the city dot bounce on the drum hits, and the city changes on every
	// BARS-th downbeat, through black that starts a little before it.
	let frame = 0;
	let lastSixteenth = -1;
	let lastScene = -1;
	const still = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

	function tick() {
		frame = requestAnimationFrame(tick);
		if (leaving) return;
		const b = music.beats();
		const sixteenth = Math.floor(b * 4);
		if (sixteenth !== lastSixteenth) {
			lastSixteenth = sixteenth;
			const hit = HITS.get(((sixteenth % 16) + 16) % 16);
			if (hit && !still) bounce(hit);
		}
		const span = BARS * 4;
		const scene = Math.floor((b + LEAD) / span);
		if (lastScene === -1) lastScene = scene;
		else if (scene !== lastScene) {
			lastScene = scene;
			dark = true;
			setTimeout(() => {
				if (leaving) return;
				show((index + 1) % cities.length);
				dark = false;
			}, LEAD * BEAT * 1000);
		}
	}

	function bounce(k: number) {
		logo?.animate([{ transform: `translateY(${-3 * k}px) scale(${1 + 0.05 * k})` }, { transform: 'none' }], {
			duration: 260,
			easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)'
		});
		dot?.animate([{ transform: `scale(${1 + 0.8 * k})`, opacity: 1 }, { transform: 'none' }], { duration: 300, easing: 'ease-out' });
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

	const loading = $derived($session === undefined || ($session && game.me === undefined && !game.banned));
	const me = $derived($session ? game.me : null);
	const need = $derived(me ? (config.expreienceForLevel[me.level] ?? 0) : 0);
	const progress = $derived(me && need ? Math.min(1, Math.max(0, me.experience / need)) : 1);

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

	<div class="title">
		<span class="logo" bind:this={logo}><Logo size={88} /></span>
		<h1>Package</h1>
		<p>Build, produce and ship across real cities</p>
	</div>

	<div class="bottom">
		<div class="city" aria-live="polite"><i bind:this={dot}></i>{city.name}{#if city.local}<span class="local">{city.local}</span>{/if}</div>
		<div class="card glass">
			{#if me}
				<div class="player">
					<span class="ava"><img src={avatarImage(me.avatar)} alt="" /></span>
					<span class="who">
						<b>{me.nickname}</b>
						<span class="lvl">Lvl {me.level + 1}</span>
						<span class="bar"><span style:width="{progress * 100}%"></span></span>
					</span>
					<span class="wallet">
						<span class="money">${num(me.money)}</span>
						<span class="gems"><Gem size={13} /> {num(me.gems)}</span>
					</span>
				</div>
			{/if}
			{#if $session === null}
				<SignIn />
			{:else}
				<button class="play" disabled={loading} onclick={play}>{loading ? 'Loading...' : me ? 'Continue' : 'Play'}</button>
			{/if}
			<div class="row">
				<button class="news" onclick={() => openTelegramLink(NEWS_URL)}><Icon name="news" size={16} /> News</button>
				<button class="sound" onclick={() => music.toggle()} aria-label={music.on ? 'Turn music off' : 'Turn music on'} aria-pressed={music.on}>
					<Icon name={music.on ? 'sound' : 'muted'} size={18} />
				</button>
			</div>
		</div>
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
		padding: calc(env(safe-area-inset-top) + 12vh) 16px calc(env(safe-area-inset-bottom) + 16px);
		box-sizing: border-box;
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
		position: absolute;
		inset: 0;
		pointer-events: none;
	}
	.shade {
		background:
			radial-gradient(120% 60% at 50% 30%, rgba(0, 0, 0, 0.1), rgba(0, 0, 0, 0.7) 75%),
			linear-gradient(180deg, rgba(0, 0, 0, 0.6), transparent 25%, transparent 55%, rgba(0, 0, 0, 0.92));
	}
	.cut {
		background: #000;
		opacity: 0;
		transition: opacity 0.45s ease;
	}
	.cut.on {
		opacity: 1;
	}
	.title,
	.bottom {
		position: relative;
		display: flex;
		flex-direction: column;
		align-items: center;
	}
	.title {
		gap: var(--s-2);
		text-align: center;
		animation: rise 0.9s cubic-bezier(0.2, 0.8, 0.2, 1) both;
	}
	.logo {
		display: block;
		filter: drop-shadow(0 14px 22px rgba(255, 196, 107, 0.28));
	}
	h1 {
		margin: 0;
		font-size: 46px;
		font-weight: 800;
		letter-spacing: -0.04em;
		line-height: 1;
		background: linear-gradient(180deg, #fff 30%, #b9bcc2);
		-webkit-background-clip: text;
		background-clip: text;
		color: transparent;
	}
	.title p {
		color: var(--c-text-2);
		font-size: var(--t-sm);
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
		font-size: 12px;
		color: var(--c-text-2);
		padding: 5px 10px;
		border-radius: var(--r-pill);
		background: rgba(0, 0, 0, 0.45);
		border: 1px solid var(--c-line);
		-webkit-backdrop-filter: blur(10px);
		backdrop-filter: blur(10px);
	}
	.city .local {
		color: var(--c-text-3);
	}
	.city i {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: var(--c-amber);
		box-shadow: 0 0 8px var(--c-amber);
	}
	.card {
		width: 100%;
		box-sizing: border-box;
		border-radius: var(--r-lg);
		padding: var(--s-4);
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
	}
	.player {
		display: flex;
		align-items: center;
		gap: var(--s-4);
		padding: 0 var(--s-1) var(--s-1);
	}
	.ava {
		width: 40px;
		height: 40px;
		flex: none;
		border-radius: 50%;
		background: var(--raised);
		border: 1px solid var(--c-line);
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
		flex: 1;
		min-width: 0;
		font-size: var(--t-md);
	}
	.who b {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.lvl {
		color: var(--c-text-2);
		font-size: 12px;
	}
	.bar {
		height: 3px;
		margin-top: 4px;
		border-radius: 2px;
		background: rgba(255, 255, 255, 0.08);
		overflow: hidden;
	}
	.bar span {
		display: block;
		height: 100%;
		background: var(--c-amber);
	}
	.wallet {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		font-size: var(--t-sm);
		white-space: nowrap;
	}
	.money {
		color: var(--c-amber);
		font-weight: 600;
		font-size: var(--t-md);
	}
	.gems {
		display: flex;
		align-items: center;
		gap: 4px;
		color: var(--c-text-2);
	}
	.play {
		min-height: 50px;
		font-size: 16px;
	}
	.news,
	.sound {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: var(--s-2);
		min-height: 40px;
		border-radius: var(--r-pill);
		background: var(--raised);
		border: 1px solid var(--c-line);
		box-shadow: var(--raised-shadow);
		color: var(--c-text);
		font-size: var(--t-sm);
		font-weight: 500;
		padding: 0 var(--s-5);
	}
	.sound {
		flex: none;
		width: 40px;
		padding: 0;
		color: var(--c-text-2);
	}
	.sound[aria-pressed='true'] {
		color: var(--c-text);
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
