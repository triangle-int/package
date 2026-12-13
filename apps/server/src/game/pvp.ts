import { and, asc, count, desc, eq, ne, gt, gte, inArray, isNotNull, or, sql, type SQL } from "drizzle-orm";
import {
  RAID,
  RING_MAX_K,
  UNITS,
  UNIT_TYPES,
  UPKEEP,
  WALL_MAX_LEVEL,
  WALL_NEAR_OWN,
  WORKBENCH,
  breachDamage,
  unitCap,
  businessIncome,
  cashLoot,
  cellOf,
  cellsInRadius,
  config,
  craftSeconds,
  craftSpeed,
  BOOSTER,
  crewSeconds,
  decodePath,
  distance,
  enclosure,
  goodsValue,
  itemByName,
  pathStops,
  pointAlong,
  raidTimes,
  ringOf,
  stackCarry,
  stackSize,
  storageLoot,
  wallLevel,
  wallRepairCost,
  workbenchUpgradeCost,
  type Coords,
  type Path,
  type Stack,
  type UnitType,
  cellOutlines,
  cellsAlong,
  wallDetourM,
} from "@package/game";
import type { Q, Tx } from "../db";
import { booster, building, crew, entity, job, player, raid, unit, unitCraft } from "../db/schema";
import { fail } from "../http";
import { place } from "./buildings";
import { getBuilding, h3ToBig, inBox, near, pointAt, publicOwner, routeInBox, routeTo, selectBuildings, type Bounds, type Building } from "./entities";
import { notify, toAreas, toUser } from "./events";
import { addToBuilding, buildingStock, storageTotals, takeFromBuilding, takeFromStorages } from "./inventory";
import { cancel, onJob, schedule } from "./jobs";
import { activeBoosters, charge, credit, getPlayer, lockPlayer, type Player } from "./player";
import { pvpEnabled } from "./pvpflag";
import { roadRoute, type Road } from "./router";
import { addHeld, addRaided } from "./season";
import { refresh } from "./sync";
import type { Effects } from "./tx";

/**
 * PvP (rules in packages/game/src/raid.ts). A workbench makes units from goods
 * trucked to it. Units are counted per place (`unit_stack`): stationed at a
 * workbench, storage or business, or out in a crew. A crew is a map entity that
 * drives the roads like a truck; an attack crew gears up, the defender gets the
 * alarm, and it fights on arrival, breaks the walls on its road (crewRoute
 * goes round them when that's not too far), loads loot and drives home. Walls
 * are buildings, one per cell.
 */

const DAY_MS = 24 * 3600_000;
const crewKey = (id: number) => `crew:${id}`;
/** A separate key: the arrival job that schedules the way home is deleted when it finishes. */
const homeKey = (id: number) => `crewHome:${id}`;
/** Where units can be stationed. */
const POSTS = ["workbench", "storage", "business"] as const;
const isPost = (kind: string) => (POSTS as readonly string[]).includes(kind);

/** Standing walls of anyone but `walkerId` around a trip: cell -> hit points. */
async function wallsAround(q: Q, a: Coords, b: Coords, walkerId: string) {
  const mid = { lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 };
  const rows = await q
    .select({ cell: sql<string>`to_hex(${entity.cell})`, hp: building.hp })
    .from(entity)
    .innerJoin(building, eq(building.id, entity.id))
    .where(and(eq(entity.kind, "wall"), sql`${entity.ownerId} <> ${walkerId}`, gt(building.hp, 0), near(mid, distance(a, b) / 2 + 1500)));
  return new Map(rows.map((r) => [r.cell.replace(/^0+/, ""), r.hp ?? 0]));
}

/** The router takes about 10 km of outline in all; keep the shapes closest to the way. */
const AVOID_MAX_M = 9_000;
function avoidShapes(cells: string[], way: Path): Path[] {
  const shapes = cellOutlines(cells).map((ring) => {
    const len = ring.reduce((m, p, i) => (i ? m + distance({ lng: ring[i - 1][0], lat: ring[i - 1][1] }, { lng: p[0], lat: p[1] }) : 0), 0);
    const [lng, lat] = ring[0];
    const gap = Math.min(...way.map(([x, y]) => distance({ lat, lng }, { lat: y, lng: x })));
    return { ring, len, gap };
  });
  shapes.sort((x, y) => x.gap - y.gap);
  const out: Path[] = [];
  let total = 0;
  for (const s of shapes) {
    if (total + s.len > AVOID_MAX_M) break;
    out.push(s.ring);
    total += s.len;
  }
  return out;
}

/**
 * How a crew drives from a to b: real roads. Other players' walls on the way
 * have a weight (wallDetourM, by hit points). If a road round them is no more
 * than that much longer, the crew takes it; otherwise it drives the short
 * road and breaks through the walls on it when it gets there.
 * Without the router the crew goes in a straight line, walls and all.
 */
export async function crewRoute(q: Q, a: Coords, b: Coords, walkerId: string): Promise<Road | null> {
  const direct = await roadRoute(a, b);
  const way: Path = direct?.path ?? [[a.lng, a.lat], [b.lng, b.lat]];
  const walls = await wallsAround(q, a, b, walkerId);
  if (!walls.size) return direct;
  const ends = new Set([cellOf(a), cellOf(b)]);
  const blocking = cellsAlong(way).filter((c) => !ends.has(c) && walls.has(c));
  if (!blocking.length || !direct) return direct;
  const around = await roadRoute(a, b, avoidShapes([...walls.keys()], way));
  if (!around) return direct;
  const extra = around.metres - direct.metres;
  // The way round must really miss them (shapes can be dropped for the size limit).
  const stillHits = cellsAlong(around.path).some((c) => !ends.has(c) && walls.has(c));
  return !stillHits && extra <= wallDetourM(blocking.map((c) => walls.get(c)!)) ? around : direct;
}

/** Standing walls (not the walker's) on the cells of a crew's path, in the order it reaches them. */
async function wallsOnPath(q: Q, way: Path, walkerId: string, target: Coords) {
  const cells = cellsAlong(way);
  const end = cellOf(target);
  const inner = cells.slice(1).filter((c) => c !== end);
  if (!inner.length) return [];
  const rows = await q
    .select({ id: entity.id, cell: sql<string>`to_hex(${entity.cell})`, hp: building.hp, lat: entity.lat, lng: entity.lng })
    .from(entity)
    .innerJoin(building, eq(building.id, entity.id))
    .where(and(eq(entity.kind, "wall"), sql`${entity.ownerId} <> ${walkerId}`, gt(building.hp, 0), inArray(entity.cell, inner.map(h3ToBig))))
    .for("update", { of: building });
  const at = new Map(rows.map((r) => [r.cell, r]));
  return inner.flatMap((c) => {
    const w = at.get(c);
    return w ? [{ id: w.id, hp: w.hp ?? 0, lat: w.lat, lng: w.lng }] : [];
  });
}

export async function assertPvp(userId: string) {
  if (!(await pvpEnabled(userId))) fail("pvpOff");
}

// ---- Units ------------------------------------------------------------------------------

/**
 * Every unit is its own row (`unit`) with its own HP. Most rules still think in
 * stacks (how many of each type at a place), so these helpers count and move
 * rows by type.
 */
type Place = { buildingId: number } | { crewId: number };
const at = (w: Place) => ("buildingId" in w ? eq(unit.buildingId, w.buildingId) : eq(unit.crewId, w.crewId));

export const toStack = (rows: { type: string; count: number }[]): Stack => {
  const s: Stack = {};
  for (const r of rows) if (r.count > 0 && r.type in UNITS) s[r.type as UnitType] = (s[r.type as UnitType] ?? 0) + r.count;
  return s;
};

/** Units counted per place and type, like the old stacks. */
export function unitCounts(q: Q, where: SQL | undefined) {
  return q
    .select({ ownerId: unit.ownerId, buildingId: unit.buildingId, crewId: unit.crewId, type: unit.type, count: sql<number>`count(*)::int`.mapWith(Number) })
    .from(unit)
    .where(where)
    .groupBy(unit.ownerId, unit.buildingId, unit.crewId, unit.type);
}

export async function stackAt(q: Q, w: Place): Promise<Stack> {
  return toStack(await unitCounts(q, at(w)));
}

/** New units, at full health. */
export async function addUnits(tx: Tx, ownerId: string, w: Place, s: Stack) {
  const rows = UNIT_TYPES.flatMap((t) => Array.from({ length: Math.max(0, s[t] ?? 0) }, () => ({ ownerId, type: t, hp: UNITS[t].hp, ...("buildingId" in w ? { buildingId: w.buildingId } : { crewId: w.crewId }) })));
  for (let i = 0; i < rows.length; i += 500) await tx.insert(unit).values(rows.slice(i, i + 500));
}

