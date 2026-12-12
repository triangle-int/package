<script lang="ts">
	import { onMount } from 'svelte';
	import { config } from '@package/game';
	import { supabase } from '#lib/auth.ts';
	import { enablePush, isIOS, isStandalone, pushState, type PushState } from '#lib/push.ts';
	import { game } from '#lib/game.svelte.ts';
	import { avatarImage } from '#lib/images.ts';
	import { num } from '#lib/format.ts';
	import { walk } from '#lib/walk.svelte.ts';
	import { music } from '#lib/music.svelte.ts';
	import Sheet from '../Sheet.svelte';
	import { track } from '#lib/analytics.ts';
	import { post } from '#lib/api.ts';
	import { allowBotMessages } from '#lib/telegram.ts';
	import { tutorial } from '#lib/tutorial.svelte.ts';

	let push = $state<PushState>('unsupported');
	onMount(() => (push = pushState()));
	const me = $derived(game.me!);

	async function setTelegram(on: boolean) {
		if (on) await allowBotMessages();
		const r = await game.act(post('/api/me/notifications', { telegram: on }), on ? 'Telegram notifications on' : 'Telegram notifications off');
		if (r) track('telegram_notifications', { on });
	}

	// Two taps: the first arms the button, the second deletes.
	let deleteArmed = $state(false);
	let deleting = $state(false);
	async function deleteAccount() {
		if (!deleteArmed) {
			deleteArmed = true;
			setTimeout(() => (deleteArmed = false), 5000);
			return;
		}
		deleting = true;
		try {
			await post('/api/me/delete', { confirm: 'DELETE' });
			await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
			location.reload();
		} catch {
			deleting = false;
			game.toast('Could not delete the account. Try again.', 'error');
		}
	}

	async function turnOn() {
		try {
			push = await enablePush();
			track('push_prompt', { result: push });
			if (push === 'granted') game.toast('Notifications on', 'good');
		} catch (e) {
			game.toast((e as Error).message, 'error');
		}
	}
</script>

<Sheet title="Profile">
	<div class="row">
		<img src={avatarImage(me.avatar)} alt="" width="56" height="56" />
		<span class="grow">
			<b>{me.nickname}</b><br />
			<small>Level {me.level + 1}</small>
			<small class="muted xp">{num(me.experience)} / {num(config.expreienceForLevel[me.level] ?? 0)} XP</small>
		</span>
	</div>
	{#if me.telegram}
		<div class="card">
			<b>Telegram notifications</b>
			<small class="muted">The bot messages you about deliveries, sales, taxis, flights and level ups while you're away.</small>
			<button class={me.telegramNotify ? 'secondary' : ''} onclick={() => setTelegram(!me.telegramNotify)}>
				{me.telegramNotify ? 'Turn off' : 'Turn on'}
			</button>
		</div>
	{/if}
	<div class="card">
		<b>Notifications</b>
		<small class="muted">Trucks arriving, sales, level ups.</small>
		{#if push === 'needs-install' || (isIOS() && !isStandalone())}
			<p class="muted">On iPhone, tap Share, then Add to Home Screen, and open Package from there.</p>
		{:else if push === 'default'}
			<button onclick={turnOn}>Turn on notifications</button>
		{:else if push === 'granted'}
			<p class="muted">On.</p>
		{:else if push === 'denied'}
			<p class="err">Blocked. Allow notifications for this app in Settings.</p>
		{:else}
			<p class="muted">This browser doesn't support them.</p>
		{/if}
	</div>
	<div class="card">
		<b>Sound</b>
		<small class="muted">Music and sound effects.</small>
		<button class={music.on ? 'secondary' : ''} onclick={() => music.toggle()}>{music.on ? 'Turn off' : 'Turn on'}</button>
	</div>
	<div class="card">
		<b>Walk with GPS</b>
		<small class="muted">Your character follows your phone while this is on. Taxis and planes work either way.</small>
		<button class={walk.on ? 'secondary' : ''} onclick={() => walk.toggle()}>{walk.on ? 'Turn off' : 'Turn on'}</button>
	</div>
	<div class="card">
		<b>Tutorial</b>
		<small class="muted">Walk through the basics again with your consultant, step by step.</small>
		<button class={tutorial.active ? 'secondary' : ''} disabled={tutorial.active} onclick={() => (tutorial.replay(), game.close())}>
			{tutorial.active ? 'Running now' : 'Replay tutorial'}
		</button>
	</div>
	<button class="secondary" onclick={() => supabase.auth.signOut().then(() => location.reload())}>Sign out</button>
	<div class="card">
		<b>Delete account</b>
		<small class="muted">Removes your player, buildings, money and messages for good. This can't be undone.</small>
		<button class="danger" disabled={deleting} onclick={deleteAccount}>
			{deleting ? 'Deleting...' : deleteArmed ? 'Tap again to delete for good' : 'Delete my account'}
		</button>
	</div>
</Sheet>

<style>
	.xp {
		margin-left: 8px;
	}
	.grow {
		flex: 1;
	}
	small {
		opacity: 0.75;
	}
	.danger {
		background: transparent;
		color: var(--c-bad, #ff5a5a);
		box-shadow: inset 0 0 0 1px currentColor;
	}
</style>
