import { sql } from "drizzle-orm";
import type { Tx } from "../db";
import { gameClock } from "../db/schema";
import { advanceClashes } from "./clash";
import { advanceCrafts } from "./pvp";
import { inTx, type Effects } from "./tx";

/**
 * The server tick. Every game timer runs on it: while the server is up, each
 * tick moves the game forward by the time since the last one; when the server
 * was down (a gap longer than MAX_GAP_MS), the gap is cut out of game time, so
 * trucks, taxis, planes, crews, letters, boosters, shields, contracts,
 * business income, caves, upgraders and the workbench queue all pick up where
 * they stopped instead of jumping ahead.
 *
 * Timers stored as deadlines (`arrives_at`, `ends_at`, job `run_at`, ...) are
 * pushed back by the gap; timers that count work (the workbench queue) take
 * the tick's time directly. Seasons stay on the calendar.
 */
export const TICK_MS = 1000;
/** A longer gap between ticks means the server (or its database) was down. */
export const MAX_GAP_MS = 5000;

/**
 * Pushes every pending game timer `ms` later. Only timers still running at
 * `since` (the last tick before the outage) move; ones already done stay put.
 */
export async function shiftTimers(tx: Tx, since: Date, ms: number) {
  if (ms <= 0) return;
  const by = sql`make_interval(secs => ${ms / 1000})`;
  const at = since.toISOString();
  await tx.execute(sql`update booster set ends_at = ends_at + ${by} where ends_at > ${at}`);
  await tx.execute(sql`update job set run_at = run_at + ${by} where run_at > ${at} and kind <> 'seasonClose'`);
  await tx.execute(
    sql`update entity set departs_at = departs_at + ${by}, arrives_at = arrives_at + ${by} where arrives_at > ${at} or departs_at > ${at}`,
  );
  // Income, digging and upgrading count from ticked_at: moving it skips the outage.
  await tx.execute(sql`update building set ticked_at = ticked_at + ${by}`);
  await tx.execute(sql`update building set shield_until = shield_until + ${by} where shield_until > ${at}`);
  await tx.execute(sql`update market_order set arrives_at = arrives_at + ${by} where arrives_at > ${at}`);
  await tx.execute(sql`update letter set arrives_at = arrives_at + ${by} where arrives_at > ${at}`);
  await tx.execute(sql`update contract set ends_at = ends_at + ${by} where ends_at > ${at} and winner_id is null`);
  await tx.execute(sql`update raid set arrives_at = arrives_at + ${by} where arrives_at > ${at}`);
  await tx.execute(sql`update truck_schedule set next_at = next_at + ${by} where next_at > ${at}`);
  await tx.execute(sql`update post set promo_until = promo_until + ${by} where promo_until > ${at}`);
}

/**
 * One tick at `now`. Returns how much game time passed (0 if another tick ran
 * less than a tick ago). Safe to run from more than one server: the clock row
 * is locked.
 */
export async function tick(now = new Date()) {
  return inTx(async (tx, fx) => {
    const rows = await tx.execute<{ beat_at: string | Date }>(sql`select beat_at from game_clock where id = 1 for update`);
    const last = rows[0]?.beat_at;
    if (last == null) {
      await tx.insert(gameClock).values({ id: 1, beatAt: now }).onConflictDoNothing();
      return 0;
    }
    const beat = new Date(last);
    const gap = now.getTime() - beat.getTime();
    if (gap < TICK_MS * 0.9) return 0;
    let dt = gap;
    if (gap > MAX_GAP_MS) {
      dt = TICK_MS;
      await shiftTimers(tx, beat, gap - dt);
      console.log(`[tick] server was away ${Math.round((gap - dt) / 1000)}s; game timers moved back`);
    }
    await tx.update(gameClock).set({ beatAt: now }).where(sql`id = 1`);
    await advance(tx, fx, dt, now.getTime());
    return dt;
  });
}

async function advance(tx: Tx, fx: Effects, dt: number, now: number) {
  await advanceCrafts(tx, fx, dt, now);
  await advanceClashes(tx, fx, dt, now);
}

let timer: Timer | null = null;
export function startTicker() {
  if (timer) return;
  timer = setInterval(() => tick().catch((e) => console.error("[tick]", e)), TICK_MS);
}
export function stopTicker() {
  if (timer) clearInterval(timer);
  timer = null;
}
