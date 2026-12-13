<script lang="ts">
	import { UNITS, UNIT_TYPES, WORKBENCH, craftSeconds, craftSpeed, type UnitType } from '@package/game';
	import { del, get, post } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { duration, emoji, num } from '#lib/format.ts';
	import type { Workbench } from '#lib/types.ts';
	import Sheet from '../Sheet.svelte';
	import Demolish from './Demolish.svelte';
	import UnitChips from '../pvp/UnitChips.svelte';

	let { id }: { id: number } = $props();
	let w = $state<Workbench | null>(null);
	let failed = $state(false);
	let batch = $state<Record<string, number>>({});

	$effect(() => {
		game.version;
		const ctl = new AbortController();
		get<Workbench>(`/api/workbench/${id}`, ctl.signal).then(
			(d) => (w = d),
			(e) => {
				if (ctl.signal.aborted) return;
				failed = true;
				game.fail(e);
			}
		);
		return () => ctl.abort();
	});

	const stock = (name: string) => w?.stock.find((s) => s.name === name)?.count ?? 0;
	/** How many of a unit the goods here make. */
	const canMake = (t: UnitType) => Math.min(...UNITS[t].recipe.map((r) => Math.floor(stock(r.name) / r.count)));
	const n = (t: UnitType) => batch[t] ?? 1;

	const left = (at: string) => duration(Math.max(0, (new Date(at).getTime() - game.now) / 1000));

	async function craft(t: UnitType) {
		const r = await game.act(post(`/api/workbench/${id}/craft`, { type: t, count: n(t) }), `${UNITS[t].emoji} ${n(t)} queued`, 'click');
		if (r) game.version++;
	}
</script>

{#snippet extra()}
	{#if w?.mine}
		<button class="secondary" onclick={() => game.open({ kind: 'army' })}>⚔️ All my units and raids</button>
		<Demolish onConfirm={() => game.act(del(`/api/buildings/${id}`), 'Demolished').then((r) => r && game.close())} />
	{/if}
{/snippet}

<Sheet title="🛠️ Workbench" more={extra}>
	{#if !w && failed}
		<p class="muted">Couldn't load the workbench.</p>
	{:else if !w}
		<div class="stats"><span class="sk t">Level 1</span><span class="sk t">Units here 0</span></div>
		{#each { length: 2 } as _, i (i)}<div class="unit sk"><span class="t">Raider</span></div>{/each}
	{:else if !w.mine}
		<div class="stats"><span>Level <b>{w.level}</b></span></div>
		<p class="muted">Owned by {w.owner?.avatar ?? ''} {w.owner?.nickname ?? 'another player'}. They make raiders and guards here.</p>
	{:else}
		<div class="stats">
			<span>Level <b>{w.level}</b>{w.level >= WORKBENCH.maxLevel ? ' (max)' : ''}</span>
			<UnitChips units={w.units} empty="No units here yet" />
		</div>
		<p class="muted">Trucks bring goods here; each unit is made from them. Units wait here until you send them.</p>
		{#each UNIT_TYPES as t (t)}
			{@const u = UNITS[t]}
			{@const locked = u.workbench > w.level}
			<div class="unit" class:off={locked}>
				<span class="face">{u.emoji}</span>
				<span class="info">
					<b>{u.title}</b>
					<small>{u.role}. Attack {u.attack}, HP {u.hp}{u.carry ? `, carries ${u.carry}` : ''}</small>
					<small class="recipe">
						{#each u.recipe as r (r.name)}
							<span class:err={!locked && stock(r.name) < r.count * n(t)}>{emoji(r.name)} {num(stock(r.name))}/{num(r.count * n(t))}</span>
						{/each}
						<span>{duration(Math.ceil((craftSeconds(t) * n(t)) / craftSpeed(game.boosters)))}</span>
					</small>
				</span>
				{#if locked}
					<span class="muted lock">Level {u.workbench}</span>
				{:else}
					<span class="go">
						<span class="step">
							<button class="secondary" disabled={n(t) <= 1} onclick={() => (batch[t] = Math.max(1, n(t) - 1))} aria-label="Fewer">-</button>
							<b>{n(t)}</b>
							<button class="secondary" disabled={n(t) >= WORKBENCH.maxBatch} onclick={() => (batch[t] = Math.min(WORKBENCH.maxBatch, n(t) + 1))} aria-label="More">+</button>
						</span>
						<button disabled={canMake(t) < n(t)} onclick={() => craft(t)}>Make</button>
					</span>
				{/if}
			</div>
		{/each}
		{#if w.queue.length}
			<div class="queue">
				{#each w.queue as q, i (q.id)}
					<span>
						{UNITS[q.type as UnitType]?.emoji} {q.count}
						{#if i === 0}
							next in {left(q.nextAt)}{q.count > 1 ? `, all in ${left(q.doneAt)}` : ''}
						{:else}
							all in {left(q.doneAt)}
						{/if}
					</span>
				{/each}
				{#if w.craftSpeed > 1}<span class="fast">⚡ x{w.craftSpeed} faster with your booster</span>{/if}
			</div>
		{/if}
		<div class="row">
			<button class="secondary" onclick={() => game.open({ kind: 'send', toId: id })}>📥 Bring goods</button>
			{#if w.upgradeCost != null}
				<button class="secondary" disabled={(game.me?.money ?? 0) < w.upgradeCost} onclick={() => game.act(post(`/api/workbench/${id}/upgrade`), 'Workbench upgraded', 'upgradeBusiness')}>
					Level {w.level + 1}: ${num(w.upgradeCost)}
				</button>
			{/if}
		</div>
	{/if}
</Sheet>

<style>
	.unit {
		display: flex;
		align-items: center;
		gap: var(--s-3);
		background: var(--tile);
		box-shadow: var(--tile-shadow);
		border-radius: var(--r-sm);
		padding: 8px var(--s-3);
	}
	.unit.off {
		opacity: 0.55;
	}
	.face {
		font-size: 28px;
	}
	.info {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.info small {
		font-size: 12px;
		color: var(--c-text-2);
		line-height: 1.3;
	}
	.recipe {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		font-variant-numeric: tabular-nums;
	}
	.go {
		display: flex;
		flex-direction: column;
		align-items: stretch;
		gap: 4px;
	}
	.step {
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.step button {
		min-height: 28px;
		width: 28px;
		padding: 0;
	}
	.step b {
		min-width: 22px;
		text-align: center;
		font-variant-numeric: tabular-nums;
	}
	.go > button {
		min-height: 32px;
	}
	.lock {
		font-size: 12px;
		white-space: nowrap;
	}
	.queue {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
		font-size: 13px;
		color: var(--c-text-2);
	}
	.fast {
		color: var(--c-good);
	}
</style>
