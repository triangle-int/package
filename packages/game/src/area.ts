import { distance, type Coords } from './geo';

/**
 * Where the game can be played. While the player base is small, everyone is
 * kept in one city so the map doesn't feel empty. The server reads the list
 * from the PostHog feature flag `play-area` (its JSON payload), so it can be
 * widened without a deploy. An empty list means the whole world is open.
 */
export type PlayArea = { name: string; lat: number; lng: number; radiusM: number };

/**
 * Moscow inside the MKAD and a ring around it, reaching all four airports
 * (Sheremetyevo, Domodedovo, Vnukovo, Zhukovsky are 26 to 40 km from the centre).
 */
export const MOSCOW: PlayArea = { name: 'Moscow', lat: 55.752, lng: 37.6178, radiusM: 45_000 };

/** True if the point is inside one of the areas, or if no areas are set (the whole world). */
export function inPlayArea(areas: PlayArea[], at: Coords): boolean {
	return areas.length === 0 || areas.some((a) => distance(a, at) <= a.radiusM);
}

/**
 * Reads a flag payload: `{ "areas": [PlayArea, ...] }` or a bare list. Anything
 * malformed falls back to Moscow, so a typo in PostHog can't open the whole world.
 */
export function parsePlayAreas(payload: unknown): PlayArea[] {
	let v = payload;
	if (typeof v === 'string') {
		try {
			v = JSON.parse(v);
		} catch {
			return [MOSCOW];
		}
	}
	const list = Array.isArray(v) ? v : (v as { areas?: unknown } | null)?.areas;
	if (!Array.isArray(list)) return [MOSCOW];
	const ok = list.filter(
		(a): a is PlayArea =>
			!!a &&
			typeof a.name === 'string' &&
			Number.isFinite(a.lat) &&
			Number.isFinite(a.lng) &&
			Number.isFinite(a.radiusM) &&
			a.radiusM > 0
	);
	return ok.length ? ok : [MOSCOW];
}
