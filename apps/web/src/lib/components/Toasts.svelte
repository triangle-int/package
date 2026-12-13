<script lang="ts">
	import { game } from '#lib/game.svelte.ts';
</script>

<div class="toasts" role="status">
	{#each game.toasts as t (t.id)}
		<div class="toast glass {t.tone}"><i></i>{t.text}</div>
	{/each}
</div>

<style>
	.toasts {
		position: fixed;
		top: calc(var(--safe-top) + var(--hud-clearance) + var(--coach-h, 0px));
		left: 50%;
		transform: translateX(-50%);
		display: flex;
		flex-direction: column;
		gap: var(--s-2);
		z-index: 30;
		width: min(92vw, 420px);
		pointer-events: none;
	}
	.toast {
		display: flex;
		align-items: center;
		gap: var(--s-3);
		padding: 10px var(--s-4);
		border-radius: var(--r-md);
		font-size: 14px;
		animation: drop 0.2s ease-out;
	}
	@keyframes drop {
		from {
			transform: translateY(-8px);
			opacity: 0;
		}
	}
	i {
		width: 7px;
		height: 7px;
		flex: none;
		border-radius: 50%;
		background: var(--c-text-2);
	}
	.error i {
		background: var(--c-bad);
		box-shadow: 0 0 8px var(--c-bad);
	}
	.good i {
		background: var(--c-good);
		box-shadow: 0 0 8px var(--c-good);
	}
</style>
