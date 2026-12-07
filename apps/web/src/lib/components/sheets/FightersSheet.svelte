<script lang="ts">
	import { slidingTabs } from '#lib/tabs.ts';
	import { untrack } from 'svelte';
	import { fighterByName, type FighterDef } from '@package/game';
	import { get } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { ago, until } from '#lib/format.ts';
	import type { Building, Fighter, FightSummary, Squad } from '#lib/types.ts';
	import Sheet from '../Sheet.svelte';
	import FighterOf from '../fights/FighterOf.svelte';
	import { lastCount, sawCount } from '#lib/placeholders.ts';

	let { tab = 'roster' }: { tab?: 'roster' | 'fights' } = $props();
	let current = $state(untrack(() => tab));
	type Home = { fighters: Fighter[]; workshops: Building[]; squads: Squad[]; fights: FightSummary[]; recipes: FighterDef[] };
	let data = $state<Home | null>(null);
	let now = $state(Date.now());

	$effect(() => {
		game.version;
		get<Home>('/api/fights').then((d) => {
			data = d;
			sawCount('fights', d.fights.length);
			sawCount('fighters-free', d.fighters.filter((f) => f.buildingId == null && f.squadId == null).length);
			sawCount('fighters-guarding', d.fighters.filter((f) => f.buildingId != null).length);
		}, (e) => game.fail(e));
	});
	$effect(() => {
		const t = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(t);
	});

	const free = $derived(data?.fighters.filter((f) => f.buildingId == null && f.squadId == null) ?? []);
	const guarding = $derived(data?.fighters.filter((f) => f.buildingId != null) ?? []);
	const me = $derived(game.me?.id);
	const workshop = $derived(data?.workshops[0]);
</script>

<Sheet title="Team">
	<div class="tabs" use:slidingTabs>
		<button class:on={current === 'roster'} onclick={() => (current = 'roster')}>Team</button>
		<button class:on={current === 'fights'} onclick={() => (current = 'fights')}>Takeovers</button>
	</div>
	{#if !data && current === 'roster'}
		<button class="secondary sk" disabled>Office, level 1</button>
		<h3>Free</h3>
		<div class="grid">
			{#each { length: lastCount('fighters-free') } as _, i (i)}<span class="sk ftr"></span>{/each}
		</div>
		{#if lastCount('fighters-guarding', 0)}
			<h3>Defending</h3>
			<div class="grid">
				{#each { length: lastCount('fighters-guarding', 0) } as _, i (i)}<span class="sk ftr"></span>{/each}
			</div>
		{/if}
		<p class="muted"><span class="sk t">To take over a business, open a rival's business on the map and launch a takeover. To defend, open your business and set its defenders.</span></p>
	{:else if !data}
		{#each { length: lastCount('fights', 2) } as _, i (i)}
			<div class="item sk"><span>F</span><span class="grow">You attacked someone<br /><small>Won, 5m ago</small></span><span>P</span></div>
		{/each}
	{:else if current === 'roster'}
		{#if workshop}
			<button class="secondary" onclick={() => game.open({ kind: 'building', id: workshop.id, type: 'workshop' })}>🏢 Office, level {workshop.level}</button>
		{:else}
			<p class="muted">Build a 🏢 Office to hire people: tap an empty spot on the map near you.</p>
		{/if}

		<h3>Free ({free.length})</h3>
		{#if free.length === 0}<p class="muted">Nobody free. Hire some at the office.</p>{/if}
		<div class="grid">
			{#each free as f (f.id)}<FighterOf name={f.name} />{/each}
		</div>

		{#if guarding.length}
			<h3>Defending ({guarding.length})</h3>
			<div class="grid">
				{#each guarding as f (f.id)}
					<button class="plain" onclick={() => game.open({ kind: 'building', id: f.buildingId!, type: 'business' })}><FighterOf name={f.name} /></button>
				{/each}
			</div>
		{/if}

		{#if data.squads.length}
			<h3>On the road</h3>
			{#each data.squads as s (s.id)}
				<div class="item">
					<span class="grow">{data.fighters.filter((f) => f.squadId === s.id).map((f) => fighterByName.get(f.name)?.emoji).join(' ')}</span>
					<span>{new Date(s.arrivesAt).getTime() > now ? until(s.arrivesAt, now) : 'fighting'}</span>
				</div>
			{/each}
		{/if}
		<p class="muted">To take over a business, open a rival's business on the map and launch a takeover. To defend, open your business and set its defenders.</p>
	{:else}
		{#if data.fights.length === 0}<p class="muted">No fights yet.</p>{/if}
		{#each data.fights as f (f.id)}
			{@const attacking = f.attackerId === me}
			{@const won = (f.winner === 'attacker') === attacking}
			{@const other = attacking ? f.defender : f.attacker}
			<button class="item fight" onclick={() => game.open({ kind: 'fight', id: f.id })}>
				<span>{f.takeover ? '🏴' : won ? (attacking ? '⚔️' : '🛡️') : '💀'}</span>
				<span class="grow">
					{attacking ? 'You attacked' : 'Attacked by'} {other?.avatar ?? ''} {other?.nickname ?? 'someone'}
					<br /><small class="muted">{f.takeover ? (attacking ? 'Business taken' : 'Business lost') : won ? 'Won' : 'Lost'}, {ago(f.createdAt, now)}{f.trophy ? `, bonus hire ${fighterByName.get(f.trophy)?.emoji}` : ''}</small>
				</span>
				<span>▶️</span>
			</button>
		{/each}
	{/if}
</Sheet>

<style>
	h3 {
		margin: 4px 0 0;
		font-size: 15px;
	}
	/* A FighterTile (md) while loading. */
	.ftr {
		width: 80px;
		height: 119px;
		margin: 0 7px 12px;
		border-radius: 6px;
	}
	.grid {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.plain {
		background: none;
		padding: 0;
		box-shadow: none;
		min-width: 0;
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
		color: inherit;
		text-align: left;
		width: 100%;
	}
	.grow {
		flex: 1;
	}
</style>
