import { eq, inArray } from "drizzle-orm";
import { db } from "../db";
import { building, entity, STATIC_KINDS } from "../db/schema";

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
/** A cave, kept apart from the dots: caves show one by one, with their good, at any zoom. */
type CaveRow = { id: number; lat: number; lng: number; owner: string | null; resource: string };

/** How long the in-memory copy may be old before the next request reloads it. */
const TTL_MS = 15_000;
/** Buildings closer than this many screen pixels share one dot. */
const MERGE_PX = 6;
/** Never send more dots than this; the merge distance grows until it fits. */
const MAX_DOTS = 15_000;
/** The most buildings kept in memory. */
const MAX_ROWS = 1_000_000;

let rows: Row[] = [];
let caves: CaveRow[] = [];
let loadedAt = 0;
let loading: Promise<Row[]> | null = null;

/** A building was built, changed hands or removed: the next far view reloads. */
export function farChanged() {
  loadedAt = 0;
}

async function all(): Promise<Row[]> {
  if (Date.now() - loadedAt < TTL_MS) return rows;
  loading ??= db
    .select({ id: entity.id, lat: entity.lat, lng: entity.lng, owner: entity.ownerId, kind: entity.kind, resource: building.resource })
    .from(entity)
    .leftJoin(building, eq(building.id, entity.id))
    .where(inArray(entity.kind, [...STATIC_KINDS]))
    .limit(MAX_ROWS)
    .then((r) => {
      const [c, b] = splitCaves(r);
      rows = b.map((x) => ({ lat: x.lat, lng: x.lng, owner: x.owner, market: x.kind === "market" }));
      caves = c;
      loadedAt = Date.now();
      return rows;
    })
    .finally(() => (loading = null));
  return loading;
}

/** Caves (all of them, free or held) go to their own list; they're not part of the dots. */
export function splitCaves<T extends { id: number; lat: number; lng: number; owner: string | null; kind: string; resource: string | null }>(r: T[]) {
  const c: CaveRow[] = [];
  const b: T[] = [];
  for (const x of r) {
    if (x.kind !== "cave") b.push(x);
    else if (x.resource) c.push({ id: x.id, lat: x.lat, lng: x.lng, owner: x.owner, resource: x.resource });
  }
  return [c, b] as const;
}

export type FarView = { minLat: number; minLng: number; maxLat: number; maxLng: number; zoom: number };
/** [lng, lat, buildings, mine, markets] */
export type FarDot = [number, number, number, number, number];
/** [id, lng, lat, resource, 0 free / 1 mine / 2 someone else's] */
export type FarCave = [number, number, number, string, 0 | 1 | 2];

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

/** Pure part, for tests: every cave in the view, unmerged (there are only a few hundred). */
export function farCaves(list: CaveRow[], v: FarView, me: string | null): FarCave[] {
  return list
    .filter((c) => c.lat >= v.minLat && c.lat <= v.maxLat && c.lng >= v.minLng && c.lng <= v.maxLng)
    .map((c) => [c.id, round(c.lng), round(c.lat), c.resource, !c.owner ? 0 : c.owner === me ? 1 : 2]);
}

export async function farView(v: FarView, me: string | null) {
  const dots = farDots(await all(), v, me);
  return { dots, caves: farCaves(caves, v, me) };
}
