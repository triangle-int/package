<!-- Sign-in options, shown in the main menu card after a signed-out player taps Play. -->
<script lang="ts">
	import { supabase } from '#lib/auth.ts';
	import { track } from '#lib/analytics.ts';
	import { startTelegramLogin, telegramInfo, telegramLoginError, type TelegramInfo } from '#lib/telegram.ts';

	let { onBack }: { onBack: () => void } = $props();

	let tgLogin = $state<TelegramInfo['login']>(null);
	/** Email is the fallback: tucked behind a link until asked for. */
	let withEmail = $state(false);
	telegramInfo().then((i) => (tgLogin = i.login));

	let email = $state('');
	let code = $state('');
	let codeSent = $state(false);
	let busy = $state(false);
	let error = $state<string | null>(null);

	async function sendCode() {
		busy = true;
		error = null;
		track('sign_in_started', { method: 'email' });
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

	const apple = () => (track('sign_in_started', { method: 'apple' }), supabase.auth.signInWithOAuth({ provider: 'apple', options: { redirectTo: location.origin } }));
</script>

<div class="signin">
	{#if !withEmail}
		{#if tgLogin}
			<button class="telegram" onclick={() => tgLogin && (track('sign_in_started', { method: 'telegram' }), startTelegramLogin(tgLogin))}>Log in with Telegram</button>
		{/if}
		<button class={tgLogin ? 'secondary' : ''} onclick={apple}>Sign in with Apple</button>
		<div class="links">
			<button class="link" onclick={onBack}>Back</button>
			<button class="link" onclick={() => (withEmail = true)}>Use email instead</button>
		</div>
	{:else if !codeSent}
		<form class="row" onsubmit={(e) => (e.preventDefault(), sendCode())}>
			<input type="email" aria-label="Email" placeholder="Email" bind:value={email} required autocomplete="email" />
			<button disabled={busy}>Send code</button>
		</form>
		<div class="links"><button class="link" onclick={() => (withEmail = false)}>Back</button></div>
	{:else}
		<form class="row" onsubmit={(e) => (e.preventDefault(), verify())}>
			<input
				inputmode="numeric"
				autocomplete="one-time-code"
				aria-label="Email verification code" placeholder="Code from the email"
				maxlength="10"
				bind:value={code}
				required
			/>
			<button disabled={busy}>Sign in</button>
		</form>
		<div class="links"><button class="link" onclick={() => (codeSent = false)}>Use another email</button></div>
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
	.row button { flex: none; }
	.signin .err {
		font-size: var(--t-sm);
		text-align: center;
	}
	.links {
		display: flex;
		justify-content: space-between;
	}
	.telegram {
		background: linear-gradient(#2996db, #1762ae);
		box-shadow: var(--raised-shadow);
		color: #fff;
	}
</style>
