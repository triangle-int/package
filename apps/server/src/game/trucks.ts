import { and, eq, gt, gte, inArray, isNull, lte, or } from "drizzle-orm";
import {
  truckLabel,
  bboxAround,
  config,
  distance,
  itemByName,
  MARKET_REACH_M,
  scheduleIntervalMs,
  truckRoute,
  validRoute,
} from "@package/game";
import type { Q, Tx } from "../db";
import { building, truck, truckSchedule } from "../db/schema";
import { fail } from "../http";
import { inBounds, type Bounds, type Building } from "./buildings";
import { notify, toAreas } from "./events";
import { refresh } from "./sync";
import { tickFactory } from "./factory";
import { addToBuilding, takeFromBuilding, takeFromPlayer } from "./inventory";
import { cancel, onJob, schedule } from "./jobs";
import { addToTrade } from "./markets";
import { activeBoosters, charge, lockPlayer, type Player } from "./player";
import type { Effects } from "./tx";

export type Order = { fromId: number; toId: number; type: number; resource?: string; count: number };

const arriveKey = (id: number) => `truck:${id}`;
const scheduleKey = (id: number) => `schedule:${id}`;

/** Loads both ends (locking them) and checks the route is allowed. */
async function endpoints(tx: Tx, p: Player, o: Order) {
  if (o.fromId === o.toId) fail("invalidTargets");
  const rows = await tx
    .select()
    .from(building)
    .where(inArray(building.id, [o.fromId, o.toId]))
    .for("update");
  const from = rows.find((b) => b.id === o.fromId);
  const to = rows.find((b) => b.id === o.toId);
  const usable = (b?: Building) => b && (b.kind === "market" || b.ownerId === p.id);
  if (!usable(from) || !usable(to)) fail("buildingNotFound", 404);
  const bad = validRoute(from!.kind, to!.kind);
  if (bad) fail(bad);
  return { from: from!, to: to! };
}

/** Route preview: cost and duration, without sending anything. */
export async function quote(tx: Tx, playerId: string, o: Order) {
  const p = await lockPlayer(tx, playerId);
  const { from, to } = await endpoints(tx, p, o);
  const r = truckRoute(distance(from, to), o.type, o.count, await activeBoosters(tx, p.id));
  return { ...r, from: { lat: from.lat, lng: from.lng }, to: { lat: to.lat, lng: to.lng } };
}

/** Sends a delivery. Market legs must carry that market's resource group. */
export async function sendTruck(tx: Tx, fx: Effects, playerId: string, o: Order, scheduleId: number | null = null) {
  const p = await lockPlayer(tx, playerId);
  const { from, to } = await endpoints(tx, p, o);
  const resource = o.resource ?? fail("invalid_resource", 400);
  const item = itemByName.get(resource);
  if (!item) fail("invalid_resource", 400);
  for (const m of [from, to])
    if (m.kind === "market" && (item!.type !== "resource" || item!.group !== m.level)) fail("invalidMarketResource");

  const route = truckRoute(distance(from, to), o.type, o.count, await activeBoosters(tx, p.id));
  await charge(tx, p, route.cost);
  if (from.kind === "factory") await tickFactory(tx, from);
  if (from.kind === "market") await takeFromPlayer(tx, p.id, resource, o.count, "incorrectInventory");
  else await takeFromBuilding(tx, from.id, resource, o.count, "incorrectInventory");

  const now = new Date();
  const arrivesAt = new Date(now.getTime() + route.duration * 1000);
  const [t] = await tx
    .insert(truck)
    .values({
      ownerId: p.id,
      type: o.type,
      resource,
      count: BigInt(o.count),
      fromId: from.id,
      toId: to.id,
      fromLat: from.lat,
      fromLng: from.lng,
      toLat: to.lat,
      toLng: to.lng,
      startedAt: now,
      arrivesAt,
      scheduleId,
    })
    .returning();
  await schedule(tx, "truckArrive", arriveKey(t.id), arrivesAt, { truckId: t.id });
  fx.push(() => toAreas([from, to], "truckCreated", publicTruck(t)));
  return { truck: publicTruck(t), cost: route.cost };
}

onJob("truckArrive", async (tx, fx, { truckId }) => {
  const [t] = await tx.select().from(truck).where(eq(truck.id, truckId)).for("update");
  if (!t) return;
  const [dest] = await tx.select().from(building).where(eq(building.id, t.toId)).for("update");
  // Destination gone (it can't be removed while a truck is inbound, but the owner's account can): drop the cargo.
  if (dest?.kind === "market") await addToTrade(tx, t.ownerId, t.resource, t.count);
  else if (dest) await addToBuilding(tx, dest.id, t.resource, t.count);
  await tx.delete(truck).where(eq(truck.id, t.id));
  fx.push(() => refresh(t.ownerId));
  const emoji = itemByName.get(t.resource)?.emoji ?? t.resource;
  const [icon, name] = truckLabel(t.type);
  fx.push(() => notify(t.ownerId, `${icon} The ${name} has arrived`, `The ${name} with ${t.count} ${emoji} in place`));
  fx.push(() => toAreas([{ lat: t.fromLat, lng: t.fromLng }, { lat: t.toLat, lng: t.toLng }], "truckArrived", { id: t.id, ownerId: t.ownerId }));
});

