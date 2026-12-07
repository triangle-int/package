<script lang="ts">
	import { EFFECT_INFO, type Effect } from '@package/game';

	// One fighter as a small card: emoji, attack and health, and its effects.
	let {
		emoji,
		title = '',
		attack,
		health,
		maxHealth = health,
		effects = [],
		dim = false,
		hit = false,
		size = 'md'
	}: {
		emoji: string;
		title?: string;
		attack: number;
		health: number;
		maxHealth?: number;
		effects?: Effect[];
		dim?: boolean;
		hit?: boolean;
		size?: 'sm' | 'md';
	} = $props();
</script>

<span class="tile {size}" class:dim class:hit title={[title, ...effects.map((e) => EFFECT_INFO[e.type].name)].filter(Boolean).join(', ')}>
	<span class="face">{emoji}</span>
	{#if effects.length}
		<span class="fx">{#each effects as e, i (i)}{EFFECT_INFO[e.type].emoji}{/each}</span>
	{/if}
	<span class="stats">
		<span class="atk">{attack}</span>
		<span class="hp" class:hurt={health < maxHealth}>{Math.max(0, health)}</span>
	</span>
</span>

<style>
	.tile {
		position: relative;
		display: inline-flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		width: 56px;
		height: 68px;
		border-radius: 12px;
		background: var(--tile);
		box-shadow: var(--tile-shadow);
		flex: none;
		transition: transform 0.15s, opacity 0.3s;
	}
	.tile.sm {
		width: 44px;
		height: 54px;
	}
	.face {
		font-size: 28px;
		line-height: 1;
		margin-top: -6px;
	}
	.sm .face {
		font-size: 22px;
	}
	.fx {
		position: absolute;
		top: 2px;
		right: 3px;
		font-size: 10px;
		letter-spacing: -2px;
	}
	.stats {
		position: absolute;
		bottom: 3px;
		left: 4px;
		right: 4px;
		display: flex;
		justify-content: space-between;
		font-size: 12px;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
	}
	.atk {
		color: #ffc46b;
	}
	.hp {
		color: #7be38a;
	}
	.hp.hurt {
		color: #ff7a6b;
	}
	.dim {
		opacity: 0.35;
	}
	.hit {
		transform: scale(0.88) rotate(-4deg);
	}
</style>