/** Picks `n` units of a type at a place (locked), the healthiest first. Fails with `code` if there are fewer. */
async function pick(tx: Tx, w: Place, t: UnitType, n: number, code: string) {
  const rows = await tx
    .select({ id: unit.id })
    .from(unit)
    .where(and(at(w), eq(unit.type, t)))
    .orderBy(desc(unit.hp), asc(unit.id))
    .limit(n)
    .for("update");
  if (rows.length < n) fail(code);
  return rows.map((r) => r.id);
}

/** Atomically takes units from a place (they're gone); fails with `code` if any are missing. */
export async function takeUnits(tx: Tx, w: Place, s: Stack, code = "notEnoughUnits") {
  for (const t of UNIT_TYPES) {
    const n = s[t] ?? 0;
    if (n > 0) await tx.delete(unit).where(inArray(unit.id, await pick(tx, w, t, n, code)));
  }
}

/** Moves units from one place to another, keeping each one's HP. */
export async function moveUnits(tx: Tx, from: Place, to: Place, s: Stack, code = "notEnoughUnits") {
  const set = "buildingId" in to ? { buildingId: to.buildingId, crewId: null } : { crewId: to.crewId, buildingId: null };
  for (const t of UNIT_TYPES) {
    const n = s[t] ?? 0;
    if (n > 0) await tx.update(unit).set(set).where(inArray(unit.id, await pick(tx, from, t, n, code)));
  }
}

/** Moves every unit at a place. */
async function moveAll(tx: Tx, from: Place, to: Place) {
  const set = "buildingId" in to ? { buildingId: to.buildingId, crewId: null } : { crewId: to.crewId, buildingId: null };
  await tx.update(unit).set(set).where(at(from));
}

const cleanStack = (raw: unknown): Stack => {
  if (!raw || typeof raw !== "object") fail("invalid_units", 400);
  const s: Stack = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!(k in UNITS)) fail("invalid_units", 400);
    if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > 10_000) fail("invalid_units", 400);
    if ((v as number) > 0) s[k as UnitType] = v as number;
  }
  return s;
};
export const parseStack = cleanStack;

// ---- Workbench ------------------------------------------------------------------------

export async function buildWorkbench(tx: Tx, fx: Effects, playerId: string, at: Coords) {
  await assertPvp(playerId);
  const p = await lockPlayer(tx, playerId);
  const [have] = await tx.select({ n: count() }).from(entity).where(and(eq(entity.ownerId, p.id), eq(entity.kind, "workbench")));
  if (have.n > 0) fail("tooManyWorkbenches");
  return place(tx, fx, p, at, WORKBENCH.cost, { kind: "workbench" });
}

export async function upgradeWorkbench(tx: Tx, fx: Effects, playerId: string, id: number) {
  await assertPvp(playerId);
  const p = await lockPlayer(tx, playerId);
  const w = await lockOwn(tx, id, p.id, "workbench");
  const cost = workbenchUpgradeCost(w.level);
  if (cost == null || w.level >= WORKBENCH.maxLevel) fail("maxLevelReached");
  await charge(tx, p, cost!);
  await tx.update(entity).set({ level: w.level + 1 }).where(eq(entity.id, w.id));
  fx.push(() => toAreas([w], "buildingsChanged", { ids: [w.id] }));
  return { ...w, level: w.level + 1 };
}

async function lockOwn(tx: Tx, id: number, ownerId: string, kind: string) {
  const [b] = (await selectBuildings(tx)
    .where(and(eq(entity.id, id), eq(entity.ownerId, ownerId), eq(entity.kind, kind as never)))
    .for("update")) as Building[];
  if (!b) fail(`${kind}NotFound`, 404);
  return b;
}

export async function getWorkbench(q: Q, playerId: string, id: number) {
  const w = await getBuilding(q, id);
  if (!w || w.kind !== "workbench") fail("workbenchNotFound", 404);
  // Someone else's: only whose it is and its level.
  if (w!.ownerId !== playerId) {
    const [owner] = await q.select(publicOwner).from(player).where(eq(player.id, w!.ownerId!));
    return { ...w!, owner: owner ?? null, mine: false as const };
  }
  const [stock, queue, units] = await Promise.all([
    buildingStock(q, [w!.id]),
    q.select().from(unitCraft).where(eq(unitCraft.workbenchId, w!.id)).orderBy(asc(unitCraft.id)),
    stackAt(q, { buildingId: w!.id }),
  ]);
  const speed = craftSpeed(await activeBoosters(q, playerId));
  return {
    ...w!,
    stock: stock.map(({ name, count }) => ({ name, count })),
    queue: craftEtas(queue, speed, Date.now()).map(({ id, type, count, nextAt, doneAt }) => ({ id, type, count, nextAt, doneAt })),
    craftSpeed: speed,
    units,
    upgradeCost: w!.level < WORKBENCH.maxLevel ? workbenchUpgradeCost(w!.level) : null,
    mine: true as const,
  };
}

/**
 * Queues a batch of units: their goods come out of the workbench's stock now.
 * The server tick makes them one by one after the batches before (see
 * advanceCrafts), so the queue stands still while the server is down.
 */
export async function craftUnits(tx: Tx, playerId: string, id: number, type: UnitType, n: number) {
  await assertPvp(playerId);
  const p = await lockPlayer(tx, playerId);
  const w = await lockOwn(tx, id, p.id, "workbench");
  const def = UNITS[type];
  if (def.workbench > w.level) fail("workbenchLevelTooLow");
  if (n < 1 || n > WORKBENCH.maxBatch) fail("invalid_count", 400);
  const queue = await tx.select().from(unitCraft).where(eq(unitCraft.workbenchId, w.id)).orderBy(asc(unitCraft.id));
  if (queue.length >= WORKBENCH.queue) fail("craftQueueFull");
  const [[have], [making]] = await Promise.all([
    tx.select({ n: count() }).from(unit).where(eq(unit.ownerId, p.id)),
    tx.select({ n: sql<number>`coalesce(sum(${unitCraft.count}), 0)::int`.mapWith(Number) }).from(unitCraft).where(eq(unitCraft.ownerId, p.id)),
  ]);
  if (have.n + making.n + n > unitCap(w.level)) fail("tooManyUnits");
  for (const r of def.recipe) await takeFromBuilding(tx, w.id, r.name, r.count * n);
  const unitMs = craftSeconds(type) * 1000;
  const speed = craftSpeed(await activeBoosters(tx, p.id));
  const now = Date.now();
  const start = Math.max(now, ...craftEtas(queue, speed, now).map((q) => q.doneAt.getTime()));
  const doneAt = new Date(start + (unitMs * n) / speed);
  const [c] = await tx
    .insert(unitCraft)
    .values({ workbenchId: w.id, ownerId: p.id, type, count: n, startsAt: new Date(start), doneAt, leftMs: unitMs })
    .returning();
  return c;
}

type Craft = typeof unitCraft.$inferSelect;
const unitMsOf = (type: string) => craftSeconds(type as UnitType) * 1000;

/**
 * Work left on a batch's current unit. Batches queued before the tick took over
 * the workbench have no `leftMs` yet: it comes from their old `doneAt`.
 */
function leftOf(c: Craft, now: number) {
  if (c.leftMs != null) return c.leftMs;
  const unitMs = unitMsOf(c.type);
  if (c.startsAt.getTime() >= now) return unitMs;
  const rest = Math.max(0, c.doneAt.getTime() - now);
  return Math.max(1, rest - (Math.ceil(rest / unitMs) - 1) * unitMs);
}

/** When each queued batch (in queue order) makes its next unit and its last one, at `speed`. */
export function craftEtas(queue: Craft[], speed: number, now: number) {
  let t = now;
  return [...queue]
    .sort((a, b) => a.id - b.id)
    .map((c) => {
      const left = leftOf(c, now);
      const nextAt = new Date(t + left / speed);
      t += (left + (c.count - 1) * unitMsOf(c.type)) / speed;
      return { ...c, leftMs: left, nextAt, doneAt: new Date(t) };
    });
}

/**
 * One server tick of every workbench: `dtMs` of work (faster under the factory
 * production booster) goes to the first batch in each queue, spilling into the
 * next one. Each finished unit lands at the workbench straight away.
 */
