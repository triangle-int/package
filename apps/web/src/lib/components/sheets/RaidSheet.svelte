<script lang="ts">
	import { get } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { duration, emoji, num } from '#lib/format.ts';
	import type { RaidReplay } from '#lib/types.ts';
	import Sheet from '../Sheet.svelte';
	import UnitChips from '../pvp/UnitChips.svelte';

	let { id }: { id: number } = $props();
	let r = $state<RaidReplay | null>(null);
	let failed = $state(false);
	let shown = $state(0);

	$effect(() => {
		game.version;
		const ctl = new AbortController();
		get<RaidReplay>(`/api/raids/${id}`, ctl.signal).then(
			(d) => {
				r = d;
				shown = 0;
			},
			(e) => {
				if (ctl.signal.aborted) return;
				failed = true;
				game.fail(e);
			}
		);
		return () => ctl.abort();
	});
	// Replay: one round a second.
	$effect(() => {
		const n = r?.result?.fight.rounds.length ?? 0;
		if (shown >= n) return;
		const t = setTimeout(() => shown++, shown === 0 ? 400 : 1000);
		return () => clearTimeout(t);
	});
	const mine = $derived(r?.attackerId === game.me?.id);
	const res = $derived(r?.result ?? null);
	const done = $derived(!!res && shown >= res.fight.rounds.length);
	const headline = $derived.by(() => {
		if (!r) return '';
		switch (r.status) {
			case 'coming':
				return mine ? '⚔️ Your crew is on its way' : '🚨 A raid is coming';
			case 'won':
				return mine ? '💰 Raid won' : '💸 You were raided';
			case 'held':
				return mine ? '🧱 Stopped at the wall' : '🧱 Your wall held';
			case 'lost':
				return mine ? '☠️ Raid lost' : '🛡️ Raid beaten off';
			case 'retreat':
				return mine ? '🏳️ Crew pulled back' : '🛡️ Raiders pulled back';
			case 'recalled':
				return '🏳️ Raid called off';
			default:
				return '🏚️ The target was gone';
		}
	});
</script>

<Sheet title="Raid">
	{#if !r && failed}
		<p class="muted">Couldn't load this raid.</p>
	{:else if !r}
		<div class="stats"><span class="sk t">Raid won</span></div>
	{:else}
		<h3>{headline}</h3>
		<p class="muted">
			{r.attacker?.avatar ?? ''} {r.attacker?.nickname ?? 'Someone'} raided {r.defender?.avatar ?? ''} {r.defender?.nickname ?? 'someone'}'s {r.targetKind}.
		</p>
		{#if r.status === 'coming'}
			<div class="stats"><span>Crew of {Object.values(r.crew).reduce((a, b) => a + (b ?? 0), 0)}</span><span>Arrives in {duration(Math.max(0, (new Date(r.arrivesAt).getTime() - game.now) / 1000))}</span></div>
			{#if !mine}<p class="muted small">Move guards into the building or inside its walls, and repair your walls before they arrive.</p>{/if}
		{/if}
		{#if res}
			<div class="sides">
				<div><small>Attackers</small><UnitChips units={res.fight.attackers} /></div>
				<div><small>Defenders</small><UnitChips units={res.fight.defenders} empty="nobody" /></div>
			</div>
			{#if res.wall}
				<p class="line">🧱 Wall {num(res.wall.before)} to {num(res.wall.after)} HP{res.wall.breached ? ', breached' : ', held'}</p>
			{/if}
			{#each res.fight.rounds.slice(0, shown) as round, i (i)}
				<div class="round">
					<b>Round {i + 1}</b>
					<span>⚔️ {num(round.attack)} dealt, 🛡️ {num(round.defense)} back</span>
					<span class="left"><UnitChips units={round.attackers} empty="no raiders" /> vs <UnitChips units={round.defenders} empty="no defenders" /></span>
				</div>
			{/each}
			{#if done}
				<div class="sides">
					<div><small>Raiders lost</small><UnitChips units={res.fight.attackersLost} empty="none" /></div>
					<div><small>Defenders lost</small><UnitChips units={res.fight.defendersLost} empty="none" /></div>
				</div>
				{#if res.taken.length || res.cash.taken}
					<p class="line">
						💰 Taken:
						{#if res.cash.taken}${num(res.cash.taken)}{/if}
						{#each res.taken as s (s.name)} {emoji(s.name)} {num(s.count)}{/each}
					</p>
					<p class="muted small">
						Brought home:
						{#if res.cash.home}${num(res.cash.home)}{/if}
						{#each res.home as s (s.name)} {emoji(s.name)} {num(s.count)}{/each}
						(the rest was destroyed or didn't fit).
					</p>
				{/if}
			{/if}
		{/if}
	{/if}
</Sheet>

<style>
	h3 {
		margin: 0;
	}
	.sides {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 8px;
	}
	.sides div,
	.round {
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding: 8px 10px;
		border-radius: var(--r-sm);
		background: var(--tile);
	}
	.round {
		animation: pop 0.25s ease-out;
	}
	.left {
		display: flex;
		gap: 6px;
		align-items: center;
		flex-wrap: wrap;
	}
	small,
	.small {
		font-size: 12px;
		color: var(--c-text-2);
	}
	.line {
		margin: 0;
	}
	@keyframes pop {
		from {
			transform: scale(0.96);
			opacity: 0;
		}
	}
</style>
