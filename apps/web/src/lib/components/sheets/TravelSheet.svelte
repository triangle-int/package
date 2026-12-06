<script lang="ts">
	import { untrack } from 'svelte';
	import {
		airportAt,
		findAirports,
		nearestAirports,
		PLANE,
		TAXI,
		WALK,
		walkQuote,
		type Airport,
		type AirportRow,
		type Quote
	} from '@package/game';
	import { post } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { duration, metres, num } from '#lib/format.ts';
	import Icon from '../Icon.svelte';
	import Sheet from '../Sheet.svelte';

	// Getting around: walk or take a taxi to a spot you tapped, or fly from the
	// airport you're at to another airport. `airport` is set when you tapped one on the map.
	let { to, airport, tab: start }: { to?: { lat: number; lng: number }; airport?: string; tab?: 'go' | 'plane' } = $props();

	let tab = $state<'go' | 'plane'>(untrack(() => start ?? (to ? 'go' : 'plane')));
	let rows = $state<AirportRow[] | null>(null);
	let search = $state('');
	let dest = $state<Airport | null>(null);
	let taxi = $state<Quote | null>(null);
	let flight = $state<Quote | null>(null);
	let busy = $state(false);

	// 230 KB of airports, so only load them when needed.
	$effect(() => {
		if ((tab === 'plane' || airport) && !rows)
			import('@package/game/airports.json').then((m) => (rows = m.default as unknown as AirportRow[]));
	});

	const here = $derived(game.position);
	const level = $derived((game.me?.level ?? 0) + 1);
	const canFly = $derived(level >= PLANE.minLevel);
	const target = $derived(airport && rows ? (rows.find((r) => r[0] === airport) ?? null) : null);
	const current = $derived(rows && here ? airportAt(rows, here) : null);
	const nearest = $derived(rows && here && !current ? nearestAirports(rows, here, 3) : []);
	const matches = $derived(rows ? findAirports(rows, search, { skip: current?.id, country: current?.country }) : []);
	const walk = $derived(to && here ? walkQuote(here, to) : null);
	const canWalk = $derived(!!walk && walk.metres <= WALK.maxM);

	// Taxi prices come from the server, so boosters count.
	$effect(() => {
		const t = to;
		taxi = null;
		if (tab !== 'go' || !t || game.travel) return;
		post<Quote>('/api/travel/quote', { mode: 'taxi', to: t }).then(
			(q) => (taxi = q),
			() => {}
		);
	});
	$effect(() => {
		const d = dest;
		flight = null;
		if (tab !== 'plane' || !d || game.travel) return;
		post<Quote>('/api/travel/quote', { mode: 'plane', airport: d.id }).then(
			(q) => (flight = q),
			(e) => game.fail(e)
		);
	});

	async function go(trip: object, toast: string) {
		busy = true;
		const r = await game.act(post('/api/travel', trip), toast);
		busy = false;
		if (r) game.close();
	}

	/** Head for an airport: walk or taxi to it, then call a plane there. */
	function getTo(a: Airport) {
		game.replace({ kind: 'travel', to: { lat: a.lat, lng: a.lng }, airport: a.id, tab: 'go' });
	}

	const boarding = $derived(game.travel?.flight && game.now < game.travel.departsAt);
</script>

<Sheet
	title={game.travel
		? boarding
			? 'Boarding'
			: game.travel.flight
				? 'Flying'
				: game.travel.mode === 'walk'
					? 'Walking'
					: 'On your way'
		: 'Travel'}
