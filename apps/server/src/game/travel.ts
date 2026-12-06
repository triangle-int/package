import { eq } from "drizzle-orm";
import {
  airport,
  airportAt,
  boostedCost,
  PLANE,
  planeQuote,
  taxiQuote,
  TAXI,
  TAXI_CLASSES,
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
import { noRoute, playerPosition, pointAt, routeTo } from "./entities";
import { roadRoute } from "./router";
import { notify } from "./events";
import { schedule, onJob } from "./jobs";
import { activeBoosters, charge, getPlayer, lockPlayer } from "./player";
import { refresh } from "./sync";
import type { Effects } from "./tx";

/**
 * Walking, taxis and planes. The player's entity keeps its start point and
 * gets a destination and times, like a truck; a job puts it at the destination
 * on arrival. While travelling you can't build or walk with GPS.
 *
 * Planes unlock at `PLANE.minLevel` and only fly between airports: get to one on foot or by taxi, call a
 * plane, and it lands at the airport you picked. It waits at the gate for
 * boarding first, so `departsAt` is when it takes off.
 */
const rows = airportRows as AirportRow[];

export type Trip = { mode: "walk" | "taxi"; to: Coords; class?: string } | { mode: "plane"; airport: string };

const arriveKey = (entityId: number) => `travel:${entityId}`;

async function plan(tx: Tx, userId: string, trip: Trip) {
  const here = await playerPosition(tx, userId);
  if (!here) fail("noAccount", 404);
  if (here.arrivesAt) fail("travelling");
  if (trip.mode !== "plane") {
    const walk = trip.mode === "walk";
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
  const now = new Date();
  const departsAt = new Date(now.getTime() + quote.boardingSeconds * 1000);
  const arrivesAt = new Date(now.getTime() + quote.seconds * 1000);
  await tx
    .update(entity)
    .set({ ...(from ? pointAt(from) : {}), ...routeTo(from ?? here, to, road), departsAt, arrivesAt, updatedAt: now })
    .where(eq(entity.id, here.id));
  await schedule(tx, "playerArrive", arriveKey(here.id), arrivesAt, { entityId: here.id, place, mode: quote.mode });
  fx.push(() => refresh(p.id));
  return { mode: quote.mode, cost, departsAt, arrivesAt, route: road?.route ?? null };
}

/** How the player is travelling right now, from the arrival job. */
export async function travelMode(q: Q, entityId: number): Promise<TravelMode> {
  const [j] = await q.select({ payload: job.payload }).from(job).where(eq(job.key, arriveKey(entityId)));
  const mode = j?.payload.mode;
  return mode === "walk" || mode === "plane" ? mode : "taxi";
}

onJob("playerArrive", async (tx, fx, { entityId, place }) => {
  const [e] = await tx.select().from(entity).where(eq(entity.id, entityId)).for("update");
  if (!e || e.toLat == null || e.toLng == null) return;
  await tx
    .update(entity)
    .set({ ...pointAt({ lat: e.toLat, lng: e.toLng }), ...noRoute, updatedAt: new Date() })
    .where(eq(entity.id, e.id));
  const ownerId = e.ownerId!;
  fx.push(() => refresh(ownerId));
  if (place) fx.push(() => notify(ownerId, "✈️ You've landed", `Welcome to ${place}`));
});
