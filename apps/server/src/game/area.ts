import { inPlayArea, parsePlayAreas, type Coords, type PlayArea } from "@package/game";
import { fail } from "../http";

/**
 * The play area, from the PostHog feature flag `play-area`. Flag on: play is
 * limited to the areas in its JSON payload (Moscow if the payload is missing
 * or broken). Flag off, or PostHog not set up (no POSTHOG_KEY): the whole world.
 *
 * Read every minute and kept in memory; if PostHog can't be reached, the last
 * answer stays, so an outage doesn't open or close the map.
 */
export const PLAY_AREA_FLAG = "play-area";
const REFRESH_MS = 60_000;

let areas: PlayArea[] = [];
let loadedAt = 0;
let loading: Promise<void> | null = null;

async function load() {
  const key = process.env.POSTHOG_KEY;
  if (!key) return;
  const host = (process.env.POSTHOG_HOST ?? "https://us.i.posthog.com").replace(/\/$/, "");
  try {
    const res = await fetch(`${host}/flags?v=2`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ api_key: key, distinct_id: "package-server", flag_keys_to_evaluate: [PLAY_AREA_FLAG] }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as { flags?: Record<string, { enabled?: boolean; metadata?: { payload?: unknown } }> };
    const flag = data.flags?.[PLAY_AREA_FLAG];
    areas = flag?.enabled ? parsePlayAreas(flag.metadata?.payload) : [];
    loadedAt = Date.now();
  } catch (e) {
    console.warn(`[play-area] couldn't read the PostHog flag, keeping the last answer: ${e}`);
    loadedAt = Date.now() - REFRESH_MS / 2; // try again in half a minute
  }
}

/** The current play areas; empty means the whole world. */
export async function playAreas(): Promise<PlayArea[]> {
  if (Date.now() - loadedAt > REFRESH_MS) {
    loading ??= load().finally(() => (loading = null));
    // The first read waits; later ones answer from memory while it refreshes.
    if (loadedAt === 0) await loading;
  }
  return areas;
}

/** Fails with `outsidePlayArea` unless the point is in the play area. */
export async function assertInPlayArea(at: Coords) {
  if (!inPlayArea(await playAreas(), at)) fail("outsidePlayArea");
}

/** For tests. */
export function setPlayAreasForTest(next: PlayArea[]) {
  areas = next;
  loadedAt = Date.now() + 1e12;
}
