import { and, count, eq, inArray, sql } from "drizzle-orm";
import { assertInPlayArea } from "./area";
import {
  BUILD_RADIUS_M,
  BUILD_SLACK_M,
  boostedCost,
  businessBuildCost,
  businessTotalExp,
  canBuildSatellite,
  config,
  distance,
  maxUpgraders,
  maxResourceGroup,
  maxStorages,
  randomPointNear,
  resourcesOfLevel,
  sample,
  sampleSize,
  GAS_STATION_COST,
  GAS_ROAD_M,
  GAS_REACH_M,
  cellCenter,
  cellOf,
  type Coords,
} from "@package/game";
import type { Q, Tx } from "../db";
import { building, entity, player, STATIC_KINDS, STATIC_KINDS_SQL, truck } from "../db/schema";
import { fail } from "../http";
import {
  buildingCols,
  entityCols,
  inBox,
  lockBuilding,
  near,
  placeAt,
  publicOwner,
  selectBuildings,
  type Bounds,
  type Building,
  type BuildingKind,
} from "./entities";
import { toAreas } from "./events";
import { activeBoosters, charge, giveExperience, lockPlayer, type Player } from "./player";
import type { Effects } from "./tx";

import { playerNow } from "./travel";
import { live } from "./live";
import { rebuildRuin } from "./ruins";
import { abandonCave } from "./caves";
import { roadNear } from "./router";
import { assertNoUnits } from "./pvp";
export { lockBuilding, type Building };

const countOwned = async (q: Q, ownerId: string, kind: BuildingKind) =>
  (await q.select({ n: count() }).from(entity).where(and(eq(entity.ownerId, ownerId), eq(entity.kind, kind))))[0].n;

/** Inserts a building entity on the cell under `at`, or returns null if the cell is taken. */
async function insertBuilding(
  tx: Tx,
  at: Coords,
  e: { kind: BuildingKind; ownerId?: string | null; level?: number },
  details: Omit<typeof building.$inferInsert, "id"> = {},
) {
  const [row] = await tx
    .insert(entity)
    .values({ ...e, ...placeAt(at) })
    .onConflictDoNothing({
      target: entity.cell,
      where: STATIC_KINDS_SQL,
    })
    .returning({ id: entity.id });
  if (!row) return null;
  await tx.insert(building).values({ ...details, id: row.id });
  const [b] = await selectBuildings(tx).where(eq(entity.id, row.id));
  return b as Building;
}

/** Checks reach, charges the (boosted) cost and places a player's building. */
export async function place(
  tx: Tx,
  fx: Effects,
  p: Player,
  at: Coords,
  cost: number,
  e: { kind: BuildingKind; level?: number },
  details: Omit<typeof building.$inferInsert, "id"> = {},
) {
  // You can build on the way on foot or by taxi, around where you are now; not from a plane.
  const now = await playerNow(tx, p.id);
  if (now?.mode === "plane") fail("flying");
  await assertInPlayArea(at);
  if (!now || distance(now.at, at) > BUILD_RADIUS_M + BUILD_SLACK_M) fail("tooFarAway");
  await charge(tx, p, boostedCost(await activeBoosters(tx, p.id), cost));
  const b = (await insertBuilding(tx, at, { ...e, ownerId: p.id }, details)) ?? fail("cellTaken");
  fx.push(() => toAreas([b], "buildingsChanged", { ids: [b.id] }));
  if (e.kind !== "gas_station" && e.kind !== "wall" && e.kind !== "workbench") fx.push(() => live.built(b, p.nickname));
  return b;
}

export async function buildBusiness(tx: Tx, fx: Effects, playerId: string, at: Coords) {
  const p = await lockPlayer(tx, playerId);
  // Each business costs 5% more than the last (the player row lock keeps the count steady).
  const [{ n }] = await tx.select({ n: count() }).from(entity).where(and(eq(entity.ownerId, p.id), eq(entity.kind, "business")));
  const b = await place(tx, fx, p, at, businessBuildCost(n), { kind: "business" }, { upgrade1: sample(resourcesOfLevel(1)).name });
  await giveExperience(tx, p, config.expForBusiness, fx);
  // Built in a ruin of 2021: the first one pays out its salvage.
  const salvage = await rebuildRuin(tx, p.id, b);
  return salvage ? { ...b, salvage } : b;
}

export async function buildStorage(tx: Tx, fx: Effects, playerId: string, at: Coords) {
  const p = await lockPlayer(tx, playerId);
  const slots = await tx
    .select({ level: entity.level })
    .from(entity)
    .where(and(eq(entity.ownerId, p.id), eq(entity.kind, "storage")));
  if (slots.length >= maxStorages(p.level)) fail("tooManyStorages");
  // Storages are numbered by `level` (0, 1, 2...); take the first free number.
  const used = new Set(slots.map((s) => s.level));
  let slot = 0;
  while (used.has(slot)) slot++;
  return place(tx, fx, p, at, config.storageCost, { kind: "storage", level: slot });
}

