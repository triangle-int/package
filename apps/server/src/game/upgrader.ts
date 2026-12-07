import { and, eq } from "drizzle-orm";
import {
  config,
  itemByName,
  recipeInput,
  resourcesOfLevel,
  sampleSize,
  upgraderCostTier,
  upgraderWork,
  upgraderMaxLevel,
  upgraderMaxTier,
  upgraderUpgradeResources,
  UPGRADE_RATIO,
} from "@package/game";
import type { Tx } from "../db";
import { building, entity, inventoryItem, player } from "../db/schema";
import { fail } from "../http";
import { buildingCols, lockBuilding, publicOwner, type Building } from "./entities";
import { toAreas } from "./events";
import { addToBuilding, buildingStock, takeFromBuilding } from "./inventory";
import { onJob } from "./jobs";
import { activeBoosters, giveExperience, lockPlayer } from "./player";
import type { Effects } from "./tx";
import { live } from "./live";

/**
 * Upgraders replaced factories: trucks bring them goods and they turn every
 * UPGRADE_RATIO of one tier into one of the next (see rules.ts). Work is
 * counted lazily: every read or change ticks it up to now first, and so does
 * a truck arriving, so goods only count from the moment they're there.
 */

/** Counts the work done since the last tick. The upgrader row must be locked. */
export async function tickUpgrader(tx: Tx, u: Building, now = new Date()) {
  if (u.kind !== "upgrader") return;
  let tickedAt = now;
  const input = u.resource ? recipeInput(u.resource) : null;
  if (input && u.ownerId) {
    const [have] = await tx
      .select({ count: inventoryItem.count })
      .from(inventoryItem)
      .where(and(eq(inventoryItem.entityId, u.id), eq(inventoryItem.name, input.name)));
    const boosters = await activeBoosters(tx, u.ownerId);
    const w = upgraderWork(u.level, u.tickedAt.getTime(), now.getTime(), have?.count ?? 0n, boosters);
    if (w.made > 0) {
      await takeFromBuilding(tx, u.id, input.name, w.made * UPGRADE_RATIO);
      await addToBuilding(tx, u.id, u.resource!, w.made);
    }
    // A part-made one carries over while there are goods for it; an idle upgrader starts fresh when goods come.
    tickedAt = new Date(w.tickedAt);
  }
  await tx.update(building).set({ tickedAt }).where(eq(building.id, u.id));
  u.tickedAt = tickedAt;
}

export async function getUpgrader(tx: Tx, id: number) {
  const [u] = (await tx
    .select(buildingCols)
    .from(entity)
    .innerJoin(building, eq(building.id, entity.id))
    .where(and(eq(entity.id, id), eq(entity.kind, "upgrader")))
    .for("update", { of: building })) as Building[];
  if (!u) fail("upgraderNotFound", 404);
  await tickUpgrader(tx, u);
  const [owner] = await tx.select(publicOwner).from(player).where(eq(player.id, u.ownerId!));
  const inventory = (await buildingStock(tx, [u.id])).map(({ name, count }) => ({ name, count }));
  return { ...u, owner, inventory };
}

/** Picks what the upgrader makes (the output); it can be changed any time. */
export async function setRecipe(tx: Tx, fx: Effects, playerId: string, id: number, output: string) {
  const input = recipeInput(output);
  if (!input) fail("invalidRecipe", 400);
  const p = await lockPlayer(tx, playerId);
  const u = await lockBuilding(tx, id, p.id, "upgrader");
  if (itemByName.get(output)!.level! > upgraderMaxTier(u.level)) fail("recipeTierLocked");
  await tickUpgrader(tx, u);
  // A new recipe starts from scratch.
  const tickedAt = new Date();
  await tx.update(building).set({ resource: output, tickedAt }).where(eq(building.id, u.id));
  fx.push(() => toAreas([u], "buildingsChanged", { ids: [u.id] }));
  return { ...u, resource: output, tickedAt };
}

export async function upgradeUpgrader(tx: Tx, fx: Effects, playerId: string, id: number) {
  const p = await lockPlayer(tx, playerId);
  const u = await lockBuilding(tx, id, p.id, "upgrader");
  if (u.level >= upgraderMaxLevel) fail("maxLevelReached");
  // The goods for an upgrade are trucked to the upgrader itself, like its work goods.
  await tickUpgrader(tx, u);
  const need = upgraderUpgradeResources(u.level);
  for (const r of [u.upgrade1, u.upgrade2, u.upgrade3]) if (r) await takeFromBuilding(tx, u.id, r, need);
  const newLevel = u.level + 1;
  const [u1, u2, u3] = sampleSize(resourcesOfLevel(upgraderCostTier(newLevel)), 3).map((r) => r.name);
  await tx.update(entity).set({ level: newLevel }).where(eq(entity.id, u.id));
  await tx.update(building).set({ upgrade1: u1, upgrade2: u2, upgrade3: u3 }).where(eq(building.id, u.id));
  await giveExperience(tx, p, newLevel * config.expForFactoryUpgrade, fx);
  fx.push(() => toAreas([u], "buildingsChanged", { ids: [u.id] }));
  fx.push(() => live.changed({ ...u, level: newLevel }));
  return { ...u, level: newLevel, upgrade1: u1, upgrade2: u2, upgrade3: u3 };
}

// Factories had a daily fee job. The migration deletes them, but one scheduled
// by the old server during the deploy would otherwise log "no handler".
onJob("factoryFee", async () => {});
