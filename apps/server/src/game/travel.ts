import { eq } from "drizzle-orm";
import { boostedCost, city, cityAt, planeQuote, taxiQuote, TAXI, TAXI_CLASSES, type CityRow, type Quote, type Coords } from "@package/game";
import cityRows from "@package/game/cities.json";
import type { Tx } from "../db";
import { entity } from "../db/schema";
import { fail } from "../http";
import { playerPosition, pointAt } from "./entities";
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

export type Trip = { mode: "taxi"; to: Coords; class?: string } | { mode: "plane"; cityId: number };

const arriveKey = (entityId: number) => `travel:${entityId}`;

async function plan(tx: Tx, userId: string, trip: Trip) {
  const here = await playerPosition(tx, userId);
  if (!here) fail("noAccount", 404);
  if (here.arrivesAt) fail("travelling");
  if (trip.mode === "taxi") {
    const q = taxiQuote(here, trip.to, trip.class);
    if (q.metres > TAXI.maxM) fail("tooFarForTaxi");
    return { here, to: trip.to, quote: q, place: null };
  }
  const dest = city(rows, trip.cityId) ?? fail("cityNotFound", 404);
  const origin = cityAt(rows, here) ?? fail("noAirport");
  if (origin.id === dest.id) fail("sameCity");
  return { here, to: { lat: dest.lat, lng: dest.lng }, quote: planeQuote(here, dest), place: `${dest.name}, ${dest.country}` };
}

/**
 * Price and time before you go, with boosters applied. A taxi quote also
 * lists every class (`options`), so the app can show them side by side.
 */
export async function travelQuote(tx: Tx, userId: string, trip: Trip) {
  const { here, quote } = await plan(tx, userId, trip);
  const boosters = await activeBoosters(tx, userId);
  const boost = (q: Quote) => ({ ...q, cost: boostedCost(boosters, q.cost) });
  if (trip.mode !== "taxi") return boost(quote);
  return { ...boost(quote), options: TAXI_CLASSES.map((c) => boost(taxiQuote(here, trip.to, c.id))) };
}

export async function travel(tx: Tx, fx: Effects, userId: string, trip: Trip) {
  const p = await lockPlayer(tx, userId);
  const { here, to, quote, place } = await plan(tx, p.id, trip);
  const cost = boostedCost(await activeBoosters(tx, p.id), quote.cost);
  await charge(tx, p, cost);
  const departsAt = new Date();
  const arrivesAt = new Date(departsAt.getTime() + quote.seconds * 1000);
  await tx
    .update(entity)
    .set({ toLat: to.lat, toLng: to.lng, departsAt, arrivesAt, updatedAt: departsAt })
    .where(eq(entity.id, here.id));
  await schedule(tx, "playerArrive", arriveKey(here.id), arrivesAt, { entityId: here.id, place });
  fx.push(() => refresh(p.id));
  return { mode: quote.mode, cost, departsAt, arrivesAt };
}

onJob("playerArrive", async (tx, fx, { entityId, place }) => {
  const [e] = await tx.select().from(entity).where(eq(entity.id, entityId)).for("update");
  if (!e || e.toLat == null || e.toLng == null) return;
  await tx
    .update(entity)
    .set({ ...pointAt({ lat: e.toLat, lng: e.toLng }), toLat: null, toLng: null, departsAt: null, arrivesAt: null, updatedAt: new Date() })
    .where(eq(entity.id, e.id));
  const ownerId = e.ownerId!;
  fx.push(() => refresh(ownerId));
  if (place) fx.push(() => notify(ownerId, "✈️ You've landed", `Welcome to ${place}`));
});
