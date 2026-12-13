<script lang="ts">
	import { onMount } from 'svelte';
	import { IDEA_STATUS_LABEL, itemByName, type IdeaStatus } from '@package/game';
	import LiveMap, { type Focus } from '#lib/LiveMap.svelte';
	import { i18n } from '#lib/i18n.svelte.ts';
	import { live, type FeedItem } from '#lib/live.svelte.ts';
	import { RELEASE_AT } from '#lib/release.ts';
	import { initAnalytics } from '#lib/analytics.ts';

	const PLAY_URL = import.meta.env.VITE_PLAY_URL || 'https://play.packagegame.com';
	const NEWS_URL = 'https://t.me/packagegame_news';
	const SOURCE_URL = 'https://github.com/triangle-int/package';

	const t = $derived(i18n.t);
	let focus = $state<Focus | null>(null);
	let mapRef = $state<ReturnType<typeof LiveMap>>();
	let now = $state(Date.now());
	type Founder = { rank: number; nickname: string; avatar: string | null; businesses: number; bestLevel: number };
	let founders = $state<Founder[]>([]);
	let veterans = $state<string[]>([]);
	type PublicIdea = { id: number; title: string; status: IdeaStatus; votes: number; comments: number; nickname: string };
	let ideas = $state<{ ideas: PublicIdea[]; done: number }>({ ideas: [], done: 0 });

	// Prerendered before the release, so the HTML starts in announcement mode.
	const released = $derived(now >= RELEASE_AT);
	const countdown = $derived.by(() => {
		const s = Math.max(0, Math.floor((RELEASE_AT - now) / 1000));
		return [Math.floor(s / 86400), Math.floor(s / 3600) % 24, Math.floor(s / 60) % 60, s % 60];
	});
	const pad = (n: number) => String(n).padStart(2, '0');

	onMount(() => {
		i18n.detect();
		initAnalytics(i18n.lang).catch((e) => console.warn('[analytics]', e));
		now = Date.now();
		// The founders wall; the section stays hidden until it has names.
		fetch('/api/public/founders')
			.then((r) => (r.ok ? r.json() : []))
			.then((f: Founder[]) => (founders = f))
			.catch(() => {});
		fetch('/api/public/veterans')
			.then((r) => (r.ok ? r.json() : []))
			.then((v: string[]) => (veterans = v))
			.catch(() => {});
		// Players' top ideas; the section stays hidden until there are some.
		fetch('/api/public/ideas')
			.then((r) => (r.ok ? r.json() : null))
			.then((d) => d && (ideas = d))
			.catch(() => {});
		// Every second while counting down, then only for the feed's "5m ago".
		const tick = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(tick);
	});

	const num = (n: number) => n.toLocaleString(i18n.lang === 'ru' ? 'ru-RU' : 'en-US');
	function ago(at: number) {
		const s = Math.max(0, (now - at) / 1000);
		if (s < 60) return t.now;
		if (s < 3600) return `${Math.floor(s / 60)}${t.min}`;
		if (s < 86400) return `${Math.floor(s / 3600)}${t.hour}`;
		return `${Math.floor(s / 86400)}${t.day}`;
	}
	const KIND_ICON: Record<string, string> = { business: '🏪', cave: '⛏️', upgrader: '🏭', storage: '🏬', satellite: '🛰️', market: '🛒' };
	function line(item: FeedItem) {
		switch (item.type) {
			case 'built':
				return { icon: KIND_ICON[item.kind] ?? '🏗️', title: t.feed[item.kind as keyof typeof t.feed] ?? item.kind, place: item.city };
			case 'joined':
				return { icon: '👋', title: t.feed.joined, place: item.city };
			case 'truck':
				return { icon: '🚚', title: `${t.feed.truck} ${item.count} ${itemByName.get(item.resource)?.emoji ?? ''}`, place: item.city };
			case 'flight':
				return { icon: '✈️', title: t.feed.flight, place: `${item.from} - ${item.to}` };
			default:
				return { icon: '📦', title: '', place: null };
		}
	}

	const stats = $derived([
		{ key: 'online', value: live.stats.online, label: t.stats.online, dot: true },
		{ key: 'players', value: live.stats.players, label: t.stats.players },
		{ key: 'buildings', value: live.stats.buildings, label: t.stats.buildings },
		{ key: 'trucks', value: live.movingTrucks, label: t.stats.trucks },
		{ key: 'flights', value: live.movingFlights, label: t.stats.flights }
	]);
