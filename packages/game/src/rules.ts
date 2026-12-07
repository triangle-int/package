// Pure game rules ported from the original NestJS services. The server is the
// authority; the client imports the same functions to preview costs and timers.
import { BOOSTER, config, items, maxResourceLevel, resources, type BoosterType } from './config';

export type Discriminator = 'business' | 'factory' | 'storage' | 'satellite' | 'market' | 'workshop';

// ---- Economy ----------------------------------------------------------------

/**
 * The courier economy (2026-12-07). Money is made by trucking goods to a city
 * hub (any market), which buys them on arrival. Businesses are where that money
 * goes: they cost money to upgrade and earn while you're away. These factors
 * scale the original game's tables in `config.json`, which stay as they were.
 */
export const ECONOMY = {
	/** Factories make this share of the original game's output. */
	factoryRate: 0.1,
	/** Businesses earn this many times the original income table. */
	businessIncome: 10,
	/** What a hub pays for one level 1 good; level n goods pay hubBase * n^hubExponent. */
	hubBase: 40,
	hubExponent: 1.4,
	/** The state sells goods for this many times what a hub pays. */
	stateMarkup: 3,
	/** Truck cost per metre of straight distance, by truck type. */
	truckCostPerM: [0.02, 0.035, 0.6] as readonly number[],
	/** Upgrades pay for themselves in this many hours, plus this much per level. */
	paybackHours: 2,
	paybackPerLevel: 0.25
} as const;

/** Prices rounded to 2 significant digits, so they read well: 2,700, 23,000, 290,000. */
export const roundPrice = (n: number) => {
	if (n < 100) return Math.max(1, Math.round(n));
	const step = Math.pow(10, Math.floor(Math.log10(n)) - 1);
	return Math.round(n / step) * step;
};

/**
 * Delivery streak: each hub sale within `windowMs` of the last one adds to the streak,
 * and every step past the first pays `step` more, up to `maxSteps` steps (+25%).
 */
export const STREAK = { windowMs: 15 * 60_000, step: 0.05, maxSteps: 5 } as const;
/** The streak after a sale at `now`, given the last sale. */
export const nextStreak = (streak: number, lastAt: number | null, now: number) =>
	lastAt != null && now - lastAt <= STREAK.windowMs ? streak + 1 : 1;
/** Extra share a sale pays at this streak: 0 for the first, 0.05 for the second, up to 0.25. */
export const streakBonus = (streak: number) => Math.min(Math.max(0, streak - 1), STREAK.maxSteps) * STREAK.step;

/** What a city hub pays for one good of `level`. */
export const hubPrice = (level: number) => Math.max(1, Math.round(ECONOMY.hubBase * Math.pow(Math.max(1, level), ECONOMY.hubExponent)));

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
/**
 * Money to upgrade a business from `level`: what the extra income makes back in a few
 * hours, longer the higher it goes (2h at level 1, about a day at level 90).
 */
export const businessUpgradeCost = (level: number) => {
	const gain = businessMoneyPerMinute(level + 1) - businessMoneyPerMinute(level);
	return roundPrice(gain * 60 * (ECONOMY.paybackHours + level * ECONOMY.paybackPerLevel));
};
export const businessMoneyPerMinute = (level: number) => config.businessMoneyPerMinute[level - 1] * ECONOMY.businessIncome;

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
/** What a factory's hour of goods sells for at a hub. */
const factoryHourValue = (level: number) =>
	config.factoryResourcesPerMinute[level - 1] * ECONOMY.factoryRate * 60 * hubPrice(factoryResourceLevel(level));
/** Money to upgrade a factory from `level`: what the extra goods make back in a few hours, like businesses. */
export const factoryUpgradeCost = (level: number) => {
	const gain = Math.max(1, factoryHourValue(level + 1) - factoryHourValue(level));
	return roundPrice(gain * (ECONOMY.paybackHours + level * ECONOMY.paybackPerLevel));
};
export const factoryDailyFee = (level: number) => config.factoryProductionCost[level - 1];
export const factoryPerMinute = (level: number, b: ActiveBoosters) =>
	boostedFactoryProduction(b, config.factoryResourcesPerMinute[level - 1]) * ECONOMY.factoryRate;
export const factoryLimit = (b: ActiveBoosters) => boostedFactoryProduction(b, config.factoryResourcesLimit * ECONOMY.factoryRate);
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
	const costPerTruck = boostedCost(b, Math.ceil(metres * ECONOMY.truckCostPerM[truckType]));
	const trucks = Math.ceil(count / config.truckCapacity[truckType]);
	return { distance: road, duration, costPerTruck, trucks, cost: costPerTruck * trucks };
}

/** Which building pairs a truck can drive between. Factories ship straight to a hub (market). */
export function validRoute(from: Discriminator, to: Discriminator) {
	if (!['factory', 'storage', 'market'].includes(from)) return 'invalidStart';
	if (!['storage', 'market', 'workshop'].includes(to)) return 'invalidDestination';
	if (from === 'market' && to === 'market') return 'invalidTargets';
	return null;
}

// ---- Markets ----------------------------------------------------------------

/**
 * State market: fixed prices against the game itself. The state buys only at a
 * hub (goods trucked to a market), at the hub price, and sells for more.
 */
export const soloSellPrice = (_group: number, level: number) => hubPrice(level);
export const soloBuyPrice = (_group: number, level: number) => hubPrice(level) * ECONOMY.stateMarkup;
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