export async function advanceCrafts(tx: Tx, fx: Effects, dtMs: number, now = Date.now()) {
  if (dtMs <= 0) return;
  const rows = await tx.select().from(unitCraft).orderBy(asc(unitCraft.workbenchId), asc(unitCraft.id)).for("update");
  if (rows.length === 0) return;
  const owners = [...new Set(rows.map((r) => r.ownerId))];
  const boosted = await tx
    .select({ playerId: booster.playerId })
    .from(booster)
    .where(and(inArray(booster.playerId, owners), eq(booster.type, BOOSTER.factoryProduction), gt(booster.endsAt, new Date(now))));
  const fast = new Set(boosted.map((b) => b.playerId));
  const byBench = new Map<number, Craft[]>();
  for (const r of rows) byBench.set(r.workbenchId, [...(byBench.get(r.workbenchId) ?? []), r]);
  for (const queue of byBench.values()) {
    const ownerId = queue[0].ownerId;
    const speed = fast.has(ownerId) ? craftSpeed(new Set([BOOSTER.factoryProduction])) : 1;
    let budget = dtMs * speed;
    for (const c of queue) {
      if (budget <= 0) break;
      const unitMs = unitMsOf(c.type);
      let left = leftOf(c, now);
      let made = 0;
      while (budget > 0 && made < c.count) {
        if (budget >= left) {
          budget -= left;
          made++;
          left = unitMs;
        } else {
          left -= budget;
          budget = 0;
        }
      }
      const rest = c.count - made;
      if (rest === 0) await tx.delete(unitCraft).where(eq(unitCraft.id, c.id));
      else await tx.update(unitCraft).set({ count: rest, leftMs: Math.round(left) }).where(eq(unitCraft.id, c.id));
      if (made === 0) continue;
      await addUnits(tx, ownerId, { buildingId: c.workbenchId }, { [c.type]: made });
      const def = UNITS[c.type as UnitType];
      fx.push(() => refresh(ownerId));
      fx.push(() => toUser(ownerId, "unitsReady", { type: c.type, count: made, left: rest, workbenchId: c.workbenchId }));
      if (rest === 0)
        fx.push(() => notify(ownerId, `${def?.emoji ?? ""} ${c.count} ${def?.title ?? c.type}${c.count === 1 ? "" : "s"} ready`, "They wait at your workbench"));
    }
  }
}

// Batches queued before the tick took over had a job each; the tick makes them now.
onJob("unitCraft", async () => {});

// ---- Walls ----------------------------------------------------------------------------

/**
 * A wall on a free cell near where you are, within WALL_NEAR_OWN cells of one of
 * your other buildings and not next to a cave or a market (shared land).
 */
export async function buildWall(tx: Tx, fx: Effects, playerId: string, spot: Coords) {
  await assertPvp(playerId);
  const p = await lockPlayer(tx, playerId);
  const cell = cellOf(spot);
  const close = cellsInRadius(cell, WALL_NEAR_OWN).map(h3ToBig);
  const nearby = await tx
    .select({ kind: entity.kind, ownerId: entity.ownerId, cell: entity.cell })
    .from(entity)
    .where(and(inArray(entity.cell, close), inArray(entity.kind, ["business", "upgrader", "cave", "storage", "satellite", "market", "gas_station", "workbench"])));
  const ring1 = new Set(cellsInRadius(cell, 1).map(h3ToBig));
  if (nearby.some((b) => (b.kind === "cave" || b.kind === "market") && ring1.has(b.cell))) fail("wallNearSharedLand");
  if (!nearby.some((b) => b.ownerId === p.id && b.kind !== "cave")) fail("wallTooFarFromBuildings");
  const lvl = wallLevel(1);
  const w = await place(tx, fx, p, spot, 0, { kind: "wall", level: 1 }, { hp: lvl.hp });
  await takeFromStorages(tx, p.id, lvl.cost.name, lvl.cost.count);
  return w;
}

export async function upgradeWall(tx: Tx, fx: Effects, playerId: string, id: number) {
  await assertPvp(playerId);
  const p = await lockPlayer(tx, playerId);
  const w = await lockOwn(tx, id, p.id, "wall");
  if (w.level >= WALL_MAX_LEVEL) fail("maxLevelReached");
  if ((w.hp ?? 0) < wallLevel(w.level).hp) fail("repairFirst");
  const next = wallLevel(w.level + 1);
  await takeFromStorages(tx, p.id, next.cost.name, next.cost.count);
  await tx.update(entity).set({ level: next.level }).where(eq(entity.id, w.id));
  await tx.update(building).set({ hp: next.hp }).where(eq(building.id, w.id));
  fx.push(() => toAreas([w], "buildingsChanged", { ids: [w.id] }));
  return { ...w, level: next.level, hp: next.hp };
}

export async function repairWall(tx: Tx, fx: Effects, playerId: string, id: number) {
  await assertPvp(playerId);
  const p = await lockPlayer(tx, playerId);
  const w = await lockOwn(tx, id, p.id, "wall");
  const cost = wallRepairCost(w.level, w.hp ?? 0);
  if (cost.count <= 0) fail("wallNotDamaged");
  await takeFromStorages(tx, p.id, cost.name, cost.count);
  const hp = wallLevel(w.level).hp;
  await tx.update(building).set({ hp }).where(eq(building.id, w.id));
  fx.push(() => toAreas([w], "buildingsChanged", { ids: [w.id] }));
  return { ...w, hp, cost };
}

/** A wall and what it guards: the buildings of its ring, if it closes one. */
export async function getWall(q: Q, id: number) {
  const w = await getBuilding(q, id);
  if (!w || w.kind !== "wall") fail("wallNotFound", 404);
  const [owner] = await q.select(publicOwner).from(player).where(eq(player.id, w!.ownerId!));
  return { ...w!, owner, maxHp: wallLevel(w!.level).hp, repair: wallRepairCost(w!.level, w!.hp ?? 0) };
}

// ---- Compounds ------------------------------------------------------------------------

/**
 * What protects a building: the owner's ring around it (if their intact walls
 * shut it in), its weakest segment, and the units that defend it (stationed
 * at any of the owner's posts within RAID.guardRadiusM, or anywhere inside the ring).
 */
export async function compound(q: Q, b: Pick<Building, "id" | "cell" | "lat" | "lng" | "ownerId">) {
  const ownerId = b.ownerId!;
  // H3 resolution-10 cells are about 130 m apart: everything a ring can reach.
  const reach = (RING_MAX_K + 2) * 130;
  const walls = await q
    .select({ id: entity.id, cell: sql<string>`to_hex(${entity.cell})`, level: entity.level, hp: building.hp })
    .from(entity)
    .innerJoin(building, eq(building.id, entity.id))
    .where(and(eq(entity.ownerId, ownerId), eq(entity.kind, "wall"), near(b, reach)));
  const intact = new Set(walls.filter((w) => (w.hp ?? 0) > 0).map((w) => w.cell));
  const region = enclosure(b.cell, intact);
  // Units at the owner's posts nearby come to help, walls or not.
  const nearby = await q
    .select({ id: entity.id })
    .from(entity)
    .where(and(eq(entity.ownerId, ownerId), inArray(entity.kind, [...POSTS]), near(b, RAID.guardRadiusM)));
  let posts: number[] = [b.id, ...nearby.map((r) => r.id).filter((id) => id !== b.id)];
  let ring: typeof walls = [];
  if (region) {
    const ringCells = new Set(ringOf(region, intact));
    ring = walls.filter((w) => ringCells.has(w.cell));
    const inside = await q
      .select({ id: entity.id })
      .from(entity)
      .where(and(eq(entity.ownerId, ownerId), inArray(entity.kind, [...POSTS]), inArray(entity.cell, region.map(h3ToBig))));
    posts = [...new Set([...posts, ...inside.map((r) => r.id)])];
  }
  const weakest = ring.reduce<(typeof walls)[number] | null>((m, w) => (!m || (w.hp ?? 0) < (m.hp ?? 0) ? w : m), null);
  const rows = await unitCounts(q, inArray(unit.buildingId, posts));
  return { enclosed: !!region, cells: region?.length ?? 0, ring, weakest, posts, garrison: toStack(rows), stacks: rows };
}

/** Whether a player is still a protected new player. */
const isProtected = (p: Pick<Player, "createdAt" | "pvpSince">, now: number) => !p.pvpSince && now - p.createdAt.getTime() < RAID.newPlayerMs;

