import { and, eq, getTableColumns, gt, inArray, sql } from "drizzle-orm";
import {
  truckLabel,
  config,
  distance,
  itemByName,
  MARKET_REACH_M,
  scheduleIntervalMs,
  truckRoute,
  validRoute,
  soloSellPrice,
  saleExp,
  unlocked,
  nextStreak,
  streakBonus,
  type Discriminator,
} from "@package/game";
import type { Q, Tx } from "../db";
import { entity, player, truck, truckSchedule } from "../db/schema";
import { fail } from "../http";
import { buildingCols, entityCols, getBuilding, pointAt, routeInBox, routeTo, selectBuildings, type Bounds, type Building } from "./entities";
import { roadRoute } from "./router";
import { building } from "../db/schema";
import { notify, toAreas } from "./events";
import { refresh } from "./sync";
import { tickFactory } from "./factory";
import { addToBuilding, takeFromBuilding } from "./inventory";
import { cancel, onJob, schedule } from "./jobs";
import { addToTrade, takeFromTrade } from "./markets";
import { activeBoosters, charge, credit, giveExperience, lockPlayer, type Player } from "./player";
import type { Effects } from "./tx";
import { live } from "./live";
import { checkContract, deliverContract, matchingContract } from "./contracts";

export type Order = {
  fromId: number;
  toId: number;
  type: number;
  resource?: string;
  count: number;
  contractId?: number;
  /** For a market: sell the goods to the city on arrival (the default) or keep them there for the Bazaar. */
  sell?: boolean;
};

const arriveKey = (id: number) => `truck:${id}`;
const scheduleKey = (id: number) => `schedule:${id}`;

/** Loads both ends (locking them) and checks the route is allowed. */
async function endpoints(tx: Tx, p: Player, o: Order) {
  if (o.fromId === o.toId) fail("invalidTargets");
  const rows = (await selectBuildings(tx)
    .where(inArray(entity.id, [o.fromId, o.toId]))
    .for("update", { of: building })) as Building[];
  const from = rows.find((b) => b.id === o.fromId);
  const to = rows.find((b) => b.id === o.toId);
  const usable = (b?: Building) => b && (b.kind === "market" || b.ownerId === p.id);
  if (!usable(from) || !usable(to)) fail("buildingNotFound", 404);
  const bad = validRoute(from!.kind as Discriminator, to!.kind as Discriminator);
  if (bad) fail(bad);
  return { from: from!, to: to! };
}

/** Route preview: cost and duration, without sending anything. */
export async function quote(tx: Tx, playerId: string, o: Order) {
  const p = await lockPlayer(tx, playerId);
  const { from, to } = await endpoints(tx, p, o);
  const road = await roadRoute(from, to);
  const r = truckRoute(distance(from, to), o.type, o.count, await activeBoosters(tx, p.id), road?.metres);
  return { ...r, from: { lat: from.lat, lng: from.lng }, to: { lat: to.lat, lng: to.lng }, route: road?.route ?? null };
}

