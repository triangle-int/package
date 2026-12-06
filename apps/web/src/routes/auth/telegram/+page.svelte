<script lang="ts">
	// Telegram sends the player back here after "Log in with Telegram".
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { completeTelegramLogin, initTelegram, telegramLoginError } from '#lib/telegram.ts';

	onMount(async () => {
		telegramLoginError.set(await completeTelegramLogin());
		await goto('/', { replaceState: true });
		// Back inside the Mini App (Supabase login test): finish its setup now.
		initTelegram();
	});
</script>

<div class="wait">Signing in with Telegram...</div>

<style>
	.wait {
		height: 100%;
		display: grid;
		place-items: center;
	}
</style>