/** What you see when you tap someone's storage or business: can it be raided, and what guards it. */
export async function defenseOf(q: Q, viewerId: string, id: number) {
  const b = await getBuilding(q, id);
  if (!b || (b.kind !== "storage" && b.kind !== "business") || !b.ownerId) fail("buildingNotFound", 404);
  const now = Date.now();
  const mine = b!.ownerId === viewerId;
  const [owner, c, incoming, viewerOn, ownerOn] = await Promise.all([
    getPlayer(q, b!.ownerId!),
    compound(q, b!),
    q
      .select({ id: entity.id, ownerId: entity.ownerId, departsAt: entity.departsAt, arrivesAt: entity.arrivesAt })
      .from(crew)
      .innerJoin(entity, eq(entity.id, crew.id))
      .where(and(eq(crew.targetId, b!.id), eq(crew.mission, "attack"), eq(crew.phase, "outbound"))),
    pvpEnabled(viewerId),
    pvpEnabled(b!.ownerId!),
  ]);
  const shieldUntil = b!.shieldUntil && b!.shieldUntil.getTime() > now ? b!.shieldUntil : null;
  const protectedUntil = owner && isProtected(owner, now) ? new Date(owner.createdAt.getTime() + RAID.newPlayerMs) : null;
  return {
    id: b!.id,
    kind: b!.kind,
    mine,
    pvp: viewerOn && ownerOn,
    enclosed: c.enclosed,
    ring: c.ring.map((w) => ({ id: w.id, level: w.level, hp: w.hp ?? 0, maxHp: wallLevel(w.level).hp })),
    weakest: c.weakest ? { id: c.weakest.id, hp: c.weakest.hp ?? 0, level: c.weakest.level } : null,
    // Rivals see how many defend, not what: that's what scouting is for (phase 2).
    garrison: mine ? c.garrison : null,
    defenders: stackSize(c.garrison),
    here: mine ? toStack(c.stacks.filter((s) => s.buildingId === b!.id)) : null,
    shieldUntil,
    protectedUntil,
    incoming: incoming.map((s) => ({ id: s.id, mine: s.ownerId === viewerId, departsAt: s.departsAt, arrivesAt: s.arrivesAt })),
  };
}

// ---- Crews ----------------------------------------------------------------------------

export type CrewOrder = { fromId: number; targetId: number; units: Stack; mission: "attack" | "move" };

/** Sends units from one of your buildings: to raid a rival's storage or business, or to station them at another of yours. */
export async function sendCrew(tx: Tx, fx: Effects, playerId: string, o: CrewOrder) {
  await assertPvp(playerId);
  const p = await lockPlayer(tx, playerId);
  const now = Date.now();
  const size = stackSize(o.units);
  if (size < 1) fail("invalid_units", 400);
  if (size > RAID.maxCrew) fail("crewTooBig");
  if (o.fromId === o.targetId) fail("invalidTargets");
  const from = await getBuilding(tx, o.fromId);
  if (!from || from.ownerId !== p.id || !isPost(from.kind)) fail("invalidCrewStart");
  const [target] = (await selectBuildings(tx).where(eq(entity.id, o.targetId)).for("update", { of: building })) as Building[];
  if (!target) fail("buildingNotFound", 404);

  let defender: Player | null = null;
  if (o.mission === "attack") {
    if (target.kind !== "storage" && target.kind !== "business") fail("cantRaidThis");
    if (!target.ownerId) fail("cantRaidThis");
    if (target.ownerId === p.id) fail("ownBuilding");
    if (UNIT_TYPES.some((t) => (o.units[t] ?? 0) > 0 && !UNITS[t].raids)) fail("guardsDontRaid");
    if (distance(from!, target) > RAID.rangeM) fail("tooFarToRaid");
    if (target.shieldUntil && target.shieldUntil.getTime() > now) fail("buildingShielded");
    if (!(await pvpEnabled(target.ownerId!))) fail("playerHasNoPvp");
    defender = await getPlayer(tx, target.ownerId!);
    if (!defender || isProtected(defender, now)) fail("newPlayerProtected");
    const since = new Date(now - DAY_MS);
    const [[launched], [out]] = await Promise.all([
      tx
        .select({ all: count(), same: sql<number>`count(*) filter (where ${raid.defenderId} = ${target.ownerId})`.mapWith(Number) })
        .from(raid)
        .where(and(eq(raid.attackerId, p.id), gt(raid.launchedAt, since))),
      tx
        .select({ n: count() })
        .from(crew)
        .innerJoin(entity, eq(entity.id, crew.id))
        .where(and(eq(entity.ownerId, p.id), eq(crew.mission, "attack"))),
    ]);
    if (out.n >= RAID.crewsOut) fail("crewAlreadyOut");
    if (launched.all >= RAID.perDay) fail("tooManyRaidsToday");
    if (launched.same >= RAID.samePlayerPerDay) fail("tooManyRaidsOnPlayer");
  } else {
    if (target.ownerId !== p.id || !isPost(target.kind)) fail("invalidCrewTarget");
  }

  await takeUnits(tx, { buildingId: from!.id }, o.units);
  const road = await crewRoute(tx, from!, target, p.id);
  const seconds = crewSeconds(o.units, road?.metres ?? distance(from!, target));
  const t = o.mission === "attack" ? raidTimes(now, seconds) : { departsAt: now, arrivesAt: now + seconds * 1000 };
  const departsAt = new Date(t.departsAt);
  const arrivesAt = new Date(t.arrivesAt);
  const [e] = await tx
    .insert(entity)
    .values({ kind: "crew", ownerId: p.id, ...pointAt(from!), ...routeTo(from!, target, road), departsAt, arrivesAt })
    .returning({ id: entity.id });
  let raidId: number | null = null;
  if (o.mission === "attack") {
    const [r] = await tx
      .insert(raid)
      .values({ attackerId: p.id, defenderId: target.ownerId!, targetId: target.id, targetKind: target.kind, lat: target.lat, lng: target.lng, crew: o.units, arrivesAt })
      .returning({ id: raid.id });
    raidId = r.id;
    // Raiding ends your own new-player protection.
    if (!p.pvpSince) await tx.update(player).set({ pvpSince: new Date(now) }).where(eq(player.id, p.id));
  }
  await tx.insert(crew).values({ id: e.id, mission: o.mission, phase: "outbound", fromId: from!.id, targetId: target.id, defenderId: target.ownerId === p.id ? null : target.ownerId, raidId });
  await addUnits(tx, p.id, { crewId: e.id }, o.units);
  await schedule(tx, "crewArrive", crewKey(e.id), arrivesAt, { crewId: e.id });

  const shown = publicCrew({
    id: e.id,
    ownerId: p.id,
    mission: o.mission,
    phase: "outbound",
    targetId: target.id,
    lat: from!.lat,
    lng: from!.lng,
    toLat: target.lat,
    toLng: target.lng,
    route: road?.route ?? null,
    departsAt,
    arrivesAt,
    units: o.units,
  });
  fx.push(() => toAreas([from!, target], "crewChanged", shown));
  if (o.mission === "attack") {
    const minutes = Math.max(1, Math.round((t.arrivesAt - now) / 60_000));
    const what = target.kind === "storage" ? "📦 storage" : "🏢 business";
    fx.push(() => notify(target.ownerId!, `🚨 Raid coming: ${p.nickname}`, `A crew of ${size} is gearing up to raid your ${what}. It arrives in ${minutes} min.`));
    fx.push(() => toUser(target.ownerId!, "raidAlarm", { crewId: e.id, raidId, targetId: target.id, attacker: p.nickname, size, arrivesAt }));
    fx.push(() => refresh(target.ownerId!));
  }
  return { crew: shown, seconds, raidId };
}

export type MoveOrder = { from: Place; units: Stack; to: { buildingId: number } | Coords };

/**
 * Walks units from one of your buildings, or from a group standing in the open,
 * to another of your buildings (they're stationed there) or to any spot (they
 * stand there, a group in the open).
 */
