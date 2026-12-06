<script lang="ts">
	import { untrack } from 'svelte';
	import { cityAt, findCities, TAXI, TAXI_CLASSES, type City, type CityRow, type Quote, type TaxiClass } from '@package/game';
	import { post } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { clock, metres, minutes, num } from '#lib/format.ts';
	import { addressAt } from '#lib/map/places.ts';
	import Sheet from '../Sheet.svelte';

	// Getting around, laid out like a ride-hailing app: where from, where to,
	// a strip of classes with time and price, one big Order button.
	let { to }: { to?: { lat: number; lng: number } } = $props();

	type TaxiQuote = Quote & { options?: (Quote & { class: TaxiClass })[] };

	let tab = $state<'taxi' | 'plane'>(untrack(() => (to || game.travel ? 'taxi' : 'plane')));
	let rows = $state<CityRow[] | null>(null);
	let search = $state('');
	let dest = $state<City | null>(null);
	let quote = $state<TaxiQuote | null>(null);
	let picked = $state<TaxiClass>('economy');
	let busy = $state(false);

	// 270 KB of cities, so only load them for the plane tab.
	$effect(() => {
		if (tab === 'plane' && !rows)
			import('@package/game/cities.json').then((m) => (rows = m.default as unknown as CityRow[]));
	});

	const here = $derived(game.position);
	const current = $derived(rows && here ? cityAt(rows, here) : null);
	const matches = $derived(rows ? findCities(rows, search, { skip: current?.id }) : []);

	// Street names come from the loaded map tiles; try again once they've had a moment to load.
	let tiles = $state(0);
	$effect(() => {
		const t = setInterval(() => tiles < 4 && tiles++, 1000);
		return () => clearInterval(t);
	});
	const named = (at: { lat: number; lng: number } | null | undefined, _tiles: number) => (at ? addressAt(at) : null);
	const fromName = $derived(named(game.travel ? null : here, tiles) ?? 'You are here');
	const toName = $derived(named(to, tiles) ?? 'Pinned spot');

	const trip = $derived(
		tab === 'taxi' ? (to ? { mode: 'taxi', to } : null) : dest ? { mode: 'plane', cityId: dest.id } : null
	);

	$effect(() => {
		const t = trip;
		quote = null;
		if (!t || game.travel) return;
		post<TaxiQuote>('/api/travel/quote', t).then(
			(q) => (quote = q),
			(e) => game.fail(e)
		);
	});

	const options = $derived(tab === 'taxi' ? (quote?.options ?? []) : []);
	const chosen = $derived(tab === 'taxi' ? (options.find((o) => o.class === picked) ?? null) : quote);
	const pickedClass = $derived(TAXI_CLASSES.find((c) => c.id === picked)!);
	const fastest = $derived(options.length ? Math.min(...options.map((o) => o.seconds)) : 0);

	// The map shows when you'd arrive, on the pin.
	$effect(() => {
		game.pinLabel = chosen && !game.travel ? `${minutes(chosen.seconds)}` : null;
		return () => (game.pinLabel = null);
	});

	async function go() {
		if (!trip || !chosen) return;
		busy = true;
		const body = tab === 'taxi' ? { ...trip, class: picked } : trip;
		const r = await game.act(post('/api/travel', body), tab === 'taxi' ? `${pickedClass.emoji} On your way` : '✈️ Boarding');
		busy = false;
		if (r) game.close();
	}

	const left = $derived(game.travel ? (game.travel.arrivesAt - game.now) / 1000 : 0);
	const done = $derived(
		game.travel ? Math.min(1, (game.now - game.travel.departsAt) / Math.max(1, game.travel.arrivesAt - game.travel.departsAt)) : 0
	);
	const money = $derived(game.me?.money ?? 0);
</script>

