import { and, asc, eq, sql } from "drizzle-orm";
import { boosterDurationMs, itemByName } from "@package/game";
import type { Q, Tx } from "../db";
import { booster, building, player } from "../db/schema";
import { fail } from "../http";
import { addToBuilding, takeFromStorages } from "./inventory";
import { lockPlayer } from "./player";

const boosterItem = (name: string) => {
  const item = itemByName.get(name);
  if (!item || item.type !== "booster") fail("notBooster", 400);
  return item!;
};

export const listBoosters = (q: Q, playerId: string) =>
  q.select({ type: booster.type, endsAt: booster.endsAt }).from(booster).where(eq(booster.playerId, playerId));

/** Buys a booster with gems; it goes into the first storage until activated. */
export async function buyBooster(tx: Tx, playerId: string, name: string) {
  const item = boosterItem(name);
  const p = await lockPlayer(tx, playerId);
  const price = BigInt(item.price!);
  if (p.gems < price) fail("notEnoughGems");
  const [storage] = await tx
    .select({ id: building.id })
    .from(building)
    .where(and(eq(building.ownerId, p.id), eq(building.kind, "storage")))
    .orderBy(asc(building.level))
    .limit(1);
  if (!storage) fail("storageNotFound");
  await tx.update(player).set({ gems: sql`${player.gems} - ${price}` }).where(eq(player.id, p.id));
  await addToBuilding(tx, storage.id, name, 1);
}

/** Uses one booster from storage; stacks onto any time left. */
export async function activateBooster(tx: Tx, playerId: string, name: string) {
  boosterItem(name);
  const p = await lockPlayer(tx, playerId);
  await takeFromStorages(tx, p.id, name, 1);
  const now = new Date();
  const [b] = await tx
    .insert(booster)
    .values({ playerId: p.id, type: name, endsAt: new Date(now.getTime() + boosterDurationMs) })
    .onConflictDoUpdate({
      target: [booster.playerId, booster.type],
      set: { endsAt: sql`greatest(${booster.endsAt}, ${now}) + make_interval(secs => ${boosterDurationMs / 1000})` },
    })
    .returning({ type: booster.type, endsAt: booster.endsAt });
  return b;
}
