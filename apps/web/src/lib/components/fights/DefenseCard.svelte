<script lang="ts">
	import type { Card } from '@package/game';
	import { get, post } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { until } from '#lib/format.ts';
	import type { Fighter } from '#lib/types.ts';
	import FighterTile from './FighterTile.svelte';
	import FighterOf from './FighterOf.svelte';

	// The fights side of a business: its guard line and incoming squads.
	// Owners set the guards; rivals see the line and can send a squad.
	let { id, mine }: { id: number; mine: boolean } = $props();
	type Defense = {
		slots: number;
		line: Card[];
		guards: number[];
		neglected: boolean;
		safeUntil: string | null;
		shielded: boolean;
		incoming: { id: number; arrivesAt: string; mine: boolean }[];
	};
	let d = $state<Defense | null>(null);
	let roster = $state<Fighter[]>([]);
	let editing = $state<number[] | null>(null);
	let now = $state(Date.now());

	$effect(() => {
		game.version;
		get<Defense>(`/api/business/${id}/defense`).then((r) => (d = r), (e) => game.fail(e));
		if (mine) get<{ fighters: Fighter[] }>('/api/fights').then((r) => (roster = r.fighters), () => {});
	});
	$effect(() => {
		const t = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(t);
	});

	const free = $derived(roster.filter((f) => f.buildingId == null && f.squadId == null && !editing?.includes(f.id)));
	const nameOf = (fid: number) => roster.find((f) => f.id === fid)?.name ?? '';
	const resting = $derived(!!d?.safeUntil && new Date(d.safeUntil).getTime() > now);

	async function save() {
		if (!editing) return;
		const r = await game.act(post<Defense>(`/api/business/${id}/guards`, { fighters: editing }), 'Defenders set');
		if (r) {
			d = r;
			editing = null;
		}
	}
</script>

{#if d}
	<div class="card">
		<div class="row">
			<b>{mine ? 'Defenders' : 'Defense'}</b>
		</div>
		{#if editing}
			<div class="line">
				{#each editing as fid, i (fid)}
					<button class="plain" onclick={() => (editing = editing!.filter((x) => x !== fid))} aria-label="Take off defender"><FighterOf name={nameOf(fid)} /></button>
				{/each}
				{#each { length: d.slots - editing.length } as _, i (i)}<span class="slot"></span>{/each}
			</div>
			<small class="muted">Tap a defender to take them off, or someone below to add them. Front first.</small>
			<div class="line">
				{#each free as f (f.id)}
					<button class="plain" disabled={editing.length >= d.slots} onclick={() => (editing = [...editing!, f.id])}><FighterOf name={f.name} size="sm" /></button>
				{/each}
				{#if free.length === 0}<small class="muted">Nobody free. Hire some at your office.</small>{/if}
			</div>
			<div class="row">
				<button class="secondary" onclick={() => (editing = null)}>Cancel</button>
				<button onclick={save}>Save defenders</button>
			</div>
		{:else}
			<div class="line">
				{#each d.line as c (c.id)}
					<FighterTile emoji={c.emoji} name={c.name} attack={c.attack} health={c.hp} effects={c.effects} />
				{/each}
				{#if d.line.length === 0}<small class="muted">Nobody defends it.</small>{/if}
			</div>
			{#if d.neglected}
				<small class="err">Not collected for 2 days: the temps walked out.</small>
			{:else if d.guards.length < d.slots}
				<small class="muted">{d.slots - d.guards.length} of {d.slots} slots held by 🧑‍💼 temps.</small>
			{/if}
			{#each d.incoming as s (s.id)}
				<small class="err">🚨 {s.mine ? 'Your takeover team' : 'A takeover team'} arrives in {until(s.arrivesAt, now)}</small>
			{/each}
			{#if mine}
				<button class="secondary" onclick={() => (editing = [...d!.guards])}>🛡️ Set defenders</button>
				<small class="muted">If a takeover team beats your defenders, it takes the business.</small>
			{:else if d.shielded}
				<small class="muted">🐣 This player is new and protected for now.</small>
			{:else if resting}
				<small class="muted">Just hit. Can be attacked again in {until(d.safeUntil!, now)}.</small>
			{:else}
				<button onclick={() => game.open({ kind: 'squad', targetId: id })}>🕴️ Launch a takeover</button>
				<small class="muted">Beat their defenders and the business is yours.</small>
			{/if}
		{/if}
	</div>
{:else}
	<!-- Loading: the same card, so the sheet doesn't grow when it arrives. -->
	<div class="card">
		<div class="row"><b>{mine ? 'Defenders' : 'Defense'}</b></div>
		<div class="line">
			{#each { length: 3 } as _, i (i)}<span class="sk ftr"></span>{/each}
		</div>
		<small class="muted"><span class="sk t">2 of 3 slots held by temps.</span></small>
		<button class="sk" class:secondary={mine} disabled>{mine ? 'Set defenders' : 'Launch a takeover'}</button>
		<small class="muted"><span class="sk t">Beat their defenders and the business is yours.</span></small>
	</div>
{/if}

<style>
	.line {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		min-height: 54px;
		align-items: center;
	}
	.slot {
		width: 56px;
		height: 68px;
		border-radius: 12px;
		border: 2px dashed rgba(255, 255, 255, 0.2);
	}
	/* A FighterTile (md) while loading. */
	.ftr {
		flex: none;
		width: 80px;
		height: 119px;
		margin: 0 7px 12px;
		border-radius: 6px;
	}
	.plain {
		background: none;
		padding: 0;
		box-shadow: none;
		min-width: 0;
	}
</style>
