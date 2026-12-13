/**
 * Who has PvP: the PostHog feature flag `pvp`, read per player and kept for a
 * minute. Without PostHog (no POSTHOG_KEY: local dev and tests) everyone has it.
 * If PostHog can't be reached, the last answer stays (and a player never seen
 * before doesn't get it), so an outage doesn't open raids on anyone.
 *
 * Only players who have it can build workbenches and walls, send crews, and be
 * raided, so testers never raid players who can't see the feature.
 */
import { eq } from "drizzle-orm";
import { db } from "../db";
import { player } from "../db/schema";

export const PVP_FLAG = "pvp";
const TTL_MS = 60_000;

const cache = new Map<string, { on: boolean; at: number }>();
const loading = new Map<string, Promise<boolean>>();
const forced = new Map<string, boolean>();

async function load(userId: string): Promise<boolean> {
  const key = process.env.POSTHOG_KEY;
  const host = (process.env.POSTHOG_HOST ?? "https://us.i.posthog.com").replace(/\/$/, "");
  const prev = cache.get(userId);
  try {
    // The nickname goes along so the flag can be targeted by nickname in PostHog
    // (release condition: person property "nickname" equals ...), as well as by distinct id.
    const [me] = await db.select({ nickname: player.nickname }).from(player).where(eq(player.id, userId));
    const res = await fetch(`${host}/flags?v=2`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ api_key: key, distinct_id: userId, flag_keys_to_evaluate: [PVP_FLAG], person_properties: me ? { nickname: me.nickname } : {} }),
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as { flags?: Record<string, { enabled?: boolean }> };
    const on = data.flags?.[PVP_FLAG]?.enabled === true;
    cache.set(userId, { on, at: Date.now() });
    if (cache.size > 20_000) cache.delete(cache.keys().next().value!);
    return on;
  } catch (e) {
    console.warn(`[pvp] couldn't read the PostHog flag for ${userId}: ${e}`);
    // Try again in a while; keep whatever we knew.
    cache.set(userId, { on: prev?.on ?? false, at: Date.now() - TTL_MS / 2 });
    return prev?.on ?? false;
  }
}

export async function pvpEnabled(userId: string): Promise<boolean> {
  if (forced.has(userId)) return forced.get(userId)!;
  if (!process.env.POSTHOG_KEY) return true;
  const c = cache.get(userId);
  if (c && Date.now() - c.at < TTL_MS) return c.on;
  let p = loading.get(userId);
  if (!p) {
    p = load(userId).finally(() => loading.delete(userId));
    loading.set(userId, p);
  }
  // A known player gets the last answer at once while it refreshes.
  return c ? c.on : p;
}

/** For tests: turn it on or off for one player, or back to the flag (null). */
export function forcePvpForTest(userId: string, on: boolean | null) {
  if (on === null) forced.delete(userId);
  else forced.set(userId, on);
}
