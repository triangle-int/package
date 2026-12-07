import { and, eq, gt, sql } from "drizzle-orm";
import { addExperience, config } from "@package/game";
import type { Q, Tx } from "../db";
import { ban, booster, player } from "../db/schema";
import { fail } from "../http";
import type { Effects } from "./tx";
import { notify, toUser } from "./events";
import { addGrowth } from "./season";

export type Player = typeof player.$inferSelect;

/** Loads and row-locks the player for the rest of the transaction. */
export async function lockPlayer(tx: Tx, id: string): Promise<Player> {
  const [p] = await tx.select().from(player).where(eq(player.id, id)).for("update");
  if (!p) fail("noAccount", 404);
  return p;
}

export async function getPlayer(q: Q, id: string) {
  const [p] = await q.select().from(player).where(eq(player.id, id));
  return p ?? null;
}

export async function assertNotBanned(q: Q, id: string) {
  const [b] = await q.select().from(ban).where(eq(ban.playerId, id));
  if (b) fail("banned");
}

export async function activeBoosters(q: Q, id: string): Promise<Set<string>> {
  const rows = await q
    .select({ type: booster.type })
    .from(booster)
    .where(and(eq(booster.playerId, id), gt(booster.endsAt, new Date())));
  return new Set(rows.map((r) => r.type));
}

/** Charges money; fails with notEnoughMoney if the (locked) balance is short. */
export async function charge(tx: Tx, p: Player, amount: bigint | number) {
  const a = BigInt(amount);
  if (p.money < a) fail("notEnoughMoney");
  p.money -= a;
  await tx.update(player).set({ money: sql`${player.money} - ${a}` }).where(eq(player.id, p.id));
}

export async function credit(tx: Tx, playerId: string, amount: bigint | number) {
  await tx
    .update(player)
    .set({ money: sql`${player.money} + ${BigInt(amount)}` })
    .where(eq(player.id, playerId));
}

export async function giveExperience(tx: Tx, p: Player, amount: number, fx: Effects) {
  const next = addExperience(p.level, p.experience, amount);
  // Removing experience (demolished buildings) never drops a level, as before; it just can go negative.
  const leveledUp = next.level > p.level;
  p.level = next.level;
  p.experience = next.experience;
  await tx.update(player).set({ level: next.level, experience: next.experience }).where(eq(player.id, p.id));
  await addGrowth(tx, p.id, amount);
  if (leveledUp) {
    fx.push(() => notify(p.id, "Congratulations 🎉", `You reached level ${next.level + 1}`));
    fx.push(() => toUser(p.id, "levelUp", { level: next.level }));
  }
}

/** Starting balance for a new player. */
export const startingPlayer = () => ({
  money: BigInt(config.startMoney),
  gems: BigInt(config.startGems),
  level: config.startLevel,
  experience: BigInt(config.startExperience),
});
