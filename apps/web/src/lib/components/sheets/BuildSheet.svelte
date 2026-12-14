<script lang="ts">
	import { boostedCost, businessBuildCost, canBuildSatellite, config, maxUpgraders, maxStorages, UPGRADE_RATIO, ruinCellOf, GAS_STATION_COST, GAS_REACH_M, gasPercent, WORKBENCH, WALLS } from '@package/game';
	import { sfx } from '#lib/sfx.ts';
	import { get, post } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import BuildingIcon from '../BuildingIcon.svelte';
	import { emoji, num } from '#lib/format.ts';
	import type { Building } from '#lib/types.ts';
	import Sheet from '../Sheet.svelte';

	let { at }: { at: { lat: number; lng: number } } = $props();
	let mine = $state<Building[] | null>(null);
	let failed = $state(false);
	let tries = $state(0);
	let busy = $state(false);

	$effect(() => {
		game.version;
		tries;
		failed = false;
		// Closed or reopened before it answered: drop the old request.
		const ctl = new AbortController();
		get<Building[]>('/api/buildings', ctl.signal).then(
			(b) => (mine = b),
			(e) => {
				if (ctl.signal.aborted) return;
				failed = true;
				game.fail(e);
			}
		);
		return () => ctl.abort();
	});

	const count = (kind: string) => mine?.filter((b) => b.kind === kind).length ?? 0;
	const level = $derived(game.me?.level ?? 0);
	const cost = (n: number) => boostedCost(game.boosters, n);

	// `goods`: built from goods in your storages instead of money (walls).
	type Option = { path: string; body?: object; title: string; icon: string; price: number; goods?: { name: string; count: number }; note: string; ok: boolean };
	const stored = (name: string) => (game.me?.inventory.storages ?? []).reduce((n, st) => n + (st.items.find((i) => i.name === name)?.count ?? 0), 0);
	const options = $derived<Option[]>([
		{
			path: 'business',
			title: 'Business',
			icon: 'business',
			price: cost(businessBuildCost(count('business'))),
			note: `Earns money every minute. Upgrade it with resources. Each one costs 5% more than the last (you have ${count('business')}).`,
			ok: true
		},
		{
			path: 'storage',
			title: 'Storage',
			icon: 'storage',
			price: cost(config.storageCost),
			note: `Holds your goods. ${count('storage')} of ${maxStorages(level)} built.`,
			ok: count('storage') < maxStorages(level)
		},
		{
			path: 'upgrader',
			title: 'Upgrader',
			icon: 'upgrader',
			price: cost(config.factoryCost),
			note:
				maxUpgraders(level) === 0
					? `Turns ${UPGRADE_RATIO} goods into 1 of the next tier. Your first one unlocks at level ${config.levelsForNextFactory}.`
					: `Turns ${UPGRADE_RATIO} goods into 1 of the next tier. ${count('upgrader')} of ${maxUpgraders(level)} built.`,
			ok: count('upgrader') < maxUpgraders(level)
		},
		...[1, 2, 3].map((l) => ({
			path: 'satellite',
			body: { level: l },
			title: `Satellite ${'I'.repeat(l)}`,
			icon: 'satellite',
			price: cost(config.satelliteCosts[l - 1]),
			note:
				l === 1
					? `Collects every business within ${config.satelliteRadius[0]} rings. Needs ${config.minBusinessPerSattelite} businesses per satellite.`
					: `Collects through level ${l - 1} satellites around it.`,
			ok: canBuildSatellite(count('business'), count('satellite'))
		})),
		{
			path: 'gas-station',
			title: 'Gas station',
			icon: 'gas_station',
			price: cost(GAS_STATION_COST),
			note: `Build it by a road. Every truck passing within ${GAS_REACH_M} m drives ${gasPercent(1)}% faster. Stations stack.`,
			ok: true
		},
		...(game.me?.pvp
			? [
					{
						path: 'workbench',
						title: 'Workbench',
						icon: 'workbench',
						price: cost(WORKBENCH.cost),
						note: count('workbench') ? 'You have one already.' : 'Makes raiders and guards from goods your trucks bring. One per player.',
						ok: count('workbench') === 0
					},
					{
						path: 'wall',
						title: 'Wall',
						icon: 'wall',
						price: 0,
						goods: WALLS[0].cost,
						note: `Build next to your buildings. Walls on touching cells link up; close a ring and raiders must break through. Costs ${emoji(WALLS[0].cost.name)} ${WALLS[0].cost.count} from your storages.`,
						ok: stored(WALLS[0].cost.name) >= WALLS[0].cost.count
					}
				]
			: [])
	]);

	// Building in a ruin of 2021: the first business here gets its salvage.
	const ruin = $derived.by(() => {
		const cell = ruinCellOf(at);
		return game.ruins.find((r) => r.cell === cell) ?? null;
	});

	const money = $derived(game.me?.money ?? 0);
	const can = (o: Option) => o.ok && money >= o.price;
	let picked = $state<string | null>(null);
	const sel = $derived(options.find((o) => o.title === picked) ?? options.find(can) ?? options[0]);

	async function build(o: Option) {
		busy = true;
		const b = await game.act(
			post<Building & { salvage?: number }>(`/api/buildings/${o.path}`, { ...at, ...o.body }),
			`${o.title} built`,
			o.path === 'satellite' ? 'satellite' : o.goods ? 'click' : 'cash'
		);
		busy = false;
		if (b?.salvage) game.toast(`🏚️ You rebuilt a ruin of 2021: +$${num(b.salvage)} salvage`, 'good');
		if (b) {
			game.close();
			game.loadMap().catch(() => {});
			if (b.kind === 'upgrader' || b.kind === 'workbench') game.open({ kind: 'building', id: b.id, type: b.kind });
		}
	}
