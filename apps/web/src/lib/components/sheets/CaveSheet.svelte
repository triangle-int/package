<script lang="ts">
	import { BUILD_RADIUS_M, CAVE, boostedCost, cavePerMinute, distance, type Coords } from '@package/game';
	import { del, get, post } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { emoji, itemLabel, metres, num } from '#lib/format.ts';
	import type { Building, Owner, Stack } from '#lib/types.ts';
	import Sheet from '../Sheet.svelte';
	import ItemRow from '../ItemRow.svelte';
	import Demolish from './Demolish.svelte';

	// A cave appears by itself and digs one tier 1 good. Free ones can be claimed on the spot.
	let { id }: { id: number } = $props();
	let c = $state<(Building & { owner: Owner | null; inventory: Stack[] }) | null>(null);
	let failed = $state(false);
	let mine = $state<Building[]>([]);

	$effect(() => {
		game.version;
		const ctl = new AbortController();
		get<typeof c>(`/api/cave/${id}`, ctl.signal).then(
			(d) => (c = d),
			(e) => {
				if (ctl.signal.aborted) return;
				failed = true;
				game.fail(e);
			}
		);
		get<Building[]>('/api/buildings', ctl.signal).then((b) => (mine = b), () => {});
		return () => ctl.abort();
	});

	/** What the map already knows about it, shown as a skeleton until the cave itself loads. */
	const hint = $derived(game.buildings.find((b) => b.id === id && b.kind === 'cave'));
	const v = $derived(c ?? (hint ? { ...hint, owner: hint.owner ?? null, inventory: [] as Stack[] } : null));
	const yours = $derived(!!v?.owner && v.owner.id === game.me?.id);
	const held = $derived(mine.filter((b) => b.kind === 'cave').length);
	const name = $derived(v?.resource ? itemLabel(v.resource) : '');
	const stock = $derived(v?.inventory.find((i) => i.name === v?.resource)?.count ?? 0);
	const left = $derived(v?.reserve ?? 0);
	const away = $derived(v && game.position ? distance(v, game.position) : Infinity);
	const price = $derived(boostedCost(game.boosters, CAVE.claimCost));
	const minutesLeft = $derived(Math.ceil(left / cavePerMinute(game.boosters)));

	/**
	 * Where "Go there" takes you: beside the cave on the side you come from, not on top of it,
	 * so your character doesn't cover it and you can tap it to claim.
	 */
	const STOP_SHORT_M = 100;
	function beside(cave: Coords, from: Coords | null): Coords {
		const d = from ? distance(cave, from) : 0;
		const k = Math.cos((cave.lat * Math.PI) / 180);
		// Unit direction from the cave towards you, in metres (east if you're already on it).
		const [dx, dy] = d > 1 ? [((from!.lng - cave.lng) * 111_320 * k) / d, ((from!.lat - cave.lat) * 111_320) / d] : [1, 0];
		return { lat: cave.lat + (dy * STOP_SHORT_M) / 111_320, lng: cave.lng + (dx * STOP_SHORT_M) / (111_320 * k) };
	}
</script>

<Sheet title="⛏️ Cave">
	{#if !v && failed}
		<p class="muted">This cave has collapsed.</p>
	{:else if v}
		<!-- While it loads, the map's copy of the cave fills the same layout as a skeleton. -->
		<div class="stats">
			<span class:sk={!c} class:t={!c}>Digs {emoji(v.resource)} <b>{name}</b></span>
			<span class:sk={!c} class:t={!c}><b>{num(left)}</b> left in the ground</span>
		</div>
		{#if yours}
			<div class="card">
				<div class:sk={!c}><ItemRow name={v.resource ?? ''} count={stock} /></div>
				<p class="muted">
					<span class:sk={!c} class:t={!c}>
						{#if left > 0}
							Digs {num(cavePerMinute(game.boosters))} a minute, about {Math.ceil(minutesLeft / 60)} h until it's dug out.
						{:else}
							Dug out. Ship the rest and the cave falls in.
						{/if}
					</span>
				</p>
				<button class="secondary" class:sk={!c} disabled={!c} data-tut="cave-send" onclick={() => game.open({ kind: 'send', fromId: id })}>🚚 Send from here</button>
			</div>
			{#if c}
				<Demolish
					label="Give up"
					onConfirm={() => game.act(del(`/api/buildings/${id}`), 'Cave given up').then((r) => r && game.close())}
				/>
			{:else}
				<button class="danger sk" disabled>Give up</button>
			{/if}
		{:else if v.owner}
			<p class="muted">
				<span class:sk={!c} class:t={!c}>Held by {v.owner.avatar} {v.owner.nickname}. When it's dug out, a new cave opens somewhere in the city.</span>
			</p>
		{:else}
			<p class="muted">
				<span class:sk={!c} class:t={!c}>
					Nobody holds this cave. Claim it and it digs {num(cavePerMinute(game.boosters))} {name} a minute for you until the ground is
					empty. You can hold {CAVE.maxPerPlayer} caves, and you have {held}.
				</span>
			</p>
			{#if away > BUILD_RADIUS_M}
				<p class="muted"><span class:sk={!c} class:t={!c}>You're {metres(away)} away. Go there to claim it.</span></p>
				<button
					class="secondary"
					class:sk={!c}
					disabled={!c}
					data-tut="cave-go"
					onclick={() => game.open({ kind: 'travel', to: beside(v, game.position) })}
				>
					🚕 Go there
				</button>
			{:else}
				<button
					class:sk={!c}
					disabled={!c || held >= CAVE.maxPerPlayer || (game.me?.money ?? 0) < price}
					data-tut="cave-claim"
					onclick={() => game.act(post(`/api/cave/${id}/claim`), 'Cave claimed', 'cash')}
				>
					Claim for ${num(price)}
				</button>
			{/if}
		{/if}
	{:else}
		<div class="stats"><span class="sk t">Digs wheel</span><span class="sk t">20,000 left</span></div>
		<p class="muted"><span class="sk t">Nobody holds this cave. Claim it and it digs for you.</span></p>
		<button class="sk" disabled>Claim for $5,000</button>
	{/if}
</Sheet>