// ---- Schedules ---------------------------------------------------------------------

export async function createSchedule(tx: Tx, fx: Effects, playerId: string, o: Order, interval: number) {
  if (!Number.isInteger(interval) || interval < 0 || interval >= config.scheduleInterval.length)
    fail("invalidScheduleInterval", 400);
  const nextAt = new Date(Date.now() + scheduleIntervalMs(interval));
  const [s] = await tx
    .insert(truckSchedule)
    .values({
      ownerId: playerId,
      fromId: o.fromId,
      toId: o.toId,
      type: o.type,
      resource: o.resource!,
      count: o.count,
      interval,
      nextAt,
    })
    .returning();
  // The first truck leaves now; a failure here (no money, no stock) cancels the whole order.
  const first = await sendTruck(tx, fx, playerId, o, s.id);
  await schedule(tx, "truckSchedule", scheduleKey(s.id), nextAt, { scheduleId: s.id });
  return { schedule: s, ...first };
}

onJob("truckSchedule", async (tx, fx, { scheduleId }) => {
  const [s] = await tx.select().from(truckSchedule).where(eq(truckSchedule.id, scheduleId));
  if (!s) return;
  const next = new Date(Date.now() + scheduleIntervalMs(s.interval));
  // A run that can't go (no money or stock right now) is skipped, as before; the schedule keeps going.
  try {
    await tx.transaction(async (sp) => {
      await sendTruck(sp, fx, s.ownerId, { fromId: s.fromId, toId: s.toId, type: s.type, resource: s.resource, count: s.count }, s.id);
    });
  } catch (e) {
    console.log(`[schedule ${s.id}] skipped:`, (e as Error).message);
  }
  fx.push(() => refresh(s.ownerId));
  await tx.update(truckSchedule).set({ nextAt: next }).where(eq(truckSchedule.id, s.id));
  return next;
});

export async function removeSchedule(tx: Tx, playerId: string, id: number) {
  const gone = await tx
    .delete(truckSchedule)
    .where(and(eq(truckSchedule.id, id), eq(truckSchedule.ownerId, playerId)))
    .returning({ id: truckSchedule.id });
  if (gone.length === 0) fail("scheduleNotFound", 404);
  await cancel(tx, scheduleKey(id));
}

export async function mySchedules(q: Q, playerId: string) {
  const [schedules, trucks] = await Promise.all([
    q.select().from(truckSchedule).where(eq(truckSchedule.ownerId, playerId)),
    q.select().from(truck).where(eq(truck.ownerId, playerId)),
  ]);
  return {
    schedules: schedules.map((s) => ({ ...s, trucks: trucks.filter((t) => t.scheduleId === s.id).map(publicTruck) })),
    trucks: trucks.filter((t) => t.scheduleId == null).map(publicTruck),
  };
}

// ---- Map -------------------------------------------------------------------------------

export const publicTruck = (t: typeof truck.$inferSelect) => ({
  id: t.id,
  ownerId: t.ownerId,
  type: t.type,
  resource: t.resource,
  count: t.count,
  from: { lat: t.fromLat, lng: t.fromLng },
  to: { lat: t.toLat, lng: t.toLng },
  startedAt: t.startedAt,
  arrivesAt: t.arrivesAt,
});

/** Trucks on the road with either end in view. Clients animate them from start/arrival times. */
export async function trucksInView(q: Q, b: Bounds) {
  const rows = await q
    .select()
    .from(truck)
    .where(and(gt(truck.arrivesAt, new Date()), or(inBounds(b, truck.fromLat, truck.fromLng), inBounds(b, truck.toLat, truck.toLng))))
    .limit(2000);
  return rows.map(publicTruck);
}

/** Where a player can send from and to: their factories/storages plus markets within reach. */
export async function deliveryTargets(q: Q, playerId: string) {
  const own = await q
    .select()
    .from(building)
    .where(and(eq(building.ownerId, playerId), inArray(building.kind, ["factory", "storage"])));
  const markets = new Map<number, Building>();
  for (const b of own) {
    const box = bboxAround(b, MARKET_REACH_M);
    const near = await q
      .select()
      .from(building)
      .where(
        and(
          eq(building.kind, "market"),
          isNull(building.ownerId),
          gte(building.lat, box.minLat),
          lte(building.lat, box.maxLat),
          gte(building.lng, box.minLng),
          lte(building.lng, box.maxLng),
        ),
      );
    for (const m of near) if (distance(m, b) <= MARKET_REACH_M) markets.set(m.id, m);
  }
  const m = [...markets.values()];
  return { starts: [...own, ...m], destinations: [...own.filter((b) => b.kind === "storage"), ...m] };
}
