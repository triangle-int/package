import { distance, type Coords } from './geo';

/**
 * Getting around without GPS. A taxi goes anywhere nearby; a plane flies from
 * the city you're in to any other city and lands at its centre. Players whose
 * GPS works can also walk (see `setLocation` on the server).
 *
 * Cities are GeoNames cities with 100k+ people (`cities.json`, CC BY 4.0):
 * [name, country code, lat, lng, population], largest first.
 */
export type CityRow = [name: string, country: string, lat: number, lng: number, population: number];
export type City = { id: number; name: string; country: string; lat: number; lng: number; population: number };

export const city = (rows: CityRow[], id: number): City | null => {
	const r = rows[id];
	return r ? { id, name: r[0], country: r[1], lat: r[2], lng: r[3], population: r[4] } : null;
};

export const TAXI = {
	/** Longest taxi ride. Far enough to cross any city or reach the nearest one. */
	maxM: 60_000,
	perKm: 50,
	min: 100,
	kmh: 60
};

/**
 * Taxi classes, like a real ride-hailing app: pay more to get there faster.
 * Economy is the base TAXI price and speed.
 */
export const TAXI_CLASSES = [
	{ id: 'economy', name: 'Economy', emoji: '🚕', price: 1, kmh: TAXI.kmh },
	{ id: 'comfort', name: 'Comfort', emoji: '🚙', price: 1.6, kmh: 80 },
	{ id: 'express', name: 'Express', emoji: '🏎️', price: 3, kmh: 120 }
] as const;
export type TaxiClass = (typeof TAXI_CLASSES)[number]['id'];
export const taxiClass = (id: string | undefined) => TAXI_CLASSES.find((c) => c.id === id) ?? TAXI_CLASSES[0];

export const PLANE = {
	base: 1000,
	perKm: 2,
	kmh: 900,
	/** Boarding and taxiing, added to every flight. */
	boardingMin: 20
};

/** How far a city reaches from its centre: 10 km for 100k people, up to 40 km for the biggest. */
export function cityRadiusM(population: number) {
	return Math.round(Math.min(40, Math.max(10, 5 + 3 * Math.sqrt(population / 100_000))) * 1000);
}

/** The city whose area you're in (the nearest centre among those that reach you), or null. */
export function cityAt(rows: CityRow[], at: Coords): City | null {
	let best: City | null = null;
	let bestM = Infinity;
	for (let id = 0; id < rows.length; id++) {
		const r = rows[id];
		// Cheap reject before the real distance: 40 km is under 0.4° of latitude.
		if (Math.abs(r[2] - at.lat) > 0.4) continue;
		const m = distance(at, { lat: r[2], lng: r[3] });
		if (m <= cityRadiusM(r[4]) && m < bestM) {
			bestM = m;
			best = city(rows, id);
		}
	}
	return best;
}

/**
 * Where a new player who picked this city appears: a random spot within the
 * inner 30% of its area (3 to 12 km from the centre), uniform over that disc.
 */
export function spawnPoint(c: Coords, population: number, random = Math.random): Coords {
	const r = cityRadiusM(population) * 0.3 * Math.sqrt(random());
	const a = random() * Math.PI * 2;
	const dLat = (r * Math.sin(a)) / 111_320;
	const dLng = (r * Math.cos(a)) / (111_320 * Math.cos((c.lat * Math.PI) / 180));
	return { lat: c.lat + dLat, lng: c.lng + dLng };
}

/**
 * Cities whose name starts with the search, largest first. With no search,
 * the given country's cities come first (a guess at where the player lives).
 */
export function findCities(rows: CityRow[], search: string, opts: { limit?: number; country?: string; skip?: number } = {}): City[] {
	const q = search.trim().toLowerCase();
	const limit = opts.limit ?? 30;
	const out: City[] = [];
	const seen = new Set<number>();
	const add = (pick: (r: CityRow) => boolean) => {
		for (let id = 0; id < rows.length && out.length < limit; id++)
			if (id !== opts.skip && !seen.has(id) && pick(rows[id])) {
				seen.add(id);
				out.push(city(rows, id)!);
			}
	};
	if (q) add((r) => r[0].toLowerCase().startsWith(q));
	else {
		if (opts.country) add((r) => r[1] === opts.country);
		add(() => true);
	}
	return out;
}

