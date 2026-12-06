import { distance, type Coords } from './geo';
import { nearestAirports, planeQuote, type AirportRow } from './travel';

/**
 * Markets stand at real places: OpenStreetMap marketplaces and malls near each
 * city centre (`markets.json`, built by `scripts/markets.py`, data (c)
 * OpenStreetMap contributors, ODbL). Row: [name, lat, lng, cityId].
 *
 * Every market trades every good. A player's goods sit in the market they
 * were delivered to; buying from another market is an order that is carried
 * over for free but takes time: a truck across town, or truck, cargo plane
 * and truck between cities. So local sellers are the quick ones.
 */
export type MarketRow = [name: string, lat: number, lng: number, cityId: number];

export const DELIVERY = {
	/** Cargo trucks between markets. */
	truckKmh: 40,
	/** Roads are longer than the straight line. */
	roadFactor: 1.3,
	/** Loading at the start of each truck leg. */
	loadMin: 10,
	/** Markets of the same city, or closer than this, are served by truck only. */
	truckOnlyM: 80_000
};

export type DeliveryLeg = { kind: 'truck' | 'plane'; from: Coords; to: Coords; seconds: number; airport?: string };
export type DeliveryPlan = { mode: 'here' | 'truck' | 'plane'; seconds: number; legs: DeliveryLeg[] };

const truckLeg = (from: Coords, to: Coords): DeliveryLeg => ({
	kind: 'truck',
	from,
	to,
	seconds: Math.round(DELIVERY.loadMin * 60 + ((distance(from, to) * DELIVERY.roadFactor) / 1000 / DELIVERY.truckKmh) * 3600)
});

/** How goods get from one market to another, and how long it takes. Delivery is free. */
export function deliveryPlan(
	from: Coords & { id: number; cityId?: number | null },
	to: Coords & { id: number; cityId?: number | null },
	airports: AirportRow[]
): DeliveryPlan {
	if (from.id === to.id) return { mode: 'here', seconds: 0, legs: [] };
	const sameCity = from.cityId != null && from.cityId === to.cityId;
	if (sameCity || distance(from, to) < DELIVERY.truckOnlyM) {
		const leg = truckLeg(from, to);
		return { mode: 'truck', seconds: leg.seconds, legs: [leg] };
	}
	const [a] = nearestAirports(airports, from, 1);
	const [b] = nearestAirports(airports, to, 1);
	if (!a || !b || a.id === b.id) {
		const leg = truckLeg(from, to);
		return { mode: 'truck', seconds: leg.seconds, legs: [leg] };
	}
	const legs: DeliveryLeg[] = [
		{ ...truckLeg(from, a), airport: a.id },
		{ kind: 'plane', from: { lat: a.lat, lng: a.lng }, to: { lat: b.lat, lng: b.lng }, seconds: planeQuote(a, b).seconds, airport: b.id },
		truckLeg(b, to)
	];
	return { mode: 'plane', seconds: legs.reduce((s, l) => s + l.seconds, 0), legs };
}

/** Free feed posts a shop gets per day; promoted posts are paid and don't count. */
export const FREE_POSTS_PER_DAY = 3;
