import raw from './config.json';

// Game balance, carried over unchanged from the original game (game-config.json).
// Misspelled keys are kept so the numbers stay easy to diff against the old repo.
export const config = raw;
export type GameConfig = typeof raw;

export type Item = (typeof raw.items)[number] & {
	group?: number;
	level?: number;
	color?: string;
	price?: number;
	description?: string;
};
export const items = raw.items as Item[];
export const resources = items.filter((i) => i.type === 'resource');
export const boosterItems = items.filter((i) => i.type === 'booster');
export const itemByName = new Map(items.map((i) => [i.name, i]));

export const maxResourceGroup = Math.max(...resources.map((r) => r.group!));
export const maxResourceLevel = Math.max(...resources.map((r) => r.level!));

export type BoosterType = (typeof raw.boosterTypes)[keyof typeof raw.boosterTypes];
export const BOOSTER = raw.boosterTypes;

/** Truck types: 0 doggy, 1 truck, 2 plane. */
export const TRUCK_NAMES = ['doggy', 'truck', 'plane'] as const;
export const TRUCK_EMOJI = ['🦮', '🚚', '🛩'] as const;
/** Planes fly straight over the city: no roads, no gas stations. */
export const truckFlies = (type: number) => TRUCK_NAMES[type] === 'plane';
export const truckLabel = (type: number) => [TRUCK_EMOJI[type] ?? '🚚', TRUCK_NAMES[type] ?? 'truck'] as const;
