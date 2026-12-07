import { and, desc, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { CHAT_FREE_TEXT_LEVEL, LETTER_MAX_LENGTH, censor, distance, letterFlightMs } from "@package/game";
import { db, type Q } from "../db";
import { letter, player, playerBlock } from "../db/schema";
import { fail } from "../http";
import { notify, onlinePlayers, toUser } from "./events";
import { assertNotBanned } from "./player";
import { playerNow } from "./travel";

const LETTER_COOLDOWN_MS = 1_500;
const lastSent = new Map<string, number>();

const clean = (text: string) =>
  text
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f​-‏‪-‮⁦-⁩]/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, LETTER_MAX_LENGTH);

type Who = { id: string; nickname: string; avatar: string };
export type Letter = {
  id: number;
  from: Who;
  toId: string;
  text: string;
  fromAt: { lat: number; lng: number };
  toAt: { lat: number; lng: number };
  sentAt: number;
  arrivesAt: number;
  read: boolean;
};

const shape = (r: typeof letter.$inferSelect, from: Who): Letter => ({
  id: r.id,
  from,
  toId: r.toId,
  text: r.text,
  fromAt: { lat: r.fromLat, lng: r.fromLng },
  toAt: { lat: r.toLat, lng: r.toLng },
  sentAt: r.createdAt.getTime(),
  arrivesAt: r.arrivesAt.getTime(),
  read: r.readAt != null,
});

/**
 * Send a letter: it takes off from where you are and flies to where they are
 * (both players see it on their maps), landing after a few seconds.
 */
export async function sendLetter(userId: string, toId: string, raw: unknown) {
  if (userId === toId) fail("ownPlayer");
  const now = Date.now();
  if (now - (lastSent.get(userId) ?? 0) < LETTER_COOLDOWN_MS) fail("chatTooFast", 429);
  if (typeof raw !== "string") fail("invalid_text", 400);
  const text = censor(clean(raw as string));
  if (!text) fail("invalid_text", 400);
  await assertNotBanned(db, userId);
  const people = await db.select({ id: player.id, nickname: player.nickname, avatar: player.avatar, level: player.level }).from(player).where(inArray(player.id, [userId, toId]));
  const me = people.find((p) => p.id === userId);
  const them = people.find((p) => p.id === toId);
  if (!me) fail("noAccount", 404);
  if (!them) fail("playerNotFound", 404);
  if (me!.level < CHAT_FREE_TEXT_LEVEL) fail("chatLevel");
  const [blocked] = await db
    .select({ id: playerBlock.blockerId })
    .from(playerBlock)
    .where(
      or(
        and(eq(playerBlock.blockerId, toId), eq(playerBlock.blockedId, userId)),
        and(eq(playerBlock.blockerId, userId), eq(playerBlock.blockedId, toId)),
      ),
    );
  if (blocked) fail(blocked.id === userId ? "youBlocked" : "theyBlocked");
  const [a, b] = await Promise.all([playerNow(db, userId), playerNow(db, toId)]);
  if (!a || !b) fail("playerNotFound", 404);
  lastSent.set(userId, now);
  const flight = letterFlightMs(distance(a!.at, b!.at));
  const [row] = await db
    .insert(letter)
    .values({ fromId: userId, toId, text, fromLat: a!.at.lat, fromLng: a!.at.lng, toLat: b!.at.lat, toLng: b!.at.lng, arrivesAt: new Date(now + flight) })
    .returning();
  const out = shape(row!, { id: me!.id, nickname: me!.nickname, avatar: me!.avatar });
  toUser(toId, "letter", out);
  toUser(userId, "letter", out);
  // Not in the game: a push / Telegram message instead.
  if (!onlinePlayers().has(toId)) notify(toId, `✉️ Letter from ${me!.nickname}`, text.slice(0, 140));
  return out;
}

/** Everyone you've written with: their latest letter, unread count, and whether they're around. */
export async function letterbox(q: Q, userId: string) {
  const rows = await q.execute<{ other: string; last: number; unread: number }>(sql`
    select other, max(id)::int as last, sum(unread)::int as unread from (
      select ${letter.toId} as other, ${letter.id} as id, 0 as unread from ${letter} where ${letter.fromId} = ${userId}
      union all
      select ${letter.fromId}, ${letter.id}, case when ${letter.readAt} is null and ${letter.arrivesAt} <= now() then 1 else 0 end from ${letter} where ${letter.toId} = ${userId}
    ) l group by other order by last desc limit 50`);
  const list = [...rows] as { other: string; last: number; unread: number }[];
  if (!list.length) return { threads: [], unread: 0 };
  const [people, lasts] = await Promise.all([
    q.select({ id: player.id, nickname: player.nickname, avatar: player.avatar }).from(player).where(inArray(player.id, list.map((r) => r.other))),
    q.select().from(letter).where(inArray(letter.id, list.map((r) => r.last))),
  ]);
  const byId = new Map(people.map((p) => [p.id, p]));
  const lastById = new Map(lasts.map((l) => [l.id, l]));
  const online = onlinePlayers();
  const threads = list.flatMap((r) => {
    const who = byId.get(r.other);
    const l = lastById.get(r.last);
    if (!who || !l) return [];
    return [{ player: who, online: online.has(who.id), unread: r.unread, last: { text: l.text, mine: l.fromId === userId, sentAt: l.createdAt.getTime() } }];
  });
  return { threads, unread: threads.reduce((n, t) => n + t.unread, 0) };
}

/** The letters between you and one player (newest 50), oldest first. Opening them marks them read. */
export async function letters(q: Q, userId: string, otherId: string) {
  const rows = await q
    .select()
    .from(letter)
    .where(or(and(eq(letter.fromId, userId), eq(letter.toId, otherId)), and(eq(letter.fromId, otherId), eq(letter.toId, userId))))
    .orderBy(desc(letter.id))
    .limit(50);
  const people = await q.select({ id: player.id, nickname: player.nickname, avatar: player.avatar }).from(player).where(inArray(player.id, [userId, otherId]));
  const who = new Map(people.map((p) => [p.id, p]));
  if (!who.has(otherId)) fail("playerNotFound", 404);
  await q
    .update(letter)
    .set({ readAt: new Date() })
    .where(and(eq(letter.toId, userId), eq(letter.fromId, otherId), isNull(letter.readAt), lte(letter.arrivesAt, new Date())));
  return { player: who.get(otherId)!, letters: rows.reverse().map((r) => shape(r, who.get(r.fromId)!)) };
}

/** For tests. */
export const resetLetters = () => lastSent.clear();
