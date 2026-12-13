// Rebalance options to compare against today's numbers. Run:
//   bun packages/game/scripts/balance/variants.ts
import { config } from '../../src';
import { PROFILES, baseline, fmt, setMaxPayback, simulate, type Variant } from './sim';

const levels = config.businessMoneyPerMinute.length;
const tierOf = (level: number) => Math.min(8, Math.floor(level / config.businessLevelsPerResource) + 1);

/** Income curve where the upgrade into level L+1 pays back in `payback(L)` minutes at State buy prices. */
function deriveIncome(v: Variant, start: number, payback: (level: number) => number) {
	const inc = [start];
	for (let l = 1; l < levels; l++) {
		const cost = v.upgradeUnits(l) * v.buy(tierOf(l));
		inc.push(Math.round(inc[l - 1] + cost / payback(l)));
	}
	return (l: number) => inc[l - 1];
}

// 1. Patch the leaks: each business costs 5% more than the last, the first upgrade
//    is worth doing, caves dig a fifth as fast (and planes cost 1 $/m, not 8). Late-game curve unchanged.
const patch: Variant = {
	...baseline,
	name: 'patch',
	buildCost: (n) => Math.round(1000 * 1.05 ** n),
	income: (l) => (l === 2 ? 34 : baseline.income(l)),
	cavePerMin: 20
};

// 2. Patch + steady curve: upgrade payback grows with level, from 2 h at level 1 to
//    ~3 days at 20, 2 weeks at 40 and ~3 months at the top (priced at State buy, what players pay).
export const steadyPaybackH = (l: number) => 2 + 0.2 * l * l;
const steady: Variant = { ...patch, name: 'steady' };
steady.income = deriveIncome(steady, 17, (l) => 60 * steadyPaybackH(l));

// 3. Hard caps: businesses limited by player level (10 + 5 per level), caves as today.
const caps: Variant = { ...baseline, name: 'caps', maxBusinesses: (lvl) => 10 + 5 * lvl };

export const VARIANTS = [baseline, patch, steady, caps];

function milestones() {
	setMaxPayback(60 * 1440);
	console.log('Days until the best business reaches a level (180 days, players take paybacks up to 60 days)');
	for (const v of [baseline, patch, steady])
		for (const p of PROFILES) {
			const r = simulate(v, p, "greedy", 180);
			const when = (L: number) => r.find((d) => d.topLevel >= L)?.day ?? '-';
			console.log(
				`${v.name.padEnd(7)} ${p.name.padEnd(7)} L10 d${when(10)} L20 d${when(20)} L30 d${when(30)} L50 d${when(50)} L75 d${when(75)} L100 d${when(100)} | income d7 ${fmt(r[6].perMin)} d30 ${fmt(r[29].perMin)} d90 ${fmt(r[89].perMin)}/min, cash d90 $${fmt(r[89].money)}, biz ${r[89].businesses}`
			);
		}
}

if (import.meta.main && process.argv.includes('--milestones')) milestones();
else if (import.meta.main) {
	const days = [1, 3, 7, 14, 30];
	for (const v of VARIANTS) {
		console.log(`\n== ${v.name}`);
		for (const p of PROFILES) {
			for (const s of ['greedy', 'wide'] as const) {
				const r = simulate(v, p, s, 30);
				console.log(
					`${p.name.padEnd(7)} ${s.padEnd(6)} ` +
						days
							.map((d) => {
								const x = r[d - 1];
								const share = Math.round((100 * x.caveIncome) / (x.caveIncome + x.bizIncome + 1));
								return `d${d} ${fmt(x.perMin)}/min lv${x.level} biz${x.businesses} L${x.topLevel} cave${share}%`;
							})
							.join(' | ')
				);
			}
		}
	}
	console.log('\nsteady income curve:', [1, 2, 3, 5, 10, 11, 20, 30, 40, 60, 99].map((l) => `L${l} ${fmt(steady.income(l))}`).join(' '));
	console.log('today  income curve:', [1, 2, 3, 5, 10, 11, 20, 30, 40, 60, 99].map((l) => `L${l} ${fmt(baseline.income(l))}`).join(' '));
}
