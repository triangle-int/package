import { and, asc, eq, isNull, lte, or, sql } from "drizzle-orm";
import { db, type Tx } from "../db";
import { job } from "../db/schema";
import { inTx, type Effects } from "./tx";

/**
 * Durable job queue in Postgres. Replaces the original in-memory timers, which
 * were lost on every restart. Jobs are claimed with SKIP LOCKED so more than one
 * server can run the worker.
 */
export type JobRow = typeof job.$inferSelect;
/** Returns a Date to run again (recurring jobs), or nothing to finish the job. */
export type JobHandler = (tx: Tx, fx: Effects, payload: any, row: JobRow) => Promise<Date | void>;

const handlers = new Map<string, JobHandler>();
export const onJob = (kind: string, h: JobHandler) => handlers.set(kind, h);

/** Creates or moves a keyed job. */
export async function schedule(tx: Tx, kind: string, key: string, runAt: Date, payload: Record<string, unknown> = {}) {
  await tx
    .insert(job)
    .values({ kind, key, runAt, payload })
    .onConflictDoUpdate({ target: job.key, set: { kind, runAt, payload, attempts: 0, lockedUntil: null } });
}

export async function cancel(tx: Tx, key: string) {
  await tx.delete(job).where(eq(job.key, key));
}

const LOCK_MS = 60_000;
const MAX_ATTEMPTS = 8;

async function claim(limit: number): Promise<JobRow[]> {
  const now = new Date();
  return db.transaction(async (tx) => {
    const due = await tx
      .select()
      .from(job)
      .where(and(lte(job.runAt, now), or(isNull(job.lockedUntil), lte(job.lockedUntil, now))))
      .orderBy(asc(job.runAt))
      .limit(limit)
      .for("update", { skipLocked: true });
    if (due.length === 0) return [];
    await tx
      .update(job)
      .set({ lockedUntil: new Date(now.getTime() + LOCK_MS) })
      .where(sql`${job.id} in (${sql.join(due.map((d) => sql`${d.id}`), sql`, `)})`);
    return due;
  });
}

async function run(row: JobRow) {
  const handler = handlers.get(row.kind);
  try {
    await inTx(async (tx, fx) => {
      // Re-read under lock: the job may have been cancelled or moved meanwhile.
      const [cur] = await tx.select().from(job).where(eq(job.id, row.id)).for("update");
      if (!cur || cur.runAt.getTime() !== row.runAt.getTime()) return;
      const next = handler ? await handler(tx, fx, cur.payload, cur) : undefined;
      if (!handler) console.error(`[jobs] no handler for ${cur.kind}`);
      if (next) await tx.update(job).set({ runAt: next, attempts: 0, lockedUntil: null }).where(eq(job.id, cur.id));
      else await tx.delete(job).where(eq(job.id, cur.id));
    });
  } catch (e) {
    console.error(`[jobs] ${row.kind} ${row.key ?? row.id} failed:`, e);
    const attempts = row.attempts + 1;
    if (attempts >= MAX_ATTEMPTS) await db.delete(job).where(eq(job.id, row.id));
    else
      await db
        .update(job)
        .set({ attempts, lockedUntil: null, runAt: new Date(Date.now() + 2 ** attempts * 1000) })
        .where(eq(job.id, row.id));
  }
}

let timer: Timer | null = null;
let running = false;

/** Runs every due job now (also used by tests). */
export async function drain() {
  if (running) return;
  running = true;
  try {
    for (;;) {
      const batch = await claim(20);
      if (batch.length === 0) break;
      for (const row of batch) await run(row);
    }
  } finally {
    running = false;
  }
}

export function startWorker(intervalMs = 1000) {
  if (timer) return;
  timer = setInterval(() => drain().catch((e) => console.error("[jobs]", e)), intervalMs);
}
export function stopWorker() {
  if (timer) clearInterval(timer);
  timer = null;
}
