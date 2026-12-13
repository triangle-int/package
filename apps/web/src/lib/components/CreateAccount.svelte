<script lang="ts">
	import { config, findCities, NICKNAME_RE, type City, type CityRow } from '@package/game';
	import { post } from '#lib/api.ts';
	import { supabase } from '#lib/auth.ts';
	import { game } from '#lib/game.svelte.ts';
	import { avatarImage } from '#lib/images.ts';
	import { viewport } from '#lib/viewport.svelte.ts';

	// Two steps: who you are, then the city you start in. The server drops you
	// at a random spot in that city.
	let step = $state<'you' | 'city'>('you');
	let nickname = $state('');
	let avatar = $state(config.avatars[Math.floor(Math.random() * config.avatars.length)]);
	let busy = $state(false);
	const valid = $derived(NICKNAME_RE.test(nickname.trim()));

	let rows = $state<CityRow[] | null>(null);
	let search = $state('');
	let picked = $state<City | null>(null);
	import('@package/game/cities.json').then((m) => (rows = m.default as unknown as CityRow[]));

	// A guess at the player's country, so their own cities come first: the region
	// of a browser language ("ru-RU"), or the usual country for the language ("ru").
	const LANG_COUNTRY: Record<string, string> = { ru: 'RU', uk: 'UA', be: 'BY', kk: 'KZ', ky: 'KG', uz: 'UZ', tg: 'TJ', hy: 'AM', ka: 'GE', az: 'AZ', en: 'US' };
	function guessCountry() {
		for (const l of navigator.languages ?? [navigator.language]) {
			const [lang, region] = l.split('-');
			if (region && /^[A-Z]{2}$/i.test(region)) return region.toUpperCase();
			if (LANG_COUNTRY[lang]) return LANG_COUNTRY[lang];
		}
		return undefined;
	}
	const country = guessCountry();
	// Only cities inside the play area (all of them when the whole world is open).
	const matches = $derived(
		rows
			? findCities(rows, search, { country, limit: game.areas.length ? rows.length : 30 })
					.filter((c) => game.playable(c))
					.slice(0, 30)
			: []
	);

	// The play area can arrive after a city was picked.
	$effect(() => {
		if (picked && !game.playable(picked)) picked = null;
	});

	// Start with the biggest city in your country picked, so one tap is enough.
	$effect(() => {
		if (!picked && matches.length && !search) picked = matches[0];
	});
	$effect(() => {
		if (step === 'city' && picked) game.lookAt = { lat: picked.lat, lng: picked.lng, zoom: 10.5 };
	});

	viewport.start();

	// The map shows through the window at the top; centre it there.
	let panelHeight = $state(0);
	$effect(() => {
		game.mapInset = viewport.keyboard ? 0 : panelHeight;
		return () => {
			game.mapInset = 0;
			game.lookAt = null;
		};
	});

	async function create() {
		if (!picked) return;
		busy = true;
		try {
			await post('/api/account', { nickname: nickname.trim(), avatar, cityId: picked.id });
			await game.loadMe();
		} catch (e) {
			game.fail(e);
		}
		busy = false;
	}
</script>

