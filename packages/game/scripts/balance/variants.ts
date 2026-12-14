// Milestones and strategies for the current numbers (rebalance B, 2026-12-14). Run:
//   bun packages/game/scripts/balance/variants.ts              # strategies over 30 days
//   bun packages/game/scripts/balance/variants.ts --milestones # days until each business level
// To try a change, add a Variant with the numbers overridden, e.g.
//   { ...baseline, name: 'faster caves', cavePerMin: 40 }
import { PROFILES, baseline, fmt, setMaxPayback, simulate, type Variant } from './sim';

export const VARIANTS: Variant[] = [baseline];

function milestones() {
	setMaxPayback(60 * 1440);
	console.log('Days until the best business reaches a level (180 days, players take paybacks up to 60 days)');
	for (const v of VARIANTS)
		for (const p of PROFILES) {
			const r = simulate(v, p, 'greedy', 180);
			const when = (L: number) => r.find((d) => d.topLevel >= L)?.day ?? '-';
			console.log(
				`${v.name.padEnd(8)} ${p.name.padEnd(7)} L10 d${when(10)} L20 d${when(20)} L30 d${when(30)} L50 d${when(50)} L75 d${when(75)} L100 d${when(100)} | income d7 ${fmt(r[6].perMin)} d30 ${fmt(r[29].perMin)} d90 ${fmt(r[89].perMin)}/min, cash d90 $${fmt(r[89].money)}, biz ${r[89].businesses}`
			);
		}
}

if (import.meta.main && process.argv.includes('--milestones')) milestones();
else if (import.meta.main) {
	const days = [1, 3, 7, 14, 30];
	for (const v of VARIANTS) {
		console.log(`== ${v.name}`);
		for (const p of PROFILES)
			for (const s of ['greedy', 'wide', 'caves'] as const) {
				const r = simulate(v, p, s, 30);
				console.log(
					`${p.name.padEnd(7)} ${s.padEnd(6)} ` +
						days
							.map((d) => {
								const x = r[d - 1];
								const share = Math.round((100 * x.caveIncome) / (x.caveIncome + x.bizIncome + 1));
								return `d${d} ${fmt(x.perMin)}/min $${fmt(x.money)} lv${x.level} biz${x.businesses} L${x.topLevel} cave${share}%`;
							})
							.join(' | ')
				);
			}
	}
}
