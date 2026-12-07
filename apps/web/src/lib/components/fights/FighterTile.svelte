<script lang="ts">
	import { EFFECT_INFO, fighterByName, type Effect } from '@package/game';

	// One fighter as a chunky print card: cream stock, ink outline, a band in its tier's colour,
	// the emoji in a round portrait and attack and health chips hanging off the bottom corners.
	// It bobs while idle and tilts toward the finger or pointer. In a battle `act` plays a lunge,
	// a shake or a block, and `pop` floats a damage number; `beat` replays them each round.
	let {
		emoji,
		name = '',
		title = '',
		tier,
		attack,
		health,
		maxHealth = health,
		effects = [],
		dim = false,
		size = 'md',
		act = null,
		pop = '',
		beat = 0
	}: {
		emoji: string;
		name?: string;
		title?: string;
		tier?: number;
		attack: number;
		health: number;
		maxHealth?: number;
		effects?: Effect[];
		dim?: boolean;
		size?: 'sm' | 'md';
		act?: 'lunge-up' | 'lunge-down' | 'hit' | 'blocked' | null;
		pop?: string;
		beat?: number;
	} = $props();

	const def = $derived(name ? fighterByName.get(name) : undefined);
	const t = $derived(tier ?? def?.tier ?? (def ? 0 : -1));
	const label = $derived(def?.kind === 'trophy' ? 'BONUS' : t > 0 ? `T${t}` : name === 'staff' ? 'TEMP' : '');
	const shownTitle = $derived(title || def?.title || (name === 'staff' ? 'Temp' : ''));
	const tip = $derived([shownTitle, ...effects.map((e) => EFFECT_INFO[e.type].name)].filter(Boolean).join(', '));
	// Band and portrait colours per tier; bonus hires are gold, temps and tokens slate.
	const TIERS: Record<number, [string, string]> = {
		1: ['#5b6475', '#dfe3ea'],
		2: ['#2f9e5b', '#d4f0dc'],
		3: ['#2f6fe0', '#d7e4fb'],
		4: ['#8a4fd8', '#e8dcfa'],
		5: ['#e08a12', '#fbe6c4'],
		6: ['#d93a3a', '#f9d6d3']
	};
	const colours = $derived(def?.kind === 'trophy' ? (['#b8860b', '#fff0b8'] as [string, string]) : (TIERS[t] ?? (['#6b7280', '#e5e7eb'] as [string, string])));
	// A different bob phase per card so a line never moves in lockstep.
	const phase = $derived(-((emoji.codePointAt(0) ?? 0) % 17) / 6);

	let rx = $state(0);
	let ry = $state(0);
	function tilt(e: PointerEvent) {
		const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
		ry = ((e.clientX - r.left) / r.width - 0.5) * 22;
		rx = -((e.clientY - r.top) / r.height - 0.5) * 18;
	}
	const still = () => ((rx = 0), (ry = 0));
</script>

