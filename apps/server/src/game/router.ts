import { decodePath, distance, encodePath, pathLength, simplifyPath, type Coords, type Path } from "@package/game";

/**
 * Road routes from a self-hosted Valhalla (see infra/router). Set ROUTER_URL to
 * its base URL, e.g. http://packagegame-router.internal:8002 on Fly's private
 * network. Without it, or when it fails or finds no road, trips fall back to a
 * straight line, so the game never waits on the router.
 */
const base = () => process.env.ROUTER_URL?.replace(/\/$/, "");
/**
 * The router serves 4.7 GB of tiles from a 1 GB machine, so the first route
 * in an area it hasn't touched lately reads from disk and can take a few
 * seconds (a cold Moscow route took over 2.5 s). Later ones take ~0.1 s.
 */
const TIMEOUT_MS = 6000;
/** After the router can't be reached at all, go straight for a while instead of waiting on it each time. */
const BACKOFF_MS = 10_000;
let downUntil = 0;

export type Road = {
  /** Encoded polyline (precision 5) from the start to the end, for clients. */
  route: string;
  path: Path;
  metres: number;
};

// Quotes and sends ask for the same route a moment apart, and schedules repeat
// the same building pair, so keep recent answers. Keyed to ~1 m.
const cache = new Map<string, Road | null>();
const CACHE_MAX = 5000;
const key = (a: Coords, b: Coords) => [a.lat, a.lng, b.lat, b.lng].map((n) => n.toFixed(5)).join(",");

/**
 * `avoid`: areas the road must not enter (closed rings of [lng, lat]), such as
 * other players' walls. With them, null also means every road is blocked.
 */
export async function roadRoute(from: Coords, to: Coords, avoid: Path[] = []): Promise<Road | null> {
  if (!base() || distance(from, to) < 1 || Date.now() < downUntil) return null;
  const k = key(from, to) + (avoid.length ? `|${Bun.hash(JSON.stringify(avoid))}` : "");
  if (cache.has(k)) return cache.get(k)!;
  const road = await ask(from, to, avoid);
  // Don't remember a failure (router down or slow); "no road here" (null) is kept.
  if (road === undefined) return null;
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
  cache.set(k, road);
  return road;
}

/** A road, null when there is no road between the points, undefined when the router failed. */
async function ask(from: Coords, to: Coords, avoid: Path[]): Promise<Road | null | undefined> {
  try {
    const res = await fetch(`${base()}/route`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        locations: [
          { lat: from.lat, lon: from.lng },
          { lat: to.lat, lon: to.lng },
        ],
        costing: "auto",
        ...(avoid.length ? { exclude_polygons: avoid } : {}),
        directions_type: "none",
        units: "kilometers",
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      // 400 with "No path could be found" is normal (islands, no roads nearby).
      if (res.status >= 500) {
        console.log(`[router] ${res.status} ${await res.text().catch(() => "")}`);
        downUntil = Date.now() + BACKOFF_MS;
        return undefined;
      }
      return null;
    }
    const body = (await res.json()) as { trip?: { legs?: { shape: string }[] } };
    const legs = body.trip?.legs ?? [];
    if (!legs.length) return null;
    const raw: Path = legs.flatMap((l) => decodePath(l.shape, 6));
    // The road starts and ends at the nearest street; join it to the exact points.
    const path = simplifyPath([[from.lng, from.lat], ...raw, [to.lng, to.lat]]);
    return { route: encodePath(path), path, metres: pathLength(path) };
  } catch (e) {
    const err = e as Error;
    console.log(`[router] ${err.name}: ${err.message}`);
    // A slow answer only costs this one trip; an unreachable router is skipped for a while.
    if (err.name !== "TimeoutError") downUntil = Date.now() + BACKOFF_MS;
    return undefined;
  }
}

export const routerOn = () => !!base();

/**
 * Whether a drivable road passes within `metres` of a point: true or false,
 * or null when the router is off or didn't answer (callers then let it be).
 */
export async function roadNear(at: Coords, metres: number): Promise<boolean | null> {
  if (!base() || Date.now() < downUntil) return null;
  try {
    const res = await fetch(`${base()}/locate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ locations: [{ lat: at.lat, lon: at.lng, radius: metres }], costing: "auto", verbose: false }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      if (res.status >= 500) return null;
      // No road within the radius comes back as a 400 for some builds.
      return false;
    }
    const body = (await res.json()) as { edges?: { correlated_lat: number; correlated_lon: number }[] | null }[];
    const edges = body[0]?.edges ?? [];
    return edges.some((e) => distance(at, { lat: e.correlated_lat, lng: e.correlated_lon }) <= metres);
  } catch (e) {
    console.log(`[router] locate ${(e as Error).name}: ${(e as Error).message}`);
    return null;
  }
}

/**
 * Keeps the play area's roads in the router's memory: one route across
 * central Moscow on start and every few minutes, so players don't pay the
 * cold read. Skips the cache on purpose.
 */
const WARM: [Coords, Coords][] = [
  [{ lat: 55.752, lng: 37.592 }, { lat: 55.687, lng: 37.76 }],
  [{ lat: 55.83, lng: 37.48 }, { lat: 55.66, lng: 37.55 }],
  [{ lat: 55.79, lng: 37.75 }, { lat: 55.74, lng: 37.42 }],
];
export function warmRouter(everyMs = 5 * 60_000) {
  if (!base()) return;
  const run = async () => {
    for (const [a, b] of WARM) await ask(a, b, []);
  };
  run();
  setInterval(run, everyMs).unref?.();
}
