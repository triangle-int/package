import { and, count, desc, eq, gt, inArray, sql } from "drizzle-orm";
import { cityAt, publicSpot, type CityRow, type Coords } from "@package/game";
import cityRows from "@package/game/cities.json";
import { db } from "../db";
import { entity, job, player, STATIC_KINDS, truck } from "../db/schema";
import { mainAppLink } from "../telegram/bot";
import { entityCols } from "./entities";
import { jobPayload } from "./presence";
import { farChanged } from "./far";
import { onlinePlayers, PUBLIC_TOPIC, publicSubscribers, toPublic } from "./events";

/**
 * The public window into the game for the landing site (packagegame.com):
 * no sign-in, read only. `GET /api/public/world` is a snapshot of the whole
 * map, `/api/public/ws` streams what happens after it.
 *
 * Privacy is the same as in the game: buildings sit on their grid cell, other
 * players only show while online and only at their resolution-9 cell centre,
 * and walks and taxi rides are not shown at all. Planes fly airport to airport.
 */

const cities = cityRows as CityRow[];
const placeName = (c: Coords) => {
  const found = cityAt(cities, c);
  return found ? { city: found.name, country: found.country } : { city: null, country: null };
};

// ---- Feed ----------------------------------------------------------------------

export type FeedItem =
  | { type: "built"; at: number; kind: string; level: number; nickname: string; lat: number; lng: number; city: string | null; country: string | null }
  | { type: "joined"; at: number; nickname: string; city: string | null; country: string | null }
  | { type: "truck"; at: number; nickname: string; resource: string; count: number; city: string | null; country: string | null }
  | { type: "flight"; at: number; nickname: string; from: string; to: string };

const FEED_SIZE = 30;
const feed: FeedItem[] = [];
let feedSeeded = false;

function pushFeed(item: FeedItem) {
  feed.unshift(item);
  feed.length = Math.min(feed.length, FEED_SIZE);
  toPublic("feed", item);
}

/** After a restart the feed is empty, so start it from the newest buildings. */
async function seedFeed() {
  if (feedSeeded) return;
  feedSeeded = true;
  const rows = await db
    .select({ kind: entity.kind, level: entity.level, lat: entity.lat, lng: entity.lng, at: entity.createdAt, nickname: player.nickname })
    .from(entity)
    .innerJoin(player, eq(player.id, entity.ownerId))
    .where(inArray(entity.kind, ["business", "upgrader", "storage", "satellite"]))
    .orderBy(desc(entity.id))
    .limit(12);
  const items = rows.map((r) => ({ type: "built" as const, ...r, at: r.at.getTime(), ...placeName(r) }));
  // Anything that happened while we were loading stays on top.
  feed.push(...items.filter((i) => !feed.some((f) => f.type === i.type && f.at === i.at)));
  feed.length = Math.min(feed.length, FEED_SIZE);
}

/** Hooks the game calls after a commit. They only publish; nothing here can fail a game action. */
export const live = {
  built(b: { id: number; kind: string; level: number; lat: number; lng: number }, nickname: string) {
    farChanged();
    toPublic("building", { id: b.id, kind: b.kind, level: b.level, lat: b.lat, lng: b.lng });
    pushFeed({ type: "built", at: Date.now(), kind: b.kind, level: b.level, nickname, lat: b.lat, lng: b.lng, ...placeName(b) });
  },
  changed(b: { id: number; kind: string; level: number; lat: number; lng: number }) {
    farChanged();
    toPublic("building", { id: b.id, kind: b.kind, level: b.level, lat: b.lat, lng: b.lng });
  },
  removed(id: number) {
    farChanged();
    toPublic("removed", { id });
  },
  joined(nickname: string, at: Coords) {
    pushFeed({ type: "joined", at: Date.now(), nickname, ...placeName(at) });
  },
  truck(t: PublicTruck, nickname: string) {
    toPublic("truck", t);
    pushFeed({ type: "truck", at: Date.now(), nickname, resource: t.resource, count: t.count, ...placeName(t.from) });
  },
  arrived(id: number) {
    toPublic("arrived", { id });
  },
  flight(f: Flight, nickname: string, from: string, to: string) {
    toPublic("flight", f);
    pushFeed({ type: "flight", at: Date.now(), nickname, from, to });
  },
};

// ---- Snapshot ------------------------------------------------------------------

export type PublicTruck = {
  id: number;
  type: number;
  resource: string;
  count: number;
  from: Coords;
  to: Coords;
  route: string | null;
  startedAt: number;
  arrivesAt: number;
};
export type Flight = { id: number; avatar: string; from: Coords; to: Coords; departsAt: number; arrivesAt: number };

const MAX_BUILDINGS = 20_000;
const MAX_MOVERS = 2_000;

