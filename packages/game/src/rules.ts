// Pure game rules ported from the original NestJS services. The server is the
// authority; the client imports the same functions to preview costs and timers.
import { BOOSTER, config, items, maxResourceLevel, resources, type BoosterType } from './config';

export type Discriminator = 'business' | 'factory' | 'storage' | 'satellite' | 'market' | 'workshop';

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

export const maxFactories = (playerLevel: number) => Math.floor(playerLevel / config.levelsForNextFactory) + 1;
export const maxStorages = (playerLevel: number) =>
	config.storagesLimit + Math.floor(playerLevel / config.levelsForNextStorage);
/** A player may build satellite n+1 only with at least 5 businesses per satellite. */
export const canBuildSatellite = (businesses: number, satellites: number) =>
	businesses / (satellites + 1) >= config.minBusinessPerSattelite;

// ---- Businesses -------------------------------------------------------------

export const businessBuildCost = () => config.businessCosts[0];
export const businessMaxLevel = config.businessCosts.length;
/** Resources needed to upgrade a business from `level` to `level + 1`. */
export const businessUpgradeResources = (level: number) => config.businessCosts[level];
export const businessMoneyPerMinute = (level: number) => config.businessMoneyPerMinute[level - 1];

/** Tax on business income, from the owner's business count and average level. */
export function businessTax(count: number, averageLevel: number) {
	if (count === 0) return 0;
	return Math.max(
		0,
		(count * config.businessCountMultiplier - averageLevel * config.businessAverageMultiplier) *
			config.businessTaxMultiplier
	);
}

/** Money a business has accumulated since `since`, capped at 12 hours. */
export function businessIncome(level: number, since: number, now: number, tax: number, b: ActiveBoosters) {
	const minutes = Math.min((now - since) / 60_000, config.businessFarmLimitHourds * 60);
	return Math.floor(boostedIncome(b, businessMoneyPerMinute(level) * minutes * (1 - tax)));
}

/** Resource level the next upgrade of a business at `currentLevel` asks for (one level per 10 business levels). */
export const businessNextResourceLevel = (currentLevel: number) =>
	Math.floor(Math.min(currentLevel / config.businessLevelsPerResource + 1, maxResourceLevel));

// ---- Factories --------------------------------------------------------------

export const factoryMaxLevel = config.factoryUpgradeCosts.length;
export const factoryUpgradeResources = (level: number) => config.factoryUpgradeCosts[level - 1];
export const factoryDailyFee = (level: number) => config.factoryProductionCost[level - 1];
export const factoryPerMinute = (level: number, b: ActiveBoosters) =>
	boostedFactoryProduction(b, config.factoryResourcesPerMinute[level - 1]);
export const factoryLimit = (b: ActiveBoosters) => boostedFactoryProduction(b, config.factoryResourcesLimit);
export const FACTORY_FEE_INTERVAL_MS = 24 * 3600_000;

/** Units produced between `since` and `now`. */
export const factoryProduced = (level: number, since: number, now: number, b: ActiveBoosters) =>
	Math.floor((factoryPerMinute(level, b) / 60_000) * Math.max(0, now - since));

/** Resource level a factory produces after reaching `newLevel`. */
export const factoryResourceLevel = (newLevel: number) =>
	Math.floor(newLevel / config.factoryLevelsPerResource) + 1;

/** Adds production to a factory stock, respecting the cap (never removes stock above it). */
export function capFactoryStock(current: bigint, added: bigint, limit: number) {
	const cap = BigInt(limit) > current ? BigInt(limit) : current;
	const sum = current + added;
	return sum < cap ? sum : cap;
}

// ---- Trucks -----------------------------------------------------------------

export const TRUCK_TYPES = [0, 1, 2] as const;
export const scheduleIntervalMs = (interval: number) => config.scheduleInterval[interval] * 3600_000;

/** Cost and duration of a delivery over `metres`. */
/**
 * Cost is priced on the straight distance between the buildings (`metres`);
 * the drive takes as long as the road it follows (`roadMetres`, when known).
 */
export function truckRoute(metres: number, truckType: number, count: number, b: ActiveBoosters, roadMetres = metres) {
	const road = Math.max(metres, roadMetres);
	const duration = boostedTruckDuration(b, road / config.truckSpeed[truckType]);
	const costPerTruck = boostedCost(b, Math.ceil(metres * config.trucksCost[truckType]));
	const trucks = Math.ceil(count / config.truckCapacity[truckType]);
	return { distance: road, duration, costPerTruck, trucks, cost: costPerTruck * trucks };
}

/** Which building pairs a truck can drive between. */
export function validRoute(from: Discriminator, to: Discriminator) {
	if (!['factory', 'storage', 'market'].includes(from)) return 'invalidStart';
	if (!['storage', 'market', 'workshop'].includes(to)) return 'invalidDestination';
	if ((from === 'factory' && to === 'market') || (from === 'market' && to === 'market')) return 'invalidTargets';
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
