<script lang="ts">
	import { untrack } from 'svelte';
	import {
		airportAt,
		findAirports,
		nearestAirports,
		PLANE,
		TAXI,
		TAXI_CLASSES,
		WALK,
		walkQuote,
		type Airport,
		type AirportRow,
		type Quote,
		type TaxiClass
	} from '@package/game';
	import { post } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { clock, metres, minutes, num } from '#lib/format.ts';
	import { addressAt } from '#lib/map/places.ts';
	import Icon from '../Icon.svelte';
	import Sheet from '../Sheet.svelte';

	// Getting around, laid out like a ride-hailing app: where from, where to, a
	// strip of ways to go (walk, or a taxi class) with time and price, and one
	// big Order button. Planes fly from the airport you're at to another one.
	// `airport` is set when you tapped one on the map.
	let { to, airport, tab: start }: { to?: { lat: number; lng: number }; airport?: string; tab?: 'go' | 'plane' } = $props();

	type Option = 'walk' | TaxiClass;
	type TaxiQuote = Quote & { route?: string | null; options?: (Quote & { class: TaxiClass })[] };

	let tab = $state<'go' | 'plane'>(untrack(() => start ?? (to || game.travel ? 'go' : 'plane')));
	let rows = $state<AirportRow[] | null>(null);
	let search = $state('');
	let dest = $state<Airport | null>(null);
	let taxi = $state<TaxiQuote | null>(null);
	let flight = $state<Quote | null>(null);
	let picked = $state<Option>('economy');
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
	// Planes only fly to airports inside the play area.
	const open = $derived(rows && game.areas.length ? rows.filter((r) => game.playable({ lat: r[4], lng: r[5] })) : rows);
	const nearest = $derived(open && here && !current ? nearestAirports(open, here, 3) : []);
	const matches = $derived(open ? findAirports(open, search, { skip: current?.id, country: current?.country }) : []);
	const walk = $derived(to && here ? walkQuote(here, to) : null);
	const canWalk = $derived(!!walk && walk.metres <= WALK.maxM);
	const outside = $derived(!!to && !game.playable(to));
	const tooFar = $derived(outside || (!!walk && walk.metres > TAXI.maxM));

	// Street names come from the loaded map tiles; try again once they've had a moment to load.
	let tiles = $state(0);
	$effect(() => {
		const t = setInterval(() => tiles < 4 && tiles++, 1000);
		return () => clearInterval(t);
	});
	const named = (at: { lat: number; lng: number } | null | undefined, _tiles: number) => (at ? addressAt(at) : null);
	const fromName = $derived(named(game.travel ? null : here, tiles) ?? 'You are here');
	const toName = $derived((target ? `${target[1]} ${target[0]}` : null) ?? named(to, tiles) ?? 'Pinned spot');

	// Taxi prices come from the server, so boosters count; one quote lists every class.
	$effect(() => {
		const t = to;
		taxi = null;
		if (tab !== 'go' || !t || game.travel) return;
		const ctl = new AbortController();
		post<TaxiQuote>('/api/travel/quote', { mode: 'taxi', to: t }, ctl.signal).then(
			(q) => (taxi = q),
			() => {}
		);
		return () => ctl.abort();
	});
	$effect(() => {
		const d = dest;
		flight = null;
		if (tab !== 'plane' || !d || game.travel) return;
		const ctl = new AbortController();
		post<Quote>('/api/travel/quote', { mode: 'plane', airport: d.id }, ctl.signal).then(
			(q) => (flight = q),
			(e) => game.fail(e)
		);
		return () => ctl.abort();
	});

	// Close by, walking is the default pick, like the cheapest class in a taxi app.
	let defaulted = false;
	$effect(() => {
		if (!defaulted && walk) {
			defaulted = true;
			if (canWalk) picked = 'walk';
		}
	});

	const options = $derived(taxi?.options ?? []);
	const quoteFor = (o: Option) => (o === 'walk' ? (canWalk ? walk : null) : (options.find((x) => x.class === o) ?? null));
	const chosen = $derived(tab === 'go' ? quoteFor(picked) : flight);
	const fastest = $derived(
		Math.min(...[...options.map((o) => o.seconds), ...(canWalk && walk ? [walk.seconds] : [])].filter((s) => s > 0), Infinity)
	);
	const money = $derived(game.me?.money ?? 0);
	const pickedName = $derived(picked === 'walk' ? 'Walk' : TAXI_CLASSES.find((c) => c.id === picked)!.name);
	const atTarget = $derived(!!current && current.id === airport);

	// The map shows the ride time on the pin and the taxi's road before you order.
	$effect(() => {
		const ordered = !!game.me?.taxi;
		game.pinLabel = tab === 'go' && chosen && !game.travel && !ordered ? minutes(chosen.seconds) : null;
		game.previewRoute = tab === 'go' && picked !== 'walk' && !ordered ? (taxi?.route ?? null) : null;
		return () => {
			game.pinLabel = null;
			game.previewRoute = null;
		};
	});

	async function go(trip: object, toast: string) {
		busy = true;
		const r = await game.act(post('/api/travel', trip), toast);
		busy = false;
		if (r) game.close();
	}
	function order() {
		if (tab === 'plane') {
			if (dest) go({ mode: 'plane', airport: dest.id }, '✈️ Boarding');
		} else if (to && picked === 'walk') go({ mode: 'walk', to }, '🚶 Walking');
		else if (to) orderTaxi(to);
	}

	// Ordering keeps the sheet open: it turns into the pickup card while the taxi drives to you.
	async function orderTaxi(t: { lat: number; lng: number }) {
		busy = true;
		await game.act(post('/api/travel', { mode: 'taxi', to: t, class: picked }), `${pickedClass.emoji} Taxi ordered`);
		busy = false;
	}
	const pickedClass = $derived(picked === 'walk' ? TAXI_CLASSES[0] : TAXI_CLASSES.find((c) => c.id === picked)!);
	const taxiClassOf = (id: string) => TAXI_CLASSES.find((c) => c.id === id) ?? TAXI_CLASSES[0];

	/** Head for an airport: walk or taxi to it, then call a plane there. */
	function getTo(a: Airport) {
		game.replace({ kind: 'travel', to: { lat: a.lat, lng: a.lng }, airport: a.id, tab: 'go' });
	}

	const boarding = $derived(game.travel?.flight && game.now < game.travel.departsAt);
	const done = $derived(
		game.travel ? Math.min(1, Math.max(0, (game.now - game.travel.departsAt) / Math.max(1, game.travel.arrivesAt - game.travel.departsAt))) : 0
	);
	const rideIcon = $derived(game.travel ? (game.travel.flight ? '✈️' : game.travel.mode === 'walk' ? '🚶' : '🚕') : '');
	const rideTitle = $derived(
		game.travel ? (boarding ? 'Boarding' : game.travel.flight ? 'Flying' : game.travel.mode === 'walk' ? 'Walking' : 'On your way') : ''
	);