<div class="screen" class:kb={viewport.keyboard} style:top="{viewport.top}px" style:height="{viewport.height}px">
	<div class="window" aria-hidden="true">
		{#if step === 'city' && picked}
			<span class="hint glass">You'll start somewhere in <b>{picked.name}</b></span>
		{/if}
	</div>

	<section class="panel glass" bind:clientHeight={panelHeight}>
		{#if step === 'you'}
			<header>
				<span class="avatar-big"><img src={avatarImage(avatar)} alt="" /></span>
				<div>
					<h1>Create your player</h1>
					<p class="muted">Pick a name and a face.</p>
				</div>
			</header>

			<input placeholder="Nickname" maxlength="15" bind:value={nickname} autocomplete="nickname" aria-label="Nickname" />

			<div class="avatars">
				{#each config.avatars as a (a)}
					<button class="avatar" class:on={a === avatar} aria-pressed={a === avatar} onclick={() => (avatar = a)} aria-label={a}>
						<img src={avatarImage(a)} alt="" loading="lazy" />
					</button>
				{/each}
			</div>

			<div class="actions">
				<button disabled={!valid} onclick={() => (step = 'city')}>Next</button>
				<button class="link" onclick={() => supabase.auth.signOut()}>Sign out</button>
			</div>
		{:else}
			<header>
				<button class="back" onclick={() => (step = 'you')}>Back</button>
				<div>
					<h1>Pick your city</h1>
					<p class="muted">
						{game.areas.length
							? `For now the game is open in ${game.areas.map((a) => a.name).join(', ')}. More cities soon.`
							: 'You can fly to other cities later.'}
					</p>
				</div>
			</header>

			<input placeholder="Search cities" bind:value={search} aria-label="Search cities" />

			<div class="cities">
				{#if !rows}
					{#each { length: 5 } as _, i (i)}<button class="city sk" disabled><span>City</span><span class="muted">Country</span></button>{/each}
				{:else if !matches.length}
					<p class="muted">No city starts with "{search.trim()}".</p>
				{/if}
				{#each matches as c (c.id)}
					<button class="city" class:on={picked?.id === c.id} aria-pressed={picked?.id === c.id} onclick={() => (picked = c)}>
						<span>{c.name}</span><span class="muted">{c.country}</span>
					</button>
				{/each}
			</div>

			<div class="actions">
				<button disabled={!picked || busy} onclick={create}>
					{picked ? `Start in ${picked.name}` : 'Pick a city'}
				</button>
			</div>
		{/if}
	</section>
</div>

<style>
	.screen {
		position: fixed;
		left: 0;
		right: 0;
		display: flex;
		flex-direction: column;
		z-index: 10;
		pointer-events: none;
	}
	.window {
		flex: 1;
		min-height: 0;
		position: relative;
		display: flex;
		justify-content: center;
		padding-top: calc(var(--safe-top) + 10px);
		box-sizing: border-box;
	}
	.kb .window {
		display: none;
	}
	.hint {
		align-self: flex-start;
		padding: 7px 12px;
		border-radius: var(--r-pill);
		font-size: var(--t-sm);
		color: var(--c-text-2);
	}
	.panel {
		pointer-events: auto;
		flex: none;
		align-self: center;
		width: min(100%, 520px);
		max-height: 68%;
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		gap: var(--s-4);
		padding: var(--s-5) var(--s-5) calc(var(--safe-bottom) + var(--s-3));
		border-radius: var(--r-lg) var(--r-lg) 0 0;
		border-bottom: 0;
		box-sizing: border-box;
	}
	.kb .panel {
		flex: 1;
		max-height: none;
		border-radius: 0;
		padding-top: calc(var(--safe-top) + var(--s-4));
	}
	header {
		display: flex;
		align-items: center;
		gap: var(--s-4);
	}
	h1 {
		margin: 0 0 2px;
		font-size: var(--t-xl);
		font-weight: 950;
		color: var(--c-text);
	}
	.avatar-big {
		width: 52px;
		height: 52px;
		flex: none;
		border-radius: var(--r-md);
		background: var(--avatar);
		box-shadow:
			inset 0 1px 0 rgba(255, 255, 255, 0.25),
			inset 0 -2px 0 rgba(0, 0, 0, 0.5),
			0 0 24px rgba(255, 196, 107, 0.2);
		display: grid;
		place-items: center;
	}
	.avatar-big img {
		width: 40px;
		height: 40px;
	}
	input {
		flex: none;
	}
	.avatars {
		flex: 1;
		min-height: 64px;
		overflow-y: auto;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(50px, 1fr));
		grid-auto-rows: 50px;
		gap: var(--s-2);
		align-content: start;
	}
	.avatar {
		min-height: 0;
		height: 50px;
		padding: 0;
		display: grid;
		place-items: center;
		border-radius: var(--r-sm);
		background: var(--tile);
		box-shadow: var(--tile-shadow);
		border: 1px solid transparent;
	}
	.avatar.on {
		border-color: var(--c-amber);
		background: rgba(255, 196, 107, 0.1);
	}
	.avatar img {
		width: 36px;
		height: 36px;
		display: block;
	}
	.back {
		flex: none;
		height: 40px;
		min-height: 0;
		padding: 0 var(--s-3);
		border-radius: var(--r-md);
		font-size: 15px;
		font-weight: 600;
		line-height: 1;
		background: var(--tile);
		box-shadow: var(--tile-shadow);
		color: inherit;
	}
	.cities {
		flex: 1;
		min-height: 96px;
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.city {
		flex: none;
		min-height: 40px;
		border-radius: var(--r-sm);
		padding: 0 12px;
		display: flex;
		justify-content: space-between;
		align-items: center;
		background: var(--tile);
		box-shadow: var(--tile-shadow);
		border: 1px solid transparent;
		color: inherit;
		font-weight: 500;
		text-align: left;
	}
	.city.on {
		border-color: var(--c-amber);
		background: rgba(255, 196, 107, 0.1);
	}
	.actions {
		flex: none;
		display: flex;
		flex-direction: column;
		gap: var(--s-1);
	}
	@media (max-height: 500px) {
		.window { display: none; }
		.panel {
			margin-top: auto;
			max-height: 100%;
			gap: var(--s-3);
			padding-block: calc(var(--safe-top) + 10px) calc(var(--safe-bottom) + 10px);
		}
	}
</style>
