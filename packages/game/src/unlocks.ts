// What opens as you level up. A new player starts with the courier loop (factory,
// trucks, hubs) and businesses; the rest opens one step at a time, so there is
// always a next thing to reach for and day one isn't a wall of systems.

/** The level shown in the app ("Lvl N") at which each feature opens. Players store level N as N - 1. */
export const UNLOCK = {
	/** City orders: hourly delivery races. */
	orders: 2,
	/** The Bazaar: buying from and selling to other players. */
	bazaar: 3,
	/** Satellites that collect your businesses. */
	satellite: 4,
	/** Planes between cities (PLANE.minLevel matches). */
	plane: 5,
	/** The Office: hiring a team, takeovers of rival businesses. */
	office: 6
} as const;

export type Feature = keyof typeof UNLOCK;

export const FEATURE_NAMES: Record<Feature, string> = {
	orders: 'City orders',
	bazaar: 'The Bazaar',
	satellite: 'Satellites',
	plane: 'Planes',
	office: 'The Office'
};

/** Whether a player at stored `level` (0-based) has this feature. */
export const unlocked = (feature: Feature, level: number) => level + 1 >= UNLOCK[feature];

/** Experience for a hub sale: one point per $20 the city paid. */
export const saleExp = (earned: number) => Math.floor(earned / 20);
