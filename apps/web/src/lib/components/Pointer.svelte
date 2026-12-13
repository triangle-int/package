<script lang="ts">
	import { BUILD_RADIUS_M, cellCenter, cellOf, distance } from '@package/game';
	import { game } from '#lib/game.svelte.ts';
	import { tutorial, type Target } from '#lib/tutorial.svelte.ts';

	type LatLng = { lat: number; lng: number };

	/**
	 * The tutorial's pointing hand: a pulsing ring around what to tap next and a 👆 next to it.
	 * Each step lists its targets (tutorial.targets) from most to least specific: a button in the
	 * open sheet, a dock tab, or a place on the map. The first one that's on screen and not covered
	 * wins, so the hand follows you as sheets open and close. A map target that's off screen gets a
	 * hand at the edge pointing its way; tapping that hand moves the map there.
	 */
	let { project, flyTo }: { project: (c: LatLng) => { x: number; y: number } | null; flyTo: (c: LatLng) => void } = $props();

	type Shown = {
		x: number;
		y: number;
		w: number;
		h: number;
		/** A place on the map gets a circle; a button, a box with the button's own corners. */
		round: boolean;
		/** The target's corner radius in px, so the ring follows its shape. */
		radius?: number;
		/** Which way the finger points. */
		dir: 'up' | 'down' | 'left' | 'right';
		/** Off screen: the hand sits at the edge and moves the map there when tapped. */
		away?: LatLng;
	};
	let shown = $state<Shown | null>(null);
	let key = '';

	const HAND = { up: '👆', down: '👇', left: '👈', right: '👉' };
	/** Room the top bar, the tip card and the dock take, so an edge hand stays clear of them. */
	const TOP = 150;
	const BOTTOM = 110;

	/** An empty spot inside your circle, a few cells away from you, for "build here". */
	const spots = $derived.by<LatLng[]>(() => {
		const me = game.position;
		if (!me || game.travel?.flight) return [];
		const taken = new Set(game.buildings.map((b) => b.cell));
		taken.add(cellOf(me));
		const out: LatLng[] = [];
		// Below you first: the tip card covers the top of the screen.
		for (const k of [0.5, 0.7]) {
			const r = BUILD_RADIUS_M * k;
			for (const deg of [180, 135, 225, 90, 270, 45, 315, 0]) {
				const a = (deg * Math.PI) / 180;
				const at = {
					lat: me.lat + (Math.cos(a) * r) / 111_320,
					lng: me.lng + (Math.sin(a) * r) / (111_320 * Math.cos((me.lat * Math.PI) / 180))
				};
				// The middle of its grid cell, so the ring sits on one hex.
				const cell = cellOf(at);
				if (!taken.has(cell)) out.push(cellCenter(cell));
				taken.add(cell);
			}
		}
		return out;
	});

	function places(kind: Exclude<Target, string>['map']): LatLng[] {
		const me = game.position;
		const near = (list: LatLng[]) => (me ? [...list].sort((a, b) => distance(me, a) - distance(me, b)) : list);
		if (kind === 'spot') return spots;
		if (kind === 'freeCave') return near(game.buildings.filter((b) => b.kind === 'cave' && !b.owner && !b.ownerId));
		if (kind === 'myCave') return near(tutorial.mine.filter((b) => b.kind === 'cave'));
		return tutorial.mine.filter((b) => b.kind === 'business').reverse();
	}

	/** Nothing (a sheet, the tip card) covers this point of the element. */
	const onTop = (el: Element, x: number, y: number) => {
		const hit = document.elementFromPoint(x, y);
		return !!hit && (hit === el || el.contains(hit));
	};

	/** The element's top-left corner radius in px (a pill's 999px or 50% comes out as half its height). */
	function cornerOf(el: Element, r: DOMRect) {
		const v = getComputedStyle(el).borderTopLeftRadius;
		const n = parseFloat(v) || 0;
		const px = v.endsWith('%') ? (n / 100) * Math.min(r.width, r.height) : n;
		return Math.min(px, r.height / 2, r.width / 2);
	}

	function find(targets: Target[]): Shown | null {
		const W = innerWidth;
		const H = innerHeight;
		const dirFor = (y: number) => (y > H * 0.55 ? 'down' : 'up');
		for (const t of targets) {
			if (typeof t === 'string') {
				for (const el of document.querySelectorAll(`[data-tut="${t}"]`)) {
					const r = el.getBoundingClientRect();
					if (!r.width || !r.height || !onTop(el, r.left + r.width / 2, r.top + r.height / 2)) continue;
					return { x: r.left, y: r.top, w: r.width, h: r.height, round: false, radius: cornerOf(el, r), dir: dirFor(r.top + r.height / 2) };
				}
				continue;
			}
			let off: { p: { x: number; y: number }; at: LatLng } | null = null;
			for (const at of places(t.map)) {
				const p = project(at);
				if (!p) break;
				const inView = p.x > 0 && p.x < W && p.y > 0 && p.y < H;
				if (inView && document.elementFromPoint(p.x, p.y)?.closest('.maplibregl-map'))
					return { x: p.x - 26, y: p.y - 26, w: 52, h: 52, round: true, dir: dirFor(p.y) };
				// Off screen, or under the top bar or the dock.
				off ??= { p, at };
			}
			// A cave or business you can't see: point the way, unless a sheet is open on top.
			if (off && t.map !== 'spot' && !game.panel) {
				const x = Math.min(Math.max(off.p.x, 36), W - 36);
				const y = Math.min(Math.max(off.p.y, TOP), H - BOTTOM);
				const dir = off.p.x < 0 ? 'left' : off.p.x > W ? 'right' : off.p.y < TOP ? 'up' : off.p.y > H - BOTTOM ? 'down' : null;
				// Under a sheet or the tip card in the middle of the screen: nothing to point at.
				if (!dir) continue;
				return { x, y, w: 0, h: 0, round: true, dir, away: off.at };
			}
		}
		return null;
	}

	$effect(() => {
		const targets = tutorial.targets;
		if (!targets.length) {
			shown = null;
			key = '';
			return;
		}
		let frame = 0;
		const loop = () => {
			const next = find(targets);
			const k = next ? [next.x, next.y, next.w, next.h, next.radius ?? 0, next.dir].map((v) => (typeof v === 'number' ? Math.round(v) : v)).join() : '';
			if (k !== key) {
				key = k;
				shown = next;
			}
			frame = requestAnimationFrame(loop);
		};
		loop();
		return () => cancelAnimationFrame(frame);
	});

	/** Where the hand goes: just past the ring on the side it points from. */
	const hand = $derived.by(() => {
		const s = shown;
		if (!s) return null;
		const cx = s.x + s.w / 2;
		const cy = s.y + s.h / 2;
		if (s.away) return { x: s.x, y: s.y };
		if (s.dir === 'up') return { x: cx, y: s.y + s.h + 22 };
		return { x: cx, y: s.y - 22 };
	});
