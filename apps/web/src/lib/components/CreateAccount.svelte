<script lang="ts">
	import { config, NICKNAME_RE } from '@package/game';
	import { post } from '#lib/api.ts';
	import { supabase } from '#lib/auth.ts';
	import { game } from '#lib/game.svelte.ts';
	import { avatarImage } from '#lib/images.ts';
	import Sheet from './Sheet.svelte';

	let nickname = $state('');
	let avatar = $state(config.avatars[Math.floor(Math.random() * config.avatars.length)]);
	let busy = $state(false);
	const valid = $derived(NICKNAME_RE.test(nickname.trim()));

	async function create() {
		const at = game.center;
		if (!at) return;
		busy = true;
		try {
			await post('/api/account', { nickname: nickname.trim(), avatar, lat: at.lat, lng: at.lng });
			await game.loadMe();
		} catch (e) {
			game.fail(e);
		}
		busy = false;
	}
</script>

<Sheet title="Create your player" closable={false}>
	<p class="muted">Move the map to where you want to start, then pick a name and a face.</p>
	<input placeholder="Nickname" maxlength="15" bind:value={nickname} autocomplete="nickname" />
	<div class="avatars">
		{#each config.avatars as a (a)}
			<button class="avatar" class:on={a === avatar} onclick={() => (avatar = a)} aria-label={a}>
				<img src={avatarImage(a)} alt={a} loading="lazy" />
			</button>
		{/each}
	</div>
	<button disabled={!valid || busy} onclick={create}>Start here</button>
	<button class="link" onclick={() => supabase.auth.signOut()}>Sign out</button>
</Sheet>

<style>
	.avatars {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(48px, 1fr));
		gap: 6px;
		max-height: 30dvh;
		overflow-y: auto;
	}
	.avatar {
		background: var(--tile);
		box-shadow: var(--tile-shadow);
		padding: 4px;
		border-radius: var(--r-sm);
		border: 2px solid transparent;
	}
	.avatar.on {
		border-color: var(--c-amber);
		background: rgba(255, 196, 107, 0.08);
	}
	.avatar img {
		width: 100%;
		display: block;
	}
</style>
