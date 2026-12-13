<script lang="ts">
	import { untrack } from 'svelte';
	import { sfx } from '#lib/sfx.ts';
	import { cityAt, config, distance, gasPercent, itemByName, scheduleChoices, truckFlies, truckRoute, validRoute, type CityRow, type Discriminator } from '@package/game';
	import { get, post } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { buildingIcon, buildingImage } from '#lib/images.ts';
	import { duration, emoji, every, everyLong, itemLabel, metres, num, truckEmoji, truckName, until } from '#lib/format.ts';
	import { slidingTabs } from '#lib/tabs.ts';
	import type { Building, Stack } from '#lib/types.ts';
	import Sheet from '../Sheet.svelte';
	import { tutorial } from '#lib/tutorial.svelte.ts';

	// One screen for a delivery: from, to, what, how many, which vehicle, how often.
	// Start and end are picked on the map (every option is marked there) or from a strip of
	// cards that say which city each building is in and how far away it is.
	// Cost and time are previewed with the same rules the server charges.
	let { fromId: initialFrom, toId: initialTo, contractId }: { fromId?: number; toId?: number; contractId?: number } = $props();
	/** Racing for a city order: the market is fixed, and the goods and count follow the order. */
	const race = $derived(contractId ? game.contracts.find((c) => c.id === contractId) : undefined);

	let targets = $state<{ starts: Building[]; destinations: Building[] } | null>(null);
	let fromId = $state(untrack(() => initialFrom));
	let toId = $state(untrack(() => initialTo));
	/** Which end the strip and the map are picking right now; null once both are set. */
	let slot = $state<'from' | 'to' | null>(untrack(() => (!initialFrom ? 'from' : !initialTo ? 'to' : null)));
	let stock = $state<Stack[]>([]);
	// False while the start's goods load, so "nothing to send" doesn't flash before they arrive.
	let stockReady = $state(false);
	let resource = $state<string | null>(null);
	let count = $state(1);
	let type = $state(1);
	let repeat = $state(-1);
	let busy = $state(false);
	let height = $state(0);
	let cities = $state<CityRow[] | null>(null);

	$effect(() => {
		get<typeof targets>('/api/trucks/targets').then((t) => (targets = t), (e) => game.fail(e));
		import('@package/game/cities.json').then((m) => (cities = m.default as unknown as CityRow[]));
	});

	const byId = $derived(new Map([...(targets?.starts ?? []), ...(targets?.destinations ?? [])].map((b) => [b.id, b])));
	const from = $derived(fromId ? byId.get(fromId) : undefined);
	const to = $derived(toId ? byId.get(toId) : undefined);

	const name = (b: Building) =>
		b.kind === 'market'
			? (b.name ?? 'Market')
			: b.kind === 'workbench'
				? 'Workbench'
			: b.kind === 'storage'
				? `Storage ${b.level + 1}`
				: b.kind === 'cave'
					? `${itemLabel(b.resource ?? '').replace(/^./, (c) => c.toUpperCase())} cave`
					: b.resource
						? `${itemLabel(b.resource).replace(/^./, (c) => c.toUpperCase())} upgrader`
						: 'Idle upgrader';
	const icon = (b: Building) => ((b.kind === 'cave' || b.kind === 'upgrader') && b.resource ? emoji(b.resource) : '');

	// Where each building is: its city, worked out once the city list has loaded.
	const cityOf = $derived.by(() => {
		const rows = cities;
		const out = new Map<number, string>();
		if (rows) for (const b of byId.values()) out.set(b.id, cityAt(rows, b)?.name ?? '');
		return out;
	});
	/** Distance shown on a card: from the other end of the route if it's set, else from you. */
	const away = (b: Building, other?: Building) => {
		const ref = other ?? game.position;
		if (!ref) return '';
		const m = distance(b, ref);
		return other ? `${metres(m)} apart` : m < 300 ? 'near you' : `${metres(m)} from you`;
	};
	const where = (b: Building, other?: Building) => [cityOf.get(b.id), away(b, other)].filter(Boolean).join(', ');

	const near = (list: Building[], ref?: { lat: number; lng: number } | null) =>
		ref ? [...list].sort((a, b) => distance(a, ref) - distance(b, ref)) : list;
	const startList = $derived(near(targets?.starts ?? [], to ?? game.position).filter((b) => !to || (b.id !== to.id && !validRoute(b.kind as Discriminator, to.kind as Discriminator))));
	const destList = $derived(near(targets?.destinations ?? [], from ?? game.position).filter((b) => !from || (b.id !== from.id && !validRoute(from.kind as Discriminator, b.kind as Discriminator))));
	const options = $derived(slot === 'from' ? startList : slot === 'to' ? destList : []);

	function pick(id: number) {
		if (slot === 'from') {
			fromId = id;
			const f = byId.get(id)!;
			// A new start can make the chosen end impossible; then pick the end again.
			if (to && (to.id === id || validRoute(f.kind as Discriminator, to.kind as Discriminator))) toId = undefined;
			slot = toId ? null : 'to';
		} else if (slot === 'to') {
			toId = id;
			slot = fromId ? null : 'from';
		}
	}

	// Mark every option on the map and keep the useful part in view above the sheet.
	$effect(() => {
		const opts = options;
		const f = from;
		const t = to;
		const points = [
			...opts.filter((b) => b.id !== f?.id && b.id !== t?.id).map((b) => ({ id: b.id, lat: b.lat, lng: b.lng, name: name(b), role: 'option' as const })),
			...(f ? [{ id: f.id, lat: f.lat, lng: f.lng, name: name(f), role: 'from' as const }] : []),
			...(t ? [{ id: t.id, lat: t.lat, lng: t.lng, name: name(t), role: 'to' as const }] : [])
		];
		const chosen = [f, t].filter((b) => b) as Building[];
		// Picking: the nearest few options and the end already chosen. Done: just the route.
		// Options far from the nearest one (another city) stay off screen until picked.
		const close = opts.slice(0, 5).filter((b) => distance(b, opts[0]) < 60_000);
		const focus = (opts.length ? [...close, ...chosen] : chosen).map((b) => ({ lat: b.lat, lng: b.lng }));
		game.sendPick = { points, focus, pick: (id) => (slot ? pick(id) : undefined) };
	});
	$effect(() => {
		game.mapInset = height;
	});
	$effect(() => () => {
		game.sendPick = null;
		game.mapInset = 0;
	});

	// What's available at the start.
	$effect(() => {
		const f = from;
		stock = [];
		stockReady = false;
		if (!f) return;
		if (f.kind === 'market') {
			stock = (game.me?.inventory.market ?? []).filter((i) => i.marketId === f.id && i.count > 0).map((i) => ({ name: i.name, count: i.count }));
			stockReady = true;
			return;
		}
		const path = f.kind === 'cave' || f.kind === 'upgrader' ? `/api/${f.kind}/${f.id}` : `/api/storage/${f.id}`;
		get<{ inventory: Stack[] }>(path).then(
			(d) => {
				if (from !== f) return;
				stock = d.inventory.filter((i) => i.count > 0);
				stockReady = true;
			},
			(e) => game.fail(e)
		);
	});

	// Markets take any resource.
	const sendable = $derived(
		stock.filter((i) => {
			const item = itemByName.get(i.name);
			return !to || (to.kind !== 'market' && to.kind !== 'upgrader') || item?.type === 'resource';
		})
	);
	$effect(() => {
		if (race && sendable.some((i) => i.name === race.resource)) {
			if (resource !== race.resource) {
				resource = race.resource;
				count = race.count;
			}
			return;
		}
		if (!sendable.some((i) => i.name === resource)) resource = sendable[0]?.name ?? null;
	});
	const available = $derived(sendable.find((i) => i.name === resource)?.count ?? 0);
	$effect(() => {
		if (count > available) count = Math.max(1, available);
	});

	const metresApart = $derived(from && to ? distance(from, to) : 0);
	// Trucks drive the roads, so the trip takes longer than the straight line;
	// the server knows the road length. Price stays on the straight distance.
	let roadMetres = $state<number | undefined>(undefined);
	// Gas stations along that road: each makes the trip 5% faster.
	let stations = $state(0);
	$effect(() => {
		const f = from;
		const t = to;
		roadMetres = undefined;
		stations = 0;
		if (!f || !t || f.id === t.id || validRoute(f.kind as Discriminator, t.kind as Discriminator)) return;
		post<{ distance: number; stations: number }>('/api/trucks/quote', { fromId: f.id, toId: t.id, type: 1, count: 1 }).then(
			(q) => {
				if (from !== f || to !== t) return;
				roadMetres = q.distance;
				stations = q.stations ?? 0;
			},
			() => {}
		);
	});
	// A plane flies straight over the city: no road, no gas stations.
	const quotes = $derived([0, 1, 2].map((t) => (truckFlies(t) ? truckRoute(metresApart, t, count, game.boosters) : truckRoute(metresApart, t, count, game.boosters, roadMetres, stations))));
	const quote = $derived(quotes[type]);

	/** Trucks a repeating delivery sends in a day, and what that costs and moves. */
	const repeatMinutes = $derived(repeat >= 0 ? config.scheduleEvery[repeat] : 0);
	const runsPerDay = $derived(repeatMinutes ? Math.round(1440 / repeatMinutes) : 0);

	/** This delivery is the race: right market, right goods. */
	const racing = $derived(!!race && to?.id === race.marketId && resource === race.resource);
	const raceProblem = $derived.by(() => {
		if (!racing || !race) return null;
		if (count < race.count) return `The order needs ${num(race.count)}. Send at least that many.`;
		if (Date.now() + quote.duration * 1000 > new Date(race.endsAt).getTime()) return 'This truck would get there after the order closes. Try a faster one or a closer start.';
		return null;
	});

	async function send() {
		if (!from || !to || !resource) return;
		busy = true;
		const body = {
			fromId: from.id,
			toId: to.id,
			type,
			resource,
			count,
			...(repeat >= 0 && !racing ? { interval: repeat } : {}),
			...(racing ? { contractId: race!.id } : {})
		};
		const ok = racing ? `🏁 Racing! Arrives in ${duration(quote.duration)}` : `${truckEmoji(type)} On its way, arrives in ${duration(quote.duration)}`;
		const r = await game.act(post('/api/trucks', body), ok, 'connection');
		busy = false;
		if (r) {
			tutorial.mark('sent');
			game.close();
		}
	}
