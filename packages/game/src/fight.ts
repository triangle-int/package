import { itemByName } from './config';

/**
 * Takeovers: fighters crafted at a Workshop, guards in businesses, squads that
 * drive to a rival's business and fight its guards in an auto-battle.
 *
 * The fight follows the mafia-game-be simulator (Timur's Mafia Card Core):
 * two lines of cards, the front cards trade hits in turns (the defender
 * strikes first), dead cards leave the line, and the side with cards left wins.
 * It is deterministic, so the server stores the log and clients replay it.
 */

export type Effect =
	/** Enemies must hit this card first, wherever it stands in the line. */
	| { type: 'taunt' }
	/** Whoever hits this card takes `damage` back. */
	| { type: 'thorns'; damage: number }
	/** On death, `spawn` takes its place at the front of the line. */
	| { type: 'deathrattle'; spawn: string }
	/** Gains 1 attack at the start of every round it is alive. */
	| { type: 'rampage' }
	/** The first hit it takes does no damage. */
	| { type: 'shield' }
	/** Damage beyond what kills the target carries on to the next card. */
	| { type: 'pierce' }
	/** Hits the last card in the enemy line instead of the front (taunt still wins). */
	| { type: 'sniper' };
export type EffectType = Effect['type'];

export const EFFECT_INFO: Record<EffectType, { emoji: string; name: string; text: string }> = {
	taunt: { emoji: '🛡️', name: 'Taunt', text: 'Enemies have to hit it first' },
	thorns: { emoji: '🌵', name: 'Thorns', text: 'Hurts whoever hits it' },
	deathrattle: { emoji: '💀', name: 'Last word', text: 'Leaves someone behind when it dies' },
	rampage: { emoji: '🔥', name: 'Rampage', text: 'Hits 1 harder every round' },
	shield: { emoji: '🪖', name: 'Vest', text: 'Shrugs off the first hit' },
	pierce: { emoji: '🏹', name: 'Pierce', text: 'Leftover damage hits the next one' },
	sniper: { emoji: '🔭', name: 'Sniper', text: 'Shoots the back of the line' }
};

export type FighterKind = 'crafted' | 'trophy' | 'token' | 'staff';

export type FighterDef = {
	name: string;
	emoji: string;
	title: string;
	attack: number;
	health: number;
	/** Workshop level needed to craft it, and the level of the resources it takes. */
	tier: number;
	kind: FighterKind;
	effects: Effect[];
	/** Two resources of the fighter's tier, from different factory lines. */
	recipe: { resource: string; count: number }[];
	craftMinutes: number;
};

/** Resource of `group` (1 vehicles, 2 music, 3 comms, 4 boats, 5 food) at `level`. */
const res = (group: number, level: number) => {
	for (const i of itemByName.values()) if (i.type === 'resource' && i.group === group && i.level === level) return i.name;
	throw new Error(`no resource ${group}/${level}`);
};
const recipe = (tier: number, a: number, b: number, count: number) => [
	{ resource: res(a, tier), count },
	{ resource: res(b, tier), count: Math.round(count / 2) }
];
const MIN = [0, 5, 20, 60, 180, 360, 720];
const AMOUNT = [0, 30, 60, 120, 240, 400, 700];
const crafted = (
	name: string,
	emoji: string,
	title: string,
	attack: number,
	health: number,
	tier: number,
	groups: [number, number],
	effects: Effect[] = []
): FighterDef => ({
	name,
	emoji,
	title,
	attack,
	health,
	tier,
	kind: 'crafted',
	effects,
	recipe: recipe(tier, groups[0], groups[1], AMOUNT[tier]),
	craftMinutes: MIN[tier]
});
const special = (name: string, emoji: string, title: string, attack: number, health: number, kind: FighterKind, effects: Effect[] = []): FighterDef => ({
	name,
	emoji,
	title,
	attack,
	health,
	tier: 0,
	kind,
	effects,
	recipe: [],
	craftMinutes: 0
});

