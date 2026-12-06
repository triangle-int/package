import type { Map as MapLibre } from 'maplibre-gl';

/**
 * Street addresses for the taxi screen, read from the map tiles we already
 * have (OpenMapTiles' housenumber and transportation_name layers), so there's
 * no geocoding service to call. Only works where tiles are loaded, which is
 * where the player is looking.
 */
let map: MapLibre | null = null;
export const setPlacesMap = (m: MapLibre | null) => (map = m);

type LL = { lat: number; lng: number };
type Pos = [number, number];

// Metres on a small local flat projection: plenty for "which street is nearest".
function flat(at: LL) {
	const k = Math.cos((at.lat * Math.PI) / 180) * 111_320;
	return (p: Pos) => [(p[0] - at.lng) * k, (p[1] - at.lat) * 111_320] as const;
}

function segDist(a: readonly [number, number], b: readonly [number, number]) {
	const [ax, ay] = a, [bx, by] = b;
	const dx = bx - ax, dy = by - ay;
	const len = dx * dx + dy * dy;
	const t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0;
	return Math.hypot(ax + t * dx, ay + t * dy);
}

function lines(g: { type: string; coordinates?: unknown }): Pos[][] {
	if (g.type === 'LineString') return [g.coordinates as Pos[]];
	if (g.type === 'MultiLineString') return g.coordinates as Pos[][];
	return [];
}

/** "Tverskaya Street, 12", "Tverskaya Street", or null when nothing is near. */
export function addressAt(at: LL, maxM = 120): string | null {
	if (!map?.getSource('omt')) return null;
	const xy = flat(at);
	let street: string | null = null;
	let best = maxM;
	for (const f of map.querySourceFeatures('omt', { sourceLayer: 'transportation_name' })) {
		const name = (f.properties?.name ?? f.properties?.name_en) as string | undefined;
		if (!name) continue;
		for (const line of lines(f.geometry))
			for (let i = 1; i < line.length; i++) {
				const d = segDist(xy(line[i - 1]), xy(line[i]));
				if (d < best) {
					best = d;
					street = name;
				}
			}
	}
	if (!street) return null;
	let house: string | null = null;
	let houseM = 40;
	for (const f of map.querySourceFeatures('omt', { sourceLayer: 'housenumber' })) {
		const g = f.geometry as { type: string; coordinates?: unknown };
		if (g.type !== 'Point') continue;
		const [x, y] = xy(g.coordinates as Pos);
		const d = Math.hypot(x, y);
		if (d < houseM) {
			houseM = d;
			house = String(f.properties?.housenumber ?? '') || null;
		}
	}
	return house ? `${street}, ${house}` : street;
}
