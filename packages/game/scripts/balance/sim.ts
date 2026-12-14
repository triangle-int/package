// Economy simulator: plays one player through the game's real rules and numbers
// (packages/game config + rules) and reports how money, level and buildings grow.
//
//   bun packages/game/scripts/balance/sim.ts            # baseline report
//   bun packages/game/scripts/balance/sim.ts --variant=caps
//
// It is a model, not the server: one player, every business at a level is the same,
// a session collects everything (satellites), caves are always free nearby.
import { CAVE, addExperience, businessBuildCost, businessUpgradeExp, config, resources } from '../../src';

export type Variant = {
	name: string;
	/** Money to build business number n (0-based count already owned). */
	buildCost: (owned: number) => number;
	/** Most businesses a player of `level` may own (Infinity: no cap). */
	maxBusinesses: (level: number) => number;
	/** $/min at business level L (1-based). */
	income: (level: number) => number;
	/** Units to upgrade from L to L+1. */
	upgradeUnits: (level: number) => number;
	/** State sell / buy price of a tier for an average group. */
	sell: (tier: number) => number;
	buy: (tier: number) => number;
	/** Whether cave goods may be sold to the State at all, and the share of the price paid. */
	caveSellShare: number;
	cavePerMin: number;
	caveReserve: number;
	caveClaim: number;
	maxCaves: number;
	/** Delivery $ per unit per metre for the cave haul (doggy). */
	haulPerUnitM: number;
};

const avgGroup = (resources.reduce((s, r) => s + r.group!, 0) / resources.length) | 0; // 3
const base = (g: number, tier: number) => 100 + g * tier * 25;
const tierOf = (level: number) => Math.min(8, Math.floor(level / config.businessLevelsPerResource) + 1);

export const baseline: Variant = {
	name: 'current',
	buildCost: (owned) => businessBuildCost(owned),
	maxBusinesses: () => Infinity,
	income: (l) => config.businessMoneyPerMinute[l - 1],
	upgradeUnits: (l) => config.businessCosts[l],
	sell: (t) => Math.floor(base(avgGroup, t) * 0.7),
	buy: (t) => Math.ceil(base(avgGroup, t) * 2),
	caveSellShare: 1,
	cavePerMin: CAVE.perMinute,
	caveReserve: CAVE.reserve,
	caveClaim: CAVE.claimCost,
	maxCaves: CAVE.maxPerPlayer,
	// Doggy: $ per metre per carrier, spread over its load.
	haulPerUnitM: config.trucksCost[0] / config.truckCapacity[0]
};

export type Profile = { name: string; hours: number[]; actionsPerSession: number };
export const PROFILES: Profile[] = [
	{ name: 'casual', hours: [8, 14, 21], actionsPerSession: 20 },
	{ name: 'active', hours: [8, 10, 12, 14, 16, 18, 20, 22], actionsPerSession: 60 },
	{ name: 'grinder', hours: [...Array(16)].map((_, i) => 7 + i), actionsPerSession: 200 }
];

export type Strategy = 'greedy' | 'wide' | 'tall' | 'caves';

/** Longest payback (minutes) a player still goes for. */
export let MAX_PAYBACK = 7 * 1440;
export const setMaxPayback = (m: number) => (MAX_PAYBACK = m);

type Cave = { left: number; at: number };
type Day = { day: number; money: number; perMin: number; level: number; businesses: number; topLevel: number; byLevel: Record<number, number>; caveIncome: number; bizIncome: number };