/** An upgrader (it replaced the factory and costs the same): the first at level 10, one more every 10 levels. */
export async function buildUpgrader(tx: Tx, fx: Effects, playerId: string, at: Coords) {
  const p = await lockPlayer(tx, playerId);
  if ((await countOwned(tx, p.id, "upgrader")) >= maxUpgraders(p.level)) fail("tooManyUpgraders");
  const [upgrade1, upgrade2, upgrade3] = sampleSize(resourcesOfLevel(1), 3).map((r) => r.name);
  const u = await place(tx, fx, p, at, config.factoryCost, { kind: "upgrader" }, { upgrade1, upgrade2, upgrade3, enabled: true });
  await giveExperience(tx, p, config.expForFactory, fx);
  return u;
}

/** A gas station speeds up every truck whose road passes it (+5% each, stacking). It has to stand by a road. */
export async function buildGasStation(tx: Tx, fx: Effects, playerId: string, at: Coords) {
  const p = await lockPlayer(tx, playerId);
  // Buildings sit at their cell's centre, so that is the point that has to be by the road.
  if ((await roadNear(cellCenter(cellOf(at)), GAS_ROAD_M)) === false) fail("notNearRoad");
  return place(tx, fx, p, at, GAS_STATION_COST, { kind: "gas_station" });
}

/** A gas station and the trucks on the road right now that it speeds up (the ones whose road passes it). */
export async function getGasStation(q: Q, id: number) {
  const [b] = (await selectBuildings(q).where(and(eq(entity.id, id), eq(entity.kind, "gas_station")))) as Building[];
  if (!b) fail("buildingNotFound", 404);
  const [r] = await q
    .select({ n: count() })
    .from(entity)
    .where(
      and(
        eq(entity.kind, "truck"),
        sql`${entity.arrivesAt} > now()`,
        sql`extensions.st_dwithin(${entity.path}, (select s.geog from entity s where s.id = ${id}), ${GAS_REACH_M})`,
      ),
    );
  return { ...b, passing: r.n };
}

export async function buildSatellite(tx: Tx, fx: Effects, playerId: string, at: Coords, level: number) {
  const p = await lockPlayer(tx, playerId);
  const [businesses, satellites] = await Promise.all([countOwned(tx, p.id, "business"), countOwned(tx, p.id, "satellite")]);
  if (!canBuildSatellite(businesses, satellites)) fail("tooManySatellites");
  return place(tx, fx, p, at, config.satelliteCosts[level - 1], { kind: "satellite", level });
}

export async function removeBuilding(tx: Tx, fx: Effects, playerId: string, id: number) {
  const p = await lockPlayer(tx, playerId);
  const b = await lockBuilding(tx, id, p.id);
  const [incoming] = await tx.select({ id: truck.id }).from(truck).where(eq(truck.toId, b.id)).limit(1);
  if (incoming) fail("truckGoingToThisBuilding");
  await assertNoUnits(tx, b.id);
  if (b.kind === "upgrader" || b.kind === "cave") await giveExperience(tx, p, -config.expForFactory, fx);
  if (b.kind === "business") await giveExperience(tx, p, -businessTotalExp(b.level), fx);
  // Nobody builds caves: giving one up hands it back to the map.
  if (b.kind === "cave") return abandonCave(tx, fx, b);
  await tx.delete(entity).where(eq(entity.id, b.id));
  fx.push(() => toAreas([b], "buildingRemoved", { id: b.id }));
  fx.push(() => live.removed(b.id));
}

// ---- Map ------------------------------------------------------------------------

export function checkBounds(b: Bounds, maxDiagonal: number) {
  if (b.minLat > b.maxLat || b.minLng > b.maxLng) fail("invalid_bounds", 400);
  if (distance({ lat: b.minLat, lng: b.minLng }, { lat: b.maxLat, lng: b.maxLng }) > maxDiagonal) fail("viewTooLarge", 400);
}

/** Buildings in a map view, with their owners' public profile. */
export async function buildingsInView(q: Q, b: Bounds) {
  const rows = await q
    .select({
      id: entity.id,
      kind: entity.kind,
      cell: entityCols.cell,
      lat: entity.lat,
      lng: entity.lng,
      level: entity.level,
      enabled: building.enabled,
      resource: building.resource,
      upgrade1: building.upgrade1,
      tickedAt: building.tickedAt,
      hp: building.hp,
      shieldUntil: building.shieldUntil,
      owner: publicOwner,
    })
    .from(entity)
    .innerJoin(building, eq(building.id, entity.id))
    .leftJoin(player, eq(player.id, entity.ownerId))
    .where(and(inArray(entity.kind, [...STATIC_KINDS]), inBox(b)))
    .limit(3000);
  return rows;
}

export async function ownBuildings(q: Q, playerId: string) {
  return selectBuildings(q).where(and(eq(entity.ownerId, playerId), inArray(entity.kind, [...STATIC_KINDS])));
}

export { buildingCols };
