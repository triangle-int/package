import { and, count, eq, sql } from "drizzle-orm";
import {
  BUILD_RADIUS_M,
  BUILD_SLACK_M,
  boostedCost,
  CAVE,
  caveDug,
  config,
  distance,
  MOSCOW,
  randomPointNear,
  resourcesOfLevel,
  sample,
  type Coords,
  type PlayArea,
} from "@package/game";
import type { Q, Tx } from "../db";
import { building, entity, inventoryItem, player, STATIC_KINDS_SQL } from "../db/schema";
import { fail } from "../http";
import { playAreas } from "./area";
import { buildingCols, near, placeAt, publicOwner, type Building } from "./entities";
import { toAreas } from "./events";
import { addToBuilding, buildingStock } from "./inventory";
import { activeBoosters, charge, giveExperience, lockPlayer } from "./player";
import { playerNow } from "./travel";
import type { Effects } from "./tx";
import { live } from "./live";

/**
 * Caves (rules in packages/game/src/caves.ts): `building.resource` is what it
 * digs, `building.reserve` what's left in the ground, and the dug stock sits in
 * its inventory like any building's. Unowned caves dig nothing.
 */

async function lockCave(tx: Tx, id: number) {
  const [c] = (await tx
    .select(buildingCols)
    .from(entity)
    .innerJoin(building, eq(building.id, entity.id))
    .where(and(eq(entity.id, id), eq(entity.kind, "cave")))
    .for("update")) as Building[];
  return c ?? fail("caveNotFound", 404);
}

/** Digs what an owned cave dug since its last tick. The cave row must be locked. */
export async function tickCave(tx: Tx, c: Building, now = new Date()) {
  if (c.kind !== "cave" || !c.ownerId || !c.resource) return;
  const left = Number(c.reserve ?? 0n);
  const dug = caveDug(c.tickedAt.getTime(), now.getTime(), left, await activeBoosters(tx, c.ownerId));
  if (dug > 0) await addToBuilding(tx, c.id, c.resource, dug);
  const reserve = BigInt(left - dug);
  await tx.update(building).set({ tickedAt: now, reserve }).where(eq(building.id, c.id));
  c.tickedAt = now;
  c.reserve = reserve;
}

export async function getCave(tx: Tx, id: number) {
  const c = await lockCave(tx, id);
  await tickCave(tx, c);
  const [owner] = c.ownerId ? await tx.select(publicOwner).from(player).where(eq(player.id, c.ownerId)) : [null];
  const inventory = (await buildingStock(tx, [c.id])).map(({ name, count }) => ({ name, count }));
  return { ...c, owner: owner ?? null, inventory };
}

export const ownedCaves = async (q: Q, playerId: string) =>
  (await q.select({ n: count() }).from(entity).where(and(eq(entity.ownerId, playerId), eq(entity.kind, "cave"))))[0].n;

/** Takes an unowned cave: you have to be there, like building. */
export async function claimCave(tx: Tx, fx: Effects, playerId: string, id: number) {
  const p = await lockPlayer(tx, playerId);
  const c = await lockCave(tx, id);
  if (c.ownerId) fail(c.ownerId === p.id ? "caveAlreadyYours" : "caveTaken");
  if ((await ownedCaves(tx, p.id)) >= CAVE.maxPerPlayer) fail("tooManyCaves");
  const now = await playerNow(tx, p.id);
  if (now?.mode === "plane") fail("flying");
  if (!now || distance(now.at, c) > BUILD_RADIUS_M + BUILD_SLACK_M) fail("tooFarAway");
  await charge(tx, p, boostedCost(await activeBoosters(tx, p.id), CAVE.claimCost));
  const at = new Date();
  await tx.update(entity).set({ ownerId: p.id, updatedAt: at }).where(eq(entity.id, c.id));
  await tx.update(building).set({ tickedAt: at }).where(eq(building.id, c.id));
  await giveExperience(tx, p, config.expForFactory, fx);
  fx.push(() => toAreas([c], "buildingsChanged", { ids: [c.id] }));
  fx.push(() => live.built(c, p.nickname));
  return { ...c, ownerId: p.id, tickedAt: at };
}

/** Gives a cave up: it goes back to nobody, with what's left in the ground. Stock in it is lost. */
export async function abandonCave(tx: Tx, fx: Effects, c: Building) {
  await tickCave(tx, c);
  await tx.delete(inventoryItem).where(eq(inventoryItem.entityId, c.id));
  await tx.update(entity).set({ ownerId: null, updatedAt: new Date() }).where(eq(entity.id, c.id));
  if (!c.reserve) return collapse(tx, fx, c);
  fx.push(() => toAreas([c], "buildingsChanged", { ids: [c.id] }));
}

/** After goods leave a cave: once it's dug out and empty, it falls in and another one opens. */
export async function collapseIfEmpty(tx: Tx, fx: Effects, c: Building) {
  if (c.kind !== "cave" || (c.reserve ?? 0n) > 0n) return;
  const [left] = await tx
    .select({ n: sql<string>`coalesce(sum(${inventoryItem.count}), 0)` })
    .from(inventoryItem)
    .where(eq(inventoryItem.entityId, c.id));
  if (BigInt(left.n) > 0n) return;
  await collapse(tx, fx, c);
}

async function collapse(tx: Tx, fx: Effects, c: Building) {
  await tx.delete(entity).where(eq(entity.id, c.id));
  fx.push(() => toAreas([c], "buildingRemoved", { id: c.id }));
  fx.push(() => live.removed(c.id));
  const [fresh] = await spawnCaves(tx, 1);
  if (fresh) fx.push(() => toAreas([fresh], "buildingsChanged", { ids: [fresh.id] }));
}

/** Puts `n` new caves in the play areas (Moscow when the whole world is open), spread apart. */
export async function spawnCaves(tx: Tx, n: number, areas?: PlayArea[], random = Math.random) {
  const list = areas ?? (await playAreas());
  const where = list.length ? list : [MOSCOW];
  const made: Building[] = [];
  for (let tries = 0; made.length < n && tries < n * 30; tries++) {
    const area = where[tries % where.length];
    const at = randomPointNear(area, Math.min(area.radiusM, CAVE.spreadM), random);
    const [close] = await tx
      .select({ id: entity.id })
      .from(entity)
      .where(and(eq(entity.kind, "cave"), near(at, CAVE.minGapM)))
      .limit(1);
    if (close) continue;
    const [row] = await tx
      .insert(entity)
      .values({ kind: "cave", ownerId: null, ...placeAt(at) })
      .onConflictDoNothing({ target: entity.cell, where: STATIC_KINDS_SQL })
      .returning({ id: entity.id, lat: entity.lat, lng: entity.lng });
    if (!row) continue;
    const resource = sample(resourcesOfLevel(1), random).name;
    await tx.insert(building).values({ id: row.id, resource, reserve: BigInt(CAVE.reserve), enabled: true });
    made.push({ ...row, kind: "cave", resource } as Building);
  }
  return made;
}

/** Tops the map up to CAVE.count caves per play area. Runs at start; one server at a time. */
export async function topUpCaves(tx: Tx) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('caves'))`);
  const areas = await playAreas();
  const want = CAVE.count * Math.max(1, areas.length);
  const [{ n }] = await tx.select({ n: count() }).from(entity).where(eq(entity.kind, "cave"));
  if (n >= want) return 0;
  return (await spawnCaves(tx, want - n, areas)).length;
}

export type { Coords };