export const FIGHTERS: FighterDef[] = [
	// Tier 1: cheap, quick, the bulk of any line.
	crafted('thug', '🥊', 'Thug', 1, 4, 1, [5, 1], [{ type: 'taunt' }]),
	crafted('pickpocket', '🐀', 'Pickpocket', 3, 1, 1, [3, 2]),
	crafted('goon', '🔪', 'Goon', 2, 2, 1, [1, 4], [{ type: 'deathrattle', spawn: 'brick' }]),
	// Tier 2
	crafted('enforcer', '💪', 'Enforcer', 3, 4, 2, [1, 5]),
	crafted('hitman', '🎯', 'Hitman', 3, 2, 2, [3, 4], [{ type: 'sniper' }]),
	// Tier 3
	crafted('spider', '🕷️', 'Spider', 3, 3, 3, [2, 3], [{ type: 'deathrattle', spawn: 'thug' }]),
	crafted('capo', '🎩', 'Capo', 3, 5, 3, [5, 2], [{ type: 'thorns', damage: 2 }]),
	// Tier 4
	crafted('berserker', '😤', 'Berserker', 1, 7, 4, [4, 1], [{ type: 'rampage' }]),
	crafted('mastermind', '🧠', 'Mastermind', 4, 5, 4, [3, 5], [{ type: 'deathrattle', spawn: 'hitman' }]),
	// Tier 5
	crafted('don', '👔', 'Don', 5, 7, 5, [2, 4], [{ type: 'shield' }]),
	crafted('archer', '🏹', 'Crossbow', 6, 4, 5, [1, 3], [{ type: 'pierce' }]),
	// Tier 6
	crafted('godfather', '🫅', 'Godfather', 7, 9, 6, [5, 3], [{ type: 'taunt' }, { type: 'thorns', damage: 2 }]),
	// Trophies: only from won fights against players.
	special('assassin', '🗡️', 'Assassin', 6, 4, 'trophy', [{ type: 'sniper' }, { type: 'pierce' }]),
	special('warlord', '⚔️', 'Warlord', 5, 8, 'trophy', [{ type: 'thorns', damage: 3 }]),
	special('champion', '🏆', 'Champion', 7, 7, 'trophy', [{ type: 'shield' }, { type: 'rampage' }]),
	// Tokens spawned by Last word.
	special('brick', '🧱', 'Brick wall', 0, 3, 'token', [{ type: 'taunt' }])
];
export const fighterByName = new Map(FIGHTERS.map((f) => [f.name, f]));
export const craftable = FIGHTERS.filter((f) => f.kind === 'crafted');
export const TROPHIES = FIGHTERS.filter((f) => f.kind === 'trophy');
export const STAFF_EMOJI = '🧑‍💼';

// ---- Rules --------------------------------------------------------------------------

export const SQUAD_SIZE = 5;
export const MAX_CONTROL = 3;
export const CONTROL_REFILL_MS = 8 * 3600_000;
/** A business can't be attacked again for this long after a won fight. */
export const FIGHT_COOLDOWN_MS = 4 * 3600_000;
/** New players can't be attacked for this long, until they own SHIELD_BUSINESSES or attack someone. */
export const NEW_PLAYER_SHIELD_MS = 72 * 3600_000;
export const SHIELD_BUSINESSES = 5;
/** Staff walk out of a business whose income has waited this long. */
export const NEGLECT_MS = 48 * 3600_000;
export const SQUADS_PER_DAY = 10;
export const SAME_OWNER_PER_DAY = 3;
export const TROPHY_CHANCE = 0.1;
export const WORKSHOP_COST = 25_000;
export const WORKSHOP_MAX_LEVEL = 6;
/** Money to upgrade a workshop from `level` to `level + 1`. */
export const workshopUpgradeCost = (level: number) => [0, 20_000, 60_000, 150_000, 400_000, 1_000_000][level] ?? Infinity;
export const CRAFT_QUEUE = 5;
/** Squads move at about the speed of a truck in town. */
export const SQUAD_SPEED_MPS = 10;
export const squadSeconds = (metres: number) => Math.max(30, Math.round(metres / SQUAD_SPEED_MPS));

/** Guard slots in a business of `level`: 1, plus 1 per 5 levels, up to 5. */
export const guardSlots = (level: number) => Math.min(SQUAD_SIZE, 1 + Math.floor(level / 5));

/** Staff that hold an empty guard slot; they grow with the business. */
export function staffDef(level: number): FighterDef {
	const s = 1 + Math.floor(level / 4);
	return special('staff', STAFF_EMOJI, 'Staff', s, s + 1, 'staff');
}

/** Control points now, from the stored value and the time it was last set. */
export function controlNow(stored: number, since: number, now: number) {
	return Math.min(MAX_CONTROL, stored + Math.max(0, Math.floor((now - since) / CONTROL_REFILL_MS)));
}

// ---- The fight ----------------------------------------------------------------------

export type Side = 'attacker' | 'defender';

/** A card in a fight. `id` is the fighter's id (staff and spawned cards get negative ids). */
export type Card = {
	id: number;
	name: string;
	emoji: string;
	attack: number;
	hp: number;
	maxHp: number;
	effects: Effect[];
	shielded: boolean;
};

export type FightAction =
	| { type: 'attack'; from: number; to: number; damage: number }
	| { type: 'blocked'; from: number; to: number }
	| { type: 'thorns'; from: number; to: number; damage: number }
	| { type: 'died'; id: number; side: Side }
	| { type: 'spawn'; side: Side; card: Card };