<Sheet title="" bare>
	{#if game.travel}
		<div class="ride">
			<span class="car">{game.travel.flight ? '✈️' : '🚕'}</span>
			<div class="grow">
				<b>{game.travel.flight ? 'Flying' : 'On your way'}</b>
				<span class="muted">Arrive at {clock(game.travel.arrivesAt)}</span>
			</div>
			<span class="eta">{minutes(left)}</span>
		</div>
		<div class="bar"><i style:width="{done * 100}%"></i></div>
		<p class="muted small">You can build again once you're there.</p>
	{:else}
		<div class="addr">
			<div class="row">
				<span class="ic">🧍</span>
				<span class="name">{tab === 'plane' && current ? `${current.name} airport` : fromName}</span>
			</div>
			<div class="row to">
				<span class="ic">📍</span>
				{#if tab === 'taxi'}
					{#if to}
						<span class="name">{toName}</span>
						{#if chosen}<span class="muted">{minutes(chosen.seconds)}</span>{/if}
					{:else}
						<span class="name muted">Tap the map, up to {metres(TAXI.maxM)}</span>
					{/if}
				{:else}
					<input placeholder="Where to fly?" bind:value={search} />
				{/if}
			</div>
		</div>

		<nav class="modes">
			<button class="link" class:on={tab === 'taxi'} onclick={() => (tab = 'taxi')}>TAXI</button>
			<button class="link" class:on={tab === 'plane'} onclick={() => (tab = 'plane')}>PLANE</button>
		</nav>

		{#if tab === 'taxi'}
			<div class="classes">
				{#each TAXI_CLASSES as c (c.id)}
					{@const o = options.find((x) => x.class === c.id)}
					<button class="cls" class:on={picked === c.id} onclick={() => (picked = c.id)}>
						<span class="pic">{c.emoji}</span>
						<span class="time" class:fast={o && o.seconds === fastest && options.length > 1}>{o ? minutes(o.seconds) : '--'}</span>
						<span class="cname">{c.name}</span>
						<span class="price">{o ? `$${num(o.cost)}` : '--'}</span>
					</button>
				{/each}
			</div>
		{:else if !rows}
			<p class="muted">Loading cities...</p>
		{:else if !current}
			<p class="muted">There's no airport here. Take a taxi to a city first.</p>
		{:else}
			<div class="list">
				{#each matches as c (c.id)}
					<button class="city" class:on={dest?.id === c.id} onclick={() => (dest = c)}>
						<span>{c.name}</span><span class="muted">{c.country}</span>
					</button>
				{/each}
			</div>
			{#if chosen}
				<div class="flight muted">
					<span>{metres(chosen.metres)}</span><span>{minutes(chosen.seconds)}</span><span class="price">${num(chosen.cost)}</span>
				</div>
			{/if}
		{/if}

		<div class="order">
			<span class="wallet" class:short={chosen && money < chosen.cost}>${num(money)}</span>
			<button disabled={busy || !chosen || money < chosen.cost} onclick={go}>
				{#if tab === 'plane'}
					{dest ? `Fly to ${dest.name}` : 'Pick a city'}
				{:else if !to}
					Pick a spot
				{:else}
					Order {pickedClass.name}
				{/if}
			</button>
		</div>
	{/if}
</Sheet>

<style>
	.muted {
		color: var(--c-text-2);
	}
	.small {
		margin: 0;
		font-size: var(--t-sm, 13px);
	}
	/* From and to, like the two address lines of a taxi app. */
	.addr {
		display: flex;
		flex-direction: column;
	}
	.row {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 46px;
	}
	.row + .row {
		border-top: 1px solid var(--c-line);
	}
	.ic {
		width: 22px;
		text-align: center;
		font-size: 18px;
	}
	.name {
		flex: 1;
		min-width: 0;
		font-size: 17px;
		font-weight: 500;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.row input {
		flex: 1;
		min-height: 36px;
	}
	.modes {
		display: flex;
		gap: 20px;
		margin-top: 2px;
	}
	.link {
		all: unset;
		cursor: pointer;
		font-size: 15px;
		font-weight: 800;
		letter-spacing: 0.02em;
		color: var(--c-text-3);
	}
	.link.on {
		color: var(--c-text);
	}
	/* The class strip: picture, time, name, price. */
	.classes {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 6px;
	}
	.cls {
		all: unset;
		cursor: pointer;
		min-width: 0;
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		padding: 8px 10px 10px;
		border-radius: var(--r-md, 14px);
		position: relative;
	}
	.cls.on {
		background: var(--tile);
		box-shadow:
			var(--tile-shadow),
			0 0 0 1px rgba(255, 196, 107, 0.55);
	}
	.pic {
		font-size: 40px;
		line-height: 1.05;
		filter: drop-shadow(0 4px 6px rgba(0, 0, 0, 0.6));
	}
	.time {
		margin-top: -2px;
		padding: 1px 6px;
		border-radius: 6px;
		font-size: 13px;
		font-weight: 600;
		background: rgba(0, 0, 0, 0.7);
		color: var(--c-text-2);
		font-variant-numeric: tabular-nums;
	}
	.on .time {
		color: var(--c-text);
	}
	.time.fast {
		background: var(--c-good);
		color: #04210f;
	}
	.cname {
		margin-top: 4px;
		font-size: 15px;
		color: var(--c-text-2);
	}
	.on .cname {
		color: var(--c-text);
	}
	.price {
		font-size: 17px;
		font-weight: 700;
		color: var(--c-amber);
		font-variant-numeric: tabular-nums;
	}
	.order {
		display: flex;
		align-items: center;
		gap: 10px;
	}
	.order button {
		flex: 1;
		min-height: 54px;
		font-size: 17px;
	}
	.wallet {
		padding: 0 12px;
		min-height: 40px;
		display: grid;
		place-items: center;
		border-radius: 12px;
		background: var(--tile);
		box-shadow: var(--tile-shadow);
		color: var(--c-amber);
		font-weight: 700;
		font-variant-numeric: tabular-nums;
	}
	.wallet.short {
		color: var(--c-bad);
	}
	.list {
		display: flex;
		flex-direction: column;
		gap: 4px;
		max-height: 28dvh;
		overflow-y: auto;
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
	.flight {
		display: flex;
		gap: 16px;
		align-items: baseline;
	}
	/* On the way: one line with the car and the time left, and a progress bar. */
	.ride {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.car {
		font-size: 40px;
	}
	.grow {
		flex: 1;
		display: flex;
		flex-direction: column;
	}
	.grow b {
		font-size: 17px;
	}
	.eta {
		font-size: 22px;
		font-weight: 800;
		font-variant-numeric: tabular-nums;
	}
	.bar {
		height: 6px;
		border-radius: 3px;
		background: var(--c-well);
		overflow: hidden;
	}
	.bar i {
		display: block;
		height: 100%;
		background: linear-gradient(90deg, var(--c-amber-deep), var(--c-amber));
	}
</style>
