import { gridDisk, gridDistance } from 'h3-js';
import { BOOSTER, config, itemByName, resources } from './config';
import { soloSellPrice } from './rules';

/**
 * PvP: crews, raids and defense (design doc "Package PvP: crews, raids and defense").
 *
 * Players craft units at a Workbench from goods trucked to it, send them along
 * the roads as a crew to raid a rival's storage or business, and defend with
 * garrisoned units and wall buildings that link into rings. A raid takes goods
 * or uncollected cash, never buildings. Every rule is here, pure, so the app can
 * preview costs and replay fights; the server is the authority.
 *
 * All numbers are first guesses for a balance pass.
 */

export const MILITARY_GROUP = 6;

// ---- Units ------------------------------------------------------------------------

export type UnitType = 'raider' | 'guard' | 'breacher' | 'biker';
export type UnitDef = {
	id: UnitType;
	emoji: string;
	title: string;
	role: string;
	/** Workbench level that unlocks it. */
	workbench: number;
	recipe: { name: string; count: number }[];
	attack: number;
	hp: number;
	speed: 'foot' | 'vehicle';
	/** Goods it carries home from a raid. */
	carry: number;
	/** Guards only defend: they can't be sent to raid. */
	raids: boolean;
	/** Damage it deals to a wall when it breaches (used up doing it). */
	breach: number;
	/** Front-line units take hits first. */
	front: boolean;
	/** Attack multiplier when defending a building it is stationed at. */
	homeBonus: number;
};

export const UNITS: Record<UnitType, UnitDef> = {
	raider: {
		id: 'raider',
		emoji: '🥷',
		title: 'Raider',
		role: 'Basic attacker',
		workbench: 1,
		recipe: [
			{ name: 'wheat', count: 30 },
			{ name: 'gloves', count: 20 }
		],
		attack: 10,
		hp: 30,
		speed: 'foot',
		carry: 20,
		raids: true,
		breach: 0,
		front: true,
		homeBonus: 1
	},
	guard: {
		id: 'guard',
		emoji: '💂',
		title: 'Guard',
		role: 'Defender, +50% attack at home, cannot raid',
		workbench: 1,
		recipe: [
			{ name: 'wheat', count: 30 },
			{ name: 'ring_buoy', count: 20 }
		],
		attack: 8,
		hp: 40,
		speed: 'foot',
		carry: 0,
		raids: false,
		breach: 0,
		front: true,
		homeBonus: 1.5
	},
	breacher: {
		id: 'breacher',
		emoji: '🧨',
		title: 'Breacher',
		role: 'The only unit that damages walls, used up on breach',
		workbench: 2,
		recipe: [
			{ name: 'backpack', count: 10 },
			{ name: 'radio', count: 10 }
		],
		attack: 2,
		hp: 20,
		speed: 'foot',
		carry: 0,
		raids: true,
		breach: 150,
		front: false,
		homeBonus: 1
	},
	biker: {
		id: 'biker',
		emoji: '🏍️',
		title: 'Biker',
		role: 'Fast raider and loot runner',
		workbench: 2,
		recipe: [
			{ name: 'kick_scooter', count: 10 },
			{ name: 'flatbread', count: 10 }
		],
		attack: 8,
		hp: 25,
		speed: 'vehicle',
		carry: 60,
		raids: true,
		breach: 0,
		front: true,
		homeBonus: 1
	}
};
export const UNIT_TYPES = Object.keys(UNITS) as UnitType[];
export const isUnitType = (s: unknown): s is UnitType => typeof s === 'string' && s in UNITS;

/** A tier N good is worth 3^(N-1) tier 1 goods (upgraders turn 3 into 1). */
export const tier1Equiv = (name: string, count: number) => count * 3 ** ((itemByName.get(name)?.level ?? 1) - 1);
export const unitValue = (t: UnitType) => UNITS[t].recipe.reduce((s, r) => s + tier1Equiv(r.name, r.count), 0);
/** Craft time: 1 minute per 25 tier 1 equivalents. */
export const craftSeconds = (t: UnitType) => Math.round((unitValue(t) / 25) * 60);
/** How much faster the workbench works under the factory production booster. */
export const craftSpeed = (boosters: ReadonlySet<string>) => (boosters.has(BOOSTER.factoryProduction) ? config.boosterFactoryFactor : 1);

