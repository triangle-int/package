<script lang="ts">
	import { untrack } from 'svelte';
	import { config, distance, itemByName, truckRoute, validRoute, type Discriminator } from '@package/game';
	import { get, post } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { buildingIcon, buildingImage } from '#lib/images.ts';
	import { duration, emoji, itemLabel, metres, num, truckEmoji, truckName } from '#lib/format.ts';
	import type { Building, Stack } from '#lib/types.ts';
	import Sheet from '../Sheet.svelte';
	import Select from '../Select.svelte';

	// One screen for a delivery: from, to, what, how many, which vehicle, how often.
	// Cost and time are previewed with the same rules the server charges.
	let { fromId: initialFrom, toId: initialTo }: { fromId?: number; toId?: number } = $props();

	let targets = $state<{ starts: Building[]; destinations: Building[] } | null>(null);
	let fromId = $state(untrack(() => initialFrom));
	let toId = $state(untrack(() => initialTo));
	let stock = $state<Stack[]>([]);
	let resource = $state<string | null>(null);
	let count = $state(1);
	let type = $state(1);
	let repeat = $state(-1);
	let busy = $state(false);

	$effect(() => {
		get<typeof targets>('/api/trucks/targets').then((t) => (targets = t), (e) => game.fail(e));
	});

	const byId = $derived(new Map([...(targets?.starts ?? []), ...(targets?.destinations ?? [])].map((b) => [b.id, b])));
	const from = $derived(fromId ? byId.get(fromId) : undefined);
	const to = $derived(toId ? byId.get(toId) : undefined);

	const label = (b: Building) =>
		b.kind === 'market'
			? `Market ${b.level}`
			: b.kind === 'storage'
				? `Storage ${b.level + 1}`
				: `Factory ${emoji(b.resource)}`;

	const near = (list: Building[], ref?: Building) =>
		ref ? [...list].sort((a, b) => distance(a, ref) - distance(b, ref)) : list;
	const startList = $derived(near(targets?.starts ?? [], to).filter((b) => !to || (b.id !== to.id && !validRoute(b.kind as Discriminator, to.kind as Discriminator))));
	const destList = $derived(near(targets?.destinations ?? [], from).filter((b) => !from || (b.id !== from.id && !validRoute(from.kind as Discriminator, b.kind as Discriminator))));

	// What's available at the start.
	$effect(() => {
		const f = from;
		stock = [];
		if (!f) return;
		if (f.kind === 'market') {
			stock = (game.me?.inventory.market ?? []).filter((i) => itemByName.get(i.name)?.group === f.level);
			return;
		}
		const path = f.kind === 'factory' ? `/api/factory/${f.id}` : `/api/storage/${f.id}`;
		get<{ inventory: Stack[] }>(path).then((d) => (stock = d.inventory.filter((i) => i.count > 0)), (e) => game.fail(e));
	});

	// Markets only take their own resource group.
	const sendable = $derived(
		stock.filter((i) => {
			const item = itemByName.get(i.name);
			return !to || to.kind !== 'market' || (item?.type === 'resource' && item.group === to.level);
		})
	);
	$effect(() => {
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
	$effect(() => {
		const f = from;
		const t = to;
		roadMetres = undefined;
		if (!f || !t || f.id === t.id || validRoute(f.kind as Discriminator, t.kind as Discriminator)) return;
		post<{ distance: number }>('/api/trucks/quote', { fromId: f.id, toId: t.id, type: 1, count: 1 }).then(
			(q) => {
				if (from === f && to === t) roadMetres = q.distance;
			},
			() => {}
		);
	});
	const quotes = $derived([0, 1, 2].map((t) => truckRoute(metresApart, t, count, game.boosters, roadMetres)));
	const quote = $derived(quotes[type]);

	async function send() {
		if (!from || !to || !resource) return;
		busy = true;
		const body = { fromId: from.id, toId: to.id, type, resource, count, ...(repeat >= 0 ? { interval: repeat } : {}) };
		const r = await game.act(post('/api/trucks', body), `${truckEmoji(type)} On its way, arrives in ${duration(quote.duration)}`);
		busy = false;
		if (r) game.close();
	}
</script>

<Sheet title="Send a delivery">
	{#if !targets}
		<p class="muted">Loading...</p>
	{:else}
		<label>
			<span>From</span>
			<Select
				bind:value={fromId}
				label="From"
				options={startList.map((b) => ({ value: b.id as number | undefined, label: label(b), hint: to ? metres(distance(b, to)) : undefined }))}
			/>
		</label>
		<label>
			<span>To</span>
			<Select
				bind:value={toId}
				label="To"
				options={destList.map((b) => ({ value: b.id as number | undefined, label: label(b), hint: from ? metres(distance(from, b)) : undefined }))}
			/>
		</label>

		{#if from && to}
			<div class="route">
				<img src={buildingImage(buildingIcon({ ...from, mine: true }))} alt="" />
				<span class="dots">{metres(metresApart)}</span>
				<img src={buildingImage(buildingIcon({ ...to, mine: true }))} alt="" />
			</div>

			{#if sendable.length === 0}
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

				<div class="chips">
					{#each [-1, 0, 1, 2] as r (r)}
						<button class="chip" class:on={repeat === r} onclick={() => (repeat = r)}>
							{r < 0 ? 'Once' : `Every ${config.scheduleInterval[r]}h`}
						</button>
					{/each}
				</div>

				<button disabled={busy || !resource || count < 1 || (game.me?.money ?? 0) < quote.cost} onclick={send}>
					Send for ${num(quote.cost)}
				</button>
			{/if}
		{:else}
			<p class="muted">Pick where the goods start and where they go.</p>
		{/if}
	{/if}
</Sheet>

<style>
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
	.route {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.route img {
		width: 44px;
		height: 44px;
	}
	.dots {
		flex: 1;
		text-align: center;
		border-bottom: 1px dashed var(--c-amber);
		font-size: 12px;
		padding-bottom: 2px;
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
