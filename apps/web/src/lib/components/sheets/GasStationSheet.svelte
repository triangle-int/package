<script lang="ts">
	import { GAS_REACH_M, gasPercent } from '@package/game';
	import { del, get } from '#lib/api.ts';
	import { game } from '#lib/game.svelte.ts';
	import { num } from '#lib/format.ts';
	import type { Building } from '#lib/types.ts';
	import Sheet from '../Sheet.svelte';
	import Demolish from './Demolish.svelte';

	let { id }: { id: number } = $props();
	let s = $state<(Building & { passing: number }) | null>(null);
	let failed = $state(false);

	$effect(() => {
		game.version;
		const ctl = new AbortController();
		get<Building & { passing: number }>(`/api/gas-station/${id}`, ctl.signal).then(
			(d) => (s = d),
			(e) => {
				if (ctl.signal.aborted) return;
				failed = true;
				game.fail(e);
			}
		);
		return () => ctl.abort();
	});
	const mine = $derived(!!s && s.owner?.id === game.me?.id);
</script>

<Sheet title="⛽ Gas station">
	{#if !s && failed}
		<p class="muted">Couldn't load this gas station.</p>
	{:else if !s}
		<p class="muted"><span class="sk t">Every truck whose road passes within 100 m drives 5% faster.</span></p>
		<p class="muted"><span class="sk t">0 trucks passing right now.</span></p>
		<button class="danger sk" disabled>Demolish</button>
	{:else}
		<p class="muted">
			Every truck whose road passes within {GAS_REACH_M} m drives {gasPercent(1)}% faster, whoever sent it. Stations on the same road add up.
		</p>
		<p class="passing">
			🚚 <b>{num(s.passing)}</b>
			{s.passing === 1 ? 'truck is' : 'trucks are'} passing right now
		</p>
		{#if mine}
			<Demolish onConfirm={() => game.act(del(`/api/buildings/${id}`), 'Demolished').then((r) => r && game.close())} />
		{:else if s.owner}
			<p class="muted">Built by {s.owner.avatar} {s.owner.nickname}.</p>
		{/if}
	{/if}
</Sheet>

<style>
	.passing {
		margin: 0;
		font-size: 14px;
		color: var(--c-text);
	}
	.passing b {
		color: var(--c-amber);
		font-variant-numeric: tabular-nums;
	}
</style>