async function onlineSpots() {
  const online = [...onlinePlayers()];
  if (online.length === 0) return [];
  const rows = await db
    .select({ avatar: player.avatar, cell: entityCols.cell, arrivesAt: entity.arrivesAt })
    .from(entity)
    .innerJoin(player, eq(player.id, entity.ownerId))
    .where(and(eq(entity.kind, "player"), inArray(entity.ownerId, online)));
  // Travellers are left out: a plane shows as a flight, a walk or a ride not at all.
  const now = Date.now();
  return rows.filter((r) => !r.arrivesAt || r.arrivesAt.getTime() <= now).map((r) => ({ avatar: r.avatar, ...publicSpot(r.cell) }));
}

async function stats() {
  const [[players], [buildings]] = await Promise.all([
    db.select({ n: count() }).from(player),
    db
      .select({ n: count() })
      .from(entity)
      .where(inArray(entity.kind, ["business", "upgrader", "storage", "satellite"])),
  ]);
  return { players: players.n, online: onlinePlayers().size, buildings: buildings.n };
}

export async function buildSnapshot() {
  await seedFeed();
  const now = new Date();
  const [buildings, trucks, flights, players, counts] = await Promise.all([
    db
      .select({ id: entity.id, kind: entity.kind, level: entity.level, lat: entity.lat, lng: entity.lng })
      .from(entity)
      // The landing's live map shows the classic buildings (it has no art for gas stations).
      .where(inArray(entity.kind, STATIC_KINDS.filter((k) => k !== "gas_station" && k !== "wall" && k !== "workbench")))
      .limit(MAX_BUILDINGS),
    db
      .select({
        id: entity.id,
        type: truck.type,
        resource: truck.resource,
        count: truck.count,
        lat: entity.lat,
        lng: entity.lng,
        toLat: entity.toLat,
        toLng: entity.toLng,
        route: entity.route,
        departsAt: entity.departsAt,
        arrivesAt: entity.arrivesAt,
      })
      .from(entity)
      .innerJoin(truck, eq(truck.id, entity.id))
      .where(and(eq(entity.kind, "truck"), gt(entity.arrivesAt, now)))
      .limit(MAX_MOVERS),
    db
      .select({
        id: entity.id,
        avatar: player.avatar,
        lat: entity.lat,
        lng: entity.lng,
        toLat: entity.toLat,
        toLng: entity.toLng,
        departsAt: entity.departsAt,
        arrivesAt: entity.arrivesAt,
      })
      .from(entity)
      .innerJoin(player, eq(player.id, entity.ownerId))
      .innerJoin(job, eq(job.key, sql`'travel:' || ${entity.id}`))
      .where(and(eq(entity.kind, "player"), gt(entity.arrivesAt, now), sql`${jobPayload}->>'mode' = 'plane'`))
      .limit(MAX_MOVERS),
    onlineSpots(),
    stats(),
  ]);
  return {
    at: now.getTime(),
    stats: { ...counts, trucks: trucks.length, flights: flights.length },
    telegram: mainAppLink || null,
    buildings,
    trucks: trucks.map(
      (t): PublicTruck => ({
        id: t.id,
        type: t.type,
        resource: t.resource,
        count: Number(t.count),
        from: { lat: t.lat, lng: t.lng },
        to: { lat: t.toLat!, lng: t.toLng! },
        route: t.route,
        startedAt: t.departsAt!.getTime(),
        arrivesAt: t.arrivesAt!.getTime(),
      }),
    ),
    flights: flights.map(
      (f): Flight => ({
        id: f.id,
        avatar: f.avatar,
        from: { lat: f.lat, lng: f.lng },
        to: { lat: f.toLat!, lng: f.toLng! },
        departsAt: f.departsAt!.getTime(),
        arrivesAt: f.arrivesAt!.getTime(),
      }),
    ),
    players,
    feed,
  };
}

// Many visitors share one snapshot: it's rebuilt at most every few seconds.
const SNAPSHOT_TTL_MS = 5_000;
let cached: { at: number; body: Promise<string> } | null = null;
export function worldSnapshot(): Promise<string> {
  if (!cached || Date.now() - cached.at > SNAPSHOT_TTL_MS) {
    const body = buildSnapshot().then((s) => JSON.stringify(s));
    cached = { at: Date.now(), body };
    body.catch(() => (cached = null));
  }
  return cached.body;
}

/** Every few seconds, while anyone watches: who's online and the counters. */
const PULSE_MS = 10_000;
export function startPulse() {
  setInterval(async () => {
    if (publicSubscribers() === 0) return;
    try {
      const [players, counts] = await Promise.all([onlineSpots(), stats()]);
      toPublic("pulse", { players, stats: counts });
    } catch (e) {
      console.error("[live] pulse", e);
    }
  }, PULSE_MS).unref?.();
}

export { PUBLIC_TOPIC };
