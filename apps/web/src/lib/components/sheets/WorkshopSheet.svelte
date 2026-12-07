<script lang="ts">
	import { CRAFT_QUEUE, EFFECT_INFO, craftable, fighterByName, type FighterDef } from '@package/game';
	import { del, get, post } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { emoji, itemLabel, num, until } from '#lib/format.ts';
	import type { Building, Stack } from '#lib/types.ts';
	import Sheet from '../Sheet.svelte';
	import Demolish from './Demolish.svelte';
	import FighterOf from '../fights/FighterOf.svelte';
	import { lastCount, sawCount } from '#lib/placeholders.ts';

	let { id }: { id: number } = $props();
	type Data = { workshop: Building; stock: Stack[]; queue: { id: number; name: string; doneAt: string }[]; upgradeCost: number | null };
	let data = $state<Data | null>(null);
	let notMine = $state(false);
	let now = $state(Date.now());
	let picked = $state<string>(craftable[0].name);

	$effect(() => {
		game.version;
		get<Data>(`/api/workshop/${id}`).then(
			(d) => {
				data = d;
				sawCount('workshop-queue', d.queue.length);
			},
			() => (notMine = true)
		);
	});
	$effect(() => {
		const t = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(t);
	});

	const w = $derived(data?.workshop);
	const have = (name: string) => data?.stock.find((s) => s.name === name)?.count ?? 0;
	const enough = (f: FighterDef) => f.recipe.every((r) => have(r.resource) >= r.count);
	const sel = $derived(fighterByName.get(picked)!);
	const locked = $derived(!!w && sel.tier > w.level);
	const full = $derived((data?.queue.length ?? 0) >= CRAFT_QUEUE);
</script>

<Sheet title={w ? `Office, level ${w.level}` : 'Office'}>
	{#if notMine}
		<p class="muted">Another player's office.</p>
	{:else if !data || !w}
		<p class="muted"><span class="sk t">Trucks bring resources here, and the office hires people with them for takeovers and defense.</span></p>
		<div class="strip">
			{#each { length: 5 } as _, i (i)}
				<span class="pick"><span class="sk ftr"></span><small class="sk t">Courier</small></span>
			{/each}
		</div>
		<div class="card">
			<div class="row"><b class="sk t">Courier</b><span class="muted"><span class="sk t">5 min</span></span></div>
			<small><span class="sk t">Strikes first: hits before the other side.</span></small>
			{#each { length: 2 } as _, i (i)}
				<div class="row"><span><span class="sk t">Wheel</span></span><span><span class="sk t">0 / 10</span></span></div>
			{/each}
			<button class="sk" disabled>Hire</button>
		</div>
		{#if lastCount('workshop-queue', 0)}
			<h3>In the works</h3>
			{#each { length: lastCount('workshop-queue', 0) } as _, i (i)}
				<div class="item sk"><span>P</span><span class="grow">Intern</span><span>5m</span></div>
			{/each}
		{/if}
		<div class="row">
			<button class="secondary sk" disabled>Bring resources</button>
			<button class="secondary sk" disabled>Team</button>
		</div>
		<button class="secondary sk" disabled>Upgrade to level 2: $50K</button>
		<button class="danger sk" disabled>Demolish</button>
	{:else}
		<p class="muted">Trucks bring resources here, and the office hires people with them for takeovers and defense.</p>
		<div class="strip">
			{#each craftable as f (f.name)}
				<button class="pick" class:on={f.name === picked} class:off={f.tier > w.level} onclick={() => (picked = f.name)} aria-pressed={f.name === picked}>
					<FighterOf name={f.name} size="sm" />
					<small>{f.tier > w.level ? `Lvl ${f.tier}` : f.title}</small>
				</button>
			{/each}
		</div>
		<div class="card">
			<div class="row"><b>{sel.emoji} {sel.title}</b><span class="muted">{sel.craftMinutes} min</span></div>
			{#each sel.effects as e, i (i)}
				<small>{EFFECT_INFO[e.type].emoji} <b>{EFFECT_INFO[e.type].name}</b>: {EFFECT_INFO[e.type].text}{e.type === 'thorns' ? ` (${e.damage})` : ''}{e.type === 'deathrattle' ? ` (${fighterByName.get(e.spawn)?.emoji ?? ''})` : ''}</small>
			{/each}
			{#each sel.recipe as r (r.resource)}
				<div class="row">
					<span>{emoji(r.resource)} {itemLabel(r.resource)}</span>
					<span class:err={have(r.resource) < r.count}>{num(have(r.resource))} / {num(r.count)}</span>
				</div>
			{/each}
			<button disabled={locked || full || !enough(sel)} onclick={() => game.act(post(`/api/workshop/${id}/craft`, { name: sel.name }), `${sel.emoji} Hiring ${sel.title}`, 'upgradeFactory')}>
				{#if locked}Needs office level {sel.tier}{:else if full}Queue full{:else if !enough(sel)}Not enough resources{:else}Hire {sel.title}{/if}
			</button>
		</div>

		{#if data.queue.length}
			<h3>In the works</h3>
			{#each data.queue as c (c.id)}
				<div class="item">
					<span>{fighterByName.get(c.name)?.emoji}</span>
					<span class="grow">{fighterByName.get(c.name)?.title}</span>
					<span>{new Date(c.doneAt).getTime() > now ? until(c.doneAt, now) : 'done'}</span>
				</div>
			{/each}
		{/if}

		<div class="row">
			<button class="secondary" onclick={() => game.open({ kind: 'send', toId: id })}>📥 Bring resources</button>
			<button class="secondary" onclick={() => game.open({ kind: 'fighters' })}>👥 Team</button>
		</div>
		{#if data.upgradeCost != null}
			<button class="secondary" disabled={(game.me?.money ?? 0) < data.upgradeCost} onclick={() => game.act(post(`/api/workshop/${id}/upgrade`), 'Office upgraded', 'upgradeFactory')}>
				Upgrade to level {w.level + 1}: ${num(data.upgradeCost)}
			</button>
		{/if}
		<Demolish onConfirm={() => game.act(del(`/api/buildings/${id}`), 'Demolished').then((r) => r && game.close())} />
	{/if}
</Sheet>

<style>
	.strip {
		display: flex;
		flex-shrink: 0;
		gap: 6px;
		overflow-x: auto;
		padding-bottom: 4px;
	}
	.pick {
		flex: none;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 2px;
		padding: 4px;
		background: none;
		border: 2px solid transparent;
		border-radius: 14px;
		color: inherit;
		box-shadow: none;
		min-width: 0;
	}
	.pick.on {
		border-color: #ffc46b;
	}
	.pick.off {
		opacity: 0.5;
	}
	.pick small {
		font-size: 11px;
		white-space: nowrap;
	}
	/* A small FighterTile while loading. */
	.ftr {
		width: 56px;
		height: 83px;
		margin: 0 4px 10px;
		border-radius: 6px;
	}
	h3 {
		margin: 4px 0 0;
		font-size: 15px;
	}
	.item {
		display: flex;
		align-items: center;
		gap: 10px;
		background: var(--tile);
		box-shadow: var(--tile-shadow);
		padding: 8px 10px;
		border-radius: var(--r-sm);
		font-size: 14px;
	}
	.grow {
		flex: 1;
	}
</style>
