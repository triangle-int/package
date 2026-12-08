import { config } from '@package/game';
import { get, post } from './api';
import { game } from './game.svelte';
import { itemLabel as label, num } from './format';
import type { Building } from './types';

/**
 * The first-run tutorial: a business consultant walks the player through the core loop.
 *
 * Steps finish by themselves when the game state shows the player did the thing, so it
 * survives reloads and never waits on something already done. It can be replayed from
 * Profile: a replay snapshots your counts (businesses, caves, goods...) and each step
 * then waits for a new one, so you really walk through it again.
 *
 * Saved in `player.tutorial` (64 chars max):
 *   null            not started
 *   "send"          on that step, first run
 *   "send@1,1,1,1,100,0,29467000"   on that step, replay with its snapshot
 *   "done"          finished or skipped
 */
export type StepId =
	| 'welcome'
	| 'business'
	| 'cave'
	| 'storage'
	| 'send'
	| 'collect'
	| 'arrive'
	| 'upgrade'
	| 'travel'
	| 'trade';

/** A dock tab to point at. */
export type Hint = 'travel' | 'inventory' | 'routes' | 'bazaar' | 'solo' | 'boosters';

/**
 * Where the pointing hand goes, tried in order; the first one on screen wins.
 * A string is a button marked `data-tut="..."`; "hint" is the dock or sheet tab the step lights up.
 * The rest are places on the map: an empty spot inside your circle, the nearest free cave,
 * your cave, your newest business.
 */
export type Target = string | { map: 'spot' | 'freeCave' | 'myCave' | 'myBusiness' };

/**
 * What you had when the run started. All zero on the first run. `making` is unused (it counted
 * factories with a product); it stays so saved snapshots keep their shape.
 */
type Base = { business: number; cave: number; making: number; storage: number; goods: number; levels: number; since: number };
const ZERO: Base = { business: 0, cave: 0, making: 0, storage: 0, goods: 0, levels: 0, since: 0 };
/** Steps that were merged into "cave" when caves replaced factories. */
const RENAMED: Record<string, StepId> = { factory: 'cave', resource: 'cave' };

type Ctx = { now: Base; base: Base; marks: Set<string>; mine: Building[] };

type Step = {
	id: StepId;
	/** Finished by the player's own action. Steps without it wait for the Next button. */
	done?: (c: Ctx) => boolean;
	/** The button for steps that are just information (or can be put off). */
	next?: string;
	hint?: Hint;
	/** What to tap, most specific first (see Target). Steps with a hint point at it last. */
	point?: Target[];
	text: (c: Ctx) => string;
};

const more = (c: Ctx, k: keyof Base) => c.now[k] > c.base[k];
const itemLabel = (name: string) => label(name).replace(/^./, (ch) => ch.toUpperCase());

/** What your newest business needs to grow: the good to look for in a cave. */
export function suggestedResource(mine: Building[]) {
	return mine.filter((b) => b.kind === 'business').at(-1)?.upgrade1 ?? null;
}

const STEPS: Step[] = [
	{
		id: 'welcome',
		next: "Let's go",
		text: (c) =>
			c.base.since
				? "Welcome back! Let's walk through it again, step by step."
				: `Hi, I'm your business consultant. Your uncle left you $${num(config.startMoney)}. Let's turn it into a delivery empire!`
	},
	{
		id: 'business',
		point: ['build-go-business', 'build-business', { map: 'spot' }],
		done: (c) => more(c, 'business'),
		text: () => 'Tap the map inside the circle around you, pick Business and build it. It earns money every minute.'
	},
	{
		id: 'cave',
		point: ['cave-claim', 'cave-go', 'travel-board', 'travel-go', { map: 'freeCave' }],
		done: (c) => more(c, 'cave'),
		text: (c) => {
			const r = suggestedResource(c.mine);
			const want = r ? ` Your business needs ${itemLabel(r)}, so look for a cave with it.` : '';
			return `Businesses grow with goods, and goods come from caves: the round marks on the map with a good inside.${want} Go to a free one and claim it.`;
		}
	},
	{
		id: 'storage',
		point: ['build-go-storage', 'build-storage', { map: 'spot' }],
		done: (c) => more(c, 'storage'),
		text: () => 'Your cave digs goods for you. Build a Storage to keep them in.'
	},
	{
		id: 'send',
		point: ['send-go', 'send-pick', 'cave-send', { map: 'myCave' }],
		done: (c) => c.marks.has('sent') || truckSince(c.base.since) || more(c, 'goods'),
		text: () => 'Tap your cave and press Send from here. Pick the storage and send a truck with the goods.'
	},
	{
		id: 'collect',
		point: [{ map: 'myBusiness' }],
		done: (c) => c.marks.has('collect'),
		text: () => 'While the truck drives, tap your business on the map to collect the money it made.'
	},
	{
		id: 'arrive',
		done: (c) => more(c, 'goods'),
		hint: 'routes',
		text: () => 'Your truck is on the road. Watch it drive on the map, or open Trucks to see when it arrives.'
	},
	{
		id: 'upgrade',
		point: ['business-upgrade', { map: 'myBusiness' }],
		done: (c) => more(c, 'levels'),
		next: 'Later',
		text: (c) => {
			const r = suggestedResource(c.mine);
			return `The goods are in your storage. Open your business and Upgrade it${r ? ` with ${itemLabel(r)}` : ''}: it will earn more. Your cave keeps digging if you need more.`;
		}
	},
	{
		id: 'travel',
		done: (c) => c.marks.has('travel'),
		next: 'Next',
		hint: 'travel',
		text: () => 'You can only build near your character. Open Travel to take a taxi across town, or fly to another city.'
	},
	{
		id: 'trade',
		next: 'Got it',
		hint: 'bazaar',
		text: () =>
			'Sell goods to other players on the Bazaar, or to the State at fixed prices. At level 10 you can build an Upgrader: it turns 3 goods into 1 of the next tier. Good luck!'
	}
];