export function simulate(v: Variant, prof: Profile, strategy: Strategy, days = 14, haulM = 3000) {
	let money = config.startMoney;
	let level = config.startLevel;
	let xp = 0n;
	const biz: number[] = []; // count per level index
	let owned = 0;
	let caves: Cave[] = [];
	let stock = 0; // tier 1 goods from caves held for upgrades
	let lastCollect = 0;
	let caveIncome = 0;
	let bizIncome = 0;
	const out: Day[] = [];
	const gainXp = (n: number) => ({ level, experience: xp } = addExperience(level, xp, n));
	const perMin = () => biz.reduce((s, n, l) => s + (n ? n * v.income(l) : 0), 0);

	const sessions: number[] = [];
	for (let d = 0; d < days; d++) for (const h of prof.hours) sessions.push(d * 1440 + h * 60);

	for (const t of sessions) {
		// 1. Collect businesses (12 h cap).
		const dt = Math.min(t - lastCollect, config.businessFarmLimitHourds * 60);
		const got = perMin() * (lastCollect === 0 && owned === 0 ? 0 : dt);
		money += got;
		bizIncome += got;
		lastCollect = t;

		// 2. Caves: haul what was dug, sell it (or keep tier 1 for upgrades), replace dug-out caves.
		if (strategy !== 'wide' && strategy !== 'tall' && v.cavePerMin > 0) {
			for (const c of caves) {
				const dug = Math.min(c.left, v.cavePerMin * (t - c.at));
				c.left -= dug;
				c.at = t;
				money -= Math.ceil(dug * haulM * v.haulPerUnitM);
				stock += dug;
			}
			caves = caves.filter((c) => c.left > 0);
			while (caves.length < v.maxCaves && money >= v.caveClaim + 500) {
				money -= v.caveClaim + 300; // claim + taxi there
				caves.push({ left: v.caveReserve, at: t });
				gainXp(config.expForFactory);
			}
		}

		// 3. Spend: best payback first, within this session's taps.
		let actions = prof.actionsPerSession;
		const sellStock = () => {
			const m = Math.floor(stock * v.sell(1) * v.caveSellShare);
			money += m;
			caveIncome += m;
			stock = 0;
		};
		if (strategy === 'caves') sellStock();
		while (actions > 0 && strategy !== 'caves') {
			type Opt = { pay: number; cost: number; perTap: number; units?: number; from?: number; build?: boolean };
			const opts: Opt[] = [];
			if (strategy !== 'tall' || owned < 25)
				if (owned < v.maxBusinesses(level + 1)) {
					const c = v.buildCost(owned);
					opts.push({ pay: c / v.income(1), cost: c, perTap: v.income(1), build: true });
				}
			if (strategy !== 'wide')
				for (let l = 1; l < biz.length; l++) {
					if (!biz[l] || l >= config.businessMoneyPerMinute.length) continue;
					const units = v.upgradeUnits(l);
					const tier = tierOf(l);
					const fromStock = tier === 1 ? Math.min(stock, units) : 0;
					const cost = fromStock * v.sell(1) * v.caveSellShare + (units - fromStock) * v.buy(tier);
					// Look a few upgrades ahead: a weak step is worth taking on the way to a strong one.
					let pay = Infinity;
					let chain = 0;
					let perTap = 0;
					for (let j = 1; j <= 5 && l + j <= config.businessMoneyPerMinute.length; j++) {
						const u = v.upgradeUnits(l + j - 1);
						const tj = tierOf(l + j - 1);
						chain += tj === 1 ? u * v.sell(1) * v.caveSellShare : u * v.buy(tj);
						const p = chain / (v.income(l + j) - v.income(l));
						pay = Math.min(pay, p);
						if (p <= MAX_PAYBACK) perTap = Math.max(perTap, (v.income(l + j) - v.income(l)) / j);
					}
					opts.push({ pay, cost, perTap, units, from: l });
				}
			// A sensible player: of what they can afford and what pays back within 2 days,
			// the biggest income gain per tap, unless it's far worse value than the best deal.
			const ok = opts.filter((o) => o.pay <= MAX_PAYBACK && o.cost <= money + (o.units ? Math.min(stock, o.units) * v.sell(1) : 0) + stock * v.sell(1));
			if (!ok.length) break;
			const gain = (o: Opt) => o.perTap;
			const best = ok.sort((a, b) => gain(b) - gain(a) || a.pay - b.pay)[0];
			if (best.cost > money) sellStock();
			if (best.cost > money + (best.units ? Math.min(stock, best.units) * v.sell(1) : 0)) break;
			if (best.build) {
				money -= best.cost;
				biz[1] = (biz[1] ?? 0) + 1;
				owned++;
				gainXp(config.expForBusiness);
			} else {
				const l = best.from!;
				const tier = tierOf(l);
				const fromStock = tier === 1 ? Math.min(stock, best.units!) : 0;
				stock -= fromStock;
				caveIncome += fromStock * v.sell(1) * v.caveSellShare;
				money -= (best.units! - fromStock) * v.buy(tier);
				biz[l]--;
				biz[l + 1] = (biz[l + 1] ?? 0) + 1;
				gainXp(businessUpgradeExp(l));
			}
			actions--;
		}
		// Cave goods not used for upgrades go to the State.
		if (stock > 0) sellStock();

		if (t % 1440 === prof.hours[prof.hours.length - 1] * 60) {
			const byLevel: Record<number, number> = {};
			biz.forEach((n, l) => n && (byLevel[l] = n));
			out.push({
				day: Math.floor(t / 1440) + 1,
				money: Math.round(money),
				perMin: perMin(),
				level: level + 1,
				businesses: owned,
				topLevel: biz.length - 1,
				byLevel,
				caveIncome: Math.round(caveIncome),
				bizIncome: Math.round(bizIncome)
			});
		}
	}
	return out;
}

export const fmt = (n: number) => {
	const a = Math.abs(n);
	if (a >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
	if (a >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
	if (a >= 1e3) return `${(n / 1e3).toFixed(1)}k`;
	return `${Math.round(n)}`;
};

if (import.meta.main) {
	const days = 14;
	for (const prof of PROFILES)
		for (const s of ['greedy', 'wide', 'tall', 'caves'] as Strategy[]) {
			const r = simulate(baseline, prof, s, days);
			const pick = [r[0], r[2], r[6], r[13]].filter(Boolean);
			console.log(
				`${prof.name.padEnd(7)} ${s.padEnd(6)} ` +
					pick.map((d) => `d${d.day}: $${fmt(d.money)} ${fmt(d.perMin)}/min lv${d.level} biz${d.businesses}(top L${d.topLevel})`).join(' | ')
			);
			const last = r[r.length - 1];
			console.log(`         cave share of earnings (sold or used): ${Math.round((100 * last.caveIncome) / (last.caveIncome + last.bizIncome + 1))}%  levels ${JSON.stringify(last.byLevel)}`);
		}
}