</script>

<svelte:head>
	<title>{t.title}</title>
	<meta name="description" content={t.description} />
	<meta property="og:type" content="website" />
	<meta property="og:title" content={t.title} />
	<meta property="og:description" content={t.description} />
	<meta property="og:url" content="https://packagegame.com" />
	<meta property="og:image" content="https://packagegame.com/icon-512.png" />
	<meta name="twitter:card" content="summary" />
	<link rel="canonical" href="https://packagegame.com" />
</svelte:head>

{#snippet feedList()}
		<h2>
		<span class="dot" class:off={!live.connected}></span>
		{t.feedTitle}
	</h2>
	{#if live.loaded && live.feed.length === 0}
		<p class="quiet">{t.quiet}</p>
	{/if}
	<ul>
		{#each live.feed.slice(0, 8) as item (item.type + item.at + item.nickname)}
			{@const l = line(item)}
			<li>
				<button disabled={item.type !== 'built'} onclick={() => mapRef?.visit(item, true)}>
					<span class="emoji icon">{l.icon}</span>
					<span class="text">
						<span class="title">{l.title}</span>
						<span class="who">
							<b>{item.nickname}</b>
							{#if l.place}<span>{l.place}</span>{/if}
						</span>
					</span>
					<span class="ago">{ago(item.at)}</span>
				</button>
			</li>
		{/each}
	</ul>
{/snippet}

<header class="top">
	<a class="brand" href="/" aria-label="Package">
		<img class="logo" src="/logo.png" alt="" width="28" height="28" />
		<span>Package</span>
	</a>
	<nav>
		<a class="link" href={NEWS_URL} target="_blank" rel="noopener">{t.news}</a>
		<div class="lang" role="group" aria-label="Language">
			<button class:on={i18n.lang === 'en'} onclick={() => i18n.set('en')}>EN</button>
			<button class:on={i18n.lang === 'ru'} onclick={() => i18n.set('ru')}>RU</button>
		</div>
	</nav>
</header>

<section class="hero">
	<LiveMap bind:focus bind:this={mapRef} showcase={!released} />
	<div class="shade" aria-hidden="true"></div>

	{#if focus?.label}
		{#key focus.label}
			<div class="caption glass">
				<span class="emoji">📍</span>
				<span>{focus.label}</span>
			</div>
		{/key}
	{/if}

	<div class="pitch">
		{#if released}
			<div class="badge" class:off={!live.connected}>
				<span class="dot"></span>
				{live.connected ? t.live : t.connecting}
			</div>
			<h1>{t.h1}</h1>
			<p class="lead">{t.lead}</p>
			<div class="actions">
				<a class="btn chrome" href={PLAY_URL}>{t.play}</a>
				{#if live.telegram}
					<a class="btn glass-btn" href={live.telegram} target="_blank" rel="noopener">
						<span class="emoji">✈️</span>
						{t.telegram}
					</a>
				{/if}
			</div>
			<p class="free">{t.free}</p>
		{:else}
			<div class="badge soon">
				<span class="emoji">📅</span>
				{t.soon}
			</div>
			<h1>{t.h1}</h1>
			<p class="lead">{t.announceLead}</p>
			<div class="countdown" role="timer" aria-label={t.soon}>
				{#each countdown as n, i (i)}
					<div class="unit glass">
						<span class="num">{i === 0 ? n : pad(n)}</span>
						<span class="label">{t.units[i]}</span>
					</div>
				{/each}
			</div>
			<div class="actions">
				<a class="btn chrome" href={NEWS_URL} target="_blank" rel="noopener">
					<span class="emoji">📣</span>
					{t.follow}
				</a>
				<a class="btn glass-btn" href="#trailer">
					<span class="emoji">🎬</span>
					{t.watch}
				</a>
			</div>
			<p class="free">{t.announceNote}</p>
		{/if}
	</div>

	{#if released}
		<aside class="feed glass desk" aria-live="polite">
			{@render feedList()}
		</aside>
	{/if}
</section>

{#if released}
	<aside class="feed glass mob">
		{@render feedList()}
	</aside>

	<section class="stats">
		{#each stats as s (s.key)}
			<div class="stat glass">
				<span class="value">
					{#if s.dot}<span class="dot"></span>{/if}
					{live.loaded ? num(s.value) : '-'}
				</span>
				<span class="label">{s.label}</span>
			</div>
		{/each}
	</section>
{/if}

<section class="trailer" id="trailer">
	<h2>{t.trailerTitle}</h2>
	<div class="frame glass">
		<!-- svelte-ignore a11y_media_has_caption -->
		<video src="/video/trailer.mp4" poster="/video/trailer-poster.jpg" controls playsinline preload="none"></video>
	</div>
</section>

<section class="features">
	<h2>{t.featuresTitle}</h2>
	<div class="grid">
		{#each t.features as [icon, title, text] (title)}
			<article class="glass">
				<span class="emoji big">{icon}</span>
				<h3>{title}</h3>
				<p>{text}</p>
			</article>
		{/each}
	</div>
</section>

<section class="steps">
	<h2>{t.stepsTitle}</h2>
	<ol>
		{#each t.steps as [n, title, text] (n)}
			<li class="glass">
				<span class="n">{n}</span>
				<div>
					<h3>{title}</h3>
					<p>{text}</p>
				</div>
			</li>
		{/each}
	</ol>
</section>

{#if founders.length || veterans.length}
	<section class="founders">
		<h2>{t.foundersTitle}</h2>
		<p class="founders-lead">{t.foundersLead}</p>
		<ol>
			{#each founders as f (f.rank)}
				<li class="glass" class:podium={f.rank <= 3}>
					<span class="rank">{f.rank}</span>
					<span class="emoji face">{f.avatar ?? '📦'}</span>
					<div>
						<b>{f.nickname}</b>
						<small>{t.foundersStats(num(f.businesses), f.bestLevel)}</small>
					</div>
				</li>
			{/each}
		</ol>
		{#if veterans.length}
			<h3 class="veterans-title">{t.veteransTitle(num(veterans.length))}</h3>
			<p class="veterans">
				{#each veterans as name (name)}<span>{name}</span>{/each}
			</p>
		{/if}
	</section>
{/if}

{#if ideas.ideas.length}
	<section class="ideas">
		<h2>{t.ideasTitle}</h2>
		<p class="founders-lead">{t.ideasLead}</p>
		<ol>
			{#each ideas.ideas as idea (idea.id)}
				{@const st = IDEA_STATUS_LABEL[idea.status]}
				<li class="glass">
					<span class="votes"><span class="emoji">👍</span><b>{num(idea.votes)}</b></span>
					<div>
						<b>{idea.title}</b>
						<small>
							{#if idea.status !== 'open'}<span class="status"><span class="emoji">{st.emoji}</span> {st[i18n.lang]}</span>{/if}
							{idea.nickname}
						</small>
					</div>
				</li>
			{/each}
		</ol>
		{#if ideas.done}<p class="ideas-done"><span class="emoji">✅</span> {t.ideasDone(num(ideas.done))}</p>{/if}
		{#if released}
			<div class="actions center"><a class="btn glass-btn" href={PLAY_URL}><span class="emoji">💡</span> {t.ideasVote}</a></div>
		{/if}
	</section>
{/if}

<section class="cta">
	<img class="logo-big" src="/logo.png" alt="" width="72" height="72" />
	{#if released}
		<h2>{t.ctaTitle}</h2>
		<div class="actions center">
			<a class="btn chrome" href={PLAY_URL}>{t.play}</a>
			{#if live.telegram}
				<a class="btn glass-btn" href={live.telegram} target="_blank" rel="noopener">
					<span class="emoji">✈️</span>
					{t.telegram}
				</a>
			{/if}
		</div>
		<p class="free">{t.free}</p>
	{:else}
		<h2>{t.ctaSoon}</h2>
		<div class="actions center">
			<a class="btn chrome" href={NEWS_URL} target="_blank" rel="noopener">
				<span class="emoji">📣</span>
				{t.follow}
			</a>
		</div>
		<p class="free">{t.announceNote}</p>
	{/if}
</section>

<footer>
	<span class="brand small"><img class="logo-small" src="/logo.png" alt="" width="18" height="18" /> Package</span>
	<a href={NEWS_URL} target="_blank" rel="noopener">{t.news}</a>
	<a href={SOURCE_URL} target="_blank" rel="noopener">{t.source}</a>
</footer>

<style>
	.emoji {
		font-family: 'Apple Color Emoji', 'Segoe UI Emoji', 'Noto Color Emoji', sans-serif;
		line-height: 1;
	}
	.glass {
		background: var(--surface);
		box-shadow: var(--surface-shadow);
		backdrop-filter: blur(18px) saturate(1.3);
		-webkit-backdrop-filter: blur(18px) saturate(1.3);
		border-radius: var(--r-lg);
	}
	.dot {
		display: inline-block;
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: var(--c-good);
		box-shadow: 0 0 0 0 rgba(74, 222, 128, 0.6);
		animation: ping 2s infinite;
		flex: none;
	}
	.dot.off {
		background: var(--c-text-3);
		animation: none;
	}
	@keyframes ping {
		0% {
			box-shadow: 0 0 0 0 rgba(74, 222, 128, 0.55);
		}
		80%,
		100% {
			box-shadow: 0 0 0 8px rgba(74, 222, 128, 0);
		}
	}

	/* ---- Top bar ---- */
	.top {
		position: fixed;
		z-index: 10;
		top: 0;
		left: 0;
		right: 0;
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: calc(env(safe-area-inset-top) + 14px) 20px 14px;
		background: linear-gradient(180deg, rgba(0, 0, 0, 0.75), rgba(0, 0, 0, 0));
		pointer-events: none;
	}
	.top > * {
		pointer-events: auto;
	}
	.brand {
		display: flex;
		align-items: center;
		gap: 8px;
		font-weight: 700;
		font-size: var(--t-lg);
		letter-spacing: -0.02em;
	}
	.logo {
		display: block;
		filter: drop-shadow(0 0 14px rgba(255, 196, 107, 0.55));
	}
	nav {
		display: flex;
		align-items: center;
		gap: 14px;
	}
	.link {
		color: var(--c-text-2);
		font-size: var(--t-sm);
		font-weight: 500;
	}
	.link:hover {
		color: var(--c-text);
	}
	.lang {
		display: flex;
		padding: 3px;
		border-radius: var(--r-pill);
		background: rgba(255, 255, 255, 0.06);
		box-shadow: inset 0 0 0 1px var(--c-line);
	}
	.lang button {
		min-height: 0;
		box-shadow: none;
		border: 0;
		background: none;
		color: var(--c-text-2);
		font: 600 var(--t-xs) / 1 var(--font);
		padding: 6px 10px;
		border-radius: var(--r-pill);
		cursor: pointer;
	}
	.lang button.on {
		background: var(--chrome);
		color: var(--c-on-chrome);
	}

	/* ---- Hero over the live map ---- */
	.hero {
		position: relative;
		height: 100vh;
		height: 100svh;
		min-height: 560px;
		overflow: hidden;
	}
	.shade {
		position: absolute;
		inset: 0;
		pointer-events: none;
		background:
			linear-gradient(90deg, rgba(0, 0, 0, 0.82) 0%, rgba(0, 0, 0, 0.45) 32%, rgba(0, 0, 0, 0) 55%),
			linear-gradient(0deg, rgba(0, 0, 0, 0.9) 0%, rgba(0, 0, 0, 0) 35%);
	}
	.caption {
		position: absolute;
		top: calc(env(safe-area-inset-top) + 72px);
		left: 50%;
		transform: translateX(-50%);
		display: flex;
		gap: 6px;
		align-items: center;
		padding: 7px 14px;
		border-radius: var(--r-pill);
		font-size: var(--t-sm);
		font-weight: 600;
		animation: fade 0.6s ease both;
		pointer-events: none;
	}
	@keyframes fade {
		from {
			opacity: 0;
			transform: translate(-50%, -6px);
		}
	}
	.pitch {
		position: absolute;
		left: clamp(20px, 5vw, 72px);
		bottom: clamp(28px, 8vh, 96px);
		width: min(560px, calc(100% - 40px));
		pointer-events: none;
	}
	.pitch > * {
		pointer-events: auto;
	}
	.badge {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		padding: 6px 12px;
		border-radius: var(--r-pill);
		background: rgba(74, 222, 128, 0.1);
		box-shadow: inset 0 0 0 1px rgba(74, 222, 128, 0.3);
		color: var(--c-good);
		font-size: var(--t-xs);
		font-weight: 700;
		letter-spacing: 0.08em;
		text-transform: uppercase;
	}
	.badge.off {
		background: rgba(255, 255, 255, 0.05);
		box-shadow: inset 0 0 0 1px var(--c-line);
		color: var(--c-text-2);
	}
	h1 {
		margin: 14px 0 10px;
		font-size: clamp(34px, 5.4vw, 60px);
		line-height: 1.02;
		letter-spacing: -0.035em;
		font-weight: 800;
		text-wrap: balance;
		background: linear-gradient(180deg, #fff 30%, #c9ccd1);
		-webkit-background-clip: text;
		background-clip: text;
		color: transparent;
	}
	.lead {
		margin: 0 0 20px;
		color: var(--c-text-2);
		font-size: clamp(15px, 1.3vw, 17px);
		line-height: 1.5;
		max-width: 500px;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
	}
	.actions.center {
		justify-content: center;
	}
	.btn {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		height: 48px;
		padding: 0 22px;
		border-radius: var(--r-pill);
		font-weight: 700;
		font-size: var(--t-md);
		transition: transform 0.15s ease;
	}
	.btn:hover {
		transform: translateY(-1px);
	}
	.btn.chrome {
		background: var(--chrome);
		color: var(--c-on-chrome);
		box-shadow: var(--chrome-shadow);
	}
	.glass-btn {
		background: var(--raised);
		box-shadow: var(--raised-shadow);
		color: var(--c-text);
	}
	.free {
		margin: 12px 0 0;
		font-size: var(--t-sm);
		color: var(--c-text-3);
	}

	/* ---- Announcement ---- */
	.badge.soon {
		background: rgba(255, 196, 107, 0.1);
		box-shadow: inset 0 0 0 1px rgba(255, 196, 107, 0.35);
		color: var(--c-amber);
	}
	.countdown {
		display: flex;
		gap: 8px;
		margin: 0 0 20px;
	}
	.unit {
		display: flex;
		flex-direction: column;
		align-items: center;
		min-width: 68px;
		padding: 10px 8px 8px;
		border-radius: var(--r-md);
	}
	.num {
		font-size: 28px;
		font-weight: 800;
		letter-spacing: -0.02em;
		font-variant-numeric: tabular-nums;
	}
	.unit .label {
		font-size: var(--t-xs);
		color: var(--c-text-2);
	}
	.frame {
		overflow: hidden;
		padding: 6px;
	}
	video {
		display: block;
		width: 100%;
		aspect-ratio: 16 / 9;
		border-radius: calc(var(--r-lg) - 6px);
		background: #000;
	}

	/* ---- Live feed ---- */
	.feed.mob {
		display: none;
	}
	.feed.desk {
		position: absolute;
		right: clamp(16px, 3vw, 40px);
		top: calc(env(safe-area-inset-top) + 120px);
		width: 320px;
		max-height: calc(100% - 200px);
		overflow: hidden;
	}
	.feed h2 {
		display: flex;
		align-items: center;
		gap: 8px;
		margin: 0 8px 8px;
		font-size: var(--t-sm);
		font-weight: 700;
	}
	.feed ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.feed li {
		animation: slide 0.5s cubic-bezier(0.2, 0.8, 0.2, 1) both;
	}
	@keyframes slide {
		from {
			opacity: 0;
			transform: translateY(-8px);
		}
	}
	.feed button {
		min-height: 0;
		box-shadow: none;
		display: flex;
		align-items: center;
		gap: 10px;
		width: 100%;
		padding: 8px;
		border: 0;
		border-radius: var(--r-sm);
		background: none;
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: pointer;
	}
	.feed button:disabled {
		opacity: 1;
		cursor: default;
	}
	.feed button:not(:disabled):hover {
		background: var(--c-well);
	}
	.icon {
		display: grid;
		place-items: center;
		width: 36px;
		height: 36px;
		border-radius: var(--r-sm);
		background: var(--tile);
		box-shadow: inset 0 0 0 1px var(--c-line);
		font-size: 18px;
		flex: none;
	}
	.text {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
		flex: 1;
	}
	.title {
		font-size: var(--t-sm);
		font-weight: 600;
	}
	.who {
		display: flex;
		gap: 6px;
		font-size: var(--t-xs);
		color: var(--c-text-2);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: clip;
	}
	.who b {
		color: var(--c-amber-soft);
		font-weight: 600;
	}
	.ago {
		font-size: var(--t-xs);
		color: var(--c-text-3);
		font-variant-numeric: tabular-nums;
	}
	.quiet {
		margin: 4px 8px 8px;
		font-size: var(--t-sm);
		color: var(--c-text-2);
		line-height: 1.45;
	}

	/* ---- Counters ---- */
	.stats {
		display: grid;
		grid-template-columns: repeat(5, 1fr);
		gap: 10px;
		max-width: 1100px;
		margin: 20px auto 0;
		padding: 0 20px;
		position: relative;
		z-index: 2;
	}
	.stat {
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding: 16px;
		border-radius: var(--r-md);
	}
	.value {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: var(--t-xl);
		font-weight: 800;
		letter-spacing: -0.02em;
		font-variant-numeric: tabular-nums;
	}
	.label {
		font-size: var(--t-xs);
		color: var(--c-text-2);
	}

	/* ---- Sections ---- */
	section:not(.hero, .stats) {
		max-width: 1100px;
		margin: 0 auto;
		padding: 88px 20px 0;
	}
	section h2 {
		margin: 0 0 24px;
		font-size: clamp(26px, 3.4vw, 38px);
		letter-spacing: -0.03em;
		font-weight: 800;
		text-wrap: balance;
	}
	.grid {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 12px;
	}
	article {
		padding: 20px;
		border-radius: var(--r-lg);
	}
	.big {
		font-size: 30px;
	}
	h3 {
		margin: 14px 0 6px;
		font-size: var(--t-md);
		font-weight: 700;
		letter-spacing: -0.01em;
	}
	article p,
	.steps p {
		margin: 0;
		color: var(--c-text-2);
		font-size: var(--t-sm);
		line-height: 1.5;
	}
	.steps ol {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 12px;
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.steps li {
		display: flex;
		gap: 14px;
		padding: 18px;
		border-radius: var(--r-lg);
	}
	.founders-lead {
		max-width: 620px;
		margin: -12px 0 24px;
		color: var(--c-text-2);
		font-size: var(--t-sm);
		line-height: 1.5;
	}
	.founders ol {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
		gap: 10px;
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.founders li {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 12px 14px;
		min-width: 0;
	}
	.founders li div {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}
	.founders b {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.founders small {
		color: var(--c-text-2);
		font-size: 12px;
	}
	.founders .rank {
		width: 22px;
		flex: none;
		text-align: right;
		color: var(--c-text-3);
		font-weight: 700;
		font-variant-numeric: tabular-nums;
	}
	.founders .podium .rank {
		color: var(--c-amber, #ffc46b);
	}
	.veterans-title {
		margin: 32px 0 12px;
		font-size: var(--t-sm);
		font-weight: 700;
		color: var(--c-text-2);
	}
	.veterans {
		margin: 0;
		display: flex;
		flex-wrap: wrap;
		gap: 0 10px;
		font-size: 11px;
		line-height: 1.5;
		color: var(--c-text-3);
	}
	.veterans span {
		white-space: nowrap;
	}
	.founders .face {
		font-size: 26px;
		flex: none;
	}
	.steps h3 {
		margin-top: 2px;
	}
	.n {
		display: grid;
		place-items: center;
		width: 32px;
		height: 32px;
		flex: none;
		border-radius: 50%;
		background: var(--chrome);
		color: var(--c-on-chrome);
		font-weight: 800;
	}
	.ideas ol {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
		gap: 10px;
		list-style: none;
		margin: 0 0 16px;
		padding: 0;
	}
	.ideas li {
		display: flex;
		align-items: center;
		gap: 14px;
		padding: 12px 14px;
		min-width: 0;
	}
	.ideas li div {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}
	.ideas li b {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.ideas small {
		color: var(--c-text-2);
		font-size: 12px;
	}
	.ideas .status {
		margin-right: 8px;
		color: var(--c-amber, #ffc46b);
	}
	.votes {
		flex: none;
		display: flex;
		flex-direction: column;
		align-items: center;
		width: 44px;
		font-variant-numeric: tabular-nums;
	}
	.ideas-done {
		color: var(--c-text-2);
		font-size: var(--t-sm);
		margin: 0 0 16px;
	}
	.cta {
		text-align: center;
		padding-bottom: 40px !important;
	}
	.logo-big {
		display: inline-block;
		filter: drop-shadow(0 0 30px rgba(255, 196, 107, 0.5));
		margin-bottom: 8px;
	}
	.logo-small {
		display: inline-block;
		vertical-align: -3px;
	}
	footer {
		display: flex;
		justify-content: center;
		align-items: center;
		gap: 24px;
		padding: 40px 20px calc(env(safe-area-inset-bottom) + 40px);
		color: var(--c-text-3);
		font-size: var(--t-sm);
	}
	footer a:hover {
		color: var(--c-text);
	}
	.small {
		font-size: var(--t-sm);
		color: var(--c-text-2);
	}

	/* ---- Phones and small tablets ---- */
	@media (max-width: 900px) {
		.shade {
			background: linear-gradient(0deg, rgba(0, 0, 0, 0.96) 0%, rgba(0, 0, 0, 0.88) 50%, rgba(0, 0, 0, 0) 78%);
		}
		.feed.desk {
			display: none;
		}
		.feed.mob {
			display: block;
			margin: 16px 20px 0;
		}
		.stats {
			grid-template-columns: repeat(2, 1fr);
			margin-top: 16px;
		}
		.stat:first-child {
			grid-column: 1 / -1;
		}
		.grid,
		.steps ol {
			grid-template-columns: 1fr;
		}
		section:not(.hero, .stats) {
			padding-top: 64px;
		}
		footer {
			flex-wrap: wrap;
			gap: 16px;
		}
	}
	@media (max-width: 480px) {
		.top .link {
			display: none;
		}
	}
</style>
