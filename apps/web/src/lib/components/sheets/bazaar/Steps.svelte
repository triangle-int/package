<script lang="ts">
	import type { MarketOrder } from '#lib/types.ts';

	let { order, now }: { order: MarketOrder; now: number } = $props();
	// Each leg of the trip, with how far along it is (0 to 1).
	const steps = $derived.by(() => {
		let t = new Date(order.createdAt).getTime();
		return order.legs.map((l) => {
			const start = t;
			t += l.seconds * 1000;
			const p = Math.max(0, Math.min(1, (now - start) / (t - start || 1)));
			return { emoji: l.kind === 'plane' ? '✈️' : '🚚', label: l.kind === 'plane' ? (l.airport ? `Flight from ${l.airport}` : 'Flight') : 'Truck', p };
		});
	});
</script>

<div class="steps">
	{#each steps as s, i (i)}
		<div class="step" class:done={s.p >= 1} class:on={s.p > 0 && s.p < 1}>
			<span class="e">{s.emoji}</span>
			<span class="bar"><span style:width="{s.p * 100}%"></span></span>
		</div>
	{/each}
	<div class="step" class:done={order.arrived}><span class="e">📍</span></div>
</div>

<style>
	.steps {
		display: flex;
		align-items: center;
		gap: var(--s-2);
	}
	.step {
		display: flex;
		align-items: center;
		gap: var(--s-2);
		flex: 1;
		opacity: 0.45;
	}
	.step:last-child {
		flex: none;
	}
	.step.on,
	.step.done {
		opacity: 1;
	}
	.e {
		font-size: 18px;
	}
	.bar {
		flex: 1;
		height: 4px;
		border-radius: var(--r-pill);
		background: var(--c-well);
		overflow: hidden;
	}
	.bar span {
		display: block;
		height: 100%;
		background: var(--c-amber);
	}
</style>
