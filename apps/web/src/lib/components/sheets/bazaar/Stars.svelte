<script lang="ts">
	let { onpick }: { onpick: (rating: number) => void } = $props();
	let hover = $state(0);
	let picked = $state(0);
</script>

<div class="stars" role="radiogroup" aria-label="Rating">
	{#each [1, 2, 3, 4, 5] as n (n)}
		<button
			class:on={n <= (hover || picked)}
			aria-label="{n} stars"
			disabled={picked > 0}
			onmouseenter={() => (hover = n)}
			onmouseleave={() => (hover = 0)}
			onclick={() => {
				picked = n;
				onpick(n);
			}}>⭐</button
		>
	{/each}
</div>

<style>
	.stars {
		display: flex;
		gap: var(--s-1);
	}
	button {
		background: none;
		box-shadow: none;
		border: 0;
		padding: 2px;
		min-height: 0;
		font-size: 24px;
		filter: grayscale(1) opacity(0.4);
	}
	button.on {
		filter: none;
	}
</style>