</script>

<Sheet title="Travel" bare>
	{#if game.taxi && !game.travel}
		{@const t = game.taxi}
		{@const c = taxiClassOf(t.class)}
		<div class="ride">
			<span class="car">{c.emoji}</span>
			<div class="grow">
				<b>{t.here ? 'Your taxi is here' : `${c.name} is on the way`}</b>
				<span class="muted">
					{t.here ? `Waits until ${clock(t.waitUntil)}` : `Arrives at ${clock(t.arrivesAt)}`}
				</span>
			</div>
			<span class="eta">{t.here ? minutes((t.waitUntil - game.now) / 1000) : minutes((t.arrivesAt - game.now) / 1000)}</span>
		</div>
		{#if !t.here}
			<div class="bar">
				<i style:width="{Math.min(1, Math.max(0, (game.now - t.departsAt) / Math.max(1, t.arrivesAt - t.departsAt))) * 100}%"></i>
			</div>
		{/if}
		<div class="order">
			<button class="secondary cancel" disabled={busy} onclick={async () => { busy = true; await game.cancelTaxi(); busy = false; }}>
				Cancel
			</button>
			<button disabled={busy || !t.here} data-tut="travel-board" onclick={async () => { busy = true; const r = await game.boardTaxi(); busy = false; if (r) game.close(); }}>
				{t.here ? 'Get in' : 'Waiting for the taxi'}
			</button>
		</div>
		<p class="muted small">You paid ${num(t.cost)}. Cancel before you get in to get it back.</p>
	{:else if game.travel}
		<div class="ride">
			<span class="car">{rideIcon}</span>
			<div class="grow">
				<b>{rideTitle}</b>
				<span class="muted">
					{boarding ? `Takes off at ${clock(game.travel.departsAt)}` : `Arrive at ${clock(game.travel.arrivesAt)}`}
				</span>
			</div>
			<span class="eta">{minutes(((boarding ? game.travel.departsAt : game.travel.arrivesAt) - game.now) / 1000)}</span>
		</div>
		<div class="bar"><i style:width="{done * 100}%"></i></div>
		<p class="muted small">{game.travel.flight ? "You can build again once you've landed." : 'You can build around you on the way.'}</p>
		{#if game.travel.mode === 'walk'}
			<button class="secondary" disabled={busy} onclick={async () => { busy = true; await game.stopWalk(); busy = false; }}>Stop</button>
		{/if}
	{:else}
		<div class="addr">
			<div class="line">
				<span class="ic">🧍</span>
				<span class="name">{tab === 'plane' && current ? current.name : fromName}</span>
			</div>
			<div class="line">
				<span class="ic">{target || tab === 'plane' ? '🛫' : '📍'}</span>
				{#if tab === 'go'}
					{#if to}
						<span class="name">{toName}</span>
						{#if chosen}<span class="muted">{minutes(chosen.seconds)}</span>{/if}
					{:else}
						<span class="name muted">Tap the map to go there</span>
					{/if}
				{:else if canFly && current}
					<input placeholder="Where to fly? City, airport or code" bind:value={search} />
				{:else}
					<span class="name muted">Planes leave from airports</span>
				{/if}
			</div>
		</div>

		<nav class="modes">
			<button class="link" class:on={tab === 'go'} onclick={() => (tab = 'go')}>WALK OR TAXI</button>
			<button class="link" class:on={tab === 'plane'} onclick={() => (tab = 'plane')}>PLANE</button>
		</nav>

		{#if tab === 'go'}
			{#if atTarget}
				<p class="muted">You're at this airport. Call a plane in the Plane tab.</p>
			{:else if outside}
				<p class="muted">This spot is outside the game area. For now the game is open in {game.areas.map((a) => a.name).join(', ')}.</p>
			{:else if tooFar}
				<p class="muted">Too far for a taxi, over {metres(TAXI.maxM)}. Fly from an airport instead.</p>
			{:else}
				<div class="classes">
					<button class="cls" class:on={picked === 'walk'} class:off={!!to && !canWalk} onclick={() => (picked = 'walk')}>
						<span class="pic">🚶</span>
						{#if to && !canWalk}
							<span class="time">Too far</span>
						{:else}
							<span class="time" class:fast={walk && walk.seconds === fastest}>{walk ? minutes(walk.seconds) : '--'}</span>
						{/if}
						<span class="cname">Walk</span>
						<span class="price">Free</span>
					</button>
					{#each TAXI_CLASSES as c (c.id)}
						{@const o = options.find((x) => x.class === c.id)}
						<button class="cls" class:on={picked === c.id} onclick={() => (picked = c.id)}>
							<span class="pic">{c.emoji}</span>
							<span class="time" class:fast={o && o.seconds === fastest}>{o ? minutes(o.seconds) : '--'}</span>
							<span class="cname">{c.name}</span>
							<span class="price">{o ? `$${num(o.cost)}` : '--'}</span>
						</button>
					{/each}
				</div>
			{/if}
		{:else if !canFly}
			<p>✈️ Flying opens at <b>level {PLANE.minLevel}</b>. You're level {level}.</p>
			<p class="muted">Until then, walk or take a taxi. Build and trade to level up.</p>
		{:else if !rows}
			<div class="list">
				{#each { length: 4 } as _, i (i)}<button class="row sk" disabled><span>Airport</span><span class="muted">10 km</span></button>{/each}
			</div>
		{:else if !current}
			<p class="muted">Get to an airport first, then call a plane.</p>
			<div class="list">
				{#each nearest as a (a.id)}
					<button class="row" onclick={() => getTo(a)}>
						<span><Icon name="airport" size={16} /> {a.name}</span><span class="muted">{metres(a.metres)}</span>
					</button>
				{/each}
			</div>
		{:else}
			<div class="list">
				{#each matches as a (a.id)}
					<button class="row" class:on={dest?.id === a.id} onclick={() => (dest = a)}>
						<span>{a.city || a.name} <span class="muted">{a.id}</span></span><span class="muted">{a.country}</span>
					</button>
				{/each}
			</div>
			{#if flight && dest}
				<p class="muted small">
					{metres(flight.metres)}, {minutes(flight.seconds)} with {minutes(flight.boardingSeconds)} boarding, lands at {dest.name}.
				</p>
			{/if}
		{/if}

		{#if !(tab === 'plane' && (!canFly || !current)) && !(tab === 'go' && (atTarget || tooFar))}
			<div class="order">
				<span class="wallet" class:short={chosen && money < chosen.cost}>${num(money)}</span>
				<button disabled={busy || !chosen || money < chosen.cost} data-tut="travel-go" onclick={order}>
					{#if tab === 'plane'}
						{dest ? `Fly to ${dest.city || dest.id}${flight ? ` for $${num(flight.cost)}` : ''}` : 'Pick an airport'}
					{:else if !to}
						Pick a spot
					{:else if picked === 'walk'}
						Walk there
					{:else}
						Order {pickedName}
					{/if}
				</button>
			</div>
		{/if}
	{/if}
</Sheet>

<style>
	.muted {
		color: var(--c-text-2);
	}
	.small {
		margin: 0;
		font-size: 13px;
	}
	/* From and to, like the two address lines of a taxi app. */
	.addr {
		display: flex;
		flex-direction: column;
	}
	.line {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 46px;
	}
	.line + .line {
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
	.line input {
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
	/* The strip of ways to go: picture, time, name, price. */
	.classes {
		display: grid;
		grid-template-columns: repeat(4, 1fr);
		gap: 4px;
	}
	.cls {
		all: unset;
		cursor: pointer;
		min-width: 0;
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		padding: 8px 8px 10px;
		border-radius: var(--r-md, 14px);
	}
	.cls.on {
		background: var(--tile);
		box-shadow:
			var(--tile-shadow),
			0 0 0 1px rgba(255, 196, 107, 0.55);
	}
	.cls.off {
		opacity: 0.45;
	}
	.pic {
		font-size: 36px;
		line-height: 1.05;
		filter: drop-shadow(0 4px 6px rgba(0, 0, 0, 0.6));
	}
	.time {
		margin-top: -2px;
		padding: 1px 6px;
		border-radius: 6px;
		font-size: 12px;
		font-weight: 600;
		white-space: nowrap;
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
		font-size: 14px;
		color: var(--c-text-2);
		white-space: nowrap;
	}
	.on .cname {
		color: var(--c-text);
	}
	.price {
		font-size: 16px;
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
	.order .cancel {
		flex: none;
		width: auto;
		padding: 0 16px;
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
	/* On the way: one line with what you're in and the time left, and a progress bar. */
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