/** Metres per second. Below a truck's 25 m/s so crews stay readable on the map. */
export const SPEED = { foot: 5, vehicle: 15 } as const;

// ---- Workbench --------------------------------------------------------------------

export const WORKBENCH = {
	/** Money to build one; one per player. */
	cost: 2_000,
	/** Money to upgrade from level N to N+1 (index N-1). Phase 1 stops at level 2. */
	upgradeCost: [10_000],
	maxLevel: 2,
	/** Batches waiting in the craft queue. */
	queue: 10,
	/** Units in one batch. */
	maxBatch: 50
} as const;
export const workbenchUpgradeCost = (level: number) => WORKBENCH.upgradeCost[level - 1] ?? null;

// ---- Walls ------------------------------------------------------------------------

export type WallLevel = { level: number; hp: number; cost: { name: string; count: number } };
/** Wall segments by level. Phase 1 has levels 1 to 3. */
export const WALLS: WallLevel[] = [
	{ level: 1, hp: 300, cost: { name: 'ring_buoy', count: 200 } },
	{ level: 2, hp: 900, cost: { name: 'rowboat', count: 100 } },
	{ level: 3, hp: 2_500, cost: { name: 'sailboat', count: 60 } }
];
export const WALL_MAX_LEVEL = WALLS.length;
export const wallLevel = (level: number) => WALLS[Math.max(1, Math.min(level, WALL_MAX_LEVEL)) - 1];
export const wallMaxHp = (level: number) => wallLevel(level).hp;
/** Goods to repair a segment from `hp` back to full: its level's cost, scaled by the damage. */
export function wallRepairCost(level: number, hp: number) {
	const w = wallLevel(level);
	const missing = Math.max(0, w.hp - hp) / w.hp;
	return { name: w.cost.name, count: Math.ceil(w.cost.count * missing) };
}
/** A wall must stand within this many cells of one of the owner's other buildings. */
export const WALL_NEAR_OWN = 2;
/** Rings found this far (in cells) from a building at most; past that it's open ground. */
export const RING_MAX_K = 8;

/**
 * The cells a building is shut in with, or null if it isn't enclosed. Flood
 * fills from `start` over cells that aren't intact walls of the owner; if the
 * fill gets further than RING_MAX_K from the start, there's a way out.
 */
export function enclosure(start: string, walls: ReadonlySet<string>, maxK = RING_MAX_K): string[] | null {
	if (walls.has(start)) return null;
	const seen = new Set([start]);
	const queue = [start];
	while (queue.length) {
		const c = queue.pop()!;
		for (const n of gridDisk(c, 1)) {
			if (seen.has(n) || walls.has(n)) continue;
			if (gridDistance(start, n) > maxK) return null;
			seen.add(n);
			queue.push(n);
		}
	}
	return [...seen];
}

/** Wall cells that touch an enclosed region: its ring. */
export function ringOf(region: readonly string[], walls: ReadonlySet<string>) {
	const ring = new Set<string>();
	for (const c of region) for (const n of gridDisk(c, 1)) if (walls.has(n)) ring.add(n);
	return [...ring];
}

// ---- Raids ------------------------------------------------------------------------