export async function moveOrder(tx: Tx, fx: Effects, playerId: string, o: MoveOrder) {
  await assertPvp(playerId);
  const p = await lockPlayer(tx, playerId);
  if (stackSize(o.units) < 1) fail("invalid_units", 400);
  let start: Coords;
  let group: { id: number } | null = null;
  if ("buildingId" in o.from) {
    const b = await getBuilding(tx, o.from.buildingId);
    if (!b || b.ownerId !== p.id || !isPost(b.kind)) fail("invalidCrewStart");
    start = b!;
  } else {
    const [g] = await tx
      .select({ id: entity.id, ownerId: entity.ownerId, lat: entity.lat, lng: entity.lng, phase: crew.phase })
      .from(entity)
      .innerJoin(crew, eq(crew.id, entity.id))
      .where(eq(entity.id, o.from.crewId))
      .for("update");
    if (!g || g.ownerId !== p.id || g.phase !== "idle") fail("invalidCrewStart");
    start = g!;
    group = g!;
  }
  let dest: Coords;
  let targetId: number | null = null;
  if ("buildingId" in o.to) {
    const t = await getBuilding(tx, o.to.buildingId);
    if (!t || t.ownerId !== p.id || !isPost(t.kind)) fail("invalidCrewTarget");
    if ("buildingId" in o.from && o.from.buildingId === t!.id) fail("invalidTargets");
    dest = t!;
    targetId = t!.id;
  } else {
    dest = { lat: o.to.lat, lng: o.to.lng };
  }
  if (distance(start, dest) > RAID.rangeM) fail("tooFarToMove");
  if (distance(start, dest) < 5) fail("invalidTargets");

  const now = Date.now();
  const road = await crewRoute(tx, start, dest, p.id);
  const seconds = crewSeconds(o.units, road?.metres ?? distance(start, dest));
  const arrivesAt = new Date(now + seconds * 1000);
  const all = group ? await stackAt(tx, { crewId: group.id }) : null;
  const whole = !!all && UNIT_TYPES.every((t) => (all[t] ?? 0) === (o.units[t] ?? 0));
  let id: number;
  if (group && whole) {
    // The whole group walks: same entity, new trip.
    id = group.id;
    await tx.update(entity).set({ ...pointAt(start), ...routeTo(start, dest, road), departsAt: new Date(now), arrivesAt, updatedAt: new Date(now) }).where(eq(entity.id, id));
    await tx.update(crew).set({ phase: "outbound", targetId, fromId: null }).where(eq(crew.id, id));
  } else {
    const [e] = await tx
      .insert(entity)
      .values({ kind: "crew", ownerId: p.id, ...pointAt(start), ...routeTo(start, dest, road), departsAt: new Date(now), arrivesAt })
      .returning({ id: entity.id });
    id = e.id;
    await tx.insert(crew).values({ id, mission: "move", phase: "outbound", fromId: "buildingId" in o.from ? o.from.buildingId : null, targetId });
    await moveUnits(tx, o.from, { crewId: id }, o.units);
  }
  await schedule(tx, "crewArrive", crewKey(id), arrivesAt, { crewId: id });
  const shown = publicCrew({ id, ownerId: p.id, mission: "move", phase: "outbound", targetId, lat: start.lat, lng: start.lng, toLat: dest.lat, toLng: dest.lng, route: road?.route ?? null, departsAt: new Date(now), arrivesAt, units: o.units });
  fx.push(() => toAreas([start, dest], "crewChanged", shown));
  if (group && !whole) {
    const rest = await stackAt(tx, { crewId: group.id });
    const left = publicCrew({ id: group.id, ownerId: p.id, mission: "move", phase: "idle", targetId: null, lat: start.lat, lng: start.lng, toLat: null, toLng: null, route: null, departsAt: null, arrivesAt: null, units: rest });
    fx.push(() => toAreas([start], "crewChanged", left));
  }
  if ("buildingId" in o.from) {
    const b = o.from.buildingId;
    fx.push(() => toAreas([start], "buildingsChanged", { ids: [b] }));
  }
  fx.push(() => refresh(p.id));
  return { crew: shown, seconds };
}

/** A group that walked to a spot stands there; next to another of your groups, it joins it. */
async function standAt(tx: Tx, fx: Effects, c: { id: number; ownerId: string | null; lat: number; lng: number; toLat: number | null; toLng: number | null }, spot: Coords) {
  const ownerId = c.ownerId!;
  const [other] = await tx
    .select({ id: entity.id, lat: entity.lat, lng: entity.lng })
    .from(entity)
    .innerJoin(crew, eq(crew.id, entity.id))
    .where(and(eq(entity.ownerId, ownerId), eq(crew.phase, "idle"), sql`${entity.id} <> ${c.id}`, near(spot, RAID.mergeM)))
    .limit(1)
    .for("update");
  if (other) {
    await moveAll(tx, { crewId: c.id }, { crewId: other.id });
    await endCrew(tx, fx, c);
    const units = await stackAt(tx, { crewId: other.id });
    const shown = publicCrew({ id: other.id, ownerId, mission: "move", phase: "idle", targetId: null, lat: other.lat, lng: other.lng, toLat: null, toLng: null, route: null, departsAt: null, arrivesAt: null, units });
    fx.push(() => toAreas([other], "crewChanged", shown));
  } else {
    await tx.update(entity).set({ ...pointAt(spot), toLat: null, toLng: null, route: null, path: null, departsAt: null, arrivesAt: null, updatedAt: new Date() }).where(eq(entity.id, c.id));
    await tx.update(crew).set({ phase: "idle", targetId: null }).where(eq(crew.id, c.id));
    const units = await stackAt(tx, { crewId: c.id });
    const shown = publicCrew({ id: c.id, ownerId, mission: "move", phase: "idle", targetId: null, lat: spot.lat, lng: spot.lng, toLat: null, toLng: null, route: null, departsAt: null, arrivesAt: null, units });
    fx.push(() => toAreas([spot], "crewChanged", shown));
  }
  fx.push(() => refresh(ownerId));
}

/** Where a crew is right now, along its route. */
export function crewNow(c: { lat: number; lng: number; toLat: number | null; toLng: number | null; route: string | null; departsAt: Date | null; arrivesAt: Date | null }, now: number): Coords {
  const start = c.departsAt?.getTime() ?? now;
  const end = c.arrivesAt?.getTime() ?? now;
  if (now <= start) return { lat: c.lat, lng: c.lng };
  const path: Path = c.route ? decodePath(c.route) : [[c.lng, c.lat], [c.toLng!, c.toLat!]];
  const k = end > start ? Math.min(1, (now - start) / (end - start)) : 1;
  const p = pointAlong(path, k, pathStops(path));
  return { lat: p.lat, lng: p.lng };
}

/** Turns a crew around: it heads back to where it came from (still gearing up: its units are back at once). */
export async function recallCrew(tx: Tx, fx: Effects, playerId: string, id: number) {
  const p = await lockPlayer(tx, playerId);
  const [c] = await tx
    .select({ ...crewCols, fromId: crew.fromId, raidId: crew.raidId, defenderId: crew.defenderId })
    .from(entity)
    .innerJoin(crew, eq(crew.id, entity.id))
    .where(and(eq(entity.id, id), eq(entity.ownerId, p.id)))
    .for("update");
  if (!c) fail("crewNotFound", 404);
  if (c.phase !== "outbound") fail("crewAlreadyReturning");
  const now = Date.now();
  if (c.raidId) await tx.update(raid).set({ status: "recalled" }).where(eq(raid.id, c.raidId));
  if (c.defenderId) {
    const d = c.defenderId;
    fx.push(() => notify(d, "🏳️ Raid called off", `${p.nickname} turned their crew around.`));
    fx.push(() => toUser(d, "raidCalledOff", { raidId: c.raidId }));
    fx.push(() => refresh(d));
  }
  const origin = c.fromId ? await getBuilding(tx, c.fromId) : null;
  const units = await stackAt(tx, { crewId: c.id });
  // Still gearing up, or the start is gone: back home now.
  if (!origin || (c.departsAt && now <= c.departsAt.getTime())) {
    await landUnits(tx, p.id, origin, units);
    await endCrew(tx, fx, c);
    return { recalled: true, home: true };
  }
  const here = crewNow(c, now);
  const road = await crewRoute(tx, here, origin, p.id);
  const seconds = crewSeconds(units, road?.metres ?? distance(here, origin));
  const arrivesAt = new Date(now + seconds * 1000);
  await tx
    .update(entity)
    .set({ ...pointAt(here), ...routeTo(here, origin, road), departsAt: new Date(now), arrivesAt, updatedAt: new Date(now) })
    .where(eq(entity.id, c.id));
  await tx.update(crew).set({ phase: "returning", targetId: origin.id }).where(eq(crew.id, c.id));
  await cancel(tx, crewKey(c.id));
  await schedule(tx, "crewHome", homeKey(c.id), arrivesAt, { crewId: c.id });
  const shown = publicCrew({ ...c, phase: "returning", targetId: origin.id, lat: here.lat, lng: here.lng, toLat: origin.lat, toLng: origin.lng, route: road?.route ?? null, departsAt: new Date(now), arrivesAt, units });
  fx.push(() => toAreas([here, origin], "crewChanged", shown));
  return { recalled: true, home: false, crew: shown };
}

