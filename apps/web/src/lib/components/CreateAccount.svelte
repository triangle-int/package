<script lang="ts">
	import { config, NICKNAME_RE } from '@package/game';
	import { post } from '#lib/api.ts';
	import { supabase } from '#lib/auth.ts';
	import { game } from '#lib/game.svelte.ts';
	import { avatarImage } from '#lib/images.ts';
	import { viewport } from '#lib/viewport.svelte.ts';

	let nickname = $state('');
	let avatar = $state(config.avatars[Math.floor(Math.random() * config.avatars.length)]);
	let busy = $state(false);
	const valid = $derived(NICKNAME_RE.test(nickname.trim()));

	viewport.start();

	// The map shows through the window at the top; centre it there, since that's where you start.
	let panelHeight = $state(0);
	$effect(() => {
		game.mapInset = viewport.keyboard ? 0 : panelHeight;
		return () => (game.mapInset = 0);
	});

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

<div class="screen" class:kb={viewport.keyboard} style:top="{viewport.top}px" style:height="{viewport.height}px">
	<div class="window" aria-hidden="true">
		<span class="hint glass">Drag the map to choose where you start</span>
		<span class="pin"></span>
	</div>

	<section class="panel glass" bind:clientHeight={panelHeight}>
		<header>
			<span class="avatar-big"><img src={avatarImage(avatar)} alt="" /></span>
			<div>
				<h1>Create your player</h1>
				<p class="muted">Pick a name and a face.</p>
			</div>
		</header>

		<input placeholder="Nickname" maxlength="15" bind:value={nickname} autocomplete="nickname" aria-label="Nickname" />

		<div class="avatars">
			{#each config.avatars as a (a)}
				<button class="avatar" class:on={a === avatar} onclick={() => (avatar = a)} aria-label={a}>
					<img src={avatarImage(a)} alt="" loading="lazy" />
				</button>
			{/each}
		</div>

		<div class="actions">
			<button disabled={!valid || busy} onclick={create}>Start here</button>
			<button class="link" onclick={() => supabase.auth.signOut()}>Sign out</button>
		</div>
	</section>
</div>

<style>
	.screen {
		position: fixed;
		left: 0;
		right: 0;
		display: flex;
		flex-direction: column;
		z-index: 10;
		pointer-events: none;
	}
	.window {
		flex: 1;
		min-height: 140px;
		position: relative;
		display: flex;
		justify-content: center;
		padding-top: calc(env(safe-area-inset-top) + 10px);
		box-sizing: border-box;
	}
	.kb .window {
		display: none;
	}
	.hint {
		align-self: flex-start;
		padding: 7px 12px;
		border-radius: var(--r-pill);
		font-size: var(--t-sm);
		color: var(--c-text-2);
	}
	/* Marks the map centre: where "Start here" puts you. */
	.pin {
		position: absolute;
		left: 50%;
		top: 50%;
		width: 18px;
		height: 18px;
		margin: -9px 0 0 -9px;
		border-radius: 50%;
		background: linear-gradient(180deg, #ffe2b0, #c98a2e);
		box-shadow:
			inset 0 1px 0 rgba(255, 255, 255, 0.7),
			0 0 0 6px rgba(255, 196, 107, 0.2),
			0 0 28px rgba(255, 196, 107, 0.6);
	}
	.panel {
		pointer-events: auto;
		flex: none;
		max-height: 68%;
		display: flex;
		flex-direction: column;
		gap: var(--s-4);
		padding: var(--s-5) var(--s-5) calc(env(safe-area-inset-bottom) + var(--s-3));
		border-radius: var(--r-lg) var(--r-lg) 0 0;
		border-bottom: 0;
		box-sizing: border-box;
	}
	.kb .panel {
		flex: 1;
		max-height: none;
		border-radius: 0;
		padding-top: calc(env(safe-area-inset-top) + var(--s-4));
	}
	header {
		display: flex;
		align-items: center;
		gap: var(--s-4);
	}
	h1 {
		margin: 0 0 2px;
		font-size: var(--t-xl);
		font-weight: 700;
		background: linear-gradient(180deg, #fff, #a9acb0);
		-webkit-background-clip: text;
		background-clip: text;
		color: transparent;
	}
	.avatar-big {
		width: 52px;
		height: 52px;
		flex: none;
		border-radius: var(--r-md);
		background: linear-gradient(160deg, #3a3d44, #0d0e10);
		box-shadow:
			inset 0 1px 0 rgba(255, 255, 255, 0.25),
			inset 0 -2px 0 rgba(0, 0, 0, 0.5),
			0 0 24px rgba(255, 196, 107, 0.2);
		display: grid;
		place-items: center;
	}
	.avatar-big img {
		width: 40px;
		height: 40px;
	}
	input {
		flex: none;
	}
	.avatars {
		flex: 1;
		min-height: 64px;
		overflow-y: auto;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(50px, 1fr));
		grid-auto-rows: 50px;
		gap: var(--s-2);
		align-content: start;
	}
	.avatar {
		min-height: 0;
		height: 50px;
		padding: 0;
		display: grid;
		place-items: center;
		border-radius: var(--r-sm);
		background: var(--tile);
		box-shadow: var(--tile-shadow);
		border: 1px solid transparent;
	}
	.avatar.on {
		border-color: var(--c-amber);
		background: rgba(255, 196, 107, 0.1);
	}
	.avatar img {
		width: 36px;
		height: 36px;
		display: block;
	}
	.actions {
		flex: none;
		display: flex;
		flex-direction: column;
		gap: var(--s-1);
	}
</style>
