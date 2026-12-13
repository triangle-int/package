import { and, eq } from "drizzle-orm";
import {
  airport,
  airportAt,
  boostedCost,
  PLANE,
  planeQuote,
  taxiQuote,
  TAXI,
  TAXI_CLASSES,
  pickupSeconds,
  taxiClass,
  taxiSpawn,
  decodePath,
  distance,
  travelPosition,
  WALK,
  walkQuote,
  type AirportRow,
  type Coords,
  type Quote,
  type TravelMode,
} from "@package/game";
import airportRows from "@package/game/airports.json";
import type { Q, Tx } from "../db";
import { entity, job } from "../db/schema";
import { fail } from "../http";
import { assertInPlayArea } from "./area";
import { noRoute, playerPosition, pointAt, routeTo } from "./entities";
import { roadRoute } from "./router";
import { notify } from "./events";
import { cancel, schedule, onJob } from "./jobs";
import { activeBoosters, charge, credit, getPlayer, lockPlayer } from "./player";
import { refresh } from "./sync";
import type { Effects } from "./tx";
import { live } from "./live";
import { announce } from "./presence";

/**
 * Walking, taxis and planes. The player's entity keeps its start point and
 * gets a destination and times, like a truck; a job puts it at the destination
 * on arrival. While travelling you can't build or walk with GPS.
 *
 * A taxi doesn't leave at once, like a real one: it appears a few hundred
 * metres away and drives to you (its own `taxi` entity), and you get in on
 * your own the moment it's there (the `taxiHere` job runs `boardTaxi`). You pay
 * when you order and get it back if you cancel before it arrives, or if getting
 * in keeps failing and the taxi gives up (`taxiLeave`).
 *
 * Planes unlock at `PLANE.minLevel` and only fly between airports: get to one on foot or by taxi, call a
 * plane, and it lands at the airport you picked. It waits at the gate for
 * boarding first, so `departsAt` is when it takes off.
 */
const rows = airportRows as AirportRow[];

export type Trip = { mode: "walk" | "taxi"; to: Coords; class?: string } | { mode: "plane"; airport: string };

const arriveKey = (entityId: number) => `travel:${entityId}`;
/** The job that holds a taxi order and sends the taxi away if you don't get in. */
const taxiKey = (playerId: string) => `taxi:${playerId}`;
/** Fires when the ordered taxi reaches you: "your taxi is here". */
const taxiHereKey = (playerId: string) => `taxiHere:${playerId}`;
type TaxiOrder = { entityId: number; to: Coords; class: string; cost: number };

async function taxiOrderJob(q: Q, playerId: string) {
  const [j] = await q.select({ runAt: job.runAt, payload: job.payload }).from(job).where(eq(job.key, taxiKey(playerId)));
  return j ? { waitUntil: j.runAt, order: j.payload as TaxiOrder } : null;
}

async function plan(tx: Tx, userId: string, trip: Trip) {
  const here = await playerPosition(tx, userId);
  if (!here) fail("noAccount", 404);
  if (here.arrivesAt) fail("travelling");
  if (await taxiOrderJob(tx, userId)) fail("taxiOrdered");
  if (trip.mode !== "plane") {
    const walk = trip.mode === "walk";
    await assertInPlayArea(trip.to);
    const q = walk ? walkQuote(here, trip.to) : taxiQuote(here, trip.to, undefined, trip.class);
    if (q.metres > (walk ? WALK.maxM : TAXI.maxM)) fail(walk ? "tooFarToWalk" : "tooFarForTaxi");
    if (walk) return { here, from: null, to: trip.to, quote: q, place: null, road: null };
    // Taxis drive the roads: the ride takes as long as the road, the fare stays on the straight line.
    const road = await roadRoute(here, trip.to);
    return { here, from: null, to: trip.to, quote: taxiQuote(here, trip.to, road?.metres, trip.class), place: null, road };
  }
  const p = (await getPlayer(tx, userId)) ?? fail("noAccount", 404);
  if (p.level + 1 < PLANE.minLevel) fail("levelTooLowToFly");
  const dest = airport(rows, trip.airport) ?? fail("airportNotFound", 404);
  const origin = airportAt(rows, here) ?? fail("notAtAirport");
  if (origin.id === dest.id) fail("sameAirport");
  await assertInPlayArea(dest);
  return {
    here,
    // The plane leaves from the airport itself, wherever on its grounds you stood.
    from: { lat: origin.lat, lng: origin.lng },
    to: { lat: dest.lat, lng: dest.lng },
    quote: planeQuote(origin, dest),
    place: `${dest.name}, ${dest.city}`,
    road: null,
  };
}

/**
 * Price and time before you go, with boosters applied. A taxi quote also
 * lists every class (`options`), so the app can show them side by side.
 */