export const RAID = {
	/** A crew can attack buildings this far from where it leaves, straight line. */
	rangeM: 8_000,
	/** A crew gears up at its building before it sets off. */
	gearUpMs: 3 * 60_000,
	/** The defender always gets at least this long between the alarm and the fight. */
	warningMs: 10 * 60_000,
	maxRounds: 5,
	/** The first goods of each kind in a storage can't be taken. */
	/** Units stationed at any of your storages, businesses or workbench within this distance help defend a building, walls or not. */
	guardRadiusM: 400,
	/**
	 * How far out of its way a crew drives to go round one wall instead of
	 * breaking it, by the wall's hit points: base + per hit point. A level 1
	 * wall (300 HP) is worth a 1.1 km detour, level 3 (2,500 HP) 5.5 km.
	 */
	wallDetourBaseM: 500,
	wallDetourPerHpM: 2,
	stash: 500,
	/** One raid takes at most this share of a storage's goods above the stash... */
	storageCap: 0.3,
	/** ...or of a business's uncollected cash. */
	cashCap: 0.5,
	/** Share of what's taken that is destroyed in the raid; the crew brings home the rest. */
	destroyed: 0.3,
	/** A raided building can't be raided again for this long. */
	shieldMs: 8 * 3600_000,
	/** New players can't be raided until this long after they joined, unless they raid first. */
	newPlayerMs: 72 * 3600_000,
	/** Raid launches a day per player (recalled ones count). */
	perDay: 6,
	/** Raids a day by the same attacker on the same player. */
	samePlayerPerDay: 2,
	/** Attack crews one player can have out at once. */
	crewsOut: 1,
	/** Units in one crew at most. */
	maxCrew: 100,
	/** Idle groups this close together merge into one. */
	mergeM: 40,
	/** Defense range of units standing in the open (around a post it's guardRadiusM). */
	openRangeM: 60,
	/** A crew at the gate fights the defenders this long at most, then goes home. */
	siegeMs: 5 * 60_000,
	/** How often a crew at the gate checks whether the defenders have fallen. */
	siegeCheckMs: 6_000,
	/** Share of a wiped-out crew's loot that its killer takes. */
	killerLoot: 0.5
} as const;

/** Wheat each unit eats a day. */
export const UPKEEP = { name: 'wheat', perUnit: 2, desert: 0.1 } as const;

export type Stack = Partial<Record<UnitType, number>>;
export const stackSize = (s: Stack) => UNIT_TYPES.reduce((n, t) => n + (s[t] ?? 0), 0);
export const stackCarry = (s: Stack) => UNIT_TYPES.reduce((n, t) => n + (s[t] ?? 0) * UNITS[t].carry, 0);
export const stackValue = (s: Stack) => UNIT_TYPES.reduce((n, t) => n + (s[t] ?? 0) * unitValue(t), 0);
/** A crew moves at its slowest unit. */
export const crewSpeed = (s: Stack) => (UNIT_TYPES.some((t) => (s[t] ?? 0) > 0 && UNITS[t].speed === 'foot') ? SPEED.foot : SPEED.vehicle);
export const crewSeconds = (s: Stack, metres: number) => Math.max(1, Math.ceil(metres / crewSpeed(s)));

/**
 * When a launched crew sets off and arrives: it gears up first, and waits longer
 * if it would otherwise arrive less than `warningMs` after the alarm.
 */
export function raidTimes(now: number, travelSeconds: number) {
	const travel = travelSeconds * 1000;
	const arrivesAt = Math.max(now + RAID.gearUpMs + travel, now + RAID.warningMs);
	return { departsAt: arrivesAt - travel, arrivesAt };
}

// ---- Fights -----------------------------------------------------------------------

/** Who takes hits first: front-line units, in this order, then the rest. */
const HIT_ORDER: UnitType[] = ['raider', 'guard', 'biker', 'breacher'];

type Line = { type: UnitType; count: number; /** HP left on the first unit. */ hurt: number }[];
const lineOf = (s: Stack): Line =>
	HIT_ORDER.filter((t) => (s[t] ?? 0) > 0)
		.sort((a, b) => Number(UNITS[b].front) - Number(UNITS[a].front))
		.map((t) => ({ type: t, count: s[t]!, hurt: UNITS[t].hp }));
