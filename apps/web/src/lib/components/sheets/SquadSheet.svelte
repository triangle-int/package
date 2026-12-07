<script lang="ts">
	import { SQUAD_SIZE, distance, squadSeconds, type Card } from '@package/game';
	import { get, post } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { metres, minutes } from '#lib/format.ts';
	import type { Building, Fighter } from '#lib/types.ts';
	import Sheet from '../Sheet.svelte';
	import FighterOf from '../fights/FighterOf.svelte';
	import FighterTile from '../fights/FighterTile.svelte';

	// Send a squad: pick where it sets off and up to 5 fighters (front first).
	let { targetId }: { targetId: number } = $props();
	let fighters = $state<Fighter[] | null>(null);
	let starts = $state<Building[]>([]);
	let target = $state<{ lat: number; lng: number; line: Card[] } | null>(null);
	let picked = $state<number[]>([]);
	let fromId = $state<number | null>(null);
	let busy = $state(false);

	$effect(() => {
		get<{ fighters: Fighter[] }>('/api/fights').then((r) => (fighters = r.fighters), (e) => game.fail(e));
		get<Building[]>('/api/buildings').then((b) => (starts = b.filter((x) => x.kind === 'workshop' || x.kind === 'business')), () => {});
		Promise.all([get<{ business: Building }>(`/api/business/${targetId}`), get<{ line: Card[] }>(`/api/business/${targetId}/defense`)]).then(
			([b, d]) => (target = { lat: b.business.lat, lng: b.business.lng, line: d.line }),
			(e) => game.fail(e)
		);
	});

	const sorted = $derived(target ? [...starts].sort((a, b) => distance(a, target!) - distance(b, target!)) : starts);
	const from = $derived(sorted.find((b) => b.id === fromId) ?? sorted[0]);
	const free = $derived(fighters?.filter((f) => f.buildingId == null && f.squadId == null && !picked.includes(f.id)) ?? []);
	const nameOf = (id: number) => fighters?.find((f) => f.id === id)?.name ?? '';
	const far = $derived(from && target ? distance(from, target) : 0);

	async function send() {
		if (!from) return;
		busy = true;
		const r = await game.act(post(`/api/squads`, { fromId: from.id, targetId, fighters: picked }), '🕴️ Takeover team on its way', 'connection');
		busy = false;
		if (r) {
			game.close();
			game.loadMap().catch(() => {});
		}
	}
</script>

<Sheet title="Launch a takeover">
	{#if !fighters || !target}
		<small class="muted">They defend with</small>
		<div class="line">
			{#each { length: 3 } as _, i (i)}<span class="sk ftr"></span>{/each}
		</div>
		<small class="muted">Your team, front first. The defenders strike first, and anyone knocked out quits for good.</small>
		<div class="line">
			{#each { length: SQUAD_SIZE } as _, i (i)}<span class="slot"></span>{/each}
		</div>
		<div class="line">
			{#each { length: 3 } as _, i (i)}<span class="sk ftr"></span>{/each}
		</div>
		<label class="row">
			<span>Set off from</span>
			<select class="sk" disabled><option>Office</option></select>
		</label>
		<button class="sk" disabled>Send people</button>
		<small class="muted">The owner sees your team coming.</small>
	{:else if sorted.length === 0}
		<p class="muted">Takeover teams set off from your office or one of your businesses. Build one first.</p>
	{:else}
		<small class="muted">They defend with</small>
		<div class="line">
			{#each target.line as c (c.id)}<FighterTile emoji={c.emoji} name={c.name} attack={c.attack} health={c.hp} effects={c.effects} size="sm" />{/each}
		</div>
		<small class="muted">Your team, front first. The defenders strike first, and anyone knocked out quits for good.</small>
		<div class="line">
			{#each picked as fid (fid)}
				<button class="plain" onclick={() => (picked = picked.filter((x) => x !== fid))} aria-label="Take out"><FighterOf name={nameOf(fid)} /></button>
			{/each}
			{#each { length: SQUAD_SIZE - picked.length } as _, i (i)}<span class="slot"></span>{/each}
		</div>
		<div class="line">
			{#each free as f (f.id)}
				<button class="plain" disabled={picked.length >= SQUAD_SIZE} onclick={() => (picked = [...picked, f.id])}><FighterOf name={f.name} size="sm" /></button>
			{/each}
			{#if free.length === 0 && picked.length === 0}<small class="muted">Nobody free. Hire some at your office.</small>{/if}
		</div>
		<label class="row">
			<span>Set off from</span>
			<select value={from?.id} onchange={(e) => (fromId = +e.currentTarget.value)}>
				{#each sorted as b (b.id)}
					<option value={b.id}>{b.kind === 'workshop' ? '🏢 Office' : `💼 Business lvl ${b.level}`}, {metres(distance(b, target))}</option>
				{/each}
			</select>
		</label>
		<button disabled={busy || picked.length === 0} onclick={send}>
			Send {picked.length || ''} {picked.length === 1 ? 'person' : 'people'}, about {minutes(squadSeconds(far * 1.3))}
		</button>
		<small class="muted">The owner sees your team coming.</small>
	{/if}
</Sheet>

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
	/* A small FighterTile while loading. */
	.ftr {
		width: 56px;
		height: 83px;
		margin: 0 4px 10px;
		border-radius: 6px;
	}
	.plain {
		background: none;
		padding: 0;
		box-shadow: none;
		min-width: 0;
	}
	select {
		flex: 1;
	}
</style>
