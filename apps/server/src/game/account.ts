import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { publicSpot, city, config, distance, NICKNAME_RE, spawnPoint, type CityRow } from "@package/game";
import cityRows from "@package/game/cities.json";
import type { Q, Tx } from "../db";
import { entity, player } from "../db/schema";
import { fail } from "../http";
import { assertInPlayArea } from "./area";
import { listBoosters } from "./boosters";
import { entityCols, inBox, playerPosition, pointAt, type Bounds } from "./entities";
import { onlinePlayers } from "./events";
import { playerInventory } from "./inventory";
import { assertNotBanned, getPlayer, lockPlayer, startingPlayer } from "./player";
import { taxiOrder, travelMode } from "./travel";
import { telegramIdOf } from "../telegram/notify";

/** A random starting spot inside the city a new player picked. */
export function startIn(cityId: number) {
  const c = city(cityRows as CityRow[], cityId) ?? fail("cityNotFound", 404);
  return spawnPoint(c, c.population);
}

export async function createAccount(tx: Tx, userId: string, nickname: string, avatar: string, at: { lat: number; lng: number }) {
  nickname = nickname.trim();
  if (!NICKNAME_RE.test(nickname)) fail("invalid_nickname", 400);
  if (!config.avatars.includes(avatar)) fail("invalid_avatar", 400);
  await assertInPlayArea(at);
  // A session can outlive its user: deleting the account in Supabase doesn't revoke tokens
  // already handed out. Answer 401 so the app signs in again instead of a foreign key error.
  const [{ found }] = await tx.execute<{ found: boolean }>(sql`select exists(select 1 from auth.users where id = ${userId}) as found`);
  if (!found) fail("unauthorized", 401);
  if (await getPlayer(tx, userId)) fail("accountExists");
  const [taken] = await tx.select({ id: player.id }).from(player).where(sql`lower(${player.nickname}) = lower(${nickname})`);
  if (taken) fail("nicknameTaken");
  const [p] = await tx
    .insert(player)
    .values({ id: userId, nickname, avatar, ...startingPlayer() })
    .onConflictDoNothing()
    .returning();
  if (!p) fail("nicknameTaken");
  // The player's marker on the map.
  await tx.insert(entity).values({ kind: "player", ownerId: p.id, ...pointAt(at) });
  return p;
}

/** Everything the client needs about the signed-in player. `null` means no account yet. */
export async function me(q: Q, userId: string) {
  const p = await getPlayer(q, userId);
  if (!p) return null;
  await assertNotBanned(q, userId);
  const [inventory, boosters, at, taxi, tgId] = await Promise.all([
    playerInventory(q, userId),
    listBoosters(q, userId),
    playerPosition(q, userId),
    taxiOrder(q, userId),
    telegramIdOf(userId),
  ]);
  const travel =
    at?.arrivesAt && at.departsAt
      ? {
          from: { lat: at.lat, lng: at.lng },
          to: { lat: at.toLat!, lng: at.toLng! },
          route: at.route,
          departsAt: at.departsAt,
          arrivesAt: at.arrivesAt,
          mode: await travelMode(q, at.id),
        }
      : null;
  return { ...p, telegram: tgId !== null, lat: at?.lat ?? 0, lng: at?.lng ?? 0, travel, taxi, inventory, boosters };
}

/**
 * Walking with GPS, for players who turn it on. The app sends this at most every
 * few seconds. Walks, taxis and planes are in travel.ts.
 */
export async function setLocation(tx: Tx, userId: string, at: { lat: number; lng: number }) {
  const p = await lockPlayer(tx, userId);
  const prev = await playerPosition(tx, p.id);
  if (prev?.arrivesAt) fail("travelling");
  await assertInPlayArea(at);
  if (prev) {
    // Anticheat as before: flag jumps over 1 km at more than 100 m/s. Logged for review only.
    const metres = distance(prev, at);
    const seconds = Math.max((Date.now() - prev.updatedAt.getTime()) / 1000, 0.001);
    if (metres >= config.anicheatMinDistance && metres / seconds >= config.anicheatMaxSpeed)
      console.warn(`[anticheat] ${p.nickname} moved ${Math.round(metres)} m in ${Math.round(seconds)} s`);
  }
  const values = { ...pointAt(at), updatedAt: new Date() };
  if (prev) await tx.update(entity).set(values).where(eq(entity.id, prev.id));
  else await tx.insert(entity).values({ kind: "player", ownerId: p.id, ...values });
}

export async function setTutorial(tx: Tx, userId: string, tutorial: string) {
  await tx.update(player).set({ tutorial }).where(eq(player.id, userId));
}

/**
 * Other online players in view. Positions are real places, so others only see
 * the centre of the coarse H3 cell (res 9, ~350 m across) a player is in, never the exact point.
 */
export async function playersInView(q: Q, userId: string, b: Bounds) {
  const online = onlinePlayers();
  online.delete(userId);
  if (online.size === 0) return [];
  const rows = await q
    .select({ id: player.id, avatar: player.avatar, cell: entityCols.cell })
    .from(entity)
    .innerJoin(player, eq(player.id, entity.ownerId))
    .where(and(eq(entity.kind, "player"), inArray(entity.ownerId, [...online]), ne(entity.ownerId, userId), inBox(b)));
  return rows.map(({ cell, ...r }) => ({ ...r, ...publicSpot(cell) }));
}

/** Telegram bot messages on or off (the bot's /notifications does the same). */
export async function setNotifications(tx: Tx, userId: string, telegram: boolean) {
  await tx.update(player).set({ telegramNotify: telegram }).where(eq(player.id, userId));
}
