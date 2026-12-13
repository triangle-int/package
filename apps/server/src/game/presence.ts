import { and, eq, gt, inArray, ne, or, sql, type SQL } from "drizzle-orm";
import { areaOf, decodePath, greatCircleLine, type Coords, type TravelMode } from "@package/game";
import { db, type Q } from "../db";
import { entity, job, player } from "../db/schema";
import { inBox, routeInBox, type Bounds } from "./entities";
import { onlinePlayers, toAreaIds, toWorld } from "./events";

/**
 * Other players on the map, live. A player shows while they have the game open:
 * standing on their spot, or moving along their walk, taxi ride or flight, which
 * clients play back from the route and times (like trucks). Exact positions: players
 * only move in the game, so a spot is a game place.
 */
export type PlayerTrip = { mode: TravelMode; from: Coords; to: Coords; route: string | null; departsAt: number; arrivesAt: number };
export type PlayerSpot = { id: string; nickname: string; avatar: string; lat: number; lng: number; trip: PlayerTrip | null };

/**
 * The job payload as a JSON object. The driver stores jsonb as a JSON string
 * (double encoded), so unwrap it when it is one.
 */
export const jobPayload = sql`(case when jsonb_typeof(${job.payload}) = 'string' then (${job.payload} #>> '{}')::jsonb else ${job.payload} end)`;

async function spots(q: Q, where: SQL | undefined): Promise<PlayerSpot[]> {
  const rows = await q
    .select({
      id: player.id,
      nickname: player.nickname,
      avatar: player.avatar,
      lat: entity.lat,
      lng: entity.lng,
      toLat: entity.toLat,
      toLng: entity.toLng,
      route: entity.route,
      departsAt: entity.departsAt,
      arrivesAt: entity.arrivesAt,
      mode: sql<string | null>`${jobPayload}->>'mode'`,
    })
    .from(entity)
    .innerJoin(player, eq(player.id, entity.ownerId))
    .leftJoin(job, eq(job.key, sql`'travel:' || ${entity.id}`))
    .where(and(eq(entity.kind, "player"), where));
  const now = Date.now();
  return rows.map((r) => {
    const mode: TravelMode = r.mode === "walk" || r.mode === "plane" ? r.mode : "taxi";
    const moving = r.arrivesAt && r.arrivesAt.getTime() > now && r.departsAt && r.toLat != null && r.toLng != null;
    const trip: PlayerTrip | null =
      moving
        ? {
            mode,
            from: { lat: r.lat, lng: r.lng },
            to: { lat: r.toLat!, lng: r.toLng! },
            route: r.route,
            departsAt: r.departsAt!.getTime(),
            arrivesAt: r.arrivesAt!.getTime(),
          }
        : null;
    return { id: r.id, nickname: r.nickname, avatar: r.avatar, lat: r.lat, lng: r.lng, trip };
  });
}

/** One player's spot or trip, online or not. */
export async function playerSpot(q: Q, userId: string): Promise<PlayerSpot | null> {
  return (await spots(q, eq(entity.ownerId, userId)))[0] ?? null;
}

/** Other online players standing in the view, or moving through it. */
export async function playersInView(q: Q, userId: string, b: Bounds) {
  const online = onlinePlayers();
  online.delete(userId);
  if (online.size === 0) return [];
  return spots(
    q,
    and(inArray(entity.ownerId, [...online]), ne(entity.ownerId, userId), or(inBox(b), and(gt(entity.arrivesAt, new Date()), routeInBox(b)))),
  );
}

/** Every online player but me, wherever they are (zoomed-out maps). Few enough to send them all. */
export async function allPlayers(q: Q, userId: string) {
  const online = onlinePlayers();
  online.delete(userId);
  if (online.size === 0) return [];
  return spots(q, inArray(entity.ownerId, [...online]));
}

/** Every map area a player's spot or trip touches, so everyone watching any part of it hears. */
function areasOf(s: PlayerSpot): Set<string> {
  const points: Coords[] = [{ lat: s.lat, lng: s.lng }];
  const t = s.trip;
  if (t) {
    points.push(t.from, t.to);
    const line = t.route ? decodePath(t.route) : t.mode === "plane" ? greatCircleLine(t.from, t.to, 256) : [];
    for (const [lng, lat] of line) points.push({ lat, lng: ((((lng + 180) % 360) + 360) % 360) - 180 });
    // A straight walk: sample it so the areas in between hear too.
    if (!line.length)
      for (let i = 1; i < 32; i++) points.push({ lat: t.from.lat + ((t.to.lat - t.from.lat) * i) / 32, lng: t.from.lng + ((t.to.lng - t.from.lng) * i) / 32 });
  }
  return new Set(points.map(areaOf));
}

const GONE_GRACE_MS = 5_000;

// The areas each player was last announced in, so a move also reaches the area they left.
const lastAreas = new Map<string, Set<string>>();

/** After a player's spot or trip changed (or they came online): tell everyone watching. */
export async function announce(userId: string) {
  if (!onlinePlayers().has(userId)) return;
  try {
    const [s] = await spots(db, eq(entity.ownerId, userId));
    if (!s) return;
    const now = areasOf(s);
    toAreaIds(new Set([...(lastAreas.get(userId) ?? []), ...now]), "playerMoved", s);
    toWorld("playerMoved", s);
    lastAreas.set(userId, now);
  } catch (e) {
    console.error("[presence]", e);
  }
}

/** The player closed the game: take them off everyone's map (unless they're back within a few seconds, like a phone switching networks). */
export async function announceGone(userId: string) {
  await Bun.sleep(GONE_GRACE_MS);
  if (onlinePlayers().has(userId)) return;
  try {
    let areas = lastAreas.get(userId);
    lastAreas.delete(userId);
    if (!areas) {
      const [s] = await spots(db, eq(entity.ownerId, userId));
      areas = s ? areasOf(s) : new Set();
    }
    toAreaIds(areas, "playerLeft", { id: userId });
    toWorld("playerLeft", { id: userId });
  } catch (e) {
    console.error("[presence]", e);
  }
}
