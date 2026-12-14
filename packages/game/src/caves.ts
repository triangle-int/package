import { boostedFactoryProduction, type ActiveBoosters } from './rules';

/**
 * Caves: buildings nobody builds. They appear by themselves across the play
 * area, each holding a store of one tier 1 resource. A player claims an
 * unowned cave by going there and paying for it; from then on it digs its
 * resource into its own stock for the owner to truck away. When the store is
 * dug out and the stock is shipped, the cave collapses and a new one appears
 * somewhere else.
 *
 * Tier 1 goods only come from caves; every higher tier comes from upgraders.
 */
export const CAVE = {
	/** Caves kept on the map in each play area. */
	count: 200,
	/** They appear within this distance of the play area's centre (the city, not its outskirts). */
	spreadM: 20_000,
	/** No two caves closer than this. */
	minGapM: 500,
	/** Units a new cave holds. */
	reserve: 20_000,
	/** Units dug per minute while owned (the cave booster speeds it up). Was 100 before the 2026-12-14 rebalance. */
	perMinute: 20,
	/** Money to claim one. */
	claimCost: 5_000,
	/** Caves one player can hold at once. */
	maxPerPlayer: 3
} as const;

export const cavePerMinute = (b: ActiveBoosters) => boostedFactoryProduction(b, CAVE.perMinute);

/** Units dug between `since` and `now`, never more than is left in the cave. */
export const caveDug = (since: number, now: number, left: number, b: ActiveBoosters) =>
	Math.max(0, Math.min(left, Math.floor((cavePerMinute(b) / 60_000) * Math.max(0, now - since))));