/** One of your trucks left after `since` (any truck on the first run). */
function truckSince(since: number) {
	return game.trucks.some((t) => t.ownerId === game.me?.id && new Date(t.startedAt).getTime() >= since);
}

function parse(saved: string | null): { id: string | null; base: Base } {
	if (!saved) return { id: null, base: ZERO };
	const [id, snap] = saved.split('@');
	if (!snap) return { id: RENAMED[id] ?? id, base: ZERO };
	const [business, cave, making, storage, goods, levels, minutes] = snap.split(',').map(Number);
	return { id: RENAMED[id] ?? id, base: { business, cave, making, storage, goods, levels, since: minutes * 60_000 } };
}

function encode(id: string, base: Base) {
	if (id === 'done' || !base.since) return id;
	const { business, cave, making, storage, goods, levels, since } = base;
	return `${id}@${[business, cave, making, storage, goods, levels, Math.floor(since / 60_000)].join(',')}`;
}

class Tutorial {
	/** Your buildings (any distance away), loaded only while the tutorial runs. */
	mine = $state<Building[]>([]);
	private loaded = $state(false);
	private marks = $state(new Set<string>());
	/** Folded down to the consultant's face. */
	folded = $state(false);
	/** What we're saving, so the screen moves on before the server answers. */
	private local = $state<{ user: string; value: string } | null>(null);

	private saved = $derived.by(() => {
		const local = this.local && this.local.user === game.me?.id ? this.local.value : null;
		return parse(local ?? game.me?.tutorial ?? null);
	});
	active = $derived(!!game.me && this.saved.id !== 'done');

	private counts = $derived.by<Base>(() => {
		const m = this.mine;
		const n = (k: Building['kind']) => m.filter((b) => b.kind === k).length;
		const goods = (game.me?.inventory.storages ?? []).reduce((s, st) => s + st.items.reduce((a, i) => a + i.count, 0), 0);
		return {
			business: n('business'),
			cave: n('cave'),
			making: 0,
			storage: n('storage'),
			goods,
			levels: m.filter((b) => b.kind === 'business').reduce((s, b) => s + b.level, 0),
			since: 0
		};
	});
	private ctx = $derived<Ctx>({ now: this.counts, base: this.saved.base, marks: this.marks, mine: this.mine });

	/** The first step from the saved one that isn't finished yet. */
	step = $derived.by(() => {
		if (!this.active || !this.loaded) return null;
		const start = Math.max(0, STEPS.findIndex((s) => s.id === this.saved.id));
		for (let i = start; i < STEPS.length; i++) if (!STEPS[i].done?.(this.ctx)) return STEPS[i];
		return null;
	});
	text = $derived(this.step ? this.step.text(this.ctx) : '');
	hint = $derived<Hint | null>(this.active && !this.folded ? (this.step?.hint ?? null) : null);
	/** Where the pointing hand goes right now (nothing while folded). */
	targets = $derived<Target[]>(
		this.active && !this.folded && this.step ? [...(this.step.point ?? []), ...(this.step.hint ? ['hint'] : [])] : []
	);
	index = $derived(this.step ? STEPS.indexOf(this.step) : 0);
	count = STEPS.length;

	/** Reloads your buildings whenever the map changes. */
	async refresh(signal?: AbortSignal) {
		try {
			this.mine = await get<Building[]>('/api/buildings', signal);
			this.loaded = true;
		} catch {
			// Try again on the next change.
		}
	}

	/** Something happened that a step waits for. */
	mark(what: 'collect' | 'travel' | 'sent') {
		if (!this.active || this.marks.has(what)) return;
		this.marks = new Set([...this.marks, what]);
	}

	/** Saves the step on screen when it moved on by itself, so a reload starts there. */
	sync() {
		const id = this.step?.id ?? 'done';
		if (this.active && this.loaded && id !== this.saved.id) this.save(id);
	}

	/** The Next button. */
	next() {
		this.save(STEPS[this.index + 1]?.id ?? 'done');
	}

	skip() {
		this.save('done');
	}

	/** Start again from the top: every step waits for you to do it again. */
	async replay() {
		await this.refresh();
		this.marks = new Set();
		this.folded = false;
		// Rounded down to the minute it's stored in, so a truck sent this minute still counts.
		this.save('welcome', { ...this.counts, since: Math.floor(Date.now() / 60_000) * 60_000 });
	}

	private save(id: string, base = this.saved.base) {
		if (!game.me) return;
		const value = encode(id, base);
		this.local = { user: game.me.id, value };
		post('/api/me/tutorial', { tutorial: value }).catch(() => {});
	}
}

export const tutorial = new Tutorial();
