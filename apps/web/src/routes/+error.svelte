<script lang="ts">
	import Logo from '#lib/components/Logo.svelte';
	import { page } from '$app/state';
</script>

<!-- Something in the game crashed (hooks.client.ts reports it). Offer a way back instead of a bare "500". -->
<div class="crash">
	<Logo size={72} />
	<h1>{page.status === 404 ? 'Nothing here' : 'Something broke'}</h1>
	<p>{page.status === 404 ? 'This page does not exist.' : 'The game hit an error. Reloading usually fixes it, and your progress is saved.'}</p>
	<button onclick={() => (page.status === 404 ? location.assign('/') : location.reload())}>{page.status === 404 ? 'Open the game' : 'Reload'}</button>
</div>

<style>
	.crash {
		position: fixed;
		inset: 0;
		display: grid;
		place-content: center;
		justify-items: center;
		gap: 10px;
		padding: 24px;
		text-align: center;
		background: var(--c-bg);
		color: var(--c-text);
	}
	h1 {
		margin: 0;
		font-size: 22px;
	}
	p {
		margin: 0 0 8px;
		max-width: 320px;
		color: var(--c-text-2);
	}
	button {
		min-width: 160px;
	}
</style>
