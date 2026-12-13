// City orders and weekly seasons: the competitive layer. The city posts delivery
// orders at real markets; the first truck to arrive with the goods wins the reward
// and season points. Seasons run Monday to Monday, Moscow time, and pay gems to
// the top of each leaderboard.
import { resources } from './config';
import { sample, soloSellPrice } from './rules';

export const CONTRACT = {
	/** Orders the city posts per round, spread over different markets. */
	perRound: 3,
	/** A new round every hour. */
	everyMs: 60 * 60_000,
	/** Each order stays open this long; a truck must arrive before it closes. */
	openMs: 90 * 60_000,
	/** Goods asked for: between these counts, in steps of `step`. */
	minCount: 200,
	maxCount: 600,
	step: 50,
	/** Resource levels the city asks for (low levels, so new players can race too). */
	levels: [1, 2] as readonly number[],
	/** Reward = goods' state market sell value times this. Below the state buy price, so buying to deliver doesn't pay. */
	rewardFactor: 2.5,
	/** Season points for a win, per resource level. */
	pointsPerLevel: 10,
	/** Experience for a win, per resource level. */
	expPerLevel: 50
} as const;

export type ContractDraft = { resource: string; count: number; reward: number; points: number; exp: number };

/** What the city asks for in one order. */
export function draftContract(random = Math.random): ContractDraft {
	const level = sample(CONTRACT.levels, random);
	const r = sample(
		resources.filter((x) => x.level === level),
		random
	);
	const steps = (CONTRACT.maxCount - CONTRACT.minCount) / CONTRACT.step;
	const count = CONTRACT.minCount + Math.floor(random() * (steps + 1)) * CONTRACT.step;
	return { resource: r.name, count, ...contractPay(r.group!, r.level!, count) };
}

export function contractPay(group: number, level: number, count: number) {
	return {
		reward: Math.ceil(count * soloSellPrice(group, level) * CONTRACT.rewardFactor),
		points: level * CONTRACT.pointsPerLevel,
		exp: level * CONTRACT.expPerLevel
	};
}

// ---- Seasons ----------------------------------------------------------------

/** Seasons turn over at Monday 00:00 Moscow time (UTC+3, no daylight saving). */
const MSK_MS = 3 * 3600_000;
const WEEK_MS = 7 * 24 * 3600_000;

/** Start of the season `now` falls in. */
export function seasonStart(now: number) {
	const msk = new Date(now + MSK_MS);
	const day = (msk.getUTCDay() + 6) % 7; // Monday = 0
	const midnight = Date.UTC(msk.getUTCFullYear(), msk.getUTCMonth(), msk.getUTCDate()) - day * 24 * 3600_000;
	return midnight - MSK_MS;
}
export const seasonEnd = (now: number) => seasonStart(now) + WEEK_MS;
/** Season id: its Monday in Moscow, like "2026-12-07". */
export const seasonId = (now: number) => new Date(seasonStart(now) + MSK_MS).toISOString().slice(0, 10);
/** The season before the one `now` falls in. */
export const previousSeasonId = (now: number) => seasonId(seasonStart(now) - 1);

export type Board = 'orders' | 'growth' | 'raids' | 'defense';
export const BOARDS: { id: Board; emoji: string; title: string; what: string; pvp?: boolean }[] = [
	{ id: 'orders', emoji: '🏁', title: 'Orders', what: 'points from city orders won' },
	{ id: 'growth', emoji: '⭐', title: 'Growth', what: 'experience earned' },
	{ id: 'raids', emoji: '💰', title: 'Raids', what: 'dollars stolen in raids', pvp: true },
	{ id: 'defense', emoji: '🛡️', title: 'Defense', what: 'raids held off', pvp: true }
];
/** Gems for places 1 to 10 on each board when a season ends. */
export const SEASON_PRIZES = [150, 100, 70, 50, 40, 30, 25, 20, 15, 10] as const;
export const prizeFor = (place: number) => SEASON_PRIZES[place - 1] ?? 0;
