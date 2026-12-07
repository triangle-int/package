<script lang="ts">
	import { fighterByName, type Card, type FightRound } from '@package/game';
	import { get } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import type { FightSummary } from '#lib/types.ts';
	import Sheet from '../Sheet.svelte';
	import { flip } from 'svelte/animate';
	import FighterTile from '../fights/FighterTile.svelte';

	// A fight played back from its log, round by round.
	let { id }: { id: number } = $props();
	type Fight = FightSummary & { log: { attacker: Card[]; defender: Card[]; rounds: FightRound[] } };
	let f = $state<Fight | null>(null);
	let step = $state(0);
	let playing = $state(true);

	$effect(() => {
		get<Fight>(`/api/fights/${id}`).then((r) => (f = r), (e) => game.fail(e));
	});
	// Long fights speed up so a replay never drags.
	$effect(() => {
		if (!f || !playing || step >= f.log.rounds.length) return;
		const t = setTimeout(() => step++, step === 0 ? 600 : step < 20 ? 650 : 150);
		return () => clearTimeout(t);
	});

	const round = $derived(f && step > 0 ? f.log.rounds[step - 1] : null);
	const attackers = $derived(round ? round.attacker : (f?.log.attacker ?? []));
	const defenders = $derived(round ? round.defender : (f?.log.defender ?? []));
	// What each card does this round: who lunges, who takes a hit and how much.
	const acts = $derived.by(() => {
		const m = new Map<number, { act: 'lunge-up' | 'lunge-down' | 'hit' | 'blocked'; pop: string }>();
		if (!round) return m;
		const dmg = new Map<number, number>();
		for (const a of round.actions) {
			if (a.type === 'attack' || a.type === 'blocked') m.set(a.from, { act: round.side === 'attacker' ? 'lunge-up' : 'lunge-down', pop: '' });
			if (a.type === 'attack' || a.type === 'thorns') dmg.set(a.to, (dmg.get(a.to) ?? 0) + a.damage);
			if (a.type === 'blocked') m.set(a.to, { act: 'blocked', pop: 'Blocked' });
		}
		for (const [id, d] of dmg) m.set(id, { act: 'hit', pop: `-${d}` });
		return m;
	});
	// A knocked out card spins away face down.
	function knockout(_: Element) {
		return {
			delay: 250,
			duration: 550,
			css: (t: number, u: number) => `transform: translateY(${u * 30}px) rotateY(${u * 180}deg) rotate(${u * 25}deg) scale(${1 - u * 0.6}); opacity: ${t}`
		};
	}
	const striker = $derived(round?.actions.find((a) => a.type === 'attack' || a.type === 'blocked'));
	const done = $derived(!!f && step >= f.log.rounds.length);
	const me = $derived(game.me?.id);
	const attacking = $derived(f?.attackerId === me);
	const won = $derived(f ? (f.winner === 'attacker') === attacking : false);
	const say = (c: Card) => fighterByName.get(c.name)?.title ?? (c.name === 'staff' ? 'Temp' : c.name);
	const line = $derived.by(() => {
		if (!round) return 'The defenders strike first.';
		const parts: string[] = [];
		const all = [...attackers, ...defenders, ...(f?.log.attacker ?? []), ...(f?.log.defender ?? [])];
		const who = (cid: number) => {
			const c = all.find((x) => x.id === cid);
			return c ? `${c.emoji} ${say(c)}` : 'someone';
		};
		for (const a of round.actions) {
			if (a.type === 'attack') parts.push(`${who(a.from)} hits ${who(a.to)} for ${a.damage}`);
			if (a.type === 'blocked') parts.push(`${who(a.to)}'s vest stops ${who(a.from)}`);
			if (a.type === 'thorns') parts.push(`${who(a.from)} hurts back for ${a.damage}`);
			if (a.type === 'spawn') parts.push(`${a.card.emoji} ${say(a.card)} steps in`);
		}
		return parts.join('. ') || 'Nothing happens.';
	});
</script>