export async function endCrew(tx: Tx, fx: Effects, c: { id: number; lat: number; lng: number; toLat: number | null; toLng: number | null; ownerId: string | null }) {
  await cancel(tx, crewKey(c.id));
  await cancel(tx, homeKey(c.id));
  await tx.delete(entity).where(eq(entity.id, c.id));
  fx.push(() => toAreas([c, { lat: c.toLat ?? c.lat, lng: c.toLng ?? c.lng }], "crewGone", { id: c.id }));
  if (c.ownerId) fx.push(() => refresh(c.ownerId!));
}

/** Units coming home: to the building they left from, else the workbench, else any storage. Lost if there's none. */
async function landUnits(tx: Tx, ownerId: string, home: Building | null, units: Stack) {
  const dest = home && home.ownerId === ownerId && isPost(home.kind) ? home : await fallbackPost(tx, ownerId);
  if (dest) await addUnits(tx, ownerId, { buildingId: dest.id }, units);
  return dest;
}
export async function fallbackPost(tx: Tx, ownerId: string) {
  const [b] = (await selectBuildings(tx)
    .where(and(eq(entity.ownerId, ownerId), inArray(entity.kind, ["workbench", "storage"])))
    .orderBy(sql`${entity.kind} = 'workbench' desc`, asc(entity.level))
    .limit(1)) as Building[];
  return b ?? null;
}

onJob("crewArrive", async (tx, fx, { crewId, since }) => {
  const [c] = await tx
    .select({ ...crewCols, fromId: crew.fromId, raidId: crew.raidId, defenderId: crew.defenderId })
    .from(entity)
    .innerJoin(crew, eq(crew.id, entity.id))
    .where(eq(entity.id, crewId))
    .for("update");
  if (!c || c.phase !== "outbound") return;
  const units = await stackAt(tx, { crewId: c.id });
  const target = c.targetId ? ((await selectBuildings(tx).where(eq(entity.id, c.targetId)).for("update", { of: building })) as Building[])[0] : undefined;
  const origin = c.fromId ? await getBuilding(tx, c.fromId) : null;

  if (c.mission === "move") {
    // Sent to a spot: they stand there in the open.
    if (!c.targetId && c.toLat != null && c.toLng != null) return standAt(tx, fx, c, { lat: c.toLat, lng: c.toLng });
    // Stationed where they were sent; if it's gone (or not yours any more), they go back.
    if (target && target.ownerId === c.ownerId && isPost(target.kind)) {
      await moveAll(tx, { crewId: c.id }, { buildingId: target.id });
      await endCrew(tx, fx, c);
      fx.push(() => toAreas([target], "buildingsChanged", { ids: [target.id] }));
      fx.push(() => refresh(c.ownerId!));
      return;
    }
    return sendHome(tx, fx, c, units, origin, null);
  }

  // An attack whose target is gone: the crew goes home empty.
  if (!target || !target.ownerId || target.ownerId === c.ownerId || (target.kind !== "storage" && target.kind !== "business")) {
    if (c.raidId) await tx.update(raid).set({ status: "gone" }).where(eq(raid.id, c.raidId));
    return sendHome(tx, fx, c, units, origin, null);
  }
  // Defenders still standing at the target or nearby: the crew stays at the gate and
  // fights them in the open (clash.ts) until one side falls, or gives up after a while.
  const now = Date.now();
  const comp = await compound(tx, target);
  if (stackSize(comp.garrison) > 0) {
    const start = typeof since === "number" ? since : now;
    if (now - start < RAID.siegeMs) {
      // It stands at the end of its road (the route stays, for the walls on it).
      if (start === now && (!c.arrivesAt || c.arrivesAt.getTime() > now)) {
        const departsAt = new Date(Math.min(c.departsAt?.getTime() ?? now, now - 1000));
        const arrivesAt = new Date(now);
        await tx.update(entity).set({ departsAt, arrivesAt, updatedAt: new Date(now) }).where(eq(entity.id, c.id));
        const shown = publicCrew({ ...c, departsAt, arrivesAt, units });
        fx.push(() => toAreas([target], "crewChanged", shown));
      }
      const next = new Date(now + RAID.siegeCheckMs);
      await schedule(tx, "crewArrive", crewKey(c.id), next, { crewId: c.id, since: start });
      return next;
    }
    return giveUp(tx, fx, c, target, units, origin);
  }
  const result = await resolveRaid(tx, fx, c, target, units, comp.enclosed);
  return sendHome(tx, fx, c, result.survivors, origin, result.loot);
});

/** The defenders outlasted the crew at the gate: it goes home empty-handed. */
async function giveUp(
  tx: Tx,
  fx: Effects,
  c: { id: number; ownerId: string | null; raidId: number | null; lat: number; lng: number; toLat: number | null; toLng: number | null; mission: string },
  target: Building,
  units: Stack,
  origin: Building | null,
) {
  const attackerId = c.ownerId!;
  const defenderId = target.ownerId!;
  if (c.raidId) await tx.update(raid).set({ status: "retreat" }).where(eq(raid.id, c.raidId));
  await addHeld(tx, defenderId);
  const [a, d] = await Promise.all([getPlayer(tx, attackerId), getPlayer(tx, defenderId)]);
  const summary = { raidId: c.raidId, targetId: target.id, outcome: "retreat" };
  fx.push(() => toUser(attackerId, "raidDone", { ...summary, side: "attacker" }));
  fx.push(() => toUser(defenderId, "raidDone", { ...summary, side: "defender" }));
  fx.push(() => notify(attackerId, "🏃 Crew retreated", `${d?.nickname ?? "Their"} defenders held out. Your crew is coming back.`));
  fx.push(() => notify(defenderId, "🛡️ Raid held off", `${a?.nickname ?? "A rival"}'s crew gave up and went home.`));
  fx.push(() => refresh(defenderId));
  return sendHome(tx, fx, c, units, origin, null);
}

