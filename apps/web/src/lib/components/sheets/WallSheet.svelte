<script lang="ts">
	import { WALLS, WALL_MAX_LEVEL } from '@package/game';
	import { del, get, post } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { emoji, num } from '#lib/format.ts';
	import type { Building, Owner } from '#lib/types.ts';
	import Sheet from '../Sheet.svelte';
	import Demolish from './Demolish.svelte';

	let { id }: { id: number } = $props();
	type Wall = Building & { owner: Owner; maxHp: number; repair: { name: string; count: number } };
	let w = $state<Wall | null>(null);
	let failed = $state(false);

	$effect(() => {
		game.version;
		const ctl = new AbortController();
		get<Wall>(`/api/wall/${id}`, ctl.signal).then(
			(d) => (w = d),
			(e) => {
				if (ctl.signal.aborted) return;
				failed = true;
				game.fail(e);
			}
		);
		return () => ctl.abort();
	});
	const mine = $derived(!!w && w.owner?.id === game.me?.id);
	const hp = $derived(w?.hp ?? 0);
	const next = $derived(w && w.level < WALL_MAX_LEVEL ? WALLS[w.level] : null);
	const have = (name: string) => (game.me?.inventory.storages ?? []).reduce((s, st) => s + (st.items.find((i) => i.name === name)?.count ?? 0), 0);
</script>

<Sheet title="🧱 Wall">
	{#if !w && failed}
		<p class="muted">Couldn't load this wall.</p>
	{:else if !w}
		<div class="stats"><span class="sk t">Level 1</span><span class="sk t">300 / 300 HP</span></div>
		<div class="bar sk"></div>
		<button class="secondary sk" disabled>Repair</button>
	{:else}
		<div class="stats">
			<span>Level <b>{w.level}</b>{w.level >= WALL_MAX_LEVEL ? ' (max)' : ''}</span>
			<span class:err={hp === 0}>{hp === 0 ? 'Breached' : `${num(hp)} / ${num(w.maxHp)} HP`}</span>
		</div>
		<div class="bar"><span style:width="{(hp / w.maxHp) * 100}%" class:low={hp < w.maxHp / 3}></span></div>
		{#if mine}
			<p class="muted">
				Raider crews drive real roads and treat your walls as closed. If the road round them is not much longer, they take it. If it is too far, they drive through and must break every wall on their road with Breachers. Stronger walls make crews go further round.
				{#if hp === 0}This one is broken, so crews drive through until you repair it.{/if}
			</p>
			<div class="row">
				{#if w.repair.count > 0}
					<button disabled={have(w.repair.name) < w.repair.count} onclick={() => game.act(post(`/api/wall/${id}/repair`), 'Repaired', 'click')}>
						Repair: {emoji(w.repair.name)} {num(w.repair.count)}
					</button>
				{:else if next}
					<button class="secondary" disabled={have(next.cost.name) < next.cost.count} onclick={() => game.act(post(`/api/wall/${id}/upgrade`), 'Wall upgraded', 'upgradeBusiness')}>
						Level {next.level} ({num(next.hp)} HP): {emoji(next.cost.name)} {num(next.cost.count)}
					</button>
				{/if}
			</div>
			<p class="muted small">Goods for walls come from your storages.</p>
			<Demolish onConfirm={() => game.act(del(`/api/buildings/${id}`), 'Demolished').then((r) => r && game.close())} />
		{:else}
			<p class="muted">Built by {w.owner.avatar} {w.owner.nickname}.</p>
		{/if}
	{/if}
</Sheet>

<style>
	.bar {
		height: 8px;
		border-radius: 4px;
		background: var(--tile);
		overflow: hidden;
	}
	.bar span {
		display: block;
		height: 100%;
		background: var(--c-amber);
	}
	.bar span.low {
		background: var(--c-red, #ff6b6b);
	}
	.small {
		font-size: 12px;
	}
</style>
