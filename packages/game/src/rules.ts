// Pure game rules ported from the original NestJS services. The server is the
// authority; the client imports the same functions to preview costs and timers.
import { BOOSTER, config, items, maxResourceLevel, resources, type BoosterType } from './config';
import { gasSpeed } from './gas';

export type Discriminator = 'business' | 'upgrader' | 'cave' | 'storage' | 'satellite' | 'market' | 'gas_station' | 'workbench' | 'wall';

// ---- Boosters ---------------------------------------------------------------

/** Active booster types for a player at `now`. */
export type ActiveBoosters = ReadonlySet<BoosterType | string>;

const boosted = (active: ActiveBoosters, type: string, value: number, factor: number) =>
	active.has(type) ? Math.floor(value * factor) : value;

export const boostedCost = (b: ActiveBoosters, cost: number) =>
	boosted(b, BOOSTER.priceDecrease, cost, config.boosterPriceDecreaseFactor);
export const boostedIncome = (b: ActiveBoosters, income: number) =>
	boosted(b, BOOSTER.businessIncome, income, config.boosterIncomeFactor);
export const boostedTruckDuration = (b: ActiveBoosters, seconds: number) =>
	boosted(b, BOOSTER.deliverySpeed, seconds, config.boosterTruckFactor);
export const boostedFactoryProduction = (b: ActiveBoosters, value: number) =>
	boosted(b, BOOSTER.factoryProduction, value, config.boosterFactoryFactor);

export const boosterDurationMs = config.boosterDuration * 3600_000;

// ---- Experience -------------------------------------------------------------

/** Adds experience and rolls over levels. Returns the new level and leftover experience. */
export function addExperience(level: number, experience: bigint, amount: number) {
	let exp = experience + BigInt(amount);
	let lvl = level;
	const table = config.expreienceForLevel;
	while (lvl < table.length && exp >= BigInt(table[lvl])) {
		exp -= BigInt(table[lvl]);
		lvl++;
	}
	return { level: lvl, experience: exp };
}

export const businessUpgradeExp = (level: number) => Math.floor(Math.pow(level, 1.2) * config.expForBusinessUpgrade);

/** Experience removed when a business of `level` is demolished. */
export function businessTotalExp(level: number) {
	let total = config.expForBusiness;
	for (let l = 1; l < level; l++) total += businessUpgradeExp(l);
	return total;
}

// ---- Limits -----------------------------------------------------------------

/**
 * Upgraders a player may own: the first at level 10, one more every 10 levels.
 * Levels as players see them (`player.level` counts from 0 and shows as level 1).
 */
export const maxUpgraders = (playerLevel: number) => Math.floor((playerLevel + 1) / config.levelsForNextFactory);
export const maxStorages = (playerLevel: number) =>
	config.storagesLimit + Math.floor(playerLevel / config.levelsForNextStorage);
/** A player may build satellite n+1 only with at least 5 businesses per satellite. */
export const canBuildSatellite = (businesses: number, satellites: number) =>
	businesses / (satellites + 1) >= config.minBusinessPerSattelite;

// ---- Businesses -------------------------------------------------------------

/** Each business costs this much more than the one before it (5%), so building wide has a limit. */
export const BUSINESS_PRICE_GROWTH = 1.05;
/** Highest build price, so huge counts stay a safe integer. */
const BUSINESS_PRICE_MAX = 1e15;
/** Money to build a business when you already own `owned` of them: $1,000, then 5% more for each. */
export const businessBuildCost = (owned = 0) =>
	Math.min(BUSINESS_PRICE_MAX, Math.round(config.businessCosts[0] * BUSINESS_PRICE_GROWTH ** Math.max(0, owned)));
export const businessMaxLevel = config.businessCosts.length;
/** Resources needed to upgrade a business from `level` to `level + 1`. */
export const businessUpgradeResources = (level: number) => config.businessCosts[level];
export const businessMoneyPerMinute = (level: number) => config.businessMoneyPerMinute[level - 1];

