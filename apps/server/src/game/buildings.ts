import { and, count, eq, gte, lte, sql, type AnyColumn } from "drizzle-orm";
import {
  bboxAround,
  BUILD_RADIUS_M,
  BUILD_SLACK_M,
  boostedCost,
  businessBuildCost,
  businessTotalExp,
  canBuildSatellite,
  cellCenter,
  cellOf,
  config,
  distance,
  maxFactories,
  maxResourceGroup,
  maxStorages,
  randomPointNear,
  resourcesOfLevel,
  sample,
  sampleSize,
  type Coords,
  type Discriminator,
} from "@package/game";
import type { Q, Tx } from "../db";
import { building, player, truck } from "../db/schema";
import { fail } from "../http";
import { activeBoosters, charge, giveExperience, lockPlayer, type Player } from "./player";
import type { Effects } from "./tx";
import { toAreas } from "./events";

export type Building = typeof building.$inferSelect;

export async function lockBuilding(tx: Tx, id: number, ownerId: string, kind?: Discriminator) {
  const [b] = await tx
    .select()
    .from(building)
    .where(and(eq(building.id, id), eq(building.ownerId, ownerId), kind ? eq(building.kind, kind) : undefined))
    .for("update");
  if (!b) fail(kind ? `${kind}NotFound` : "buildingNotFound", 404);
  return b;
}

export async function getBuilding(q: Q, id: number) {
  const [b] = await q.select().from(building).where(eq(building.id, id));
  return b ?? null;
}

const countOwned = async (q: Q, ownerId: string, kind: Discriminator) =>
  (await q.select({ n: count() }).from(building).where(and(eq(building.ownerId, ownerId), eq(building.kind, kind))))[0].n;

/** Charges the (boosted) cost and places a building on the cell under `at`. */
async function place(
  tx: Tx,
  fx: Effects,
  p: Player,
  at: Coords,
  cost: number,
  values: Partial<typeof building.$inferInsert> & { kind: Discriminator },
) {
  if (distance(p, at) > BUILD_RADIUS_M + BUILD_SLACK_M) fail("tooFarAway");
  const boosters = await activeBoosters(tx, p.id);
  await charge(tx, p, boostedCost(boosters, cost));
  const cell = cellOf(at);
  const c = cellCenter(cell);
  const [b] = await tx
    .insert(building)
    .values({ ...values, cell, lat: c.lat, lng: c.lng, ownerId: p.id })
    .onConflictDoNothing({ target: building.cell })
    .returning();
  if (!b) fail("cellTaken");
  fx.push(() => toAreas([b], "buildingsChanged", { ids: [b.id] }));
  return b;
}

export async function buildBusiness(tx: Tx, fx: Effects, playerId: string, at: Coords) {
  const p = await lockPlayer(tx, playerId);
  const b = await place(tx, fx, p, at, businessBuildCost(), {
    kind: "business",
    upgrade1: sample(resourcesOfLevel(1)).name,
  });
  await giveExperience(tx, p, config.expForBusiness, fx);
  return b;
}

export async function buildStorage(tx: Tx, fx: Effects, playerId: string, at: Coords) {
  const p = await lockPlayer(tx, playerId);
  const slots = await tx
    .select({ level: building.level })
    .from(building)
    .where(and(eq(building.ownerId, p.id), eq(building.kind, "storage")));
  if (slots.length >= maxStorages(p.level)) fail("tooManyStorages");
  // Storages are numbered by `level` (0, 1, 2...); take the first free number.
  const used = new Set(slots.map((s) => s.level));
  let slot = 0;
  while (used.has(slot)) slot++;
  return place(tx, fx, p, at, config.storageCost, { kind: "storage", level: slot });
}

export async function buildFactory(tx: Tx, fx: Effects, playerId: string, at: Coords) {
  const p = await lockPlayer(tx, playerId);
  if ((await countOwned(tx, p.id, "factory")) >= maxFactories(p.level)) fail("tooManyFactories");
  const [u1, u2, u3] = sampleSize(resourcesOfLevel(1), 3).map((r) => r.name);
  const f = await place(tx, fx, p, at, config.factoryCost, { kind: "factory", upgrade1: u1, upgrade2: u2, upgrade3: u3 });
  await giveExperience(tx, p, config.expForFactory, fx);
  await generateMarkets(tx, f);
  return f;
}

