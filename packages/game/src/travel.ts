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

export type Quote = { mode: 'taxi' | 'plane'; metres: number; cost: number; seconds: number };

export function taxiQuote(from: Coords, to: Coords): Quote {
	const metres = distance(from, to);
	const km = metres / 1000;
	return {
		mode: 'taxi',
		metres,
		cost: Math.max(TAXI.min, Math.round(km * TAXI.perKm)),
		seconds: Math.max(30, Math.round((km / TAXI.kmh) * 3600))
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

/** Where a trip is now, from its start, end and times. */
export function travelPosition(
	t: { from: Coords; to: Coords; departsAt: number; arrivesAt: number },
	now = Date.now()
): Coords {
	const k = Math.min(1, Math.max(0, (now - t.departsAt) / (t.arrivesAt - t.departsAt || 1)));
	return { lat: t.from.lat + (t.to.lat - t.from.lat) * k, lng: t.from.lng + (t.to.lng - t.from.lng) * k };
}