/** The fight at the target, the breach and the loot. */
async function resolveRaid(
  tx: Tx,
  fx: Effects,
  c: { id: number; ownerId: string | null; raidId: number | null; route: string | null; lat: number; lng: number },
  target: Building,
  units: Stack,
  enclosed: boolean,
) {
  const now = Date.now();
  const attackerId = c.ownerId!;
  const defenderId = target.ownerId!;
  // The fight already happened in the open on the way in (clash.ts): nobody is left to stop the crew.
  const f = { outcome: "won" as const, rounds: [], attackers: units, defenders: {}, attackersLost: {}, defendersLost: {} };
  let survivors = units;

  // Walls standing on the crew's path now (built or repaired during the warning count too):
  // its breachers hit them one after another, and every one must fall to get through.
  const onPath = await wallsOnPath(tx, c.route ? decodePath(c.route) : [[c.lng, c.lat], [target.lng, target.lat]], attackerId, target);
  let wall: { id: number; before: number; after: number; breached: boolean } | null = null;
  const walls: { id: number; before: number; after: number }[] = [];
  let through = f.outcome === "won";
  if (through && onPath.length) {
    let dmg = breachDamage(survivors);
    for (const w of onPath) {
      const hit = Math.min(dmg, w.hp);
      dmg -= hit;
      walls.push({ id: w.id, before: w.hp, after: w.hp - hit });
      if (hit > 0) await tx.update(building).set({ hp: w.hp - hit }).where(eq(building.id, w.id));
      if (w.hp - hit > 0) break;
    }
    const stopped = walls.find((w) => w.after > 0);
    through = !stopped;
    const shown = stopped ?? walls[walls.length - 1];
    wall = { id: shown.id, before: walls.reduce((n, w) => n + w.before, 0), after: walls.reduce((n, w) => n + w.after, 0), breached: through };
    if (breachDamage(survivors) > 0) {
      survivors = { ...survivors };
      delete survivors.breacher;
      // Used up on the breach.
      await tx.delete(unit).where(and(eq(unit.crewId, c.id), eq(unit.type, "breacher")));
    }
    const hitIds = walls.filter((w) => w.after !== w.before).map((w) => w.id);
    if (hitIds.length) {
      const hit = onPath.filter((w) => hitIds.includes(w.id));
      fx.push(() => toAreas(hit, "buildingsChanged", { ids: hitIds }));
    }
  }

  let taken: { name: string; count: number }[] = [];
  let home: { name: string; count: number }[] = [];
  let cash = { taken: 0, home: 0 };
  if (through) {
    if (target.kind === "storage") {
      const stock = (await buildingStock(tx, [target.id])).map((s) => ({ name: s.name, count: Number(s.count) }));
      const l = storageLoot(stock, stackCarry(survivors));
      taken = l.taken;
      home = l.home;
      for (const t of taken) await takeFromBuilding(tx, target.id, t.name, t.count);
    } else {
      // Half the uncollected cash: the business's clock moves on by half of what it has banked.
      const boosters = await activeBoosters(tx, defenderId);
      const since = target.tickedAt.getTime();
      const uncollected = businessIncome(target.level, since, now, boosters);
      cash = cashLoot(uncollected);
      const banked = Math.min(now - since, config.businessFarmLimitHourds * 3600_000);
      await tx.update(building).set({ tickedAt: new Date(now - Math.ceil(banked / 2)) }).where(eq(building.id, target.id));
    }
  }

  const outcome = through ? "won" : "held";
  const shieldUntil = new Date(now + RAID.shieldMs);
  await tx.update(building).set({ shieldUntil }).where(eq(building.id, target.id));
  const stolen = goodsValue(taken) + cash.taken;
  if (stolen > 0) await addRaided(tx, attackerId, stolen);
  if (outcome === "held") await addHeld(tx, defenderId);
  const result = {
    fight: f,
    garrison: {},
    enclosed,
    wall,
    walls,
    taken,
    home,
    cash,
    stolen,
  };
  if (c.raidId) await tx.update(raid).set({ status: outcome, result }).where(eq(raid.id, c.raidId));

  const [a, d] = await Promise.all([getPlayer(tx, attackerId), getPlayer(tx, defenderId)]);
  const goods = (list: { name: string; count: number }[]) => list.map((g) => `${g.count} ${itemByName.get(g.name)?.emoji ?? g.name}`).join(" ");
  const lootLine = target.kind === "storage" ? goods(home) || "nothing" : `$${cash.home}`;
  const lostLine = target.kind === "storage" ? goods(taken) || "nothing" : `$${cash.taken}`;
  const summary = { raidId: c.raidId, targetId: target.id, outcome };
  fx.push(() => toUser(attackerId, "raidDone", { ...summary, side: "attacker" }));
  fx.push(() => toUser(defenderId, "raidDone", { ...summary, side: "defender" }));
  const aMsg: Record<string, [string, string]> = {
    won: ["💰 Raid won", `Your crew got into ${d?.nickname ?? "their"} base and is bringing home ${lootLine}.`],
    held: ["🧱 The wall held", `Your crew got to ${d?.nickname ?? "their"} base but couldn't break the wall.`],
  };
  const dMsg: Record<string, [string, string]> = {
    won: ["🚨 You were raided", `${a?.nickname ?? "A rival"} broke in and took ${lostLine}.`],
    held: ["🧱 Your wall held", `${a?.nickname ?? "A rival"}'s crew couldn't get through the wall.`],
  };
  fx.push(() => notify(attackerId, ...aMsg[outcome]));
  fx.push(() => notify(defenderId, ...dMsg[outcome]));
  fx.push(() => refresh(defenderId));
  fx.push(() => toAreas([target], "buildingsChanged", { ids: [target.id] }));
  return { survivors, loot: { goods: home, cash: cash.home } };
}

/** Sends a crew back to its start with what it carries. No one left: it's gone. */
async function sendHome(
  tx: Tx,
  fx: Effects,
  c: { id: number; ownerId: string | null; lat: number; lng: number; toLat: number | null; toLng: number | null; mission: string },
  units: Stack,
  origin: Building | null,
  loot: { goods: { name: string; count: number }[]; cash: number } | null,
) {
  const ownerId = c.ownerId!;
  if (stackSize(units) === 0) return endCrew(tx, fx, c);
  const from = { lat: c.toLat ?? c.lat, lng: c.toLng ?? c.lng };
  const home = origin && origin.ownerId === ownerId ? origin : await fallbackPost(tx, ownerId);
  if (!home) {
    // Nowhere to go back to: the crew disbands where it is.
    return endCrew(tx, fx, c);
  }
  const road = await crewRoute(tx, from, home, ownerId);
  const now = Date.now();
  const arrivesAt = new Date(now + crewSeconds(units, road?.metres ?? distance(from, home)) * 1000);
  await tx
    .update(entity)
    .set({ ...pointAt(from), ...routeTo(from, home, road), departsAt: new Date(now), arrivesAt, updatedAt: new Date(now) })
    .where(eq(entity.id, c.id));
  await tx.update(crew).set({ phase: "returning", targetId: home.id, loot }).where(eq(crew.id, c.id));
  await schedule(tx, "crewHome", homeKey(c.id), arrivesAt, { crewId: c.id });
  const shown = publicCrew({ id: c.id, ownerId, mission: c.mission as "attack", phase: "returning", targetId: home.id, lat: from.lat, lng: from.lng, toLat: home.lat, toLng: home.lng, route: road?.route ?? null, departsAt: new Date(now), arrivesAt, units, loot: !!loot && (loot.cash > 0 || loot.goods.length > 0) });
  fx.push(() => toAreas([from, home], "crewChanged", shown));
  fx.push(() => refresh(ownerId));
}

onJob("crewHome", async (tx, fx, { crewId }) => {
  const [c] = await tx
    .select({ ...crewCols, loot: crew.loot })
    .from(entity)
    .innerJoin(crew, eq(crew.id, entity.id))
    .where(eq(entity.id, crewId))
    .for("update");
  if (!c || c.phase !== "returning") return;
  const ownerId = c.ownerId!;
  const units = await stackAt(tx, { crewId: c.id });
  const home = c.targetId ? await getBuilding(tx, c.targetId) : null;
  const dest = await landUnits(tx, ownerId, home, units);
  if (c.loot) {
    if (c.loot.cash > 0) await credit(tx, ownerId, c.loot.cash);
    // Goods land at the storage the crew left from, else your first storage, else the workbench.
    const store = dest?.kind === "storage" || dest?.kind === "workbench" ? dest : await fallbackPost(tx, ownerId);
    if (store) for (const g of c.loot.goods) await addToBuilding(tx, store.id, g.name, g.count);
    if (c.loot.cash > 0 || c.loot.goods.length) {
      const goods = c.loot.goods.map((g) => `${g.count} ${itemByName.get(g.name)?.emoji ?? g.name}`).join(" ");
      fx.push(() => notify(ownerId, "🏠 Crew home", `Unloaded ${[goods, c.loot!.cash ? `$${c.loot!.cash}` : ""].filter(Boolean).join(" and ")}.`));
    }
  }
  await endCrew(tx, fx, c);
});

// ---- Map and lists --------------------------------------------------------------------

export const crewCols = {
  id: entity.id,
  ownerId: entity.ownerId,
  mission: crew.mission,
  phase: crew.phase,
  targetId: crew.targetId,
  lat: entity.lat,
  lng: entity.lng,
  toLat: entity.toLat,
  toLng: entity.toLng,
  route: entity.route,
  departsAt: entity.departsAt,
  arrivesAt: entity.arrivesAt,
};

type CrewView = {
  id: number;
  ownerId: string | null;
  mission: "attack" | "move";
  phase: "outbound" | "returning" | "idle";
  targetId: number | null;
  lat: number;
  lng: number;
  toLat: number | null;
  toLng: number | null;
  route: string | null;
  departsAt: Date | null;
  arrivesAt: Date | null;
  units?: Stack;
  loot?: boolean;
};
export const publicCrew = (c: CrewView) => ({
  id: c.id,
  ownerId: c.ownerId,
  mission: c.mission,
  phase: c.phase,
  targetId: c.targetId,
  from: { lat: c.lat, lng: c.lng },
  to: c.toLat != null && c.toLng != null ? { lat: c.toLat, lng: c.toLng } : { lat: c.lat, lng: c.lng },
  route: c.route,
  /** Sets off then (an attack crew gears up at the start until this time). */
  startedAt: c.departsAt!,
  arrivesAt: c.arrivesAt!,
  size: stackSize(c.units ?? {}),
  units: c.units ?? {},
  loot: c.loot ?? false,
});

