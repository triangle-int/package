<script lang="ts">
	import { game } from '#lib/game.svelte.ts';
</script>

<div class="toasts">
	{#each game.toasts as t (t.id)}
		<div class="toast {t.tone}">{t.text}</div>
	{/each}
</div>

<style>
	.toasts {
		position: fixed;
		top: calc(env(safe-area-inset-top) + 72px);
		left: 50%;
		transform: translateX(-50%);
		display: flex;
		flex-direction: column;
		gap: 6px;
		z-index: 30;
		width: min(92vw, 420px);
		pointer-events: none;
	}
	.toast {
		background: var(--panel-2);
		padding: 10px 14px;
		border-radius: 12px;
		font-size: 14px;
		box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4);
	}
	.error {
		background: #4a2326;
	}
	.good {
		background: #23462f;
	}
</style>