/** Sends a delivery. Every market takes every good; goods sent from a market come out of your stock there. */
export async function sendTruck(tx: Tx, fx: Effects, playerId: string, o: Order, scheduleId: number | null = null) {
  const p = await lockPlayer(tx, playerId);
  const { from, to } = await endpoints(tx, p, o);
  const resource = o.resource ?? fail("invalid_resource", 400);
  const item = itemByName.get(resource);
  if (!item) fail("invalid_resource", 400);
  if (to.kind === "market" && item!.type !== "resource") fail("invalidMarketResource");

  const road = await roadRoute(from, to);
  const route = truckRoute(distance(from, to), o.type, o.count, await activeBoosters(tx, p.id), road?.metres);
  const now = new Date();
  const arrivesAt = new Date(now.getTime() + route.duration * 1000);
  const racer = unlocked("orders", p.level);
  if (o.contractId != null && !racer) fail("levelTooLow");
  if (o.contractId != null) await checkContract(tx, o.contractId, to, resource, o.count, arrivesAt);
  // A delivery that fits an open city order races for it even if it wasn't sent from the order.
  const contractId =
    o.contractId ?? (to.kind === "market" && racer ? await matchingContract(tx, to.id, resource, o.count, arrivesAt) : null);
  await charge(tx, p, route.cost);
  if (from.kind === "factory") await tickFactory(tx, from);
  if (from.kind === "market") await takeFromTrade(tx, p.id, from.id, resource, o.count, "incorrectInventory");
  else await takeFromBuilding(tx, from.id, resource, o.count, "incorrectInventory");

  const [e] = await tx
    .insert(entity)
    .values({
      kind: "truck",
      ownerId: p.id,
      ...pointAt(from),
      ...routeTo(from, to, road),
      departsAt: now,
      arrivesAt,
    })
    .returning({ id: entity.id });
  const sell = to.kind === "market" && item!.type === "resource" && (o.sell ?? true);
  const details = { id: e.id, type: o.type, resource, count: BigInt(o.count), fromId: from.id, toId: to.id, scheduleId, contractId, sell };
  await tx.insert(truck).values(details);
  await schedule(tx, "truckArrive", arriveKey(e.id), arrivesAt, { truckId: e.id });
  const t = publicTruck({ ...details, ownerId: p.id, lat: from.lat, lng: from.lng, toLat: to.lat, toLng: to.lng, route: road?.route ?? null, departsAt: now, arrivesAt });
  fx.push(() => toAreas([from, to], "truckCreated", t));
  const { ownerId: _owner, ...shown } = t;
  fx.push(() => live.truck({ ...shown, count: o.count, startedAt: now.getTime(), arrivesAt: arrivesAt.getTime() }, p.nickname));
  return { truck: t, cost: route.cost };
}

onJob("truckArrive", async (tx, fx, { truckId }) => {
  const [t] = await selectTrucks(tx).where(eq(entity.id, truckId)).for("update", { of: truck });
  if (!t) return;
  const dest = await getBuilding(tx, t.toId);
  // Destination gone (it can't be removed while a truck is inbound, but the owner's account can): drop the cargo.
  let earned = 0n;
  let sale: Awaited<ReturnType<typeof sellAtHub>> | null = null;
  if (dest?.kind === "market") {
    const left = await deliverContract(tx, fx, t, dest.id);
    if (t.sell && left > 0n) {
      sale = await sellAtHub(tx, fx, t.ownerId!, t.resource, left);
      earned = sale.earned;
    }
    else await addToTrade(tx, t.ownerId!, dest.id, t.resource, left);
  }
  else if (dest) await addToBuilding(tx, dest.id, t.resource, t.count);
  await tx.delete(entity).where(eq(entity.id, t.id));
  fx.push(() => refresh(t.ownerId!));
  const emoji = itemByName.get(t.resource)?.emoji ?? t.resource;
  const [icon, name] = truckLabel(t.type);
  if (earned > 0n)
    fx.push(() =>
      notify(
        t.ownerId!,
        `💰 +$${earned.toLocaleString("en-US")}${sale && sale.streak > 1 ? `, 🔥 streak ${sale.streak}` : ""}`,
        `The ${name} sold ${t.count} ${emoji} at ${dest?.name ?? "the hub"}`,
      ),
    );
  else fx.push(() => notify(t.ownerId!, `${icon} The ${name} has arrived`, `The ${name} with ${t.count} ${emoji} in place`));
  const payout = earned > 0n ? Number(earned) : undefined;
  const streak = sale?.streak;
  const bonus = sale && sale.bonus > 0n ? Number(sale.bonus) : undefined;
  fx.push(() =>
    toAreas([t, { lat: t.toLat!, lng: t.toLng! }], "truckArrived", {
      id: t.id,
      ownerId: t.ownerId,
      earned: payout,
      streak,
      bonus,
      at: { lat: t.toLat!, lng: t.toLng! },
    }),
  );
  fx.push(() => live.arrived(t.id));
});