</script>

{#if shown && hand}
	{#if !shown.away}
		<div
			class="ring"
			class:round={shown.round}
			style:left="{shown.x - 4}px"
			style:top="{shown.y - 4}px"
			style:width="{shown.w + 8}px"
			style:height="{shown.h + 8}px"
			style:border-radius={shown.round ? undefined : `${(shown.radius ?? 0) + 4}px`}
		></div>
	{/if}
	{#if shown.away}
		{@const to = shown.away}
		<button class="hand away {shown.dir}" style:left="{hand.x}px" style:top="{hand.y}px" onclick={() => flyTo(to)} aria-label="Show it on the map">
			{HAND[shown.dir]}
		</button>
	{:else}
		<div class="hand {shown.dir}" style:left="{hand.x}px" style:top="{hand.y}px" aria-hidden="true">{HAND[shown.dir]}</div>
	{/if}
{/if}

<style>
	.ring {
		position: fixed;
		z-index: 20;
		pointer-events: none;
		box-sizing: border-box;
		border: 2px solid var(--c-amber);
		box-shadow:
			0 0 0 2px rgba(0, 0, 0, 0.35),
			0 0 18px var(--c-amber);
		animation: pulse 1.2s ease-in-out infinite;
	}
	.ring.round {
		border-radius: 50%;
	}
	/* Pulse the glow, not the size: scaling a wide button's ring pushed it far past the button's ends. */
	@keyframes pulse {
		50% {
			box-shadow:
				0 0 0 2px rgba(0, 0, 0, 0.35),
				0 0 30px 4px var(--c-amber);
			opacity: 0.7;
		}
	}
	.hand {
		position: fixed;
		z-index: 21;
		pointer-events: none;
		width: 40px;
		height: 40px;
		margin: -20px 0 0 -20px;
		padding: 0;
		min-height: 0;
		background: none;
		box-shadow: none;
		border: none;
		display: grid;
		place-items: center;
		font-size: 32px;
		line-height: 1;
		filter: drop-shadow(0 2px 4px rgba(0, 0, 0, 0.6));
		--bob: 0, -8px;
		animation: bob 0.9s ease-in-out infinite;
	}
	.hand.down {
		--bob: 0, 8px;
	}
	.hand.left {
		--bob: -8px, 0;
	}
	.hand.right {
		--bob: 8px, 0;
	}
	.hand.away {
		pointer-events: auto;
		width: 52px;
		height: 52px;
		margin: -26px 0 0 -26px;
		border-radius: 50%;
		background: rgba(0, 0, 0, 0.45);
	}
	@keyframes bob {
		50% {
			transform: translate(var(--bob));
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.ring,
		.hand {
			animation: none;
		}
	}
</style>