<Sheet title="Takeover battle">
	{#if !f}
		{#each ['Defenders', 'Attackers'] as side (side)}
			<div class="side">
				{#if side === 'Defenders'}<small class="muted"><span class="sk t">{side}</span></small>{/if}
				<div class="line">
					{#each { length: 3 } as _, i (i)}<span class="sk ftr"></span>{/each}
				</div>
				{#if side === 'Attackers'}<small class="muted"><span class="sk t">{side}</span></small>{/if}
			</div>
			{#if side === 'Defenders'}<p class="play"><span class="sk t">Round 1</span></p>{/if}
		{/each}
		<div class="row">
			<small class="muted"><span class="sk t">Round 1 of 5</span></small>
			<button class="secondary sk" disabled>Pause</button>
			<button class="secondary sk" disabled>Skip</button>
		</div>
	{:else}
		<div class="side">
			<small class="muted">{f.defender?.avatar} {f.defender?.nickname ?? 'Defenders'}{f.defenderId === me ? ' (you)' : ''}</small>
			<div class="line">
				{#each defenders as c (c.id)}
					<div class="slot" animate:flip={{ duration: 250 }} out:knockout>
						<FighterTile emoji={c.emoji} name={c.name} attack={c.attack} health={c.hp} maxHealth={c.maxHp} effects={c.effects} act={acts.get(c.id)?.act} pop={acts.get(c.id)?.pop} beat={step} size={defenders.length > 3 ? 'sm' : 'md'} />
					</div>
				{/each}
				{#if defenders.length === 0}<span class="muted">Nobody left</span>{/if}
			</div>
		</div>
		<p class="play" class:atk={striker && round?.side === 'attacker'}>{done ? (f.takeover ? '🏴 The business changed hands' : f.winner === 'attacker' ? '⚔️ The attackers won' : '🛡️ The defenders held') : line}</p>
		<div class="side">
			<div class="line">
				{#each attackers as c (c.id)}
					<div class="slot" animate:flip={{ duration: 250 }} out:knockout>
						<FighterTile emoji={c.emoji} name={c.name} attack={c.attack} health={c.hp} maxHealth={c.maxHp} effects={c.effects} act={acts.get(c.id)?.act} pop={acts.get(c.id)?.pop} beat={step} size={attackers.length > 3 ? 'sm' : 'md'} />
					</div>
				{/each}
				{#if attackers.length === 0}<span class="muted">Nobody left</span>{/if}
			</div>
			<small class="muted">{f.attacker?.avatar} {f.attacker?.nickname ?? 'Attackers'}{f.attackerId === me ? ' (you)' : ''}</small>
		</div>
		<div class="row">
			<small class="muted">Round {Math.min(step, f.log.rounds.length)} of {f.log.rounds.length}</small>
			{#if done}
				<button class="secondary" onclick={() => ((step = 0), (playing = true))}>Watch again</button>
			{:else}
				<button class="secondary" onclick={() => (playing = !playing)}>{playing ? 'Pause' : 'Play'}</button>
				<button class="secondary" onclick={() => (step = f!.log.rounds.length)}>Skip</button>
			{/if}
		</div>
		{#if done}
			<p class:err={!won} class:good={won}>
				{won ? 'You won' : 'You lost'}{f.takeover ? (attacking ? '. The business is yours' : '. They took the business') : ''}{f.trophy && attacking ? `. Bonus hire: ${fighterByName.get(f.trophy)?.emoji} ${fighterByName.get(f.trophy)?.title}` : ''}
			</p>
		{/if}
	{/if}
</Sheet>

<style>
	.side {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.line {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 2px;
		min-height: 140px;
		align-items: center;
	}
	/* A FighterTile (md) while loading. */
	.ftr {
		width: 80px;
		height: 119px;
		margin: 0 7px 12px;
		border-radius: 6px;
	}
	.slot {
		perspective: 600px;
	}
	.play {
		margin: 4px 0;
		min-height: 40px;
		font-size: 14px;
		text-align: center;
	}
	.good {
		color: #7be38a;
	}
</style>
