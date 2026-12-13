<script lang="ts">
	import { RAID, UNITS, UNIT_TYPES, crewSeconds, distance, raidTimes, stackCarry, stackSize, type UnitType } from '@package/game';
	import { get, post } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { clock, duration, metres, num } from '#lib/format.ts';
	import type { Army, Units } from '#lib/types.ts';
	import Select from '../Select.svelte';
	import Sheet from '../Sheet.svelte';
	import UnitChips from '../pvp/UnitChips.svelte';

	// Send units: a raid on a rival's storage or business, or a move to another of your buildings.
	let { targetId, fromId, mission }: { targetId: number; fromId?: number; mission: 'attack' | 'move' } = $props();
	let army = $state<Army | null>(null);
	let from = $state<number | null>(null);
	let pick = $state<Units>({});
	let busy = $state(false);

	$effect(() => {
		const ctl = new AbortController();
		get<Army>('/api/army', ctl.signal).then(
			(a) => {
				army = a;
				const posts = a.posts.filter((p) => p.id !== targetId && stackSize(p.units) > 0);
				from = fromId ?? posts.find((p) => target && distance(p, target) <= RAID.rangeM)?.id ?? posts[0]?.id ?? null;
			},
			(e) => !ctl.signal.aborted && game.fail(e)
		);
		return () => ctl.abort();
	});

	const target = $derived(game.buildings.find((b) => b.id === targetId) ?? null);
	const posts = $derived((army?.posts ?? []).filter((p) => p.id !== targetId && stackSize(p.units) > 0));
	const post_ = $derived(posts.find((p) => p.id === from) ?? null);
	const types = $derived(UNIT_TYPES.filter((t) => (post_?.units[t] ?? 0) > 0 && (mission === 'move' || UNITS[t].raids)));
	const size = $derived(stackSize(pick));
	const far = $derived(post_ && target ? distance(post_, target) : 0);
	const tooFar = $derived(mission === 'attack' && far > RAID.rangeM);
	const times = $derived(size > 0 ? raidTimes(game.now, crewSeconds(pick, far)) : null);
	const arrives = $derived(mission === 'move' ? (size > 0 ? game.now + crewSeconds(pick, far) * 1000 : null) : (times?.arrivesAt ?? null));

	$effect(() => {
		from;
		pick = {};
	});
	const have = (t: UnitType) => post_?.units[t] ?? 0;
	const set = (t: UnitType, n: number) => (pick = { ...pick, [t]: Math.max(0, Math.min(have(t), n, RAID.maxCrew - size + (pick[t] ?? 0))) });

	async function send() {
		if (!from || busy) return;
		busy = true;
		const ok = mission === 'attack' ? '⚔️ Crew is gearing up' : '🚶 Units on their way';
		const r = await game.act(post('/api/crews', { fromId: from, targetId, units: pick, mission }), ok, 'click');
		busy = false;
		if (r) {
			game.version++;
			game.close();
		}
	}
</script>

<Sheet title={mission === 'attack' ? '⚔️ Raid' : '💂 Move units'}>
	{#if !army}
		<div class="stats"><span class="sk t">From your workbench</span></div>
		<div class="unit sk"><span class="t">Raider</span></div>
	{:else if mission === 'attack' && army.raidsLeft <= 0}
		<p class="muted">You've used today's raids. More tomorrow.</p>
	{:else if posts.length === 0}
		<p class="muted">You have no units to send. Make them at a Workbench first.</p>
		{#if army.workbenchId}<button class="secondary" onclick={() => game.open({ kind: 'building', id: army!.workbenchId!, type: 'workbench' })}>🛠️ Open workbench</button>{/if}
	{:else}
		<Select
			label="Send from"
			value={from}
			options={posts.map((p) => ({
				value: p.id as number | null,
				label: p.kind === 'workbench' ? 'Workbench' : p.kind === 'storage' ? 'Storage' : 'Business',
				emoji: p.kind === 'workbench' ? '🛠️' : p.kind === 'storage' ? '📦' : '🏪',
				hint: `${stackSize(p.units)} units${target ? `, ${metres(distance(p, target))}` : ''}`
			}))}
			onchange={(v) => (from = v)}
		/>
		{#each types as t (t)}
			{@const u = UNITS[t]}
			<div class="unit">
				<span class="face">{u.emoji}</span>
				<span class="info"><b>{u.title}</b><small>{num(have(t))} here</small></span>
				<span class="step">
					<button class="secondary" disabled={!pick[t]} onclick={() => set(t, (pick[t] ?? 0) - 1)} aria-label="Fewer">-</button>
					<b>{pick[t] ?? 0}</b>
					<button class="secondary" disabled={(pick[t] ?? 0) >= have(t) || size >= RAID.maxCrew} onclick={() => set(t, (pick[t] ?? 0) + 1)} aria-label="More">+</button>
					<button class="secondary" onclick={() => set(t, have(t))}>All</button>
				</span>
			</div>
		{/each}
		<div class="stats">
			<span>Crew <b>{size}</b> / {RAID.maxCrew}</span>
			{#if mission === 'attack'}<span>Carries {num(stackCarry(pick))}</span>{/if}
			{#if arrives}<span>Arrives {clock(arrives)} ({duration((arrives - game.now) / 1000)})</span>{/if}
		</div>
		{#if tooFar}
			<p class="err">Too far: raids reach {metres(RAID.rangeM)} from where the crew leaves.</p>
		{:else if mission === 'attack'}
			<p class="muted small">
				The crew gears up for {duration(RAID.gearUpMs / 1000)} and the owner gets an alarm at once, so they have at least {duration(RAID.warningMs / 1000)} to get ready.
				{army.raidsLeft} raid{army.raidsLeft === 1 ? '' : 's'} left today.
			</p>
		{/if}
		{#if size > 0}<UnitChips units={pick} />{/if}
		<button class:raid={mission === 'attack'} disabled={size === 0 || tooFar || busy} onclick={send}>
			{mission === 'attack' ? '⚔️ Launch raid' : '🚶 Send'}
		</button>
	{/if}
</Sheet>

<style>
	.unit {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 8px 10px;
		border-radius: var(--r-sm);
		background: var(--tile);
	}
	.face {
		font-size: 26px;
	}
	.info {
		flex: 1;
		display: flex;
		flex-direction: column;
	}
	.info small,
	.small {
		font-size: 12px;
		color: var(--c-text-2);
	}
	.step {
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.step button {
		min-width: 34px;
		padding: 6px 8px;
	}
	.raid {
		background: var(--c-red, #e5484d);
	}
</style>