export async function travelQuote(tx: Tx, userId: string, trip: Trip) {
  const { here, quote, road } = await plan(tx, userId, trip);
  const boosters = await activeBoosters(tx, userId);
  const boost = (q: Quote) => ({ ...q, cost: boostedCost(boosters, q.cost) });
  const base = { ...boost(quote), route: road?.route ?? null };
  if (trip.mode !== "taxi") return base;
  return { ...base, options: TAXI_CLASSES.map((c) => boost(taxiQuote(here, trip.to, road?.metres, c.id))) };
}

export async function travel(tx: Tx, fx: Effects, userId: string, trip: Trip) {
  const p = await lockPlayer(tx, userId);
  const { here, from, to, quote, place, road } = await plan(tx, p.id, trip);
  const cost = boostedCost(await activeBoosters(tx, p.id), quote.cost);
  if (cost > 0) await charge(tx, p, cost);
  if (trip.mode === "taxi") return orderTaxi(tx, fx, p.id, here, { to, class: taxiClass(trip.class).id, cost });
  return startTrip(tx, fx, p.id, here, from, to, quote, place, road, cost);
}

/** Pay, and a taxi starts driving to you along the roads. */
async function orderTaxi(tx: Tx, fx: Effects, playerId: string, here: Coords, o: Omit<TaxiOrder, "entityId">) {
  const spawn = taxiSpawn(here);
  const road = await roadRoute(spawn, here);
  const now = new Date();
  const departsAt = now;
  const arrivesAt = new Date(now.getTime() + pickupSeconds(road?.metres ?? distance(spawn, here), o.class) * 1000);
  const [t] = await tx
    .insert(entity)
    .values({ kind: "taxi", ownerId: playerId, ...pointAt(spawn), ...routeTo(spawn, here, road), departsAt, arrivesAt })
    .returning({ id: entity.id });
  await schedule(tx, "taxiLeave", taxiKey(playerId), new Date(arrivesAt.getTime() + TAXI.waitS * 1000), { ...o, entityId: t.id });
  await schedule(tx, "taxiHere", taxiHereKey(playerId), arrivesAt, { entityId: t.id });
  fx.push(() => refresh(playerId));
  return { mode: "taxi" as const, cost: o.cost, departsAt, arrivesAt, route: road?.route ?? null, pickup: true };
}

/** The taxi you ordered, while it drives to you or waits for you; null without one. */
export async function taxiOrder(q: Q, playerId: string) {
  const j = await taxiOrderJob(q, playerId);
  if (!j) return null;
  const [e] = await q.select().from(entity).where(eq(entity.id, j.order.entityId));
  if (!e || e.toLat == null || e.toLng == null || !e.departsAt || !e.arrivesAt) return null;
  return {
    class: j.order.class,
    cost: j.order.cost,
    dest: j.order.to,
    from: { lat: e.lat, lng: e.lng },
    to: { lat: e.toLat, lng: e.toLng },
    route: e.route,
    departsAt: e.departsAt,
    arrivesAt: e.arrivesAt,
    waitUntil: j.waitUntil,
  };
}

/** Get in the taxi that's waiting for you: the ride starts now. Runs on its own when the taxi arrives. */
export async function boardTaxi(tx: Tx, fx: Effects, userId: string) {
  const p = await lockPlayer(tx, userId);
  const j = (await taxiOrderJob(tx, p.id)) ?? fail("noTaxi", 404);
  const [t] = await tx.select().from(entity).where(eq(entity.id, j.order.entityId));
  if (t?.arrivesAt && t.arrivesAt.getTime() > Date.now()) fail("taxiNotHere");
  const here = (await playerPosition(tx, p.id)) ?? fail("noAccount", 404);
  if (here.arrivesAt) fail("travelling");
  await endTaxi(tx, p.id, j.order.entityId);
  const road = await roadRoute(here, j.order.to);
  const quote = taxiQuote(here, j.order.to, road?.metres, j.order.class);
  return startTrip(tx, fx, p.id, here, null, j.order.to, quote, null, road, j.order.cost);
}

/** Send the taxi away before getting in, and get your money back. */
export async function cancelTaxi(tx: Tx, fx: Effects, userId: string) {
  const p = await lockPlayer(tx, userId);
  const j = (await taxiOrderJob(tx, p.id)) ?? fail("noTaxi", 404);
  await endTaxi(tx, p.id, j.order.entityId);
  if (j.order.cost > 0) await credit(tx, p.id, j.order.cost);
  fx.push(() => refresh(p.id));
  return { refunded: j.order.cost };
}

async function endTaxi(tx: Tx, playerId: string, entityId: number) {
  await tx.delete(entity).where(and(eq(entity.id, entityId), eq(entity.kind, "taxi")));
  await cancel(tx, taxiKey(playerId));
  await cancel(tx, taxiHereKey(playerId));
}

// The taxi is at your door: you get in by yourself, no button to press.
onJob("taxiHere", async (tx, fx, _payload, row) => {
  const playerId = row.key!.slice("taxiHere:".length);
  if (!(await taxiOrderJob(tx, playerId))) return;
  const t = await boardTaxi(tx, fx, playerId);
  const mins = Math.max(1, Math.round((t.arrivesAt.getTime() - Date.now()) / 60_000));
  fx.push(() => notify(playerId, "🚕 You're in the taxi", `It picked you up. You'll be there in ${mins} ${mins === 1 ? "minute" : "minutes"}.`));
});

