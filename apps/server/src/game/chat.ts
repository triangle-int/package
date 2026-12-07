import { and, count, eq, inArray, or } from "drizzle-orm";
import {
  CHAT_COOLDOWN_MS,
  CHAT_FREE_TEXT_LEVEL,
  QUICK_LINES,
  censor,
  cityAt,
  cleanChat,
  decodePath,
  distance,
  pathStops,
  travelPosition,
  isQuickLine,
  type CityRow,
} from "@package/game";
import cityRows from "@package/game/cities.json";
import { db, type Q, type Tx } from "../db";
import { entity, marketOrder, player, playerBlock, playerReport } from "../db/schema";
import { fail } from "../http";
import { onlinePlayers, toAreas } from "./events";
import { shopCards } from "./markets";
import { assertNotBanned } from "./player";
import { playerSpot } from "./presence";
import { playerNow } from "./travel";

const cities = cityRows as CityRow[];

/** What a player said lately, kept in memory so a report can show it to a moderator. */
const said = new Map<string, { text: string; at: number }[]>();
const lastSaid = new Map<string, number>();

/**
 * Say something on the map: it shows as a bubble over your character for everyone
 * watching that part of the map. Clients show the words only to players within
 * HEAR_RADIUS_M of you (the rest see "..."), and hide players they blocked.
 */
export async function say(userId: string, b: Record<string, unknown>) {
  const now = Date.now();
  if (now - (lastSaid.get(userId) ?? 0) < CHAT_COOLDOWN_MS) fail("chatTooFast", 429);
  await assertNotBanned(db, userId);
  const [p] = await db.select({ nickname: player.nickname, avatar: player.avatar, level: player.level }).from(player).where(eq(player.id, userId));
  if (!p) fail("noAccount", 404);

  let text: string;
  let quick = false;
  if (b.quick != null) {
    if (!isQuickLine(b.quick)) fail("invalid_quick", 400);
    text = QUICK_LINES[b.quick as keyof typeof QUICK_LINES];
    quick = true;
  } else {
    if (typeof b.text !== "string") fail("invalid_text", 400);
    if (p!.level < CHAT_FREE_TEXT_LEVEL) fail("chatLevel");
    text = censor(cleanChat(b.text as string));
    if (!text) fail("invalid_text", 400);
  }

  const here = await playerNow(db, userId);
  if (!here) fail("noAccount", 404);
  lastSaid.set(userId, now);
  const lines = said.get(userId) ?? [];
  lines.push({ text, at: now });
  said.set(userId, lines.slice(-20));

  const line = { id: userId, nickname: p!.nickname, avatar: p!.avatar, text, quick, lat: here!.at.lat, lng: here!.at.lng, at: now };
  toAreas([here!.at], "said", line);
  return line;
}

export async function blockedIds(q: Q, userId: string) {
  const rows = await q.select({ id: playerBlock.blockedId }).from(playerBlock).where(eq(playerBlock.blockerId, userId));
  return rows.map((r) => r.id);
}

export async function setBlock(tx: Tx, userId: string, targetId: string, on: boolean) {
  if (userId === targetId) fail("ownPlayer");
  if (on) {
    const [t] = await tx.select({ id: player.id }).from(player).where(eq(player.id, targetId));
    if (!t) fail("playerNotFound", 404);
    await tx.insert(playerBlock).values({ blockerId: userId, blockedId: targetId }).onConflictDoNothing();
  } else await tx.delete(playerBlock).where(and(eq(playerBlock.blockerId, userId), eq(playerBlock.blockedId, targetId)));
  return { blocked: on };
}

const REASONS = ["spam", "abuse", "name", "cheating", "other"] as const;
export type ReportReason = (typeof REASONS)[number];
export const isReason = (v: unknown): v is ReportReason => typeof v === "string" && (REASONS as readonly string[]).includes(v);

/** One report per pair (a new one replaces the old): the reason plus what they said lately. */
export async function report(tx: Tx, userId: string, targetId: string, reason: ReportReason) {
  if (userId === targetId) fail("ownPlayer");
  const [t] = await tx.select({ id: player.id }).from(player).where(eq(player.id, targetId));
  if (!t) fail("playerNotFound", 404);
  const lines = said.get(targetId) ?? [];
  await tx
    .insert(playerReport)
    .values({ reporterId: userId, targetId, reason, said: lines })
    .onConflictDoUpdate({ target: [playerReport.reporterId, playerReport.targetId], set: { reason, said: lines, createdAt: new Date() } });
  console.log("[report]", { from: userId, target: targetId, reason, lines: lines.length });
  return { reported: true };
}

/**
 * Everything the player card shows about another player: who they are, what they're
 * doing right now, how big they are, their shop, and what you two have done together.
 */
export async function playerCard(q: Q, viewerId: string, id: string) {
  const [card] = await shopCards(q, viewerId, [id]);
  if (!card) fail("playerNotFound", 404);
  const [[built], [trucks], [deals], [block], spot, me] = await Promise.all([
    q
      .select({ n: count() })
      .from(entity)
      .where(and(eq(entity.ownerId, id), inArray(entity.kind, ["business", "upgrader", "storage", "satellite"]))),
    q.select({ n: count() }).from(entity).where(and(eq(entity.ownerId, id), eq(entity.kind, "truck"))),
    q
      .select({ n: count() })
      .from(marketOrder)
      .where(
        or(
          and(eq(marketOrder.buyerId, viewerId), eq(marketOrder.sellerId, id)),
          and(eq(marketOrder.buyerId, id), eq(marketOrder.sellerId, viewerId)),
        ),
      ),
    q
      .select({ id: playerBlock.blockedId })
      .from(playerBlock)
      .where(and(eq(playerBlock.blockerId, viewerId), eq(playerBlock.blockedId, id))),
    playerSpot(q, id),
    viewerId === id ? null : playerNow(q, viewerId),
  ]);
  const online = onlinePlayers().has(id);
  // Where they are this moment (partway along a trip) and where they're going.
  const t = spot?.trip;
  const path = t?.route ? decodePath(t.route) : undefined;
  const now = spot ? (t ? travelPosition({ ...t, path, stops: path ? pathStops(path) : undefined }) : { lat: spot.lat, lng: spot.lng }) : null;
  const at = spot ? (t ? t.to : now) : null;
  const city = at ? cityAt(cities, at)?.name ?? null : null;
  return {
    id: card!.id,
    nickname: card!.nickname,
    avatar: card!.avatar,
    level: card!.level,
    since: card!.createdAt,
    online,
    // Where they are or are heading. Only shown live while they're online.
    trip: online && spot?.trip ? { mode: spot.trip.mode, arrivesAt: spot.trip.arrivesAt, to: spot.trip.to, city } : null,
    city,
    at: online && spot && !spot.trip ? { lat: spot.lat, lng: spot.lng } : null,
    distanceM: online && now && me ? Math.round(distance(me.at, now)) : null,
    buildings: built?.n ?? 0,
    trucks: trucks?.n ?? 0,
    shop: { rating: card!.rating, ratings: card!.ratings, sales: card!.sales, listed: card!.listed, goods: card!.goods.slice(0, 3) },
    followers: card!.followers,
    following: card!.following,
    dealsTogether: deals?.n ?? 0,
    blocked: !!block,
  };
}

/** For tests: forget who said what. */
export const resetChat = () => {
  said.clear();
  lastSaid.clear();
};