export type FightRound = {
	round: number;
	side: Side;
	actions: FightAction[];
	attacker: Card[];
	defender: Card[];
};

export type FightResult = { winner: Side; rounds: FightRound[]; attacker: Card[]; defender: Card[] };

export const MAX_ROUNDS = 1000;

export function cardOf(def: FighterDef, id: number): Card {
	return {
		id,
		name: def.name,
		emoji: def.emoji,
		attack: def.attack,
		hp: def.health,
		maxHp: def.health,
		effects: def.effects,
		shielded: def.effects.some((e) => e.type === 'shield')
	};
}

const has = (c: Card, t: EffectType) => c.effects.some((e) => e.type === t);
const thorns = (c: Card) => c.effects.reduce((s, e) => (e.type === 'thorns' ? s + e.damage : s), 0);
const copy = (line: Card[]) => line.map((c) => ({ ...c }));

/** Plays a fight to the end. Lines are front first; the inputs are not changed. */
export function fight(attackerLine: Card[], defenderLine: Card[]): FightResult {
	const lines: Record<Side, Card[]> = { attacker: copy(attackerLine), defender: copy(defenderLine) };
	const rounds: FightRound[] = [];
	let spawned = 0;
	let side: Side = 'defender';

	/** Removes a dead card and puts its Last word spawn in front. */
	const bury = (s: Side, card: Card, actions: FightAction[]) => {
		const line = lines[s];
		const i = line.indexOf(card);
		if (i < 0) return;
		line.splice(i, 1);
		actions.push({ type: 'died', id: card.id, side: s });
		for (const e of card.effects) {
			if (e.type !== 'deathrattle') continue;
			const def = fighterByName.get(e.spawn);
			if (!def) continue;
			const c = cardOf(def, -1_000_000 - ++spawned);
			line.unshift(c);
			actions.push({ type: 'spawn', side: s, card: { ...c } });
		}
	};
	/** Damage to one card, through its vest. Returns damage left over (for pierce). */
	const hurt = (from: Card, to: Card, damage: number, actions: FightAction[]) => {
		if (to.shielded) {
			to.shielded = false;
			actions.push({ type: 'blocked', from: from.id, to: to.id });
			return 0;
		}
		const dealt = Math.min(damage, Math.max(0, to.hp));
		to.hp -= damage;
		actions.push({ type: 'attack', from: from.id, to: to.id, damage });
		return damage - dealt;
	};

	let round = 0;
	while (lines.attacker.length && lines.defender.length && round < MAX_ROUNDS) {
		round++;
		const actions: FightAction[] = [];
		for (const s of ['attacker', 'defender'] as Side[]) for (const c of lines[s]) if (has(c, 'rampage')) c.attack++;

		const enemy: Side = side === 'attacker' ? 'defender' : 'attacker';
		const me = lines[side][0];
		const foes = lines[enemy];
		const taunt = foes.find((c) => has(c, 'taunt'));
		const target = taunt ?? (has(me, 'sniper') ? foes[foes.length - 1] : foes[0]);

		if (me.attack > 0) {
			let left = hurt(me, target, me.attack, actions);
			const back = thorns(target);
			if (back > 0) {
				me.hp -= back;
				actions.push({ type: 'thorns', from: target.id, to: me.id, damage: back });
			}
			const dead = target.hp <= 0;
			const idx = foes.indexOf(target);
			if (dead) bury(enemy, target, actions);
			// Pierce: what's left goes to the card that stood behind the target.
			if (dead && left > 0 && has(me, 'pierce')) {
				const next = foes[Math.min(idx, foes.length - 1)];
				if (next && next !== target) {
					left = hurt(me, next, left, actions);
					if (next.hp <= 0) bury(enemy, next, actions);
				}
			}
			if (me.hp <= 0) bury(side, me, actions);
		}
		rounds.push({ round, side, actions, attacker: copy(lines.attacker), defender: copy(lines.defender) });
		side = enemy;
	}

	let winner: Side;
	if (lines.attacker.length && !lines.defender.length) winner = 'attacker';
	else if (!lines.attacker.length) winner = 'defender';
	else {
		// Round limit: more cards wins, then more HP; a tie holds for the defender.
		const hp = (l: Card[]) => l.reduce((s, c) => s + c.hp, 0);
		const a = lines.attacker.length * 1e6 + hp(lines.attacker);
		const d = lines.defender.length * 1e6 + hp(lines.defender);
		winner = a > d ? 'attacker' : 'defender';
	}
	return { winner, rounds, attacker: lines.attacker, defender: lines.defender };
}
