import { and, eq } from "drizzle-orm";
import {
  boostedCost,
  config,
  factoryDailyFee,
  factoryLimit,
  factoryMaxLevel,
  factoryProduced,
  factoryResourceLevel,
  factoryUpgradeResources,
  FACTORY_FEE_INTERVAL_MS,
  itemByName,
  resourceOf,
  resourcesOfLevel,
  sampleSize,
} from "@package/game";
import type { Tx } from "../db";
import { building, entity, player } from "../db/schema";
import { fail } from "../http";
import { buildingCols, lockBuilding, publicOwner, type Building } from "./entities";
import { notify, toAreas, toUser } from "./events";
import { refresh } from "./sync";
import { addToBuilding, buildingStock, takeFromStorages } from "./inventory";
import { cancel, onJob, schedule } from "./jobs";
import { activeBoosters, giveExperience, lockPlayer } from "./player";
import type { Effects } from "./tx";
import { live } from "./live";

const feeKey = (id: number) => `factory:${id}`;

/** Adds what a running factory produced since its last tick. The factory row must be locked. */
export async function tickFactory(tx: Tx, f: Building, now = new Date()) {
  if (f.kind !== "factory" || !f.enabled || !f.resource || !f.ownerId) return;
  const boosters = await activeBoosters(tx, f.ownerId);
  const produced = factoryProduced(f.level, f.tickedAt.getTime(), now.getTime(), boosters);
  await addToBuilding(tx, f.id, f.resource, produced, factoryLimit(boosters));
  await tx.update(building).set({ tickedAt: now }).where(eq(building.id, f.id));
  f.tickedAt = now;
}

export async function getFactory(tx: Tx, id: number) {
  const [f] = (await tx
    .select(buildingCols)
    .from(entity)
    .innerJoin(building, eq(building.id, entity.id))
    .where(and(eq(entity.id, id), eq(entity.kind, "factory")))
    .for("update", { of: building })) as Building[];
  if (!f) fail("factoryNotFound", 404);
  await tickFactory(tx, f);
  const [owner] = await tx.select(publicOwner).from(player).where(eq(player.id, f.ownerId!));
  const inventory = (await buildingStock(tx, [f.id])).map(({ name, count }) => ({ name, count }));
  return { ...f, owner, inventory };
}

/** First setup: pick the level-1 resource, get the starter stock, switch on. */
export async function setFactoryResource(tx: Tx, fx: Effects, playerId: string, id: number, resource: string) {
  const item = itemByName.get(resource);
  if (!item || item.type !== "resource" || item.level !== 1) fail("invalidResource", 400);
  const p = await lockPlayer(tx, playerId);
  const f = await lockBuilding(tx, id, p.id, "factory");
  if (f.resource) fail("factoryResourceAlreadySet");
  await tx.update(building).set({ resource }).where(eq(building.id, f.id));
  f.resource = resource;
  await addToBuilding(tx, f.id, resource, config.factoryStartResrources);
  return setEnabled(tx, fx, f, true);
}

export async function toggleFactory(tx: Tx, fx: Effects, playerId: string, id: number, on: boolean) {
  const p = await lockPlayer(tx, playerId);
  const f = await lockBuilding(tx, id, p.id, "factory");
  if (!f.resource) fail("factoryResourceNotSet");
  if (f.enabled === on) fail("factoryAlreadyToggled");
  return setEnabled(tx, fx, f, on);
}

async function setEnabled(tx: Tx, fx: Effects, f: Building, on: boolean) {
  const now = new Date();
  fx.push(() => toAreas([f], "buildingsChanged", { ids: [f.id] }));
  if (on) {
    // The fee clock pauses while switched off: the next fee is due 24h after
    // the last one, plus the time the factory spent off.
    const paidFor = Math.max(0, f.turnedOffAt.getTime() - f.paidAt.getTime());
    const due = new Date(now.getTime() + FACTORY_FEE_INTERVAL_MS - Math.min(paidFor, FACTORY_FEE_INTERVAL_MS));
    await schedule(tx, "factoryFee", feeKey(f.id), due, { factoryId: f.id });
    await tx.update(building).set({ enabled: true, tickedAt: now }).where(eq(building.id, f.id));
    return { ...f, enabled: true, tickedAt: now };
  }
  await tickFactory(tx, f, now);
  await cancel(tx, feeKey(f.id));
  await tx.update(building).set({ enabled: false, turnedOffAt: now }).where(eq(building.id, f.id));
  return { ...f, enabled: false, turnedOffAt: now };
}

onJob("factoryFee", async (tx, fx, { factoryId }) => {
  const [ref] = await tx.select({ ownerId: entity.ownerId }).from(entity).where(eq(entity.id, factoryId));
  if (!ref?.ownerId) return;
  const p = await lockPlayer(tx, ref.ownerId);
  const f = await lockBuilding(tx, factoryId, p.id, "factory");
  if (!f.enabled) return;
  await tickFactory(tx, f);
  const fee = BigInt(boostedCost(await activeBoosters(tx, p.id), factoryDailyFee(f.level)));
  const now = new Date();
  if (p.money < fee) {
    await tx.update(building).set({ enabled: false, turnedOffAt: now }).where(eq(building.id, f.id));
    fx.push(() => notify(p.id, "🛑 Your factory has been shut down", "Because you were unable to pay for the production"));
    fx.push(() => toUser(p.id, "factoryStopped", { id: f.id }));
    fx.push(() => toAreas([f], "buildingsChanged", { ids: [f.id] }));
    return;
  }
  await tx.update(player).set({ money: p.money - fee }).where(eq(player.id, p.id));
  await tx.update(building).set({ paidAt: now }).where(eq(building.id, f.id));
  fx.push(() => refresh(p.id));
  fx.push(() => notify(p.id, "⏱ 24 hours payment", `You have been charged ${fee} 💵`));
  return new Date(now.getTime() + FACTORY_FEE_INTERVAL_MS);
});

export async function upgradeFactory(tx: Tx, fx: Effects, playerId: string, id: number) {
  const p = await lockPlayer(tx, playerId);
  const f = await lockBuilding(tx, id, p.id, "factory");
  if (f.level >= factoryMaxLevel) fail("maxLevelReached");
  if (!f.resource) fail("factoryResourceNotSet");
  const need = factoryUpgradeResources(f.level);
  for (const r of [f.upgrade1, f.upgrade2, f.upgrade3]) await takeFromStorages(tx, p.id, r!, need);
  await tickFactory(tx, f);
  const newLevel = f.level + 1;
  const resLevel = factoryResourceLevel(newLevel);
  const current = itemByName.get(f.resource!)!;
  const main = resourceOf(current.group!, resLevel) ?? current;
  const [u1, u2, u3] = sampleSize(resourcesOfLevel(resLevel), 3).map((r) => r.name);
  await tx.update(entity).set({ level: newLevel }).where(eq(entity.id, f.id));
  await tx
    .update(building)
    .set({ resource: main.name, upgrade1: u1, upgrade2: u2, upgrade3: u3 })
    .where(eq(building.id, f.id));
  await giveExperience(tx, p, newLevel * config.expForFactoryUpgrade, fx);
  fx.push(() => toAreas([f], "buildingsChanged", { ids: [f.id] }));
  fx.push(() => live.changed({ ...f, level: newLevel }));
  return { ...f, level: newLevel, resource: main.name, upgrade1: u1, upgrade2: u2, upgrade3: u3 };
}

