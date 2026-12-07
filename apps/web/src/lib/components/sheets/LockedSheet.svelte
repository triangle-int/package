<script lang="ts">
	import { FEATURE_NAMES, UNLOCK, config, type Feature } from '@package/game';
	import { game } from '#lib/game.svelte.ts';
	import { num } from '#lib/format.ts';
	import Sheet from '../Sheet.svelte';

	// A sheet whose feature opens at a higher level: say when, and how to get there.
	let { feature }: { feature: Feature } = $props();

	const WHAT: Record<Feature, string> = {
		orders: 'Every hour the city asks for goods at a few hubs. The first truck in wins the money and season points.',
		bazaar: 'Buy goods from other players and sell them yours, at your own prices.',
		satellite: 'Collects all your businesses around it in one tap.',
		plane: 'Fly between cities from their airports.',
		office: 'Hire a team to take over rival businesses and defend yours.'
	};

	const level = $derived((game.me?.level ?? 0) + 1);
	const need = $derived(config.expreienceForLevel[game.me?.level ?? 0] ?? 0);
	const left = $derived(Math.max(0, need - (game.me?.experience ?? 0)));
</script>

<Sheet title={FEATURE_NAMES[feature]}>
	<div class="lock">
		<span class="e">🔒</span>
		<p><b>{FEATURE_NAMES[feature]} opens at level {UNLOCK[feature]}.</b> You're level {level}.</p>
		<p class="muted">{WHAT[feature]}</p>
		<p class="muted">
			Ship goods to hubs to level up: every $20 the city pays is 1 experience.{#if left > 0}
				{num(left)} more to level {level + 1}.{/if}
		</p>
		<button onclick={() => game.open({ kind: 'send' })}>🚚 Send a truck</button>
	</div>
</Sheet>

<style>
	.lock {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: var(--s-2);
		text-align: center;
		padding: var(--s-3) 0;
	}
	.lock p {
		margin: 0;
	}
	.e {
		font-size: 40px;
	}
	button {
		margin-top: var(--s-2);
		min-width: 60%;
	}
</style>
