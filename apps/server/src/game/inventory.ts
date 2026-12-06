import { and, asc, eq, gte, inArray, sql } from "drizzle-orm";
import type { Q, Tx } from "../db";
import { building, inventoryItem } from "../db/schema";
import { fail } from "../http";

type Count = bigint | number;

/** Adds stock to a building. With `cap`, stock never grows past max(cap, current) (factories). */
export async function addToBuilding(tx: Tx, buildingId: number, name: string, count: Count, cap?: number) {
  const n = BigInt(count);
  if (n <= 0n) return;
  const next =
    cap == null
      ? sql`${inventoryItem.count} + ${n}`
      : sql`least(${inventoryItem.count} + ${n}, greatest(${BigInt(cap)}::bigint, ${inventoryItem.count}))`;
  await tx
    .insert(inventoryItem)
    .values({ buildingId, name, count: cap == null ? n : n < BigInt(cap) ? n : BigInt(cap) })
    .onConflictDoUpdate({ target: [inventoryItem.buildingId, inventoryItem.name], set: { count: next } });
}

/** Adds to a player's stock at the markets (bought trades, waiting for a truck). */
export async function addToPlayer(tx: Tx, playerId: string, name: string, count: Count) {
  const n = BigInt(count);
  if (n <= 0n) return;
  await tx
    .insert(inventoryItem)
    .values({ playerId, name, count: n })
    .onConflictDoUpdate({
      target: [inventoryItem.playerId, inventoryItem.name],
      set: { count: sql`${inventoryItem.count} + ${n}` },
    });
}

/** Atomically removes stock; fails with `code` if there isn't enough. */
export async function takeFromBuilding(tx: Tx, buildingId: number, name: string, count: Count, code = "notEnoughResources") {
  const n = BigInt(count);
  const rows = await tx
    .update(inventoryItem)
    .set({ count: sql`${inventoryItem.count} - ${n}` })
    .where(and(eq(inventoryItem.buildingId, buildingId), eq(inventoryItem.name, name), gte(inventoryItem.count, n)))
    .returning({ id: inventoryItem.id });
  if (rows.length === 0) fail(code);
}

export async function takeFromPlayer(tx: Tx, playerId: string, name: string, count: Count, code = "notEnoughResources") {
  const n = BigInt(count);
  const rows = await tx
    .update(inventoryItem)
    .set({ count: sql`${inventoryItem.count} - ${n}` })
    .where(and(eq(inventoryItem.playerId, playerId), eq(inventoryItem.name, name), gte(inventoryItem.count, n)))
    .returning({ id: inventoryItem.id });
  if (rows.length === 0) fail(code);
}

/** Removes `count` of `name` across all of a player's storages, oldest storage first. */
export async function takeFromStorages(tx: Tx, playerId: string, name: string, count: Count) {
  let remaining = BigInt(count);
  if (remaining <= 0n) return;
  const rows = await tx
    .select({ id: inventoryItem.id, count: inventoryItem.count })
    .from(inventoryItem)
    .innerJoin(building, eq(building.id, inventoryItem.buildingId))
    .where(and(eq(building.ownerId, playerId), eq(building.kind, "storage"), eq(inventoryItem.name, name)))
    .orderBy(asc(building.id))
    .for("update", { of: inventoryItem });
  const total = rows.reduce((s, r) => s + r.count, 0n);
  if (total < remaining) fail("notEnoughResources");
  for (const r of rows) {
    if (remaining === 0n) break;
    const take = r.count < remaining ? r.count : remaining;
    if (take === 0n) continue;
    await tx.update(inventoryItem).set({ count: sql`${inventoryItem.count} - ${take}` }).where(eq(inventoryItem.id, r.id));
    remaining -= take;
  }
}

/** Totals per item across a player's storages. */
export async function storageTotals(q: Q, playerId: string) {
  const rows = await q
    .select({ name: inventoryItem.name, count: sql<string>`sum(${inventoryItem.count})` })
    .from(inventoryItem)
    .innerJoin(building, eq(building.id, inventoryItem.buildingId))
    .where(and(eq(building.ownerId, playerId), eq(building.kind, "storage")))
    .groupBy(inventoryItem.name);
  return new Map(rows.map((r) => [r.name, BigInt(r.count)]));
}

/** A player's stock: per storage (keyed by storage id) and at the markets. Zero rows are left out. */
export async function playerInventory(q: Q, playerId: string) {
  const storages = await q
    .select({ id: building.id, level: building.level, name: inventoryItem.name, count: inventoryItem.count })
    .from(building)
    .leftJoin(inventoryItem, eq(inventoryItem.buildingId, building.id))
    .where(and(eq(building.ownerId, playerId), eq(building.kind, "storage")))
    .orderBy(asc(building.level));
  const byStorage = new Map<number, { id: number; slot: number; items: { name: string; count: bigint }[] }>();
  for (const r of storages) {
    let s = byStorage.get(r.id);
    if (!s) byStorage.set(r.id, (s = { id: r.id, slot: r.level, items: [] }));
    if (r.name && r.count && r.count > 0n) s.items.push({ name: r.name, count: r.count });
  }
  const market = await q
    .select({ name: inventoryItem.name, count: inventoryItem.count })
    .from(inventoryItem)
    .where(and(eq(inventoryItem.playerId, playerId), sql`${inventoryItem.count} > 0`));
  return { storages: [...byStorage.values()], market };
}

export async function buildingStock(q: Q, ids: number[]) {
  if (ids.length === 0) return [];
  return q
    .select({ buildingId: inventoryItem.buildingId, name: inventoryItem.name, count: inventoryItem.count })
    .from(inventoryItem)
    .where(and(inArray(inventoryItem.buildingId, ids), sql`${inventoryItem.count} > 0`));
}
