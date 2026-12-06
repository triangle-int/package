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
import { building, entity, player } from "../db/schema";
import { fail } from "../http";
import { buildingCols, h3ToBig, lockBuilding, publicOwner } from "./entities";
import { toAreas } from "./events";
import { takeFromStorages } from "./inventory";
import { activeBoosters, credit, giveExperience, lockPlayer } from "./player";
import type { Effects } from "./tx";
import { live } from "./live";

export async function taxOf(q: Q, ownerId: string) {
  const [r] = await q
    .select({ n: count(), avg: avg(entity.level) })
    .from(entity)
    .where(and(eq(entity.ownerId, ownerId), eq(entity.kind, "business")));
  return businessTax(r.n, Number(r.avg ?? 0));
}

export async function getBusiness(q: Q, id: number) {
  const [b] = await q
    .select({ business: buildingCols, owner: publicOwner })
    .from(entity)
    .innerJoin(building, eq(building.id, entity.id))
    .innerJoin(player, eq(player.id, entity.ownerId))
    .where(and(eq(entity.id, id), eq(entity.kind, "business")));
  if (!b) fail("businessNotFound", 404);
  return { ...b, tax: await taxOf(q, b.owner.id) };
}

/** Collects from the given (owned) businesses in one go. Returns the money earned. */
async function collect(tx: Tx, fx: Effects, ownerId: string, ids: number[]) {
  if (ids.length === 0) return 0;
  const now = new Date();
  const [tax, boosters] = await Promise.all([taxOf(tx, ownerId), activeBoosters(tx, ownerId)]);
  const rows = await tx
    .select({ id: entity.id, level: entity.level, lat: entity.lat, lng: entity.lng, tickedAt: building.tickedAt })
    .from(entity)
    .innerJoin(building, eq(building.id, entity.id))
    .where(and(inArray(entity.id, ids), eq(entity.ownerId, ownerId), eq(entity.kind, "business")))
    .for("update", { of: building });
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
  await tx.update(entity).set({ level: b.level + 1 }).where(eq(entity.id, b.id));
  await tx.update(building).set({ upgrade1: next }).where(eq(building.id, b.id));
  await giveExperience(tx, p, businessUpgradeExp(b.level), fx);
  fx.push(() => toAreas([b], "buildingsChanged", { ids: [b.id] }));
  fx.push(() => live.changed({ ...b, level: b.level + 1 }));
  return { ...b, level: b.level + 1, upgrade1: next };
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
    const cells = cellsInRadius(s.cell, config.satelliteRadius[s.level - 1]).map(h3ToBig);
    const mine = and(eq(entity.ownerId, p.id), inArray(entity.cell, cells));
    if (s.level > 1) {
      const children = await tx
        .select({ id: entity.id, cell: buildingCols.cell, level: entity.level })
        .from(entity)
        .where(and(mine, eq(entity.kind, "satellite"), eq(entity.level, s.level - 1)));
      s.children = children.filter((c) => !seenSatellites.has(c.id));
      for (const c of s.children) seenSatellites.add(c.id);
      queue.push(...s.children);
      continue;
    }
    const found = await tx.select({ id: entity.id }).from(entity).where(and(mine, eq(entity.kind, "business")));
    for (const b of found) businesses.add(b.id);
  }
  const money = await collect(tx, fx, p.id, [...businesses]);
  return { money, businesses: businesses.size, tree };
}
