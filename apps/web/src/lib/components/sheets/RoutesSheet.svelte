<script lang="ts">
	import { config } from '@package/game';
	import { del, get } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { emoji, every, num, truckEmoji, until } from '#lib/format.ts';
	import type { Schedule, Truck } from '#lib/types.ts';
	import Sheet from '../Sheet.svelte';
	import { lastCount, sawCount } from '#lib/placeholders.ts';

	let data = $state<{ schedules: Schedule[]; trucks: Truck[] } | null>(null);
	let now = $state(Date.now());

	$effect(() => {
		game.version;
		get<typeof data>('/api/trucks/schedules').then((d) => {
			data = d;
			if (!d) return;
			sawCount('trucks', d.trucks.length + d.schedules.reduce((n, s) => n + s.trucks.length, 0));
			sawCount('schedules', d.schedules.length);
		}, (e) => game.fail(e));
	});
	$effect(() => {
		const t = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(t);
	});

	const all = $derived([...(data?.trucks ?? []), ...(data?.schedules.flatMap((s) => s.trucks) ?? [])]);
</script>

<Sheet title="Deliveries">
	<button onclick={() => game.open({ kind: 'send' })}>🚚 New delivery</button>
	{#if !data}
		<h3>On the road</h3>
		{#if lastCount('trucks', 1) === 0}<p class="muted">No trucks out right now.</p>{/if}
		{#each { length: lastCount('trucks', 1) } as _, i (i)}
			<div class="item sk"><span>🚚</span><span class="grow">x100</span><span>5m</span></div>
		{/each}
		<h3>Repeating</h3>
		{#if lastCount('schedules', 0) === 0}
			<p class="muted"><span class="sk t">Pick how often to repeat when sending a delivery.</span></p>
		{/if}
		{#each { length: lastCount('schedules', 0) } as _, i (i)}
			<div class="item sk"><span>🚚</span><span class="grow">x100 every 1h<br /><small>Next in 5m</small></span><span>Stop</span></div>
		{/each}
	{:else}
		<h3>On the road</h3>
		{#if all.length === 0}<p class="muted">No trucks out right now.</p>{/if}
		{#each all as t (t.id)}
			<div class="item">
				<span>{truckEmoji(t.type)}</span>
				<span class="grow">{emoji(t.resource)} x{num(t.count)}</span>
				<span>{new Date(t.arrivesAt).getTime() > now ? until(t.arrivesAt, now) : 'arriving'}</span>
			</div>
		{/each}
		<h3>Repeating</h3>
		{#if data.schedules.length === 0}<p class="muted">Pick how often to repeat when sending a delivery.</p>{/if}
		{#each data.schedules as s (s.id)}
			<div class="item">
				<span>{truckEmoji(s.type)}</span>
				<span class="grow">{emoji(s.resource)} x{num(s.count)} every {every(config.scheduleEvery[s.interval])}<br /><small class="muted">Next in {until(s.nextAt, now)}</small></span>
				<button class="link" onclick={() => game.act(del(`/api/trucks/schedules/${s.id}`), 'Stopped')}>Stop</button>
			</div>
		{/each}
	{/if}
</Sheet>

<style>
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