</script>

<Sheet title="Build here">
	{#if !mine && failed}
		<p class="muted">Couldn't load. <button class="retry" onclick={() => tries++}>Try again</button></p>
	{:else}
		<div class="strip">
			{#each options as o (o.title)}
				<button
					class="card"
					class:on={o === sel}
					class:off={!!mine && !can(o)}
					data-tut={o === sel ? undefined : `build-${o.title.toLowerCase()}`}
					onclick={() => (picked = o.title)}
					aria-pressed={o === sel}
				>
					<BuildingIcon kind={o.icon} size={48} />
					<b>{o.title}</b>
					<span class="price">{o.goods ? `${emoji(o.goods.name)} ${num(o.goods.count)}` : `$${num(o.price)}`}</span>
				</button>
			{/each}
		</div>
		{#if ruin}
			<p class="ruin">🏚️ Ruins of 2021. The first business built here salvages <b>${num(ruin.salvage)}</b>.</p>
		{/if}
		{#if sel}
			<div class="detail">
				<!-- Counts and limits need your buildings; until they arrive the detail holds its place. -->
				<small><span class:sk={!mine} class:t={!mine}>{sel.note}</span></small>
				<button
					class:sk={!mine}
					disabled={busy || !mine || !can(sel)}
					data-tut={`build-go-${sel.title.toLowerCase()}`}
					onclick={() => build(sel)}
				>
					{#if sel.goods}{sel.ok ? `Build ${emoji(sel.goods.name)} ${num(sel.goods.count)}` : `Need ${emoji(sel.goods.name)} ${num(sel.goods.count)}`}{:else if !sel.ok}Not available{:else if money < sel.price}Need ${num(sel.price)}{:else}Build ${num(sel.price)}{/if}
				</button>
			</div>
		{/if}
		<!-- Inside the circle a tap builds; this still lets you walk or take a taxi to the spot. -->
		<button class="secondary go" onclick={() => game.open({ kind: 'travel', to: at })}>🚶 Go here instead</button>
	{/if}
</Sheet>

<style>
	.retry {
		background: none;
		border: none;
		padding: 0;
		color: var(--c-amber);
		font: inherit;
		cursor: pointer;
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
		width: 92px;
		min-height: 0;
		padding: 8px 6px;
		border-radius: var(--r-md);
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 2px;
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
	.card.off {
		opacity: 0.5;
	}
	.card b {
		font-size: 12px;
		font-weight: 600;
		white-space: nowrap;
	}
	.price {
		font-size: 12px;
		color: var(--c-amber);
		font-variant-numeric: tabular-nums;
	}
	.ruin {
		margin: 0;
		font-size: 12px;
		line-height: 1.35;
		color: var(--c-text-2);
	}
	.ruin b {
		color: var(--c-amber);
		font-weight: 600;
	}
	.detail {
		display: flex;
		align-items: center;
		gap: 10px;
	}
	.detail small {
		flex: 1;
		font-size: 12px;
		color: var(--c-text-2);
		line-height: 1.35;
	}
	.detail button {
		flex: none;
		white-space: nowrap;
		font-variant-numeric: tabular-nums;
	}
</style>
