<script lang="ts">
	import { untrack } from 'svelte';
	import { city, cityAt, TAXI, type City, type CityRow, type Quote } from '@package/game';
	import { post } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { duration, metres, num } from '#lib/format.ts';
	import Sheet from '../Sheet.svelte';

	// Getting around: a taxi to a spot you tapped, or a plane to another city.
	let { to }: { to?: { lat: number; lng: number } } = $props();

	let tab = $state<'taxi' | 'plane'>(untrack(() => (to ? 'taxi' : 'plane')));
	let rows = $state<CityRow[] | null>(null);
	let search = $state('');
	let dest = $state<City | null>(null);
	let quote = $state<Quote | null>(null);
	let busy = $state(false);

	// 270 KB of cities, so only load them for the plane tab.
	$effect(() => {
		if (tab === 'plane' && !rows)
			import('@package/game/cities.json').then((m) => (rows = m.default as unknown as CityRow[]));
	});

	const here = $derived(game.position);
	const current = $derived(rows && here ? cityAt(rows, here) : null);
	const matches = $derived.by(() => {
		if (!rows) return [];
		const q = search.trim().toLowerCase();
		const out: City[] = [];
		for (let id = 0; id < rows.length && out.length < 30; id++) {
			if (id === current?.id) continue;
			if (!q || rows[id][0].toLowerCase().startsWith(q)) out.push(city(rows, id)!);
		}
		return out;
	});

	const trip = $derived(
		tab === 'taxi' ? (to ? { mode: 'taxi', to } : null) : dest ? { mode: 'plane', cityId: dest.id } : null
	);

	$effect(() => {
		const t = trip;
		quote = null;
		if (!t || game.travel) return;
		post<Quote>('/api/travel/quote', t).then(
			(q) => (quote = q),
			(e) => game.fail(e)
		);
	});

	async function go() {
		if (!trip) return;
		busy = true;
		const r = await game.act(post('/api/travel', trip), tab === 'taxi' ? '🚕 On your way' : '✈️ Boarding');
		busy = false;
		if (r) game.close();
	}

	const left = $derived(game.travel ? (game.travel.arrivesAt - game.now) / 1000 : 0);
</script>

<Sheet title={game.travel ? (game.travel.flight ? 'Flying' : 'On your way') : 'Travel'}>
	{#if game.travel}
		<p>Arriving in <b>{duration(left)}</b>. You can build again once you're there.</p>
	{:else}
		<div class="tabs">
			<button class:on={tab === 'taxi'} onclick={() => (tab = 'taxi')}>🚕 Taxi</button>
			<button class:on={tab === 'plane'} onclick={() => (tab = 'plane')}>✈️ Plane</button>
		</div>

		{#if tab === 'taxi'}
			{#if to}
				<p class="muted">A taxi to the spot you tapped, up to {metres(TAXI.maxM)} away.</p>
			{:else}
				<p class="muted">Tap a spot on the map to take a taxi there, up to {metres(TAXI.maxM)} away.</p>
			{/if}
		{:else if !rows}
			<p class="muted">Loading cities…</p>
		{:else if !current}
			<p class="muted">There's no airport here. Take a taxi to a city first.</p>
		{:else}
			<p class="muted">Flights leave from {current.name}. Pick where to land.</p>
			<input placeholder="Search cities" bind:value={search} />
			<div class="list">
				{#each matches as c (c.id)}
					<button class="city" class:on={dest?.id === c.id} onclick={() => (dest = c)}>
						<span>{c.name}</span><span class="muted">{c.country}</span>
					</button>
				{/each}
			</div>
		{/if}

		{#if quote}
			<div class="card">
				<div class="stats">
					<span>{metres(quote.metres)}</span>
					<span>⏱ {duration(quote.seconds)}</span>
					<span>${num(quote.cost)}</span>
				</div>
			</div>
			<button disabled={busy || (game.me?.money ?? 0) < quote.cost} onclick={go}>
				{tab === 'taxi' ? 'Go' : `Fly to ${dest?.name}`}
			</button>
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
	.city {
		flex: none;
		border-radius: var(--r-sm);
		padding: 0 12px;
		display: flex;
		justify-content: space-between;
		align-items: center;
		background: var(--tile);
		box-shadow: var(--tile-shadow);
		color: inherit;
		font-weight: 500;
		text-align: left;
	}
	.city.on {
		outline: 1px solid var(--c-amber);
		background: rgba(255, 196, 107, 0.08);
	}
</style>