const stackOfLine = (l: Line): Stack => Object.fromEntries(l.filter((x) => x.count > 0).map((x) => [x.type, x.count]));
const lineAttack = (l: Line, home: boolean) =>
	Math.floor(l.reduce((s, x) => s + x.count * UNITS[x.type].attack * (home ? UNITS[x.type].homeBonus : 1), 0));
const lineHp = (l: Line) => l.reduce((s, x) => s + (x.count > 0 ? (x.count - 1) * UNITS[x.type].hp + x.hurt : 0), 0);

/** Applies `damage` to a line front first; leftover damage carries to the next unit. */
function hit(l: Line, damage: number) {
	for (const x of l) {
		while (damage > 0 && x.count > 0) {
			if (damage >= x.hurt) {
				damage -= x.hurt;
				x.count--;
				x.hurt = UNITS[x.type].hp;
			} else {
				x.hurt -= damage;
				damage = 0;
			}
		}
		if (damage <= 0) break;
	}
}

export type Round = { attack: number; defense: number; attackers: Stack; defenders: Stack };
export type FightResult = {
	/** `won`: every defender is dead. `lost`: the crew was wiped out. `retreat`: both still stand after the last round. */
	outcome: 'won' | 'lost' | 'retreat';
	rounds: Round[];
	attackers: Stack;
	defenders: Stack;
	/** Units lost on each side. */
	attackersLost: Stack;
	defendersLost: Stack;
};

const minus = (a: Stack, b: Stack): Stack =>
	Object.fromEntries(UNIT_TYPES.map((t) => [t, (a[t] ?? 0) - (b[t] ?? 0)]).filter(([, n]) => (n as number) > 0));

/**
 * A fight at a building: both sides hit at once for up to RAID.maxRounds rounds.
 * Defenders stationed there get their home bonus. Deterministic, so the app
 * can replay it from the two stacks.
 */
export function fight(attackers: Stack, defenders: Stack): FightResult {
	const a = lineOf(attackers);
	const d = lineOf(defenders);
	const rounds: Round[] = [];
	for (let i = 0; i < RAID.maxRounds && lineHp(a) > 0 && lineHp(d) > 0; i++) {
		const attack = lineAttack(a, false);
		const defense = lineAttack(d, true);
		hit(d, attack);
		hit(a, defense);
		rounds.push({ attack, defense, attackers: stackOfLine(a), defenders: stackOfLine(d) });
	}
	const aLeft = stackOfLine(a);
	const dLeft = stackOfLine(d);
	const outcome = stackSize(dLeft) === 0 && stackSize(aLeft) > 0 ? 'won' : stackSize(aLeft) === 0 ? 'lost' : 'retreat';
	return { outcome, rounds, attackers: aLeft, defenders: dLeft, attackersLost: minus(attackers, aLeft), defendersLost: minus(defenders, dLeft) };
}

/** Damage the surviving breachers deal to a wall (all of them are used up). */
export const breachDamage = (s: Stack) => UNIT_TYPES.reduce((n, t) => n + (s[t] ?? 0) * UNITS[t].breach, 0);

// ---- Loot -------------------------------------------------------------------------

/**
 * What a crew grabs from a storage: highest tier first, each good capped at
 * RAID.storageCap of what's above the stash, up to the crew's carry.
 * `taken` is what the defender loses; `home` what reaches the attacker.
 */
export function storageLoot(stock: { name: string; count: number }[], carry: number) {
	const ranked = stock
		.map((s) => ({ ...s, level: itemByName.get(s.name)?.level ?? 0, resource: itemByName.get(s.name)?.type === 'resource' }))
		.filter((s) => s.resource)
		.sort((x, y) => y.level - x.level || x.name.localeCompare(y.name));
	const taken: { name: string; count: number }[] = [];
	let room = carry;
	for (const s of ranked) {
		if (room <= 0) break;
		const can = Math.floor(Math.max(0, s.count - RAID.stash) * RAID.storageCap);
		const n = Math.min(can, room);
		if (n <= 0) continue;
		taken.push({ name: s.name, count: n });
		room -= n;
	}
	return { taken, home: taken.map((t) => ({ name: t.name, count: Math.floor(t.count * (1 - RAID.destroyed)) })).filter((t) => t.count > 0) };
}

