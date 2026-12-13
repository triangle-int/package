<script lang="ts">
	import { UNITS, UNIT_TYPES } from '@package/game';
	import { num } from '#lib/format.ts';
	import type { Units } from '#lib/types.ts';

	// A row of unit counts: 🥷 12  💂 4. `empty` shows when there are none.
	let { units, empty = 'None' }: { units: Units | null | undefined; empty?: string } = $props();
	const list = $derived(UNIT_TYPES.filter((t) => (units?.[t] ?? 0) > 0));
</script>

{#if list.length === 0}
	<span class="muted">{empty}</span>
{:else}
	<span class="units">
		{#each list as t (t)}
			<span class="u" title={UNITS[t].title}>{UNITS[t].emoji} <b>{num(units![t]!)}</b></span>
		{/each}
	</span>
{/if}

<style>
	.units {
		display: inline-flex;
		flex-wrap: wrap;
		gap: 10px;
	}
	.u {
		font-size: 14px;
		white-space: nowrap;
	}
	.u b {
		font-variant-numeric: tabular-nums;
	}
</style>
