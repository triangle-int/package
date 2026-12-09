import { distance, type Coords } from './geo';
import { greatCirclePoint, nearestAirports, planeQuote, type AirportRow } from './travel';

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

export type DeliveryLeg = {
	kind: 'truck' | 'plane';
	from: Coords;
	to: Coords;
	seconds: number;
	airport?: string;
	/** Encoded road polyline for a truck leg, added when an order is shown (not stored). */
	route?: string | null;
};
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

/**
 * Where an order on its way is right now, played back from its legs and start time
 * (nothing moves on the server: the goods just arrive at `arrivesAt`). Each truck leg
 * first loads for `DELIVERY.loadMin` at its start, then drives (`k` is how far along
 * the leg it is: follow the leg's road with it when there is one, else a straight line);
 * planes fly the great circle.
 */
export function deliveryPosition(legs: DeliveryLeg[], startedAt: number, now = Date.now()) {
	let t = startedAt;
	for (let i = 0; i < legs.length; i++) {
		const l = legs[i];
		const end = t + l.seconds * 1000;
		if (now < end || i === legs.length - 1) {
			if (l.kind === 'plane') {
				const k = Math.min(1, Math.max(0, (now - t) / Math.max(1, end - t)));
				return { ...greatCirclePoint(l.from, l.to, k), leg: i, k, kind: l.kind, loading: false };
			}
			const load = Math.min(DELIVERY.loadMin * 60_000, l.seconds * 1000);
			const k = Math.min(1, Math.max(0, (now - t - load) / Math.max(1, end - t - load)));
			const at = { lat: l.from.lat + (l.to.lat - l.from.lat) * k, lng: l.from.lng + (l.to.lng - l.from.lng) * k };
			return { ...at, leg: i, k, kind: l.kind, loading: now < t + load };
		}
		t = end;
	}
	return null;
}

// ---- Bazaar feed ---------------------------------------------------------------

/** Posts a shop can make per day. Each post is about one of its listed goods. */
export const FREE_POSTS_PER_DAY = 3;

/**
 * Ready-made post lines (no free text yet, so nothing to moderate).
 * {item}, {market}, {city}, {price} and {count} are filled in from the listing.
 */
export const POST_TEMPLATES = {
	fresh: 'Fresh {item} in stock at {market}',
	deal: '{item} for ${price}, cheaper than most',
	bulk: 'Big batch: {count} {item} ready to go',
	local: 'Local {item} in {city}, no waiting'
} as const;
export type PostTemplate = keyof typeof POST_TEMPLATES;

export function postText(
	t: PostTemplate,
	v: { item: string; market: string | null; city: string | null; price: number; count: number }
) {
	const fill: Record<string, string> = {
		item: v.item.replace(/_/g, ' '),
		market: v.market ?? 'the market',
		city: v.city ?? 'town',
		price: Math.round(v.price).toLocaleString('en'),
		count: Math.round(v.count).toLocaleString('en')
	};
	const s = (POST_TEMPLATES[t] ?? POST_TEMPLATES.fresh).replace(/\{(\w+)\}/g, (_, k: string) => fill[k] ?? '');
	return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Who sees a promoted post at the top of their feed. */
export type PromoAudience = 'city' | 'country' | 'followers';

/**
 * Promotions are paid in game money per hour. The price rises with demand:
 * each other promotion running for the same audience adds `demandStep`.
 */
export const PROMO = {
	hourly: { city: 300, country: 2000, followers: 100 } as Record<PromoAudience, number>,
	/** Followers promotions also cost this much per follower per hour. */
	perFollower: 5,
	demandStep: 0.25,
	minHours: 1,
	maxHours: 12,
	/** Promoted posts take these feed slots (0-based); every 4th slot goes to a new or small shop. */
	slots: [0, 5, 10],
	newShopEvery: 4,
	/** A shop with fewer sales than this, or younger than `newShopDays`, counts as new. */
	newShopSales: 5,
	newShopDays: 7
};

export function promoPrice(audience: PromoAudience, hours: number, running: number, followers = 0) {
	const h = Math.max(PROMO.minHours, Math.min(PROMO.maxHours, Math.round(hours)));
	const base = PROMO.hourly[audience] + (audience === 'followers' ? followers * PROMO.perFollower : 0);
	return Math.round(base * h * (1 + Math.max(0, running) * PROMO.demandStep));
}

/**
 * Lays out a feed: promoted posts in their slots, every `newShopEvery`th slot
 * for a new or small shop, the rest newest first. Lists are used up in order.
 */
export function mixFeed<T>(promoted: T[], fresh: T[], organic: T[], size = 30) {
	const p = [...promoted];
	const f = [...fresh];
	const o = [...organic];
	const out: { post: T; slot: 'promoted' | 'newShop' | 'organic' }[] = [];
	for (let i = 0; out.length < size && (p.length || f.length || o.length); i++) {
		if (PROMO.slots.includes(i) && p.length) out.push({ post: p.shift()!, slot: 'promoted' });
		else if ((i + 1) % PROMO.newShopEvery === 0 && f.length) out.push({ post: f.shift()!, slot: 'newShop' });
		else if (o.length) out.push({ post: o.shift()!, slot: 'organic' });
		else if (f.length) out.push({ post: f.shift()!, slot: 'newShop' });
		else out.push({ post: p.shift()!, slot: 'promoted' });
	}
	return out;
}

// ---- Buy offers ------------------------------------------------------------------

/**
 * Buy offers: a player asks for a good at a price, delivered to a market of
 * their choice. The money is held when the offer is placed; anyone with that
 * good in a market sells into it and is paid at once, and the goods travel to
 * the buyer like any purchase (free, takes time).
 */
export const BIDS = {
	/** Open offers per player. */
	maxOpen: 10,
	/** Most goods one offer can ask for. */
	maxCount: 1_000_000
};