<span class="bob {size}" class:dim style:animation-delay="{phase}s" title={tip}>
	{#key beat}
		<span class="act {act ?? ''}">
			<span
				class="paper"
				class:tilted={rx || ry}
				style:--band={colours[0]}
				style:--halo={colours[1]}
				style:transform="rotateX({rx}deg) rotateY({ry}deg)"
				onpointermove={tilt}
				onpointerleave={still}
				onpointerup={still}
				role="img"
				aria-label="{shownTitle || emoji}, attack {attack}, health {Math.max(0, health)}"
			>
				<span class="band">
					<b>{label}</b>
					{#if effects.length}<span class="fx">{#each effects as e, i (i)}{EFFECT_INFO[e.type].emoji}{/each}</span>{/if}
				</span>
				<span class="face">{emoji}</span>
				{#if size === 'md' && shownTitle}<span class="name">{shownTitle}</span>{/if}
				<span class="stat atk">{attack}</span>
				<span class="stat hp" class:hurt={health < maxHealth}>{Math.max(0, health)}</span>
			</span>
			{#if pop}<span class="pop" class:block={pop === 'Blocked'}>{pop}</span>{/if}
		</span>
	{/key}
</span>

<style>
	.bob {
		--w: 70px;
		--h: 108px;
		--face: 40px;
		--emoji: 24px;
		--ink: #121216;
		position: relative;
		display: inline-block;
		flex: none;
		/* Room for the chips that hang off the bottom corners. */
		margin: 0 6px 12px;
		perspective: 500px;
		animation: bob 3s ease-in-out infinite;
		transition: opacity 0.3s;
	}
	.bob.sm {
		--w: 54px;
		--h: 74px;
		--face: 32px;
		--emoji: 19px;
		margin: 0 5px 10px;
	}
	.act {
		position: relative;
		display: block;
	}
	.paper {
		position: relative;
		display: flex;
		flex-direction: column;
		align-items: center;
		width: var(--w);
		height: var(--h);
		box-sizing: border-box;
		border: 3px solid var(--ink);
		border-radius: 12px;
		background: #f4ecdc;
		box-shadow: 0 4px 0 var(--ink);
		color: var(--ink);
		transition:
			transform 0.12s ease-out,
			box-shadow 0.15s;
		touch-action: pan-y;
	}
	.paper.tilted {
		box-shadow:
			0 8px 0 var(--ink),
			0 16px 22px rgba(0, 0, 0, 0.45);
		transform-style: preserve-3d;
	}
	.band {
		align-self: stretch;
		display: flex;
		align-items: center;
		justify-content: space-between;
		height: 18px;
		padding: 0 4px;
		border-radius: 8px 8px 0 0;
		border-bottom: 2px solid var(--ink);
		background: var(--band);
		color: #fff;
		font-size: 9px;
		line-height: 1;
	}
	.sm .band {
		height: 14px;
		font-size: 8px;
	}
	.band b {
		font-weight: 900;
		letter-spacing: 0.3px;
	}
	.fx {
		letter-spacing: -2px;
		margin-left: auto;
	}
	.face {
		display: flex;
		align-items: center;
		justify-content: center;
		width: var(--face);
		height: var(--face);
		margin-top: 5px;
		border: 2px solid var(--ink);
		border-radius: 50%;
		background: var(--halo);
		font-size: var(--emoji);
		line-height: 1;
	}
	.name {
		margin-top: 3px;
		padding: 0 3px;
		font-size: 9px;
		font-weight: 900;
		line-height: 1.05;
		text-align: center;
		overflow: hidden;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
	}
	.stat {
		position: absolute;
		bottom: -9px;
		min-width: 24px;
		height: 22px;
		box-sizing: border-box;
		padding: 0 4px;
		display: flex;
		align-items: center;
		justify-content: center;
		border: 2px solid var(--ink);
		border-radius: 8px;
		box-shadow: 0 2px 0 var(--ink);
		font-size: 13px;
		font-weight: 900;
		font-variant-numeric: tabular-nums;
		line-height: 1;
	}
	.sm .stat {
		min-width: 20px;
		height: 19px;
		font-size: 11px;
		bottom: -8px;
	}
	.atk {
		left: -7px;
		background: #ff9f1c;
	}
	.hp {
		right: -7px;
		background: #3ddc84;
	}
	.hp.hurt {
		background: #ff6b5b;
	}
	.pop {
		position: absolute;
		left: 50%;
		top: 10%;
		z-index: 3;
		pointer-events: none;
		color: #ff5a4a;
		font-size: 22px;
		font-weight: 900;
		white-space: nowrap;
		text-shadow:
			0 2px 0 #000,
			0 0 10px #000;
		animation: pop 0.9s ease-out forwards;
	}
	.pop.block {
		color: #9fd3ff;
		font-size: 15px;
	}
	.lunge-up {
		animation: lunge-up 0.4s ease-out;
	}
	.lunge-down {
		animation: lunge-down 0.4s ease-out;
	}
	.hit {
		animation: shake 0.45s 0.12s ease-out;
	}
	.blocked {
		animation: block 0.4s 0.12s ease-out;
	}
	.dim {
		opacity: 0.35;
	}
	@keyframes bob {
		0%,
		100% {
			transform: translateY(0) rotate(-0.8deg);
		}
		50% {
			transform: translateY(-3px) rotate(0.8deg);
		}
	}
	@keyframes lunge-up {
		40% {
			transform: translateY(-26px) scale(1.12) rotate(-4deg);
		}
	}
	@keyframes lunge-down {
		40% {
			transform: translateY(26px) scale(1.12) rotate(4deg);
		}
	}
	@keyframes shake {
		20% {
			transform: translateX(-6px) rotate(-6deg);
		}
		40% {
			transform: translateX(5px) rotate(5deg);
		}
		60% {
			transform: translateX(-3px) rotate(-3deg);
		}
		80% {
			transform: translateX(2px);
		}
	}
	@keyframes block {
		40% {
			transform: scale(0.92);
		}
	}
	@keyframes pop {
		0% {
			transform: translate(-50%, 0) scale(0.4);
			opacity: 0;
		}
		25% {
			transform: translate(-50%, -24px) scale(1.3);
			opacity: 1;
		}
		70% {
			transform: translate(-50%, -32px) scale(1);
			opacity: 1;
		}
		100% {
			transform: translate(-50%, -44px) scale(0.9);
			opacity: 0;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.bob,
		.act,
		.pop {
			animation: none;
		}
	}
</style>