export async function buildSatellite(tx: Tx, fx: Effects, playerId: string, at: Coords, level: number) {
  const p = await lockPlayer(tx, playerId);
  const [businesses, satellites] = await Promise.all([
    countOwned(tx, p.id, "business"),
    countOwned(tx, p.id, "satellite"),
  ]);
  if (!canBuildSatellite(businesses, satellites)) fail("tooManySatellites");
  return place(tx, fx, p, at, config.satelliteCosts[level - 1], { kind: "satellite", level });
}

export async function removeBuilding(tx: Tx, fx: Effects, playerId: string, id: number) {
  const p = await lockPlayer(tx, playerId);
  const b = await lockBuilding(tx, id, p.id);
  const [incoming] = await tx.select({ id: truck.id }).from(truck).where(eq(truck.toId, b.id)).limit(1);
  if (incoming) fail("truckGoingToThisBuilding");
  if (b.kind === "factory") await giveExperience(tx, p, -config.expForFactory, fx);
  if (b.kind === "business") await giveExperience(tx, p, -businessTotalExp(b.level), fx);
  // Jobs keyed on this building (factory fee) are dropped; their handlers also tolerate a missing building.
  await tx.execute(sql`delete from job where key = ${`factory:${b.id}`}`);
  await tx.delete(building).where(eq(building.id, b.id));
  fx.push(() => toAreas([b], "buildingRemoved", { id: b.id }));
}

// ---- Markets ------------------------------------------------------------------

/** Every resource group gets a market within `maxMarketDistance` of each factory (as before). */
export async function generateMarkets(tx: Tx, factory: Coords) {
  const box = bboxAround(factory, config.maxMarketDistance);
  const nearby = await tx
    .select({ level: building.level, lat: building.lat, lng: building.lng })
    .from(building)
    .where(
      and(
        eq(building.kind, "market"),
        gte(building.lat, box.minLat),
        lte(building.lat, box.maxLat),
        gte(building.lng, box.minLng),
        lte(building.lng, box.maxLng),
      ),
    );
  for (let group = 1; group <= maxResourceGroup; group++) {
    if (nearby.some((m) => m.level === group && distance(m, factory) <= config.maxMarketDistance)) continue;
    // A few tries in case the random cell is already built on.
    for (let attempt = 0; attempt < 5; attempt++) {
      const cell = cellOf(randomPointNear(factory, config.marketGenerationDistance));
      const c = cellCenter(cell);
      const commission =
        config.minMarketCommission + Math.random() * (config.maxMarketCommission - config.minMarketCommission);
      const [m] = await tx
        .insert(building)
        .values({ kind: "market", cell, lat: c.lat, lng: c.lng, level: group, commission })
        .onConflictDoNothing({ target: building.cell })
        .returning({ id: building.id });
      if (m) break;
    }
  }
}

// ---- Map ------------------------------------------------------------------------

export type Bounds = { minLat: number; minLng: number; maxLat: number; maxLng: number };

export function checkBounds(b: Bounds, maxDiagonal: number) {
  if (b.minLat > b.maxLat || b.minLng > b.maxLng) fail("invalid_bounds", 400);
  if (distance({ lat: b.minLat, lng: b.minLng }, { lat: b.maxLat, lng: b.maxLng }) > maxDiagonal) fail("viewTooLarge", 400);
}

export const inBounds = (b: Bounds, lat: AnyColumn = building.lat, lng: AnyColumn = building.lng) =>
  and(gte(lat, b.minLat), lte(lat, b.maxLat), gte(lng, b.minLng), lte(lng, b.maxLng));

/** Buildings in a map view, with their owners' public profile. */
export async function buildingsInView(q: Q, b: Bounds) {
  return q
    .select({
      id: building.id,
      kind: building.kind,
      cell: building.cell,
      lat: building.lat,
      lng: building.lng,
      level: building.level,
      enabled: building.enabled,
      resource: building.resource,
      upgrade1: building.upgrade1,
      tickedAt: building.tickedAt,
      owner: { id: player.id, nickname: player.nickname, avatar: player.avatar },
    })
    .from(building)
    .leftJoin(player, eq(player.id, building.ownerId))
    .where(inBounds(b))
    .limit(3000);
}

export async function ownBuildings(q: Q, playerId: string) {
  return q.select().from(building).where(eq(building.ownerId, playerId));
}

