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
 * Profile: a replay snapshots your counts (businesses, factories, goods...) and each step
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
	| 'factory'
	| 'resource'
	| 'storage'
	| 'send'
	| 'collect'
	| 'arrive'
	| 'upgrade'
	| 'travel'
	| 'trade';

/** A dock tab to point at. */
export type Hint = 'travel' | 'inventory' | 'routes' | 'bazaar' | 'solo' | 'boosters';

/** What you had when the run started. All zero on the first run. */
type Base = { business: number; factory: number; making: number; storage: number; goods: number; levels: number; since: number };
const ZERO: Base = { business: 0, factory: 0, making: 0, storage: 0, goods: 0, levels: 0, since: 0 };

type Ctx = { now: Base; base: Base; marks: Set<string>; mine: Building[] };

type Step = {
	id: StepId;
	/** Finished by the player's own action. Steps without it wait for the Next button. */
	done?: (c: Ctx) => boolean;
	/** The button for steps that are just information (or can be put off). */
	next?: string;
	hint?: Hint;
	text: (c: Ctx) => string;
};

const more = (c: Ctx, k: keyof Base) => c.now[k] > c.base[k];
const itemLabel = (name: string) => label(name).replace(/^./, (ch) => ch.toUpperCase());

/** What your newest business needs to grow: the resource a new factory should make. */
export function suggestedResource(mine: Building[]) {
	return mine.filter((b) => b.kind === 'business').at(-1)?.upgrade1 ?? null;
}

// The courier loop first: make goods, truck them to a hub, get paid. Then spend it on a business.
const STEPS: Step[] = [
	{
		id: 'welcome',
		next: "Let's go",
		text: (c) =>
			c.base.since
				? "Welcome back! Let's walk through it again, step by step."
				: `Hi, I'm your business consultant. Your uncle left you $${num(config.startMoney)}. Let's build a delivery empire!`
	},
	{
		id: 'factory',
		done: (c) => more(c, 'factory'),
		text: () => 'Tap the map inside the circle around you and build a Factory. It makes goods.'
	},
	{
		id: 'resource',
		done: (c) => more(c, 'making'),
		text: () => 'Tap your factory and pick what it makes. Every good sells, and upgrades move it up to pricier ones.'
	},
	{
		id: 'send',
		done: (c) => c.marks.has('sent') || truckSince(c.base.since),
		text: () => 'The city buys goods at hubs, the markets on the map. Tap your factory and press Send to a hub.'
	},
	{
		id: 'arrive',
		// After a reload nothing was just sent: any truck of yours that's gone has arrived.
		done: (c) => game.arrivals > 0 || (!c.marks.has('sent') && !myTruckOnRoad()),
		hint: 'routes',
		text: () => 'Your truck drives real roads. Watch it on the map: when it reaches the hub, the city pays you.'
	},
	{
		id: 'business',
		done: (c) => more(c, 'business'),
		text: () => 'Now spend it. Tap the map and build a Business: it earns money every minute, even while you are away.'
	},
	{
		id: 'collect',
		done: (c) => c.marks.has('collect'),
		next: 'Later',
		text: () => 'Tap your business on the map to collect what it made. It fills up for 12 hours.'
	},
	{
		id: 'upgrade',
		done: (c) => more(c, 'levels'),
		next: 'Later',
		text: () => 'Upgrade your business with money from deliveries: every level earns more. Keep your factory shipping to pay for it.'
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
			'Closer hubs and faster trucks earn more. City orders pay extra to the first truck in, and the best couriers top the weekly board. Good luck!'
	}
];

/** One of your trucks is still driving. */
function myTruckOnRoad() {
	return game.trucks.some((t) => t.ownerId === game.me?.id && new Date(t.arrivesAt).getTime() > Date.now() - 2000);
}

/** One of your trucks left after `since` (any truck on the first run). */
function truckSince(since: number) {
	return game.trucks.some((t) => t.ownerId === game.me?.id && new Date(t.startedAt).getTime() >= since);
}

function parse(saved: string | null): { id: string | null; base: Base } {
	if (!saved) return { id: null, base: ZERO };
	const [id, snap] = saved.split('@');
	if (!snap) return { id, base: ZERO };
	const [business, factory, making, storage, goods, levels, minutes] = snap.split(',').map(Number);
	return { id, base: { business, factory, making, storage, goods, levels, since: minutes * 60_000 } };
}

function encode(id: string, base: Base) {
	if (id === 'done' || !base.since) return id;
	const { business, factory, making, storage, goods, levels, since } = base;
	return `${id}@${[business, factory, making, storage, goods, levels, Math.floor(since / 60_000)].join(',')}`;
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
			factory: n('factory'),
			making: m.filter((b) => b.kind === 'factory' && !!b.resource).length,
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
		const id = this.saved.id === 'storage' ? 'send' : this.saved.id;
		const start = Math.max(0, STEPS.findIndex((s) => s.id === id));
		for (let i = start; i < STEPS.length; i++) if (!STEPS[i].done?.(this.ctx)) return STEPS[i];
		return null;
	});
	text = $derived(this.step ? this.step.text(this.ctx) : '');
	hint = $derived<Hint | null>(this.active && !this.folded ? (this.step?.hint ?? null) : null);
	/** The resource a factory should pick during the tutorial. */
	suggest = $derived(this.active ? suggestedResource(this.mine) : null);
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