/** Cash taken from a business's uncollected income, and what reaches home. */
export function cashLoot(uncollected: number) {
	const taken = Math.floor(uncollected * RAID.cashCap);
	return { taken, home: Math.floor(taken * (1 - RAID.destroyed)) };
}

/** Dollar value of goods at the State market's sell price (the Raids board). */
export function goodsValue(goods: { name: string; count: number }[]) {
	return goods.reduce((s, g) => {
		const r = resources.find((x) => x.name === g.name);
		return s + (r ? soloSellPrice(r.group!, r.level!) * g.count : 0);
	}, 0);
}

/** Extra metres a crew will drive to avoid breaking walls with these hit points. */
export const wallDetourM = (hps: number[]) => hps.reduce((m, hp) => m + RAID.wallDetourBaseM + RAID.wallDetourPerHpM * Math.max(0, hp), 0);

/** How many units a player can have, made or in the making: 300 with a level 1 workbench, +100 per level. */
export const unitCap = (workbenchLevel: number) => 200 + 100 * Math.max(1, workbenchLevel);

// ---- Fights in the open -----------------------------------------------------------

/**
 * Units fight whatever hostile units they meet, anywhere on the map. Every round
 * each group (a group in the open, on the move, or the units stationed at a
 * building) hits its nearest hostile group in reach. Units at a building reach
 * RAID.guardRadiusM and get their home bonus; everyone else reaches
 * RAID.openRangeM. Two buildings' units never fight each other: someone has to
 * walk up.
 */
export const CLASH = {
	/** One exchange of blows this often. */
	roundMs: 3_000,
	/** Units at a building heal this share of their full health a minute. */
	healPerMin: 0.02,
	/** A player hears about a new fight with the same rival at most this often. */
	alertEveryMs: 10 * 60_000
} as const;

/** How far a group's units reach: around their building, or around them in the open. */
export const reachM = (atPost: boolean) => (atPost ? RAID.guardRadiusM : RAID.openRangeM);

/** Two groups of different owners fight when one reaches the other; buildings' units never fight each other. */
export const inContact = (aPost: boolean, bPost: boolean, metres: number) =>
	!(aPost && bPost) && metres <= Math.max(reachM(aPost), reachM(bPost));

/** A group's blow in one round: every unit's attack, with the home bonus at its own building. */
export const groupAttack = (types: readonly string[], atPost: boolean) =>
	Math.floor(types.reduce((s, t) => s + (isUnitType(t) ? UNITS[t].attack * (atPost ? UNITS[t].homeBonus : 1) : 0), 0));

/**
 * Deals `damage` to a group's units: front-line units first, the most hurt of
 * them first, the leftover carrying on to the next. Returns the units that
 * died and the new health of the one left hurt.
 */
export function takeHits<U extends { id: number; type: string; hp: number }>(units: readonly U[], damage: number) {
	const order = [...units].sort(
		(a, b) => Number(isUnitType(b.type) && UNITS[b.type].front) - Number(isUnitType(a.type) && UNITS[a.type].front) || a.hp - b.hp || a.id - b.id
	);
	const dead: number[] = [];
	const hurt: { id: number; hp: number }[] = [];
	let left = Math.max(0, Math.floor(damage));
	for (const u of order) {
		if (left <= 0) break;
		if (left >= u.hp) {
			left -= u.hp;
			dead.push(u.id);
		} else {
			hurt.push({ id: u.id, hp: u.hp - left });
			left = 0;
		}
	}
	return { dead, hurt };
}

/** Health a unit at a building gets back in a minute. */
export const healStep = (t: UnitType) => Math.max(1, Math.round(UNITS[t].hp * CLASH.healPerMin));
