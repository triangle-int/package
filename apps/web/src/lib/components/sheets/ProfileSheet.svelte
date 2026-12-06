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

	let push = $state<PushState>('unsupported');
	onMount(() => (push = pushState()));
	const me = $derived(game.me!);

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
	<div class="card">
		<b>Notifications</b>
		<small class="muted">Trucks arriving, sales, factory fees.</small>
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
	<button class="secondary" onclick={() => supabase.auth.signOut().then(() => location.reload())}>Sign out</button>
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
</style>