/**
 * The city buys goods at a hub: hub price per unit, plus trade experience. Sales in quick
 * succession build a delivery streak that pays a little more each time (STREAK in rules.ts).
 */
async function sellAtHub(tx: Tx, fx: Effects, ownerId: string, resource: string, count: bigint) {
  const item = itemByName.get(resource);
  if (!item || item.type !== "resource") return { earned: 0n, bonus: 0n, streak: 0 };
  const base = BigInt(soloSellPrice(item.group!, item.level!)) * count;
  const p = await lockPlayer(tx, ownerId);
  const now = new Date();
  const streak = nextStreak(p.streak, p.streakAt?.getTime() ?? null, now.getTime());
  const bonus = BigInt(Math.floor(Number(base) * streakBonus(streak)));
  await tx.update(player).set({ streak, streakAt: now }).where(eq(player.id, p.id));
  await credit(tx, p.id, base + bonus);
  await giveExperience(tx, p, saleExp(Number(base + bonus)), fx);
  return { earned: base + bonus, bonus, streak };
}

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
    selectTrucks(q).where(eq(entity.ownerId, playerId)),
  ]);
  return {
    schedules: schedules.map((s) => ({ ...s, trucks: trucks.filter((t) => t.scheduleId === s.id).map(publicTruck) })),
    trucks: trucks.filter((t) => t.scheduleId == null).map(publicTruck),
  };
}

// ---- Map -------------------------------------------------------------------------------

const truckCols = {
  ...getTableColumns(truck),
  ownerId: entity.ownerId,
  lat: entity.lat,
  lng: entity.lng,
  toLat: entity.toLat,
  toLng: entity.toLng,
  route: entity.route,
  departsAt: entity.departsAt,
  arrivesAt: entity.arrivesAt,
};
const selectTrucks = (q: Q) => q.select(truckCols).from(entity).innerJoin(truck, eq(truck.id, entity.id));
type TruckRow = Awaited<ReturnType<ReturnType<typeof selectTrucks>["execute"]>>[number];

export const publicTruck = (t: TruckRow) => ({
  id: t.id,
  ownerId: t.ownerId!,
  type: t.type,
  resource: t.resource,
  count: t.count,
  from: { lat: t.lat, lng: t.lng },
  to: { lat: t.toLat!, lng: t.toLng! },
  /** Encoded polyline (precision 5) of the road it drives; null means a straight line. */
  route: t.route,
  /** Racing for this city order, if any. */
  contractId: t.contractId,
  /** Bound for a hub: the city buys the goods on arrival. */
  sell: t.sell,
  startedAt: t.departsAt!,
  arrivesAt: t.arrivesAt!,
});

/** Trucks on the road whose route crosses the view. Clients animate them from departure/arrival times. */
export async function trucksInView(q: Q, b: Bounds) {
  const rows = await selectTrucks(q)
    .where(and(eq(entity.kind, "truck"), gt(entity.arrivesAt, new Date()), routeInBox(b)))
    .limit(2000);
  return rows.map(publicTruck);
}

/** Where a player can send from and to: their factories/storages/workshops, markets within reach of one, and markets holding their goods. */
export async function deliveryTargets(q: Q, playerId: string) {
  const own = (await selectBuildings(q).where(
    and(eq(entity.ownerId, playerId), inArray(entity.kind, ["factory", "storage", "workshop"])),
  )) as Building[];
  const markets = (await selectBuildings(q).where(
    and(
      eq(entity.kind, "market"),
      sql`exists (select 1 from entity o where o.owner_id = ${playerId} and o.kind in ('factory', 'storage')
        and extensions.st_dwithin(o.geog, ${entity.geog}, ${MARKET_REACH_M}))
        or exists (select 1 from trade t where t.owner_id = ${playerId} and t.market_id = ${entity.id} and t.count > 0)`,
    ),
  )) as Building[];
  return {
    starts: [...own.filter((b) => b.kind !== "workshop"), ...markets],
    destinations: [...own.filter((b) => b.kind === "storage" || b.kind === "workshop"), ...markets],
  };
}
