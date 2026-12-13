<script lang="ts">
	import { stackSize } from '@package/game';
	import { get, post } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { ago, duration, num } from '#lib/format.ts';
	import type { Army, RaidRow } from '#lib/types.ts';
	import Sheet from '../Sheet.svelte';
	import UnitChips from '../pvp/UnitChips.svelte';

	let army = $state<Army | null>(null);
	let failed = $state(false);

	$effect(() => {
		game.version;
		const ctl = new AbortController();
		get<Army>('/api/army', ctl.signal).then(
			(a) => (army = a),
			(e) => {
				if (ctl.signal.aborted) return;
				failed = true;
				game.fail(e);
			}
		);
		return () => ctl.abort();
	});
	const left = (iso: string | null) => (iso ? Math.max(0, (new Date(iso).getTime() - game.now) / 1000) : 0);
	const POST = { workbench: '🛠️ Workbench', storage: '📦 Storage', business: '🏪 Business' } as Record<string, string>;
	const STATUS: Record<RaidRow['status'], string> = {
		coming: 'on the way',
		won: 'won',
		lost: 'lost',
		retreat: 'pulled back',
		held: 'held at the wall',
		recalled: 'called off',
		gone: 'target gone'
	};
	async function recall(id: number) {
		if (await game.act(post(`/api/crews/${id}/recall`, {}), 'Crew called back', 'click')) game.version++;
	}
</script>

<Sheet title="⚔️ Army">
	{#if !army && failed}
		<p class="muted">Couldn't load your army.</p>
	{:else if !army}
		<div class="stats"><span class="sk t">Raids left 6</span></div>
		<div class="row sk"><span class="t">Workbench</span></div>
	{:else}
		{#each army.incoming as r (r.raidId)}
			<button class="alarm" onclick={() => game.open({ kind: 'raid', id: r.raidId })}>🚨 {r.attacker}'s crew of {r.size} arrives in {duration(left(r.arrivesAt))}</button>
		{/each}
		<div class="stats">
			<span>Raids left today <b>{army.raidsLeft}</b></span>
			{#if army.protectedUntil}<span>🛡️ Protected {duration(left(army.protectedUntil))}</span>{/if}
		</div>
		{#if army.crews.some((c) => c.phase === 'idle')}
			<h4>In the open</h4>
			{#each army.crews.filter((c) => c.phase === 'idle') as c (c.id)}
				<button class="row" onclick={() => game.open({ kind: 'units', group: c.id })}>
					<span class="info"><b>🧍 Standing guard</b><UnitChips units={c.units} /></span>
					<small>{c.size}</small>
				</button>
			{/each}
		{/if}
		{#if army.crews.some((c) => c.phase !== 'idle')}
			<h4>On the road</h4>
			{#each army.crews.filter((c) => c.phase !== 'idle') as c (c.id)}
				{@const gearing = c.mission === 'attack' && c.phase === 'outbound' && new Date(c.startedAt ?? 0).getTime() > game.now}
				<div class="row">
					<span class="info">
						<b>{c.phase === 'returning' ? '🏠 Coming home' : c.mission === 'attack' ? (gearing ? '🚨 Gearing up' : '⚔️ Raiding') : '🚶 Moving'}</b>
						<UnitChips units={c.units} />
						<small>{gearing ? `Sets off in ${duration(left(c.startedAt))}` : `Arrives in ${duration(left(c.arrivesAt))}`}</small>
					</span>
					{#if c.phase === 'outbound'}<button class="secondary" onclick={() => recall(c.id)}>Call back</button>{/if}
				</div>
			{/each}
		{/if}
		<h4>Units</h4>
		{#if army.posts.length === 0}
			<p class="muted">No units yet. Build a Workbench and make some.</p>
		{/if}
		{#each army.posts as p (p.id)}
			<button class="row" onclick={() => game.open({ kind: 'building', id: p.id, type: p.kind })}>
				<span class="info"><b>{POST[p.kind] ?? p.kind}</b><UnitChips units={p.units} empty="nobody" /></span>
				<small>{stackSize(p.units)}</small>
			</button>
		{/each}
		{#if !army.workbenchId}
			<p class="muted small">Build a 🛠️ Workbench from the build menu to make raiders and guards.</p>
		{/if}
		{#if army.raids.length}
			<h4>Raids</h4>
			{#each army.raids as r (r.id)}
				{@const them = r.side === 'attacker' ? r.defender : r.attacker}
				<button class="row" onclick={() => game.open({ kind: 'raid', id: r.id })}>
					<span class="info">
						<b>{r.side === 'attacker' ? '⚔️ You raided' : '🛡️ Raided by'} {them?.avatar ?? ''} {them?.nickname ?? 'someone'}</b>
						<small>{STATUS[r.status]}{r.stolen ? `, $${num(r.stolen)} taken` : ''}, {ago(r.launchedAt, game.now)}</small>
					</span>
				</button>
			{/each}
		{/if}
	{/if}
</Sheet>

<style>
	h4 {
		margin: 8px 0 0;
		font-size: 13px;
		color: var(--c-text-2);
	}
	.row {
		display: flex;
		align-items: center;
		gap: 10px;
		width: 100%;
		padding: 8px 10px;
		border-radius: var(--r-sm);
		background: var(--tile);
		color: inherit;
		text-align: left;
		font-weight: normal;
	}
	.info {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	small {
		font-size: 12px;
		color: var(--c-text-2);
	}
	.alarm {
		background: var(--c-red, #e5484d);
	}
</style>
