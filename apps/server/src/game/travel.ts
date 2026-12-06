import { eq } from "drizzle-orm";
import { boostedCost, city, cityAt, planeQuote, taxiQuote, TAXI, type CityRow, type Coords } from "@package/game";
import cityRows from "@package/game/cities.json";
import type { Tx } from "../db";
import { entity } from "../db/schema";
import { fail } from "../http";
import { noRoute, playerPosition, pointAt, routeTo } from "./entities";
import { roadRoute } from "./router";
import { notify } from "./events";
import { schedule, onJob } from "./jobs";
import { activeBoosters, charge, lockPlayer } from "./player";
import { refresh } from "./sync";
import type { Effects } from "./tx";

/**
 * Taxi and plane trips. The player's entity keeps its start point and gets a
 * destination and times, like a truck; a job puts it at the destination on
 * arrival. While travelling you can't build or walk with GPS.
 */
const rows = cityRows as CityRow[];

export type Trip = { mode: "taxi"; to: Coords } | { mode: "plane"; cityId: number };

const arriveKey = (entityId: number) => `travel:${entityId}`;

async function plan(tx: Tx, userId: string, trip: Trip) {
  const here = await playerPosition(tx, userId);
  if (!here) fail("noAccount", 404);
  if (here.arrivesAt) fail("travelling");
  if (trip.mode === "taxi") {
    if (taxiQuote(here, trip.to).metres > TAXI.maxM) fail("tooFarForTaxi");
    const road = await roadRoute(here, trip.to);
    return { here, to: trip.to, quote: taxiQuote(here, trip.to, road?.metres), place: null, road };
  }
  const dest = city(rows, trip.cityId) ?? fail("cityNotFound", 404);
  const origin = cityAt(rows, here) ?? fail("noAirport");
  if (origin.id === dest.id) fail("sameCity");
  return { here, to: { lat: dest.lat, lng: dest.lng }, quote: planeQuote(here, dest), place: `${dest.name}, ${dest.country}`, road: null };
}

/** Price and time before you go, with boosters applied. */
export async function travelQuote(tx: Tx, userId: string, trip: Trip) {
  const { quote, road } = await plan(tx, userId, trip);
  return { ...quote, cost: boostedCost(await activeBoosters(tx, userId), quote.cost), route: road?.route ?? null };
}

export async function travel(tx: Tx, fx: Effects, userId: string, trip: Trip) {
  const p = await lockPlayer(tx, userId);
  const { here, to, quote, place, road } = await plan(tx, p.id, trip);
  const cost = boostedCost(await activeBoosters(tx, p.id), quote.cost);
  await charge(tx, p, cost);
  const departsAt = new Date();
  const arrivesAt = new Date(departsAt.getTime() + quote.seconds * 1000);
  await tx
    .update(entity)
    .set({ ...routeTo(here, to, road), departsAt, arrivesAt, updatedAt: departsAt })
    .where(eq(entity.id, here.id));
  await schedule(tx, "playerArrive", arriveKey(here.id), arrivesAt, { entityId: here.id, place });
  fx.push(() => refresh(p.id));
  return { mode: quote.mode, cost, departsAt, arrivesAt, route: road?.route ?? null };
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
