import { and, inArray, sql } from "drizzle-orm";
import { db } from "../db";
import { entity, STATIC_KINDS } from "../db/schema";

/**
 * The far view: every building on the map, at any zoom, like a city's lights seen from a plane.
 *
 * Up close the map loads full buildings for the view (`/api/map`), which needs a small view.
 * Zoomed out, this answers instead: it keeps every building's spot in memory and, for a view of
 * any size, merges the ones that would land within a few pixels of each other into one dot with
 * a count. A sparse area keeps one dot per building; a dense city becomes a few bright dots.
 * So the answer stays small however far out you are.
 */

type Row = { lat: number; lng: number; owner: string | null; market: boolean };

/** How long the in-memory copy may be old before the next request reloads it. */
const TTL_MS = 15_000;
/** Buildings closer than this many screen pixels share one dot. */
const MERGE_PX = 6;
/** Never send more dots than this; the merge distance grows until it fits. */
const MAX_DOTS = 15_000;
/** The most buildings kept in memory. */
const MAX_ROWS = 1_000_000;

let rows: Row[] = [];
let loadedAt = 0;
let loading: Promise<Row[]> | null = null;

/** A building was built, changed hands or removed: the next far view reloads. */
export function farChanged() {
  loadedAt = 0;
}

async function all(): Promise<Row[]> {
  if (Date.now() - loadedAt < TTL_MS) return rows;
  loading ??= db
    .select({ lat: entity.lat, lng: entity.lng, owner: entity.ownerId, kind: entity.kind })
    .from(entity)
    // Free caves are scenery, not anyone's building: they don't count in the far view.
    .where(and(inArray(entity.kind, [...STATIC_KINDS]), sql`not (${entity.kind} = 'cave' and ${entity.ownerId} is null)`))
    .limit(MAX_ROWS)
    .then((r) => {
      rows = r.map((b) => ({ lat: b.lat, lng: b.lng, owner: b.owner, market: b.kind === "market" }));
      loadedAt = Date.now();
      return rows;
    })
    .finally(() => (loading = null));
  return loading;
}

export type FarView = { minLat: number; minLng: number; maxLat: number; maxLng: number; zoom: number };
/** [lng, lat, buildings, mine, markets] */
export type FarDot = [number, number, number, number, number];

// Web Mercator, in pixels of a 512 px world at zoom 0 (MapLibre's tile size).
const mx = (lng: number) => ((lng + 180) / 360) * 512;
const my = (lat: number) => {
  const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 512;
};
const round = (v: number) => Math.round(v * 1e5) / 1e5;

/** Pure part, for tests: merge the rows inside the view into dots. */
export function farDots(list: Row[], v: FarView, me: string | null): FarDot[] {
  const inView = list.filter((b) => b.lat >= v.minLat && b.lat <= v.maxLat && b.lng >= v.minLng && b.lng <= v.maxLng);
  let px = MERGE_PX;
  for (;;) {
    const size = px / 2 ** v.zoom;
    const groups = new Map<string, { lat: number; lng: number; n: number; mine: number; markets: number }>();
    for (const b of inView) {
      const key = `${Math.floor(mx(b.lng) / size)}:${Math.floor(my(b.lat) / size)}`;
      const g = groups.get(key);
      const mine = me !== null && b.owner === me ? 1 : 0;
      const market = b.market ? 1 : 0;
      if (g) {
        g.lat += b.lat;
        g.lng += b.lng;
        g.n++;
        g.mine += mine;
        g.markets += market;
      } else groups.set(key, { lat: b.lat, lng: b.lng, n: 1, mine, markets: market });
    }
    if (groups.size <= MAX_DOTS) return [...groups.values()].map((g) => [round(g.lng / g.n), round(g.lat / g.n), g.n, g.mine, g.markets]);
    px *= 2;
  }
}

export async function farView(v: FarView, me: string | null) {
  return { dots: farDots(await all(), v, me) };
}
