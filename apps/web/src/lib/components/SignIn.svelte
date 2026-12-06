<!-- Sign-in options, shown in the main menu card while signed out. -->
<script lang="ts">
	import { supabase } from '#lib/auth.ts';
	import { startTelegramLogin, telegramInfo, telegramLoginError, type TelegramInfo } from '#lib/telegram.ts';

	let tgLogin = $state<TelegramInfo['login']>(null);
	telegramInfo().then((i) => (tgLogin = i.login));

	let email = $state('');
	let code = $state('');
	let codeSent = $state(false);
	let busy = $state(false);
	let error = $state<string | null>(null);

	async function sendCode() {
		busy = true;
		error = null;
		const { error: e } = await supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: true } });
		busy = false;
		if (e) error = e.message ?? 'Could not send the code';
		else codeSent = true;
	}

	async function verify() {
		busy = true;
		error = null;
		const { error: e } = await supabase.auth.verifyOtp({ email, token: code, type: 'email' });
		busy = false;
		if (e) error = e.message ?? 'Wrong code';
	}

	const apple = () => supabase.auth.signInWithOAuth({ provider: 'apple', options: { redirectTo: location.origin } });
</script>

<div class="signin">
	{#if !codeSent}
		<form class="row" onsubmit={(e) => (e.preventDefault(), sendCode())}>
			<input type="email" placeholder="Email" bind:value={email} required autocomplete="email" />
			<button disabled={busy}>Email me a code</button>
		</form>
		{#if tgLogin}
			<button class="telegram" onclick={() => tgLogin && startTelegramLogin(tgLogin)}>Log in with Telegram</button>
		{/if}
		<button class="secondary" onclick={apple}>Sign in with Apple</button>
	{:else}
		<form class="row" onsubmit={(e) => (e.preventDefault(), verify())}>
			<input
				inputmode="numeric"
				autocomplete="one-time-code"
				placeholder="Code from the email"
				maxlength="10"
				bind:value={code}
				required
			/>
			<button disabled={busy}>Sign in</button>
		</form>
		<button class="link" onclick={() => (codeSent = false)}>Use another email</button>
	{/if}
	{#if error}<p class="err">{error}</p>{/if}
	{#if $telegramLoginError}<p class="err">{$telegramLoginError}</p>{/if}
</div>

<style>
	.signin {
		display: flex;
		flex-direction: column;
		gap: var(--s-3);
	}
	.signin .err {
		font-size: var(--t-sm);
		text-align: center;
	}
	.telegram {
		background: #2aabee;
		color: #fff;
	}
</style>