/** Money a business has accumulated since `since`, capped at 12 hours. */
export function businessIncome(level: number, since: number, now: number, b: ActiveBoosters) {
	const minutes = Math.min((now - since) / 60_000, config.businessFarmLimitHourds * 60);
	return Math.floor(boostedIncome(b, businessMoneyPerMinute(level) * minutes));
}

/** Resource level the next upgrade of a business at `currentLevel` asks for (one level per 10 business levels). */
export const businessNextResourceLevel = (currentLevel: number) =>
	Math.floor(Math.min(currentLevel / config.businessLevelsPerResource + 1, maxResourceLevel));

// ---- Upgraders --------------------------------------------------------------

/**
 * An upgrader turns goods into the next tier of the same group: UPGRADE_RATIO
 * of tier N make one of tier N+1 (3 wheels make a kick scooter). Trucks bring
 * it goods; it works through its stock at its speed, making whatever its
 * recipe (`resource`, the output) says. Levels make it faster and unlock
 * higher tiers. It replaced the factory, so it keeps the factory's art,
 * booster, upgrade costs and speed table.
 */
export const UPGRADE_RATIO = 3;
export const upgraderMaxLevel = config.factoryUpgradeCosts.length;
export const upgraderUpgradeResources = (level: number) => config.factoryUpgradeCosts[level - 1];
/** Outputs per minute. A level 1 upgrader eats about what one cave digs. */
export const upgraderPerMinute = (level: number, b: ActiveBoosters) =>
	boostedFactoryProduction(b, Math.max(1, Math.round(config.factoryResourcesPerMinute[level - 1] / UPGRADE_RATIO)));
/** Highest tier an upgrader of `level` can make: tier 2 at level 1, one more every 5 levels. */
export const upgraderMaxTier = (level: number) =>
	Math.min(maxResourceLevel, Math.floor(level / config.factoryLevelsPerResource) + 2);
/** Tier of the goods asked for to upgrade to `newLevel`: ones the upgrader can already make. */
export const upgraderCostTier = (newLevel: number) =>
	Math.min(maxResourceLevel, Math.floor(newLevel / config.factoryLevelsPerResource) + 1);

/**
 * An upgrader's work from `since` to `now` with `inputs` units of its input in stock:
 * how many it made, how far it is into the next one (0..1), and where its clock
 * stands afterwards. While it still has goods for another one the part-made one
 * carries over; with too few goods left it goes idle and the clock is `now`
 * (idle time isn't banked).
 */
export function upgraderWork(level: number, since: number, now: number, inputs: bigint | number, b: ActiveBoosters) {
	const unit = 60_000 / upgraderPerMinute(level, b);
	const can = Math.floor(Number(inputs) / UPGRADE_RATIO);
	const elapsed = Math.max(0, now - since);
	const made = Math.max(0, Math.min(can, Math.floor(elapsed / unit)));
	const busy = made < can;
	return {
		made,
		progress: busy ? Math.min(1, (elapsed - made * unit) / unit) : 0,
		tickedAt: busy ? Math.floor(since + made * unit) : now
	};
}

/** Outputs made between `since` and `now` with `inputs` units of the input in stock. */
export const upgraderMade = (level: number, since: number, now: number, inputs: bigint | number, b: ActiveBoosters) =>
	upgraderWork(level, since, now, inputs, b).made;

/** The input of a recipe: the same group one tier down. Null if `output` can't be made. */
export function recipeInput(output: string) {
	const out = items.find((i) => i.name === output);
	if (!out || out.type !== 'resource' || !out.level || out.level < 2) return null;
	return resources.find((r) => r.group === out.group && r.level === out.level! - 1) ?? null;
}

// ---- Trucks -----------------------------------------------------------------

export const TRUCK_TYPES = [0, 1, 2] as const;
/**
 * How often a repeating delivery goes, in minutes. Schedules store the index into
 * `config.scheduleEvery`, so new choices are appended and never reordered.
 */
