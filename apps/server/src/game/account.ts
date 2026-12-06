import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { config, distance, NICKNAME_RE } from "@package/game";
import type { Q, Tx } from "../db";
import { player } from "../db/schema";
import { fail } from "../http";
import { listBoosters } from "./boosters";
import { inBounds, type Bounds } from "./buildings";
import { onlinePlayers } from "./events";
import { playerInventory } from "./inventory";
import { assertNotBanned, getPlayer, lockPlayer, startingPlayer } from "./player";

export async function createAccount(tx: Tx, userId: string, nickname: string, avatar: string, at: { lat: number; lng: number }) {
  nickname = nickname.trim();
  if (!NICKNAME_RE.test(nickname)) fail("invalid_nickname", 400);
  if (!config.avatars.includes(avatar)) fail("invalid_avatar", 400);
  if (await getPlayer(tx, userId)) fail("accountExists");
  const [taken] = await tx.select({ id: player.id }).from(player).where(sql`lower(${player.nickname}) = lower(${nickname})`);
  if (taken) fail("nicknameTaken");
  const [p] = await tx
    .insert(player)
    .values({ id: userId, nickname, avatar, lat: at.lat, lng: at.lng, ...startingPlayer() })
    .onConflictDoNothing()
    .returning();
  if (!p) fail("nicknameTaken");
  return p;
}

/** Everything the client needs about the signed-in player. `null` means no account yet. */
export async function me(q: Q, userId: string) {
  const p = await getPlayer(q, userId);
  if (!p) return null;
  await assertNotBanned(q, userId);
  const [inventory, boosters] = await Promise.all([playerInventory(q, userId), listBoosters(q, userId)]);
  return { ...p, inventory, boosters };
}

export async function setLocation(tx: Tx, userId: string, at: { lat: number; lng: number }) {
  const p = await lockPlayer(tx, userId);
  // Anticheat as before: flag jumps over 1 km at more than 100 m/s. Logged for review only.
  const metres = distance(p, at);
  const seconds = Math.max((Date.now() - p.locationAt.getTime()) / 1000, 0.001);
  if (metres >= config.anicheatMinDistance && metres / seconds >= config.anicheatMaxSpeed)
    console.warn(`[anticheat] ${p.nickname} moved ${Math.round(metres)} m in ${Math.round(seconds)} s`);
  await tx.update(player).set({ lat: at.lat, lng: at.lng, locationAt: new Date() }).where(eq(player.id, p.id));
}

export async function setTutorial(tx: Tx, userId: string, tutorial: string) {
  await tx.update(player).set({ tutorial }).where(eq(player.id, userId));
}

/** Other online players in view. */
export async function playersInView(q: Q, userId: string, b: Bounds) {
  const online = onlinePlayers();
  online.delete(userId);
  if (online.size === 0) return [];
  return q
    .select({ id: player.id, avatar: player.avatar, lat: player.lat, lng: player.lng })
    .from(player)
    .where(and(inArray(player.id, [...online]), ne(player.id, userId), inBounds(b, player.lat, player.lng)));
}