>
	{#if game.travel}
		{#if boarding}
			<p>Your plane takes off in <b>{duration((game.travel.departsAt - game.now) / 1000)}</b>.</p>
		{/if}
		<p>
			Arriving in <b>{duration((game.travel.arrivesAt - game.now) / 1000)}</b>.
			{game.travel.flight ? "You can build again once you've landed." : 'You can build around you on the way.'}
		</p>
		{#if game.travel.mode === 'walk'}
			<button class="secondary" disabled={busy} onclick={async () => { busy = true; await game.stopWalk(); busy = false; }}>Stop</button>
		{/if}
	{:else}
		<div class="tabs">
			<button class:on={tab === 'go'} onclick={() => (tab = 'go')}>🚶 Walk or 🚕 taxi</button>
			<button class:on={tab === 'plane'} onclick={() => (tab = 'plane')}>✈️ Plane</button>
		</div>

		{#if tab === 'go'}
			{#if !to}
				<p class="muted">Tap a spot on the map to go there. Walk up to {metres(WALK.maxM)} for free, or take a taxi up to {metres(TAXI.maxM)}.</p>
			{:else}
				{#if target}
					<p><Icon name="airport" size={16} /> <b>{target[1]}</b> <span class="muted">{target[0]}</span></p>
					{#if current?.id === airport}
						<p class="muted">You're here. Call a plane in the Plane tab.</p>
					{/if}
				{/if}
				{#if !(current && current.id === airport)}
					<div class="options">
						<div class="card option">
							<div class="stats">
								<span><Icon name="walk" size={16} /> Walk</span>
								{#if walk && canWalk}
									<span>⏱ {duration(walk.seconds)}</span>
									<span>Free</span>
								{:else}
									<span class="muted">Too far, over {metres(WALK.maxM)}</span>
								{/if}
							</div>
							{#if walk && canWalk}
								<button class="secondary" disabled={busy} onclick={() => go({ mode: 'walk', to }, '🚶 Walking')}>Walk</button>
							{/if}
						</div>
						<div class="card option">
							<div class="stats">
								<span><Icon name="taxi" size={16} /> Taxi</span>
								{#if walk && walk.metres > TAXI.maxM}
									<span class="muted">Too far, over {metres(TAXI.maxM)}</span>
								{:else if taxi}
									<span>⏱ {duration(taxi.seconds)}</span>
									<span>${num(taxi.cost)}</span>
								{/if}
							</div>
							{#if taxi}
								<button
									disabled={busy || (game.me?.money ?? 0) < taxi.cost}
									onclick={() => go({ mode: 'taxi', to }, '🚕 On your way')}>Take a taxi</button
								>
							{/if}
						</div>
					</div>
					{#if walk}<p class="muted">{metres(walk.metres)} away.</p>{/if}
				{/if}
			{/if}
		{:else if !canFly}
			<p>✈️ Flying opens at <b>level {PLANE.minLevel}</b>. You're level {level}.</p>
			<p class="muted">Until then, walk or take a taxi. Build and trade to level up.</p>
		{:else if !rows}
			<p class="muted">Loading airports...</p>
		{:else if !current}
			<p class="muted">Planes leave from airports. Get to one first, then call a plane.</p>
			<div class="list">
				{#each nearest as a (a.id)}
					<button class="row" onclick={() => getTo(a)}>
						<span><Icon name="airport" size={16} /> {a.name}</span><span class="muted">{metres(a.metres)}</span>
					</button>
				{/each}
			</div>
		{:else}
			<p class="muted">You're at <b>{current.name}</b>. Pick the airport to land at.</p>
			<input placeholder="Search city, airport or code" bind:value={search} />
			<div class="list">
				{#each matches as a (a.id)}
					<button class="row" class:on={dest?.id === a.id} onclick={() => (dest = a)}>
						<span>{a.city || a.name} <span class="muted">{a.id}</span></span><span class="muted">{a.country}</span>
					</button>
				{/each}
			</div>
			{#if flight && dest}
				<div class="card">
					<div class="stats">
						<span>{metres(flight.metres)}</span>
						<span>⏱ {duration(flight.seconds)}</span>
						<span>${num(flight.cost)}</span>
					</div>
					<p class="muted small">Boards for {duration(flight.boardingSeconds)}, then lands at {dest.name}.</p>
				</div>
				<button disabled={busy || (game.me?.money ?? 0) < flight.cost} onclick={() => go({ mode: 'plane', airport: dest!.id }, '✈️ Boarding')}>
					Call a plane to {dest.city || dest.id}
				</button>
			{/if}
		{/if}
	{/if}
</Sheet>

<style>
	.list {
		display: flex;
		flex-direction: column;
		gap: 4px;
		max-height: 32dvh;
		overflow-y: auto;
		margin: 8px 0;
	}
	.row {
		flex: none;
		border-radius: var(--r-sm);
		padding: 0 12px;
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 8px;
		background: var(--tile);
		box-shadow: var(--tile-shadow);
		color: inherit;
		font-weight: 500;
		text-align: left;
	}
	.row .muted {
		flex: none;
		white-space: nowrap;
	}
	.row.on {
		outline: 1px solid var(--c-amber);
		background: rgba(255, 196, 107, 0.08);
	}
	.options {
		display: flex;
		flex-direction: column;
		gap: 8px;
		margin: 8px 0;
	}
	.option {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.small {
		font-size: 13px;
		margin: 6px 0 0;
	}
</style>
