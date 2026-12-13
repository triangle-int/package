// Side tables: upgraders vs buying from the State, and what delivery costs next to the goods' value.
//   bun packages/game/scripts/balance/tables.ts
import { CAVE, config, soloBuyPrice, soloSellPrice, truckRoute, UPGRADE_RATIO } from '../../src';

const g = 3; // middle group
console.log('Tier | State sell | State buy | made from tier 1 by upgraders (3:1), at sell value | (2:1)');
for (let t = 1; t <= 8; t++) {
	const viaUp = UPGRADE_RATIO ** (t - 1) * soloSellPrice(g, 1);
	const via2 = 2 ** (t - 1) * soloSellPrice(g, 1);
	console.log(`${t} | ${soloSellPrice(g, t)} | ${soloBuyPrice(g, t)} | ${viaUp} (${(viaUp / soloBuyPrice(g, t)).toFixed(2)}x buy) | ${via2} (${(via2 / soloBuyPrice(g, t)).toFixed(2)}x buy)`);
}

const costs = [...config.trucksCost];
costs[0] = 0.05; // doggy after PR 161
console.log('\nDelivery, $ per unit (and % of a tier 1 good at State sell) for 100 units');
for (const km of [1, 3, 10, 20]) {
	const row = [0, 1, 2].map((type) => {
		const perTruck = Math.ceil(km * 1000 * costs[type]);
		const per = (perTruck * Math.ceil(100 / config.truckCapacity[type])) / 100;
		const mins = (km * 1000) / config.truckSpeed[type] / 60;
		return `${['doggy', 'truck', 'plane'][type]} $${per.toFixed(1)} (${Math.round((100 * per) / soloSellPrice(g, 1))}%) ${mins.toFixed(1)} min`;
	});
	console.log(`${km} km: ${row.join(' | ')}`);
}
void truckRoute;

const caveMin = CAVE.perMinute * soloSellPrice(g, 1);
console.log(`\nCave: $${CAVE.claimCost} claim, ${CAVE.perMinute}/min x $${soloSellPrice(g, 1)} = $${caveMin}/min, = ${Math.round(caveMin / config.businessMoneyPerMinute[0])} level 1 businesses; reserve worth $${CAVE.reserve * soloSellPrice(g, 1)}`);
console.log(`Level 1 business: $${config.businessCosts[0]} for $${config.businessMoneyPerMinute[0]}/min = pays back in ${Math.round(config.businessCosts[0] / config.businessMoneyPerMinute[0])} min`);
console.log(`Upgrade 1->2: ${config.businessCosts[1]} goods for +$${config.businessMoneyPerMinute[1] - config.businessMoneyPerMinute[0]}/min`);