</script>

<!-- Building art; caves, gas stations and workbenches have none, so they show their emoji at the same size. -->
{#snippet art(b: Building)}
	{#if b.kind === 'cave' || b.kind === 'gas_station' || b.kind === 'workbench'}
		<span class="art" aria-hidden="true">{b.kind === 'cave' ? '⛏️' : b.kind === 'workbench' ? '🛠️' : '⛽'}</span>
	{:else}
		<img src={buildingImage(buildingIcon({ ...b, mine: true }))} alt="" />
	{/if}
{/snippet}

{#snippet end(role: 'from' | 'to', b: Building | undefined, other: Building | undefined)}
	<button class="end" class:on={slot === role} onclick={() => (slot = slot === role && fromId && toId ? null : role)} aria-pressed={slot === role}>
		{#if b}
			{@render art(b)}
		{:else}
			<span class="empty"></span>
		{/if}
		<span class="txt">
			<small>{role === 'from' ? 'From' : 'To'}</small>
			{#if b}
				<b>{name(b)} {icon(b)}</b>
				<small class="where">{slot ? where(b, other) : where(b)}</small>
			{:else}
				<b class="muted">{slot === role ? 'Pick one' : 'Choose'}</b>
			{/if}
		</span>
	</button>
{/snippet}

{#snippet loadingRoute()}
	<div class="chips">
		{#each { length: 3 } as _, i (i)}<button class="chip sk" disabled>📦 <small>100</small></button>{/each}
	</div>
	<label><span><span class="sk t">Goods: 100 of 100</span></span><input class="sk" type="range" disabled /></label>
	<div class="vehicles">
		{#each { length: 3 } as _, i (i)}
			<button class="vehicle sk" disabled><span class="v">🚚</span><b>Truck</b><small>5m</small><small>$10</small><small>1x 10</small></button>
		{/each}
	</div>
	{#if !racing}
		<div class="repeat">
			<span class="sk t">🔁 Repeat</span>
			<div class="tabs every sk">
				{#each { length: scheduleChoices.length + 1 } as _, i (i)}<button disabled>1h</button>{/each}
			</div>
			<small class="muted"><span class="sk t">Sends one delivery. Pick a time to send it again and again.</span></small>
		</div>
	{/if}
	<button class="sk" disabled>Send for $10</button>
{/snippet}

<Sheet title={race ? 'Race for the order' : 'Send a delivery'} bind:height>
	{#if race}
		<p class="race">
			🏁 Deliver <b>{num(race.count)} {emoji(race.resource)} {itemLabel(race.resource)}</b> to {race.market ?? 'the market'} first to win
			<b>${num(race.reward)}</b>. Closes in {until(race.endsAt)}.
		</p>
		{#if targets && !byId.has(race.marketId)}
			<p class="warn">This market is out of your trucks' reach. Build a storage within 30 km of it, keep the goods there, and race from it.</p>
		{/if}
	{/if}
	{#if !targets}
		<div class="ends">
			{#each [fromId, toId] as set, i (i)}
				{#if i}<span class="link"></span>{/if}
				<button class="end sk" disabled>
					<span class="empty"></span>
					<span class="txt"><small>To</small><b>Storage 1</b>{#if set}<small class="where">Moscow</small>{/if}</span>
				</button>
			{/each}
		</div>
		{#if slot}
			<div class="strip">
				{#each { length: 3 } as _, i (i)}
					<button class="card sk" disabled><span style:width="40px" style:height="40px"></span><b>Storage 1</b><small>Moscow</small><small>1 km</small></button>
				{/each}
			</div>
			<small class="muted hint">Or tap a ringed building on the map.</small>
		{:else}
			<small class="muted hint"><span class="sk t">Route 1.2 km. Tap either end to change it.</span></small>
			{@render loadingRoute()}
		{/if}
	{:else}
		<div class="ends">
			{@render end('from', from, to)}
			<span class="link" class:on={from && to}></span>
			{@render end('to', to, from)}
		</div>

		{#if slot}
			{#if options.length === 0}
				<p class="muted">
					{slot === 'from'
						? 'Nothing can be sent from here yet. Claim a cave on the map or build a storage first.'
						: 'Nowhere to send this. Build a storage, or pick a market on the map.'}
				</p>
			{:else}
				<div class="strip">
					{#each options as b (b.id)}
						{@const other = slot === 'from' ? to : from}
						<button
							class="card"
							class:on={b.id === (slot === 'from' ? fromId : toId)}
							data-tut={slot === 'to' && b.kind === 'storage' ? 'send-pick' : undefined}
							onclick={() => pick(b.id)}
						>
							{@render art(b)}
							<b>{name(b)} {icon(b)}</b>
							<small>{cityOf.get(b.id) || ' '}</small>
							<small class="dist">{away(b, other)}</small>
						</button>
					{/each}
				</div>
				<small class="muted hint">Or tap a ringed building on the map.</small>
			{/if}
		{:else if from && to}
			<small class="muted hint">Route {metres(metresApart)}. Tap either end to change it.</small>
			{#if !stockReady}
				{@render loadingRoute()}
			{:else if sendable.length === 0}
				<p class="muted">Nothing here that this destination takes.</p>
			{:else}
				<div class="chips">
					{#each sendable as i (i.name)}
						<button class="chip" class:on={i.name === resource} onclick={() => (resource = i.name)}>
							{emoji(i.name)} <small>{num(i.count)}</small>
						</button>
					{/each}
				</div>
				<label>
					<span>{resource ? itemLabel(resource) : ''}: <b>{num(count)}</b> of {num(available)}</span>
					<input type="range" min="1" max={Math.max(1, available)} bind:value={count} />
				</label>

				<div class="vehicles">
					{#each quotes as q, t (t)}
						<button class="vehicle" class:on={t === type} onclick={() => (type = t)}>
							<span class="v">{truckEmoji(t)}</span>
							<b>{truckName(t)}</b>
							<small>⏱ {duration(q.duration)}</small>
							<small>${num(q.cost)}</small>
							<small>{q.trucks}x {config.truckCapacity[t]}</small>
						</button>
					{/each}
				</div>

				{#if stations > 0 && !truckFlies(type)}
					<p class="gas">⛽ {stations} gas {stations === 1 ? 'station' : 'stations'} on the way: <b>+{gasPercent(stations)}%</b> speed</p>
				{/if}

				{#if !racing}
				<div class="repeat">
					<span class="head">🔁 Repeat</span>
					<div class="tabs every" use:slidingTabs role="radiogroup" aria-label="How often to send">
						{#each [-1, ...scheduleChoices] as r (r)}
							<button class:on={repeat === r} role="radio" aria-checked={repeat === r} onclick={() => (repeat = r)}>
								{r < 0 ? 'Once' : every(config.scheduleEvery[r])}
							</button>
						{/each}
					</div>
					<small class="muted">
						{#if repeat < 0}
							Sends one delivery. Pick a time to send it again and again.
						{:else}
							A truck leaves every {everyLong(repeatMinutes)}: {num(runsPerDay)} a day, {num(runsPerDay * count)} {emoji(resource ?? '')} for
							<b>${num(runsPerDay * quote.cost)}</b> a day. A run without enough goods or money is skipped.
						{/if}
					</small>
				</div>
				{/if}
				{#if raceProblem}<p class="warn">{raceProblem}</p>{/if}
				{#if race && !racing && resource}<p class="muted">This isn't what the order wants, so it goes as a normal delivery.</p>{/if}

				<button
					disabled={busy || !resource || count < 1 || !!raceProblem || (game.me?.money ?? 0) < quote.cost}
					data-tut="send-go"
					onclick={send}
				>
					{racing ? '🏁 Race' : 'Send'} for ${num(quote.cost)}
				</button>
			{/if}
		{/if}
	{/if}
</Sheet>

<style>
	.repeat {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.repeat .head {
		font-size: 13px;
		opacity: 0.8;
	}
	.repeat small {
		font-size: 12px;
		line-height: 1.35;
	}
	.repeat small b {
		color: var(--c-amber);
		font-weight: 600;
	}
	.every button {
		min-width: 0;
		padding: 0;
		font-size: 13px;
		font-variant-numeric: tabular-nums;
	}
	.gas {
		margin: 0;
		font-size: 12px;
		color: var(--c-text-2);
	}
	.gas b {
		color: var(--c-amber);
		font-weight: 600;
	}
	.race {
		margin: 0;
		padding: var(--s-2) var(--s-3);
		border-radius: var(--r-sm);
		background: var(--c-well);
		font-size: var(--t-sm);
	}
	.warn {
		margin: 0;
		color: var(--c-amber);
		font-size: var(--t-sm);
	}
	label {
		display: flex;
		flex-direction: column;
		gap: 4px;
		font-size: 13px;
	}
	label > span {
		opacity: 0.8;
		text-transform: capitalize;
	}
	.ends {
		display: grid;
		grid-template-columns: 1fr auto 1fr;
		align-items: center;
		gap: 4px;
	}
	.end {
		min-width: 0;
		min-height: 0;
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 8px;
		border-radius: var(--r-md);
		background: var(--tile);
		box-shadow: var(--tile-shadow);
		color: var(--c-text);
		font-weight: 400;
		text-align: left;
	}
	.end.on {
		box-shadow:
			inset 0 0 0 1.5px var(--c-amber),
			var(--tile-shadow);
	}
	.end img,
	.end .art,
	.empty {
		flex: none;
		width: 36px;
		height: 36px;
	}
	.empty {
		border-radius: 50%;
		border: 1.5px dashed rgba(255, 255, 255, 0.25);
	}
	.txt {
		min-width: 0;
		display: flex;
		flex-direction: column;
		line-height: 1.25;
	}
	.txt b {
		font-size: 13px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.txt small {
		font-size: 11px;
		color: var(--c-text-2);
		opacity: 1;
	}
	.where {
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.link {
		width: 14px;
		border-top: 1.5px dashed rgba(255, 255, 255, 0.2);
	}
	.link.on {
		border-color: var(--c-amber);
	}
	.strip {
		display: flex;
		gap: 8px;
		overflow-x: auto;
		margin: 0 calc(-1 * var(--s-5));
		padding: 2px var(--s-5) 4px;
		/* Snap stops keep the same inset as the padding, so the first card isn't pulled to the edge. */
		scroll-padding-inline: var(--s-5);
		scroll-snap-type: x proximity;
		scrollbar-width: none;
	}
	.strip::-webkit-scrollbar {
		display: none;
	}
	.card {
		flex: none;
		width: 112px;
		min-height: 0;
		padding: 8px 6px;
		border-radius: var(--r-md);
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 1px;
		background: var(--tile);
		box-shadow: var(--tile-shadow);
		color: var(--c-text);
		font-weight: 400;
		scroll-snap-align: start;
	}
	.card.on {
		box-shadow:
			inset 0 0 0 1.5px var(--c-amber),
			var(--tile-shadow);
	}
	.card img,
	.card .art {
		width: 40px;
		height: 40px;
	}
	.art {
		display: grid;
		place-items: center;
		font-size: 28px;
		line-height: 1;
	}
	.card b {
		font-size: 12px;
		max-width: 100%;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.card small {
		max-width: 100%;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		color: var(--c-text-2);
		opacity: 1;
	}
	.hint {
		margin-top: -8px;
		font-size: 11px;
	}
	.card .dist {
		color: var(--c-amber);
	}
	.vehicles {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 6px;
	}
	.vehicle {
		border-radius: var(--r-md);
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 2px;
		background: var(--tile);
		box-shadow: var(--tile-shadow);
		color: var(--c-text);
		font-weight: 400;
		border: 2px solid transparent;
		padding: 8px 4px;
		text-transform: capitalize;
	}
	.vehicle.on {
		border-color: var(--c-amber);
		background: rgba(255, 196, 107, 0.08);
	}
	.v {
		font-size: 24px;
	}
	small {
		font-size: 11px;
		opacity: 0.85;
	}
</style>
