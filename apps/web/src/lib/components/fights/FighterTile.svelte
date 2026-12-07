<script lang="ts">
	import { EFFECT_INFO, fighterByName, type Effect } from '@package/game';

	// One fighter as a stock certificate: banknote paper tinted by tier, the emoji in the oval
	// medallion, the name on the plate and attack and health seals on the bottom corners.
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
		const shownTitle = $derived(title || def?.title || (name === 'staff' ? 'Temp' : ''));
	const tip = $derived([shownTitle, ...effects.map((e) => EFFECT_INFO[e.type].name)].filter(Boolean).join(', '));
	// The certificate is printed green; other tiers shift its ink. Bonus hires are gold, temps grey.
	const TIERS: Record<number, [string, string]> = {
		1: ['grayscale(0.9) brightness(1.03)', '#3d4550'],
		2: ['none', '#1f5a32'],
		3: ['hue-rotate(95deg)', '#1d4a7a'],
		4: ['hue-rotate(160deg)', '#4f2c7d'],
		5: ['hue-rotate(-75deg) saturate(1.4)', '#7a4a0c'],
		6: ['hue-rotate(-115deg) saturate(1.3)', '#7d1f1f']
	};
	const trophy = $derived(def?.kind === 'trophy');
	const look = $derived(trophy ? (['hue-rotate(-65deg) saturate(1.8) brightness(1.05)', '#6b4e05'] as [string, string]) : (TIERS[t] ?? (['grayscale(1) sepia(0.25)', '#4a4a44'] as [string, string])));
	const nameSize = $derived(shownTitle.length > 11 ? 6.5 : shownTitle.length > 8 ? 7.5 : 8.5);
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
				style:--ink={look[1]}
				style:transform="rotateX({rx}deg) rotateY({ry}deg)"
				onpointermove={tilt}
				onpointerleave={still}
				onpointerup={still}
				role="img"
				aria-label="{shownTitle || emoji}, attack {attack}, health {Math.max(0, health)}"
			>
				<span class="frame" style:filter={look[0]}></span>
				<span class="face">{emoji}</span>
				<span class="plate">
					{#if size === 'md' && shownTitle}<span class="name" style:font-size="{nameSize}px">{shownTitle}</span>{:else if size === 'sm' && effects.length}<span class="fx">{#each effects as e, i (i)}{EFFECT_INFO[e.type].emoji}{/each}</span>{/if}
				</span>
				{#if size === 'md' && effects.length}<span class="fx low">{#each effects as e, i (i)}{EFFECT_INFO[e.type].emoji}{/each}</span>{/if}
				{#if trophy}<span class="stamp"></span>{/if}
				<span class="seal atk">{attack}</span>
				<span class="seal hp" class:hurt={health < maxHealth}>{Math.max(0, health)}</span>
			</span>
			{#if pop}<span class="pop" class:block={pop === 'Blocked'}>{pop}</span>{/if}
		</span>
	{/key}
</span>

<style>
	.bob {
		--w: 80px;
		--h: 119px;
		--emoji: 30px;
		position: relative;
		display: inline-block;
		flex: none;
		/* Room for the seals that hang off the bottom corners. */
		margin: 0 7px 12px;
		perspective: 500px;
		animation: bob 3s ease-in-out infinite;
		transition: opacity 0.3s;
	}
	.bob.sm {
		--w: 56px;
		--h: 83px;
		--emoji: 21px;
		margin: 0 4px 10px;
	}
	.act {
		position: relative;
		display: block;
	}
	.paper {
		position: relative;
		display: block;
		width: var(--w);
		height: var(--h);
		border-radius: 6px;
		box-shadow: 0 6px 14px rgba(0, 0, 0, 0.5);
		color: var(--ink);
		transition:
			transform 0.12s ease-out,
			box-shadow 0.15s;
		touch-action: pan-y;
	}
	.paper.tilted {
		box-shadow: 0 16px 26px rgba(0, 0, 0, 0.55);
		transform-style: preserve-3d;
	}
	.frame {
		position: absolute;
		inset: 0;
		border-radius: 6px;
		background: url('/img/cards/frame.webp') center / 100% 100% no-repeat;
	}
	.face {
		position: absolute;
		left: 50%;
		top: 36%;
		transform: translate(-50%, -50%);
		font-size: var(--emoji);
		line-height: 1;
		filter: drop-shadow(0 2px 2px rgba(0, 0, 0, 0.35));
	}
	.plate {
		position: absolute;
		left: 15%;
		right: 15%;
		top: 63.5%;
		height: 8.5%;
		display: flex;
		align-items: center;
		justify-content: center;
		overflow: hidden;
	}
	.name {
		font-weight: 900;
		text-transform: uppercase;
		letter-spacing: 0.2px;
		line-height: 1;
		white-space: nowrap;
	}
	.fx {
		font-size: 8px;
		line-height: 1;
		letter-spacing: -1px;
	}
	.fx.low {
		position: absolute;
		left: 0;
		right: 0;
		top: 79%;
		text-align: center;
		font-size: 10px;
	}
	.stamp {
		position: absolute;
		right: -6%;
		top: 4%;
		width: 48%;
		aspect-ratio: 160 / 156;
		background: url('/img/cards/stamp-bonus.webp') center / contain no-repeat;
		transform: rotate(8deg);
	}
	.seal {
		position: absolute;
		bottom: -9px;
		width: 30px;
		height: 30px;
		display: flex;
		align-items: center;
		justify-content: center;
		z-index: 1;
		background: center / contain no-repeat;
		color: #fff;
		font-size: 14px;
		font-weight: 900;
		font-variant-numeric: tabular-nums;
		line-height: 1;
		text-shadow:
			0 1px 0 rgba(0, 0, 0, 0.7),
			0 0 4px rgba(0, 0, 0, 0.6);
	}
	.sm .seal {
		width: 22px;
		height: 22px;
		font-size: 11px;
		bottom: -8px;
	}
	.sm .atk {
		left: -5px;
	}
	.sm .hp {
		right: -5px;
	}
	.atk {
		left: -8px;
		background-image: url('/img/cards/seal-atk.webp');
	}
	.hp {
		right: -8px;
		background-image: url('/img/cards/seal-hp.webp');
	}
	.hp.hurt {
		background-image: none;
	}
	.hp.hurt::before {
		content: '';
		position: absolute;
		inset: 0;
		z-index: -1;
		background: url('/img/cards/seal-hp.webp') center / contain no-repeat;
		filter: hue-rotate(-120deg) saturate(1.3);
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
