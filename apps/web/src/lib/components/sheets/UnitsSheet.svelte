<script lang="ts">
	import { RAID, UNITS, UNIT_TYPES, stackSize, type UnitType } from '@package/game';
	import { post as send } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { metres, num } from '#lib/format.ts';
	import type { Units } from '#lib/types.ts';
	import Sheet from '../Sheet.svelte';

	// Units tapped on the map: what they are, whose, how far they defend; yours can walk anywhere.
	let { post, group }: { post?: number; group?: number } = $props();

	const at = $derived(post != null ? game.posts.find((p) => p.buildingId === post) : null);
	const crew = $derived(group != null ? game.crews.find((c) => c.id === group) : null);
	const units = $derived<Units>(at?.units ?? crew?.units ?? {});
	const mine = $derived(!!game.me && (at ? at.ownerId === game.me.id : crew?.ownerId === game.me.id));
	const owner = $derived(mine ? 'Yours' : (crew?.nickname ?? 'A rival'));
	const range = $derived(at ? RAID.guardRadiusM : RAID.openRangeM);
	const idle = $derived(!!at || crew?.phase === 'idle');
	const types = $derived(UNIT_TYPES.filter((t) => (units[t] ?? 0) > 0));
	const hp = $derived(at?.hp ?? crew?.hp);
	const maxHp = $derived(UNIT_TYPES.reduce((s, t) => s + (units[t] ?? 0) * UNITS[t].hp, 0));

	let pick = $state<Units>({});
	$effect(() => {
		pick = { ...units };
	});
	const set = (t: UnitType, n: number) => (pick = { ...pick, [t]: Math.max(0, Math.min(units[t] ?? 0, n)) });
	const size = $derived(stackSize(pick));

	// The map draws the defense range while this is open.
	$effect(() => {
		game.unitPick = { post, group };
		return () => {
			if (game.unitPick?.post === post && game.unitPick?.group === group) game.unitPick = null;
		};
	});

	function move() {
		const from = post != null ? { buildingId: post } : { crewId: group! };
		const what = { ...pick };
		game.close();
		game.toast('🚶 Tap where they should go', 'info');
		game.movePick = {
			pick: async (to) => {
				game.movePick = null;
				const r = await game.act(send('/api/units/move', { from, units: what, to }), '🚶 On their way', 'click');
				if (r) game.version++;
			}
		};
	}
</script>

<Sheet title="👥 Units">
	{#if !at && !crew}
		<p class="muted">They've moved on.</p>
	{:else}
		<div class="stats">
			<span>{owner}</span>
			<span>{num(stackSize(units))} units</span>
			<span>{idle ? `🛡️ Defends ${metres(range)} around` : `🚶 On the move, fights within ${metres(range)}`}</span>
		</div>
		{#if hp != null && maxHp > 0}
			<div class="health" title="Health">
				<span>❤️ {num(hp)} / {num(maxHp)}</span>
				<i style="width: {Math.round((100 * Math.min(hp, maxHp)) / maxHp)}%"></i>
			</div>
		{/if}
		{#each types as t (t)}
			{@const u = UNITS[t]}
			<div class="unit">
				<span class="face">{u.emoji}</span>
				<span class="info"><b>{u.title}</b><small>{num(units[t] ?? 0)} here</small></span>
				{#if mine && idle}
					<span class="step">
						<button class="secondary" disabled={!pick[t]} onclick={() => set(t, (pick[t] ?? 0) - 1)} aria-label="Fewer">-</button>
						<b>{pick[t] ?? 0}</b>
						<button class="secondary" disabled={(pick[t] ?? 0) >= (units[t] ?? 0)} onclick={() => set(t, (pick[t] ?? 0) + 1)} aria-label="More">+</button>
					</span>
				{/if}
			</div>
		{/each}
		{#if mine && idle}
			<button disabled={size === 0} onclick={move}>🚶 Move {num(size)}</button>
		{/if}
	{/if}
</Sheet>

<style>
	.health {
		position: relative;
		overflow: hidden;
		border-radius: 8px;
		background: rgba(255, 255, 255, 0.06);
		padding: 6px 10px;
		font-size: 13px;
	}
	.health span {
		position: relative;
		z-index: 1;
	}
	.health i {
		position: absolute;
		inset: 0 auto 0 0;
		background: rgba(229, 72, 77, 0.35);
	}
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
	.info small {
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
</style>