export type Quote = { mode: 'taxi' | 'plane'; metres: number; cost: number; seconds: number; class?: TaxiClass };

export function taxiQuote(from: Coords, to: Coords, cls?: string): Quote {
	const c = taxiClass(cls);
	const metres = distance(from, to);
	const km = metres / 1000;
	return {
		mode: 'taxi',
		class: c.id,
		metres,
		cost: Math.round(Math.max(TAXI.min, km * TAXI.perKm) * c.price),
		seconds: Math.max(30, Math.round((km / c.kmh) * 3600))
	};
}

export function planeQuote(from: Coords, to: Coords): Quote {
	const metres = distance(from, to);
	const km = metres / 1000;
	return {
		mode: 'plane',
		metres,
		cost: Math.round(PLANE.base + km * PLANE.perKm),
		seconds: Math.round((km / PLANE.kmh) * 3600 + PLANE.boardingMin * 60)
	};
}

const rad = Math.PI / 180;

/**
 * The point a fraction `k` of the way along the great circle from `a` to `b`:
 * the shortest path over the globe, which is what a plane flies. On the flat
 * map it shows as an arc.
 */
export function greatCirclePoint(a: Coords, b: Coords, k: number): Coords {
	const φ1 = a.lat * rad, λ1 = a.lng * rad, φ2 = b.lat * rad, λ2 = b.lng * rad;
	const d = 2 * Math.asin(Math.sqrt(Math.sin((φ2 - φ1) / 2) ** 2 + Math.cos(φ1) * Math.cos(φ2) * Math.sin((λ2 - λ1) / 2) ** 2));
	if (d < 1e-9) return { lat: a.lat, lng: a.lng };
	const A = Math.sin((1 - k) * d) / Math.sin(d);
	const B = Math.sin(k * d) / Math.sin(d);
	const x = A * Math.cos(φ1) * Math.cos(λ1) + B * Math.cos(φ2) * Math.cos(λ2);
	const y = A * Math.cos(φ1) * Math.sin(λ1) + B * Math.cos(φ2) * Math.sin(λ2);
	const z = A * Math.sin(φ1) + B * Math.sin(φ2);
	return { lat: Math.atan2(z, Math.hypot(x, y)) / rad, lng: Math.atan2(y, x) / rad };
}

/**
 * The great circle as a line for the map, `n` segments. Longitudes are kept
 * continuous (they may pass ±180) so a route over the date line doesn't wrap.
 */
export function greatCircleLine(a: Coords, b: Coords, n = 64): [number, number][] {
	const out: [number, number][] = [];
	for (let i = 0; i <= n; i++) {
		const p = greatCirclePoint(a, b, i / n);
		let lng = p.lng;
		if (out.length) {
			const prev = out[out.length - 1][0];
			while (lng - prev > 180) lng -= 360;
			while (lng - prev < -180) lng += 360;
		}
		out.push([lng, p.lat]);
	}
	return out;
}

/** Compass heading from `a` towards `b`, degrees clockwise from north. */
export function bearing(a: Coords, b: Coords) {
	const φ1 = a.lat * rad, φ2 = b.lat * rad, Δλ = (b.lng - a.lng) * rad;
	const y = Math.sin(Δλ) * Math.cos(φ2);
	const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
	return (Math.atan2(y, x) / rad + 360) % 360;
}

const progress = (t: { departsAt: number; arrivesAt: number }, now: number) =>
	Math.min(1, Math.max(0, (now - t.departsAt) / (t.arrivesAt - t.departsAt || 1)));

/** Where a trip is now, along the great circle from its start to its end. */
export function travelPosition(
	t: { from: Coords; to: Coords; departsAt: number; arrivesAt: number },
	now = Date.now()
): Coords {
	return greatCirclePoint(t.from, t.to, progress(t, now));
}

/** Which way a trip is heading now (it turns along a great circle). */
export function travelHeading(t: { from: Coords; to: Coords; departsAt: number; arrivesAt: number }, now = Date.now()) {
	const k = progress(t, now);
	return bearing(greatCirclePoint(t.from, t.to, Math.min(k, 0.999)), t.to);
}