onJob("taxiLeave", async (tx, fx, o: TaxiOrder, row) => {
  const playerId = row.key!.slice("taxi:".length);
  await tx.delete(entity).where(and(eq(entity.id, o.entityId), eq(entity.kind, "taxi")));
  if (o.cost > 0) await credit(tx, playerId, o.cost);
  fx.push(() => refresh(playerId));
  fx.push(() => notify(playerId, "🚕 Your taxi left", "It couldn't pick you up. Your money is back."));
});

async function startTrip(
  tx: Tx,
  fx: Effects,
  playerId: string,
  here: { id: number } & Coords,
  from: Coords | null,
  to: Coords,
  quote: Quote,
  place: string | null,
  road: Awaited<ReturnType<typeof roadRoute>>,
  cost: number,
) {
  const p = { id: playerId };
  const now = new Date();
  const departsAt = new Date(now.getTime() + quote.boardingSeconds * 1000);
  const arrivesAt = new Date(now.getTime() + quote.seconds * 1000);
  await tx
    .update(entity)
    .set({ ...(from ? pointAt(from) : {}), ...routeTo(from ?? here, to, road), departsAt, arrivesAt, updatedAt: now })
    .where(eq(entity.id, here.id));
  await schedule(tx, "playerArrive", arriveKey(here.id), arrivesAt, { entityId: here.id, place, mode: quote.mode });
  fx.push(() => refresh(p.id));
  fx.push(() => announce(p.id));
  if (quote.mode === "plane" && from) {
    const pl = await getPlayer(tx, playerId);
    const [a, b] = [airportAt(rows, from), airportAt(rows, to)];
    if (pl && a && b) {
      const flight = { id: here.id, avatar: pl.avatar, from, to, departsAt: departsAt.getTime(), arrivesAt: arrivesAt.getTime() };
      fx.push(() => live.flight(flight, pl.nickname, a.city, b.city));
    }
  }
  return { mode: quote.mode, cost, departsAt, arrivesAt, route: road?.route ?? null };
}

/**
 * Where the player is right now: their spot, or the point they've reached on
 * a walk, taxi ride or flight. `mode` is null when standing still.
 */
export async function playerNow(q: Q, playerId: string) {
  const here = await playerPosition(q, playerId);
  if (!here) return null;
  const { departsAt, arrivesAt, toLat, toLng } = here;
  if (!departsAt || !arrivesAt || toLat == null || toLng == null) return { here, at: { lat: here.lat, lng: here.lng }, mode: null };
  const at = travelPosition({
    from: here,
    to: { lat: toLat, lng: toLng },
    path: here.route ? decodePath(here.route) : null,
    departsAt: departsAt.getTime(),
    arrivesAt: arrivesAt.getTime(),
  });
  return { here, at, mode: await travelMode(q, here.id) };
}

/** Stops a walk where the player is now. Taxis and planes can't be stopped on the way. */
export async function stopWalk(tx: Tx, fx: Effects, userId: string) {
  const p = await lockPlayer(tx, userId);
  const now = (await playerNow(tx, p.id)) ?? fail("noAccount", 404);
  if (!now.mode) fail("notTravelling");
  if (now.mode !== "walk") fail("notWalking");
  await tx.update(entity).set({ ...pointAt(now.at), ...noRoute, updatedAt: new Date() }).where(eq(entity.id, now.here.id));
  await cancel(tx, arriveKey(now.here.id));
  fx.push(() => refresh(p.id));
  fx.push(() => announce(p.id));
  return now.at;
}

/** How the player is travelling right now, from the arrival job. */
export async function travelMode(q: Q, entityId: number): Promise<TravelMode> {
  const [j] = await q.select({ payload: job.payload }).from(job).where(eq(job.key, arriveKey(entityId)));
  const mode = j?.payload.mode;
  return mode === "walk" || mode === "plane" ? mode : "taxi";
}

onJob("playerArrive", async (tx, fx, { entityId, place, mode }) => {
  const [e] = await tx.select().from(entity).where(eq(entity.id, entityId)).for("update");
  if (!e || e.toLat == null || e.toLng == null) return;
  await tx
    .update(entity)
    .set({ ...pointAt({ lat: e.toLat, lng: e.toLng }), ...noRoute, updatedAt: new Date() })
    .where(eq(entity.id, e.id));
  const ownerId = e.ownerId!;
  fx.push(() => refresh(ownerId));
  fx.push(() => announce(ownerId));
  if (place) fx.push(() => notify(ownerId, "✈️ You've landed", `Welcome to ${place}`));
  else if (mode === "taxi") fx.push(() => notify(ownerId, "🚕 You've arrived", "Your taxi dropped you off."));
});
