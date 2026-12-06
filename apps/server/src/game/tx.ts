import { db, type Tx } from "../db";

/** Side effects (pushes, socket messages, new jobs' wakeups) that must only run after commit. */
export type Effects = Array<() => unknown>;

export async function inTx<T>(fn: (tx: Tx, fx: Effects) => Promise<T>): Promise<T> {
  const fx: Effects = [];
  const result = await db.transaction((tx) => fn(tx, fx));
  for (const f of fx) {
    try {
      const r = f();
      if (r instanceof Promise) r.catch((e) => console.error("[fx]", e));
    } catch (e) {
      console.error("[fx]", e);
    }
  }
  return result;
}
