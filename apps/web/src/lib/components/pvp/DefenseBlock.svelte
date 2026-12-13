<script lang="ts">
	import { get } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { duration, num } from '#lib/format.ts';
	import type { Defense } from '#lib/types.ts';
	import UnitChips from './UnitChips.svelte';

	// PvP part of a storage or business sheet: your defense, or a rival's and the Raid button.
	let { id }: { id: number } = $props();
	let d = $state<Defense | null>(null);

	$effect(() => {
		game.version;
		if (!game.me?.pvp) return;
		const ctl = new AbortController();
		get<Defense>(`/api/defense/${id}`, ctl.signal).then(
			(x) => (d = x),
			() => {}
		);
		return () => ctl.abort();
	});
	const left = (iso: string | null) => (iso ? Math.max(0, (new Date(iso).getTime() - game.now) / 1000) : 0);
	const incoming = $derived(d?.incoming.filter((c) => !c.mine) ?? []);
</script>

{#if game.me?.pvp && d}
	<div class="defense">
		{#if d.mine}
			{#each incoming as c (c.id)}
				<p class="alarm">🚨 Raid arrives in {duration(left(c.arrivesAt))}</p>
			{/each}
			<div class="line">
				<span>{d.enclosed ? `🧱 Inside a ring of ${d.ring.length} walls` : '🧱 No ring of walls'}</span>
				{#if d.weakest}<small>weakest {num(d.weakest.hp)} HP</small>{/if}
			</div>
			<div class="line">
				<span>Defending: <UnitChips units={d.garrison} empty="nobody" /></span>
			</div>
			{#if d.shieldUntil && left(d.shieldUntil) > 0}<p class="muted small">🛡️ Shielded for {duration(left(d.shieldUntil))} after a raid.</p>{/if}
			{#if d.protectedUntil}<p class="muted small">🛡️ New player protection: {duration(left(d.protectedUntil))} left, unless you raid first.</p>{/if}
			<button class="secondary" onclick={() => game.open({ kind: 'crew', targetId: id, mission: 'move' })}>💂 Station units here</button>
		{:else}
			<div class="line">
				<span>{d.enclosed ? `🧱 Walled in (${d.ring.length} walls)` : '🧱 No walls around it'}</span>
				<span>{d.defenders ? `${d.defenders} defending` : 'No defenders seen'}</span>
			</div>
			{#if !d.pvp}
				<p class="muted small">This player doesn't take part in raids.</p>
			{:else if d.protectedUntil}
				<p class="muted small">🛡️ New player: can't be raided for {duration(left(d.protectedUntil))}.</p>
			{:else if d.shieldUntil && left(d.shieldUntil) > 0}
				<p class="muted small">🛡️ Raided recently: shielded for {duration(left(d.shieldUntil))}.</p>
			{:else if d.incoming.some((c) => c.mine)}
				<p class="muted small">Your crew is on its way.</p>
			{:else}
				<button class="raid" onclick={() => game.open({ kind: 'crew', targetId: id, mission: 'attack' })}>⚔️ Raid</button>
			{/if}
		{/if}
	</div>
{/if}

<style>
	.defense {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding: var(--s-3);
		border-radius: var(--r-sm);
		background: var(--tile);
		box-shadow: var(--tile-shadow);
		font-size: 14px;
	}
	.line {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
	}
	.line small,
	.small {
		font-size: 12px;
		color: var(--c-text-2);
	}
	.alarm {
		margin: 0;
		color: var(--c-red, #ff6b6b);
		font-weight: 600;
	}
	.raid {
		background: var(--c-red, #e5484d);
	}
</style>
