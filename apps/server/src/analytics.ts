/**
 * Server-side product events for PostHog (project "Package"). Game actions are
 * captured here, not in the browser, so they're counted once and can't be faked
 * or blocked. The distinct id is the player's id (the Supabase user id), which is
 * the id the web app identifies with, so both sides land on the same person.
 *
 * Events are queued in memory and sent in batches. Without POSTHOG_KEY (tests,
 * local dev) nothing is sent. A failed send is logged and dropped: analytics
 * must never slow down or break the game.
 */
const FLUSH_MS = 10_000;
const BATCH_MAX = 100;
const QUEUE_MAX = 5_000;

type Captured = { event: string; distinct_id: string; properties: Record<string, unknown>; timestamp: string };

let queue: Captured[] = [];
let timer: Timer | null = null;

const key = () => process.env.POSTHOG_KEY;
const host = () => (process.env.POSTHOG_HOST ?? "https://us.i.posthog.com").replace(/\/$/, "");

export function capture(distinctId: string, event: string, properties: Record<string, unknown> = {}) {
  if (!key()) return;
  if (queue.length >= QUEUE_MAX) queue.shift();
  queue.push({
    event,
    distinct_id: distinctId,
    // Server events shouldn't create anonymous persons or overwrite the browser's geo.
    properties: { ...properties, $lib: "package-server", $geoip_disable: true },
    timestamp: new Date().toISOString(),
  });
  if (queue.length >= BATCH_MAX) void flush();
  else timer ??= setTimeout(() => void flush(), FLUSH_MS);
}

export async function flush() {
  if (timer) clearTimeout(timer);
  timer = null;
  const api_key = key();
  while (api_key && queue.length) {
    const batch = queue.splice(0, BATCH_MAX);
    try {
      const res = await fetch(`${host()}/batch/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ api_key, batch }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch (e) {
      console.warn(`[analytics] dropped ${batch.length} events: ${e}`);
    }
  }
}

/** For tests: what's waiting to be sent. */
export const pendingEvents = () => queue;

// Fly stops machines with SIGINT/SIGTERM on deploys; send what's left first.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    const done = () => process.exit(0);
    flush().then(done, done);
    setTimeout(done, 3000);
  });
}
