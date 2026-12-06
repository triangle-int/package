import { decodePath, distance, encodePath, pathLength, simplifyPath, type Coords, type Path } from "@package/game";

/**
 * Road routes from a self-hosted Valhalla (see infra/router). Set ROUTER_URL to
 * its base URL, e.g. http://packagegame-router.internal:8002 on Fly's private
 * network. Without it, or when it fails or finds no road, trips fall back to a
 * straight line, so the game never waits on the router.
 */
const base = () => process.env.ROUTER_URL?.replace(/\/$/, "");
const TIMEOUT_MS = 2500;
/** After the router fails to answer, go straight for a while instead of waiting on it each time. */
const BACKOFF_MS = 30_000;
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

export async function roadRoute(from: Coords, to: Coords): Promise<Road | null> {
  if (!base() || distance(from, to) < 1 || Date.now() < downUntil) return null;
  const k = key(from, to);
  if (cache.has(k)) return cache.get(k)!;
  const road = await ask(from, to);
  // Don't remember a failure (router down or slow); "no road here" is kept.
  if (!road && Date.now() < downUntil) return null;
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
  cache.set(k, road);
  return road;
}

async function ask(from: Coords, to: Coords): Promise<Road | null> {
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
    console.log(`[router] ${(e as Error).message}`);
    downUntil = Date.now() + BACKOFF_MS;
    return null;
  }
}

export const routerOn = () => !!base();