export const scheduleMinutes = (interval: number) => config.scheduleEvery[interval];
export const scheduleIntervalMs = (interval: number) => scheduleMinutes(interval) * 60_000;
/** Schedule indices from most to least often, the order the picker shows them in. */
export const scheduleChoices = config.scheduleEvery.map((_, i) => i).sort((a, b) => config.scheduleEvery[a] - config.scheduleEvery[b]);

/**
 * Cost and duration of a delivery. Cost is priced on the straight distance
 * between the buildings (`metres`); the drive takes as long as the road it
 * follows (`roadMetres`, when known), sped up by the gas `stations` on the way.
 */
export function truckRoute(metres: number, truckType: number, count: number, b: ActiveBoosters, roadMetres = metres, stations = 0) {
	const road = Math.max(metres, roadMetres);
	const duration = boostedTruckDuration(b, road / (config.truckSpeed[truckType] * gasSpeed(stations)));
	const costPerTruck = boostedCost(b, Math.ceil(metres * config.trucksCost[truckType]));
	const trucks = Math.ceil(count / config.truckCapacity[truckType]);
	return { distance: road, duration, costPerTruck, trucks, cost: costPerTruck * trucks, stations };
}

/** Which building pairs a truck can drive between. */
export function validRoute(from: Discriminator, to: Discriminator) {
	if (!['cave', 'upgrader', 'storage', 'market'].includes(from)) return 'invalidStart';
	// Workbenches only take goods in (they make units from them).
	if (!['storage', 'upgrader', 'market', 'workbench'].includes(to)) return 'invalidDestination';
	// Goods go through a storage or an upgrader before a market; markets don't ship to each other.
	if (((from === 'cave' || from === 'upgrader') && to === 'market') || (from === 'market' && to === 'market')) return 'invalidTargets';
	return null;
}

// ---- Markets ----------------------------------------------------------------

/** Solo market: fixed prices against the game itself. */
const soloBase = (group: number, level: number) => 100 + group * level * 25;
export const soloBuyPrice = (group: number, level: number) => Math.ceil(soloBase(group, level) * 2);
export const soloSellPrice = (group: number, level: number) => Math.max(1, Math.floor(soloBase(group, level) * 0.7));
export const soloCatalog = () =>
	resources.map((r) => ({
		name: r.name,
		group: r.group!,
		level: r.level!,
		buyPrice: soloBuyPrice(r.group!, r.level!),
		sellPrice: soloSellPrice(r.group!, r.level!)
	}));

export const tradeExp = (resourceLevel: number) => resourceLevel * config.expForTrade;

// ---- Random picks -----------------------------------------------------------

export function sample<T>(list: readonly T[], random = Math.random): T {
	return list[Math.floor(random() * list.length)];
}
export function sampleSize<T>(list: readonly T[], n: number, random = Math.random): T[] {
	const copy = [...list];
	for (let i = copy.length - 1; i > 0; i--) {
		const j = Math.floor(random() * (i + 1));
		[copy[i], copy[j]] = [copy[j], copy[i]];
	}
	return copy.slice(0, n);
}
export const resourcesOfLevel = (level: number) => resources.filter((r) => r.level === level);
export const resourceOf = (group: number, level: number) => resources.find((r) => r.group === group && r.level === level);
export { items };

// ---- Reach ------------------------------------------------------------------

/**
 * Markets a player can ship to or from: within this distance of one of their
 * factories or storages. The original used geohash prefixes of length 4 plus
 * neighbours (roughly 20-40 km depending on latitude); this is the even version.
 */
export const MARKET_REACH_M = 30_000;
/** Largest map view (diagonal, metres) the server returns buildings for. */
export const MAX_VIEW_M = 25_000;
/** Valid nicknames: 3-15 characters, as before. */
export const NICKNAME_RE = /^[\p{L}\p{N}_. -]{3,15}$/u;
/**
 * Players build within this distance of where they are. The original key says
 * km but the app always used it as metres (300 m), and only the app checked it.
 */
export const BUILD_RADIUS_M = config.interactionRadiusKm;
/** Server-side allowance for GPS drift between the last location update and a build. */
export const BUILD_SLACK_M = 150;
