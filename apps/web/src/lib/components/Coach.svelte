<script lang="ts">
	import { game } from '#lib/game.svelte.ts';
	import { tutorial } from '#lib/tutorial.svelte.ts';
	import { sfx } from '#lib/sfx.ts';

	let asking = $state(false);

	// Keep the list of your buildings fresh while the tutorial runs.
	$effect(() => {
		game.version;
		if (!tutorial.active) return;
		const ctl = new AbortController();
		tutorial.refresh(ctl.signal);
		return () => ctl.abort();
	});

	// A step finished by itself: save it, chime, and unfold so the next tip is seen.
	let shown: string | null = null;
	$effect(() => {
		const id = tutorial.step?.id ?? null;
		tutorial.sync();
		if (shown && id && id !== shown) {
			sfx.playQuiet('notification');
			tutorial.folded = false;
		}
		shown = id;
		asking = false;
	});

	$effect(() => {
		if (game.panel?.kind === 'travel') tutorial.mark('travel');
	});

	const travelling = $derived(!!game.travel || !!game.taxi);

	// Toasts drop in under the tip instead of covering it.
	let height = $state(0);
	$effect(() => {
		const below = tutorial.step && !tutorial.folded ? height + 8 + (travelling ? 44 : 0) : 0;
		document.documentElement.style.setProperty('--coach-h', `${below}px`);
		return () => document.documentElement.style.setProperty('--coach-h', '0px');
	});
</script>

{#if tutorial.step}
	{#if tutorial.folded}
		<button class="face folded glass" class:low={travelling} onclick={() => (tutorial.folded = false)} aria-label="Show the tip">
			<span>🧑‍💼</span><i></i>
		</button>
	{:else}
		<div class="coach glass" class:low={travelling} role="status" bind:clientHeight={height}>
			<button class="face" onclick={() => (tutorial.folded = true)} aria-label="Hide the tip">🧑‍💼</button>
			<div class="body">
				{#if asking}
					<p>Skip the tutorial? You can replay it any time from your Profile.</p>
					<div class="row">
						<button class="small" onclick={() => tutorial.skip()}>Skip</button>
						<button class="small secondary" onclick={() => (asking = false)}>Keep going</button>
					</div>
				{:else}
					<p>{tutorial.text}</p>
					<div class="row">
						{#if tutorial.step.next}
							<button class="small" onclick={() => (sfx.play('click'), tutorial.next())}>{tutorial.step.next}</button>
						{/if}
						<span class="count">{tutorial.index + 1} of {tutorial.count}</span>
						<button class="link" onclick={() => (asking = true)}>Skip tutorial</button>
					</div>
				{/if}
			</div>
		</div>
	{/if}
{/if}

<style>
	.coach {
		position: fixed;
		top: calc(var(--safe-top) + var(--hud-clearance));
		left: 8px;
		right: 8px;
		max-width: 520px;
		margin: 0 auto;
		box-sizing: border-box;
		display: flex;
		gap: var(--s-3);
		padding: var(--s-3);
		border-radius: var(--r-md);
		z-index: 6;
		animation: drop 0.25s ease-out;
	}
	.low {
		top: calc(var(--safe-top) + var(--hud-clearance) + 46px);
	}
	@keyframes drop {
		from {
			transform: translateY(-8px);
			opacity: 0;
		}
	}
	.face {
		flex: none;
		width: 44px;
		height: 44px;
		min-height: 0;
		padding: 0;
		border-radius: var(--r-sm);
		background: var(--avatar);
		box-shadow:
			inset 0 1px 0 rgba(255, 255, 255, 0.25),
			inset 0 -2px 0 rgba(0, 0, 0, 0.5);
		display: grid;
		place-items: center;
		font-size: 26px;
		line-height: 1;
		font-weight: 400;
	}
	.folded {
		position: fixed;
		top: calc(var(--safe-top) + var(--hud-clearance));
		left: 8px;
		z-index: 6;
		border-radius: var(--r-pill);
	}
	.folded.low {
		top: calc(var(--safe-top) + var(--hud-clearance) + 46px);
	}
	.folded i {
		position: absolute;
		top: 2px;
		right: 2px;
		width: 9px;
		height: 9px;
		border-radius: 50%;
		background: var(--c-amber);
		box-shadow: 0 0 8px var(--c-amber);
	}
	.body {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: var(--s-2);
	}
	p {
		font-size: var(--t-sm);
		line-height: 1.35;
		color: var(--c-text);
	}
	.row {
		display: flex;
		align-items: center;
		gap: var(--s-3);
	}
	.small {
		min-height: 32px;
		padding: 0 var(--s-4);
		font-size: var(--t-sm);
	}
	.count {
		flex: 1;
		font-size: var(--t-xs);
		color: var(--c-text-3);
		font-variant-numeric: tabular-nums;
	}
	.link {
		margin-left: auto;
		font-size: var(--t-xs);
	}
</style>