/** Crews whose route crosses the view; rivals see only how many. */
export async function crewsInView(q: Q, viewerId: string, b: Bounds) {
  const rows = await q
    .select({ ...crewCols, nickname: player.nickname })
    .from(entity)
    .innerJoin(crew, eq(crew.id, entity.id))
    .leftJoin(player, eq(player.id, entity.ownerId))
    .where(and(eq(entity.kind, "crew"), or(and(ne(crew.phase, "idle"), routeInBox(b)), and(eq(crew.phase, "idle"), inBox(b)))))
    .limit(500);
  const ids = rows.map((r) => r.id);
  const [stacks, hps] = rows.length
    ? await Promise.all([
        unitCounts(q, inArray(unit.crewId, ids)),
        q.select({ crewId: unit.crewId, hp: sql<number>`sum(${unit.hp})::int`.mapWith(Number) }).from(unit).where(inArray(unit.crewId, ids)).groupBy(unit.crewId),
      ])
    : [[], []];
  const hpOf = new Map(hps.map((h) => [h.crewId, h.hp]));
  return rows.map((r) => {
    const units = toStack(stacks.filter((s) => s.crewId === r.id));
    const shown = publicCrew({ ...r, units });
    // Every unit is out on the map for all to see.
    return { ...shown, hp: hpOf.get(r.id) ?? 0, nickname: r.nickname, mine: r.ownerId === viewerId };
  });
}

/** Units stationed at buildings in the view, so they stand on the map around them. */
export async function postsInView(q: Q, b: Bounds) {
  const rows = await q
    .select({ buildingId: unit.buildingId, ownerId: unit.ownerId, lat: entity.lat, lng: entity.lng, type: unit.type, count: sql<number>`count(*)::int`.mapWith(Number), hp: sql<number>`sum(${unit.hp})::int`.mapWith(Number) })
    .from(unit)
    .innerJoin(entity, eq(entity.id, unit.buildingId))
    .where(inBox(b))
    .groupBy(unit.buildingId, unit.ownerId, entity.lat, entity.lng, unit.type)
    .limit(2000);
  const by = new Map<number, { buildingId: number; ownerId: string; lat: number; lng: number; units: Stack; hp: number }>();
  for (const r of rows) {
    const p = by.get(r.buildingId!) ?? { buildingId: r.buildingId!, ownerId: r.ownerId, lat: r.lat, lng: r.lng, units: {}, hp: 0 };
    if (r.type in UNITS) p.units[r.type as UnitType] = r.count;
    p.hp += r.hp;
    by.set(r.buildingId!, p);
  }
  return [...by.values()];
}

/** Everything the army screens need in one call: units per building, crews out, raids, limits. */
export async function army(q: Q, playerId: string) {
  const now = Date.now();
  const since = new Date(now - DAY_MS);
  const [p, on, posts, stacks, crews, crewStacks, raids, [today], workbench, incoming] = await Promise.all([
    getPlayer(q, playerId),
    pvpEnabled(playerId),
    selectBuildings(q).where(and(eq(entity.ownerId, playerId), inArray(entity.kind, [...POSTS]))),
    unitCounts(q, and(eq(unit.ownerId, playerId), isNotNull(unit.buildingId))),
    q.select(crewCols).from(entity).innerJoin(crew, eq(crew.id, entity.id)).where(eq(entity.ownerId, playerId)),
    unitCounts(q, and(eq(unit.ownerId, playerId), isNotNull(unit.crewId))),
    raidHistory(q, playerId),
    q.select({ n: count() }).from(raid).where(and(eq(raid.attackerId, playerId), gt(raid.launchedAt, since))),
    q.select({ id: entity.id }).from(entity).where(and(eq(entity.ownerId, playerId), eq(entity.kind, "workbench"))).limit(1),
    q
      .select({ raidId: raid.id, crewId: crew.id, targetId: raid.targetId, attacker: player.nickname, crew: raid.crew, arrivesAt: raid.arrivesAt })
      .from(raid)
      .innerJoin(crew, eq(crew.raidId, raid.id))
      .innerJoin(player, eq(player.id, raid.attackerId))
      .where(and(eq(raid.defenderId, playerId), eq(raid.status, "coming"), eq(crew.phase, "outbound"))),
  ]);
  const units = (posts as Building[])
    .map((b) => ({ id: b.id, kind: b.kind, level: b.level, lat: b.lat, lng: b.lng, units: toStack(stacks.filter((s) => s.buildingId === b.id)) }))
    .filter((b) => b.kind === "workbench" || stackSize(b.units) > 0);
  const protectedUntil = p && isProtected(p, now) ? new Date(p.createdAt.getTime() + RAID.newPlayerMs) : null;
  return {
    pvp: on,
    workbenchId: workbench[0]?.id ?? null,
    posts: units,
    crews: crews.map((c) => publicCrew({ ...c, units: toStack(crewStacks.filter((s) => s.crewId === c.id)) })),
    raids,
    raidsLeft: Math.max(0, RAID.perDay - today.n),
    /** Raids on their way to you. */
    incoming: incoming.map((r) => ({ ...r, size: stackSize(r.crew as Stack) })),
    protectedUntil,
  };
}

/** Your last raids, both ways. */
export async function raidHistory(q: Q, playerId: string) {
  const rows = await q
    .select({
      id: raid.id,
      attackerId: raid.attackerId,
      defenderId: raid.defenderId,
      targetId: raid.targetId,
      targetKind: raid.targetKind,
      status: raid.status,
      crew: raid.crew,
      launchedAt: raid.launchedAt,
      arrivesAt: raid.arrivesAt,
      stolen: sql<number>`coalesce((${raid.result}->>'stolen')::bigint, 0)`.mapWith(Number),
    })
    .from(raid)
    .where(or(eq(raid.attackerId, playerId), eq(raid.defenderId, playerId)))
    .orderBy(desc(raid.launchedAt))
    .limit(30);
  const ids = [...new Set(rows.flatMap((r) => [r.attackerId, r.defenderId]))];
  const people = ids.length ? await q.select(publicOwner).from(player).where(inArray(player.id, ids)) : [];
  const who = (id: string) => people.find((p) => p.id === id) ?? null;
  return rows.map((r) => ({ ...r, attacker: who(r.attackerId), defender: who(r.defenderId), side: r.attackerId === playerId ? "attacker" : "defender" }));
}

/** One raid with its fight, for the replay. Only the two sides can see it. */
export async function getRaid(q: Q, playerId: string, id: number) {
  const [r] = await q.select().from(raid).where(eq(raid.id, id));
  if (!r || (r.attackerId !== playerId && r.defenderId !== playerId)) fail("raidNotFound", 404);
  const people = await q.select(publicOwner).from(player).where(inArray(player.id, [r!.attackerId, r!.defenderId]));
  return { ...r!, attacker: people.find((p) => p.id === r!.attackerId) ?? null, defender: people.find((p) => p.id === r!.defenderId) ?? null };
}

// ---- Upkeep ---------------------------------------------------------------------------

/**
 * Once a day every unit eats UPKEEP.perUnit wheat from its owner's storages.
 * Short of wheat, what there is gets eaten and a share of the units at home desert.
 */
export async function runUpkeep(tx: Tx, fx: Effects) {
  const owners = await tx
    .select({ ownerId: unit.ownerId, n: sql<number>`count(*)::int`.mapWith(Number) })
    .from(unit)
    .groupBy(unit.ownerId);
  for (const o of owners) {
    const need = o.n * UPKEEP.perUnit;
    if (need <= 0) continue;
    const have = Number((await storageTotals(tx, o.ownerId)).get(UPKEEP.name) ?? 0n);
    if (have >= need) {
      await takeFromStorages(tx, o.ownerId, UPKEEP.name, need);
      continue;
    }
    if (have > 0) await takeFromStorages(tx, o.ownerId, UPKEEP.name, have);
    const home = await unitCounts(tx, and(eq(unit.ownerId, o.ownerId), isNotNull(unit.buildingId)));
    let gone = 0;
    for (const s of home) {
      const n = Math.ceil(s.count * UPKEEP.desert);
      gone += n;
      await takeUnits(tx, { buildingId: s.buildingId! }, { [s.type as UnitType]: n });
    }
    if (gone > 0) fx.push(() => notify(o.ownerId, "🌾 Your units are hungry", `${gone} left without ${need - have} more 🌾. Keep wheat in your storages.`));
    fx.push(() => refresh(o.ownerId));
  }
}

onJob("pvpUpkeep", async (tx, fx) => {
  await runUpkeep(tx, fx);
  return new Date(Date.now() + DAY_MS);
});

export async function ensureUpkeepJob(tx: Tx) {
  await tx
    .insert(job)
    .values({ kind: "pvpUpkeep", key: "pvp:upkeep", runAt: new Date(Date.now() + DAY_MS) })
    .onConflictDoNothing({ target: job.key });
}

/** A building can't be removed while units are stationed in it. */
export async function assertNoUnits(q: Q, buildingId: number) {
  const [s] = await q.select({ id: unit.id }).from(unit).where(eq(unit.buildingId, buildingId)).limit(1);
  if (s) fail("unitsStationed");
}

