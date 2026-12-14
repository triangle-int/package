// Derives config.businessMoneyPerMinute (rebalance B, 2026-12-14): the upgrade into
// level L+1 pays back in 2 + 0.2 * L^2 hours (2 h at level 1, ~3 days at 20, ~2 weeks
// at 40, ~3 months at the top). An upgrade is valued at the State buy price of the tier
// it asks for (middle group), which is what players pay for tier 2 and up.
//   bun packages/game/scripts/balance/derive-income.ts   # prints the JSON array
import { config, soloBuyPrice } from '../../src';

export const START_INCOME = 17;
export const paybackHours = (level: number) => 2 + 0.2 * level * level;
const tierOf = (level: number) => Math.min(8, Math.floor(level / config.businessLevelsPerResource) + 1);
/** Three significant figures, like the table it replaces. */
const round3 = (n: number) => {
	const p = 10 ** Math.max(0, Math.floor(Math.log10(n)) - 2);
	return Math.round(n / p) * p;
};

export function deriveIncome() {
	const levels = config.businessMoneyPerMinute.length;
	const exact = [START_INCOME];
	for (let l = 1; l < levels; l++) {
		const cost = config.businessCosts[l] * soloBuyPrice(3, tierOf(l));
		exact.push(exact[l - 1] + cost / (60 * paybackHours(l)));
	}
	return exact.map(round3);
}

if (import.meta.main) console.log(JSON.stringify(deriveIncome()));
