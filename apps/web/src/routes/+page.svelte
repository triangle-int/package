<script lang="ts">
	import { session } from '#lib/auth.ts';
	import { game } from '#lib/game.svelte.ts';
	import GameMap from '#lib/components/GameMap.svelte';
	import Hud from '#lib/components/Hud.svelte';
	import Panels from '#lib/components/Panels.svelte';
	import CreateAccount from '#lib/components/CreateAccount.svelte';
	import Toasts from '#lib/components/Toasts.svelte';
	import Sheet from '#lib/components/Sheet.svelte';
	import MainMenu from '#lib/components/MainMenu.svelte';
	import Coach from '#lib/components/Coach.svelte';
	import Pointer from '#lib/components/Pointer.svelte';
	import { supabase } from '#lib/auth.ts';
	import { sfx } from '#lib/sfx.ts';

	let map: GameMap | undefined = $state();

	// Signing in happens on the main menu, so signing out goes back to it.
	$effect(() => {
		if ($session === null) game.menu = true;
	});

	// Where the game is open: the sign-up city list and the map edge need it.
	$effect(() => {
		game.loadAreas().catch(() => {});
	});

	// Signed in: load the player, then keep a live connection.
	$effect(() => {
		if (!$session) return;
		game.loadMe().catch((e) => game.fail(e));
		game.connect();
		sfx.preload();
	});
</script>

{#key game.me?.id}
	<GameMap bind:this={map} />
{/key}

{#if game.menu || $session === null}
	<MainMenu />
{:else if $session === undefined || ($session && game.me === undefined && !game.banned)}
	<div class="loading glass">Loading...</div>
{:else if game.banned}
	<Sheet title="Banned" closable={false}>
		<p>This account is banned. If you think this is a mistake, contact us.</p>
		<button class="secondary" onclick={() => supabase.auth.signOut()}>Sign out</button>
	</Sheet>
{:else if game.me === null}
	<CreateAccount />
{:else}
	<Hud onRecenter={() => map?.recenter()} />
	<Coach />
	<Panels />
	<Pointer project={(c) => map?.project(c) ?? null} flyTo={(c) => map?.flyTo(c)} />
{/if}
<Toasts />

<style>
	.loading {
		position: fixed;
		bottom: calc(var(--safe-bottom) + 24px);
		left: 50%;
		transform: translateX(-50%);
		color: var(--c-text-2);
		padding: 10px 16px;
		border-radius: var(--r-pill);
		font-size: 14px;
	}
</style>
