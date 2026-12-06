import { and, avg, count, eq, inArray } from "drizzle-orm";
import {
  boostedCost,
  businessIncome,
  businessMaxLevel,
  businessNextResourceLevel,
  businessTax,
  businessUpgradeExp,
  businessUpgradeResources,
  cellsInRadius,
  config,
  resourcesOfLevel,
  sample,
} from "@package/game";
import type { Q, Tx } from "../db";
import { building, player } from "../db/schema";
import { fail } from "../http";
import { lockBuilding } from "./buildings";
import { takeFromStorages } from "./inventory";
import { activeBoosters, credit, giveExperience, lockPlayer } from "./player";
import type { Effects } from "./tx";
import { toAreas } from "./events";

export async function taxOf(q: Q, ownerId: string) {
  const [r] = await q
    .select({ n: count(), avg: avg(building.level) })
    .from(building)
    .where(and(eq(building.ownerId, ownerId), eq(building.kind, "business")));
  return businessTax(r.n, Number(r.avg ?? 0));
}

export async function getBusiness(q: Q, id: number) {
  const [b] = await q
    .select({ business: building, owner: { id: player.id, nickname: player.nickname, avatar: player.avatar } })
    .from(building)
    .innerJoin(player, eq(player.id, building.ownerId))
    .where(and(eq(building.id, id), eq(building.kind, "business")));
  if (!b) fail("businessNotFound", 404);
  return { ...b, tax: await taxOf(q, b.owner.id) };
}

/** Collects from the given (owned) businesses in one go. Returns the money earned. */
async function collect(tx: Tx, fx: Effects, ownerId: string, ids: number[]) {
  if (ids.length === 0) return 0;
  const now = new Date();
  const [tax, boosters] = await Promise.all([taxOf(tx, ownerId), activeBoosters(tx, ownerId)]);
  const rows = await tx
    .select({ id: building.id, level: building.level, tickedAt: building.tickedAt, lat: building.lat, lng: building.lng })
    .from(building)
    .where(and(inArray(building.id, ids), eq(building.ownerId, ownerId), eq(building.kind, "business")))
    .for("update");
  let total = 0;
  for (const b of rows) total += businessIncome(b.level, b.tickedAt.getTime(), now.getTime(), tax, boosters);
  await tx.update(building).set({ tickedAt: now }).where(inArray(building.id, rows.map((r) => r.id)));
  await credit(tx, ownerId, total);
  fx.push(() => toAreas(rows, "buildingsChanged", { ids: rows.map((r) => r.id) }));
  return total;
}

export async function collectBusiness(tx: Tx, fx: Effects, playerId: string, id: number) {
  const p = await lockPlayer(tx, playerId);
  await lockBuilding(tx, id, p.id, "business");
  return { money: await collect(tx, fx, p.id, [id]) };
}

export async function upgradeBusiness(tx: Tx, fx: Effects, playerId: string, id: number) {
  const p = await lockPlayer(tx, playerId);
  const b = await lockBuilding(tx, id, p.id, "business");
  if (b.level >= businessMaxLevel) fail("maxLevelReached");
  const boosters = await activeBoosters(tx, p.id);
  await takeFromStorages(tx, p.id, b.upgrade1!, boostedCost(boosters, businessUpgradeResources(b.level)));
  const next = sample(resourcesOfLevel(businessNextResourceLevel(b.level))).name;
  const [updated] = await tx
    .update(building)
    .set({ level: b.level + 1, upgrade1: next })
    .where(eq(building.id, b.id))
    .returning();
  await giveExperience(tx, p, businessUpgradeExp(b.level), fx);
  fx.push(() => toAreas([b], "buildingsChanged", { ids: [b.id] }));
  return updated;
}

/**
 * A satellite collects every business in its radius; a level-n satellite
 * (n > 1) instead triggers the level n-1 satellites in its radius, recursively.
 * Each satellite and business is visited once. Radii are H3 rings.
 */
export async function collectSatellite(tx: Tx, fx: Effects, playerId: string, id: number) {
  const p = await lockPlayer(tx, playerId);
  const root = await lockBuilding(tx, id, p.id, "satellite");
  const seenSatellites = new Set([root.id]);
  const businesses = new Set<number>();
  type Node = { id: number; cell: string; level: number; children?: Node[] };
  const tree: Node = { id: root.id, cell: root.cell, level: root.level };
  const queue = [tree];
  while (queue.length) {
    const s = queue.shift()!;
    const cells = cellsInRadius(s.cell, config.satelliteRadius[s.level - 1]);
    if (s.level > 1) {
      const children = await tx
        .select({ id: building.id, cell: building.cell, level: building.level })
        .from(building)
        .where(
          and(
            eq(building.ownerId, p.id),
            eq(building.kind, "satellite"),
            eq(building.level, s.level - 1),
            inArray(building.cell, cells),
          ),
        );
      s.children = children.filter((c) => !seenSatellites.has(c.id));
      for (const c of s.children) seenSatellites.add(c.id);
      queue.push(...s.children);
      continue;
    }
    const found = await tx
      .select({ id: building.id })
      .from(building)
      .where(and(eq(building.ownerId, p.id), eq(building.kind, "business"), inArray(building.cell, cells)));
    for (const b of found) businesses.add(b.id);
  }
  const money = await collect(tx, fx, p.id, [...businesses]);
  return { money, businesses: businesses.size, tree };
}

