// The ideas board and the support chat. Players suggest ideas and vote for them;
// the team answers from its Telegram chat (telegram/support.ts), which is also
// where support messages go. Nothing here needs an admin screen.
import { and, asc, desc, eq, gt, ilike, inArray, isNull, ne, or, sql } from "drizzle-orm";
import {
  IDEAS_PER_DAY,
  IDEA_BODY_MAX,
  IDEA_COMMENT_MAX,
  IDEA_LEVEL,
  IDEA_STATUS_LABEL,
  IDEA_TITLE_MAX,
  IDEA_TITLE_MIN,
  SUPPORT_MAX_LENGTH,
  censor,
  type IdeaStatus,
} from "@package/game";
import { db, type Q, type Tx } from "../db";
import { idea, ideaComment, ideaVote, player, supportMessage } from "../db/schema";
import { fail } from "../http";
import { notify, onlinePlayers, toUser } from "./events";
import { lockPlayer } from "./player";
import type { Effects } from "./tx";
import { staffIdeaPosted, staffSupportPosted } from "../telegram/support";

/** Strips control and direction characters, squeezes spaces, keeps up to two blank lines. */
export const cleanText = (text: string, max: number, oneLine = false) =>
  text
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f​-‏‪-‮⁦-⁩]/g, " ")
    .replace(oneLine ? /\s+/g : /[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, max);

type Who = { id: string; nickname: string; avatar: string };
export type IdeaOut = {
  id: number;
  title: string;
  body: string;
  status: IdeaStatus;
  reply: string | null;
  votes: number;
  comments: number;
  voted: boolean;
  mine: boolean;
  author: Who;
  createdAt: number;
};
export type IdeaCommentOut = { id: number; text: string; team: boolean; author: Who | null; mine: boolean; createdAt: number };

const ideaCols = {
  id: idea.id,
  title: idea.title,
  body: idea.body,
  status: idea.status,
  reply: idea.reply,
  votes: idea.votes,
  comments: idea.comments,
  createdAt: idea.createdAt,
  hidden: idea.hidden,
  authorId: idea.authorId,
  nickname: player.nickname,
  avatar: player.avatar,
};
type IdeaRow = Pick<typeof idea.$inferSelect, "id" | "title" | "body" | "status" | "reply" | "votes" | "comments" | "createdAt" | "hidden" | "authorId"> & {
  nickname: string;
  avatar: string;
};

const shape = (r: IdeaRow, userId: string | null, voted: Set<number>): IdeaOut => ({
  id: r.id,
  title: r.title,
  body: r.body,
  status: r.status,
  reply: r.reply,
  votes: r.votes,
  comments: r.comments,
  voted: voted.has(r.id),
  mine: r.authorId === userId,
  author: { id: r.authorId, nickname: r.nickname, avatar: r.avatar },
  createdAt: r.createdAt.getTime(),
});

async function votedSet(q: Q, userId: string | null, ids: number[]) {
  if (!userId || !ids.length) return new Set<number>();
  const rows = await q
    .select({ id: ideaVote.ideaId })
    .from(ideaVote)
    .where(and(eq(ideaVote.playerId, userId), inArray(ideaVote.ideaId, ids)));
  return new Set(rows.map((r) => r.id));
}

export type IdeaTab = "top" | "new" | "planned" | "done" | "mine";
export const isIdeaTab = (s: unknown): s is IdeaTab => s === "top" || s === "new" || s === "planned" || s === "done" || s === "mine";

/**
 * The board. `top`: open ideas by votes. `new`: open ideas, newest first.
 * `planned`: what the team took on. `done`: shipped and declined. `search`
 * looks through every visible idea's title (the "similar ideas" hint while writing).
 */
export async function listIdeas(q: Q, userId: string | null, tab: IdeaTab, search?: string, limit = 50) {
  const visible = eq(idea.hidden, false);
  let where = visible;
  if (search) {
    const words = search
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => w.length >= 3)
      .slice(0, 6);
    if (!words.length) return [];
    where = and(visible, or(...words.map((w) => ilike(idea.title, `%${w.replace(/[%_\\]/g, "\\$&")}%`))))!;
  } else if (tab === "top" || tab === "new") where = and(visible, eq(idea.status, "open"))!;
  else if (tab === "planned") where = and(visible, inArray(idea.status, ["planned", "started"]))!;
  else if (tab === "done") where = and(visible, inArray(idea.status, ["done", "declined"]))!;
  else if (tab === "mine") where = userId ? and(visible, eq(idea.authorId, userId))! : visible;
  const order =
    tab === "new" || tab === "mine"
      ? [desc(idea.createdAt)]
      : tab === "done"
        ? [desc(idea.statusAt), desc(idea.votes)]
        : tab === "planned"
          ? [desc(sql`${idea.status} = 'started'`), desc(idea.votes)]
          : [desc(idea.votes), desc(idea.createdAt)];
  const rows = await q.select(ideaCols).from(idea).innerJoin(player, eq(player.id, idea.authorId)).where(where).orderBy(...order).limit(limit);
  const voted = await votedSet(q, userId, rows.map((r) => r.id));
  return rows.map((r) => shape(r, userId, voted));
}

export async function getIdea(q: Q, userId: string, id: number) {
  const [r] = await q.select(ideaCols).from(idea).innerJoin(player, eq(player.id, idea.authorId)).where(eq(idea.id, id));
  if (!r || (r.hidden && r.authorId !== userId)) fail("ideaNotFound", 404);
  const comments = await q
    .select({ id: ideaComment.id, text: ideaComment.text, authorId: ideaComment.authorId, createdAt: ideaComment.createdAt, nickname: player.nickname, avatar: player.avatar })
    .from(ideaComment)
    .leftJoin(player, eq(player.id, ideaComment.authorId))
    .where(eq(ideaComment.ideaId, id))
    .orderBy(asc(ideaComment.id))
    .limit(200);
  return {
    idea: shape(r!, userId, await votedSet(q, userId, [id])),
    comments: comments.map(
      (c): IdeaCommentOut => ({
        id: c.id,
        text: c.text,
        team: c.authorId == null,
        author: c.authorId ? { id: c.authorId, nickname: c.nickname!, avatar: c.avatar! } : null,
        mine: c.authorId === userId,
        createdAt: c.createdAt.getTime(),
      }),
    ),
  };
}

/** A new idea. Its author votes for it straight away. */
export async function createIdea(tx: Tx, fx: Effects, userId: string, rawTitle: unknown, rawBody: unknown) {
  if (typeof rawTitle !== "string") fail("invalid_title", 400);
  if (rawBody != null && typeof rawBody !== "string") fail("invalid_body", 400);
  const title = censor(cleanText(rawTitle as string, IDEA_TITLE_MAX, true));
  const body = censor(cleanText((rawBody as string | null) ?? "", IDEA_BODY_MAX));
  if (title.length < IDEA_TITLE_MIN) fail("ideaTooShort", 400);
  const me = await lockPlayer(tx, userId);
  if (me.level < IDEA_LEVEL) fail("ideaLevel");
  const [today] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(idea)
    .where(and(eq(idea.authorId, userId), gt(idea.createdAt, sql`now() - interval '1 day'`)));
  if ((today?.n ?? 0) >= IDEAS_PER_DAY) fail("tooManyIdeas", 429);
  const [row] = await tx.insert(idea).values({ authorId: userId, title, body, votes: 1 }).returning();
  await tx.insert(ideaVote).values({ ideaId: row!.id, playerId: userId });
  fx.push(() =>
    staffIdeaPosted({ id: row!.id, title, body, nickname: me.nickname, level: me.level }).then((tgId) =>
      tgId ? db.update(idea).set({ tgMessageId: tgId }).where(eq(idea.id, row!.id)) : null,
    ),
  );
  return shape({ ...row!, nickname: me.nickname, avatar: me.avatar }, userId, new Set([row!.id]));
}

/** Vote for an idea or take the vote back. Open to every player, from level 1. */
export async function voteIdea(tx: Tx, userId: string, id: number, on: boolean) {
  await lockPlayer(tx, userId);
  const [row] = await tx.select({ hidden: idea.hidden, status: idea.status }).from(idea).where(eq(idea.id, id)).for("update");
  if (!row || row.hidden) fail("ideaNotFound", 404);
  if (on) {
    const added = await tx.insert(ideaVote).values({ ideaId: id, playerId: userId }).onConflictDoNothing().returning();
    if (added.length) await tx.update(idea).set({ votes: sql`${idea.votes} + 1` }).where(eq(idea.id, id));
  } else {
    const gone = await tx
      .delete(ideaVote)
      .where(and(eq(ideaVote.ideaId, id), eq(ideaVote.playerId, userId)))
      .returning();
    if (gone.length) await tx.update(idea).set({ votes: sql`greatest(${idea.votes} - 1, 0)` }).where(eq(idea.id, id));
  }
  const [after] = await tx.select({ votes: idea.votes }).from(idea).where(eq(idea.id, id));
  return { id, votes: after!.votes, voted: on };
}

const COMMENT_COOLDOWN_MS = 3_000;
const lastComment = new Map<string, number>();

export async function commentIdea(tx: Tx, userId: string, id: number, raw: unknown) {
  if (typeof raw !== "string") fail("invalid_text", 400);
  const text = censor(cleanText(raw as string, IDEA_COMMENT_MAX));
  if (!text) fail("invalid_text", 400);
  const me = await lockPlayer(tx, userId);
  if (me.level < IDEA_LEVEL) fail("ideaLevel");
  const now = Date.now();
  if (now - (lastComment.get(userId) ?? 0) < COMMENT_COOLDOWN_MS) fail("chatTooFast", 429);
  const [row] = await tx.select({ hidden: idea.hidden }).from(idea).where(eq(idea.id, id)).for("update");
  if (!row || row.hidden) fail("ideaNotFound", 404);
  lastComment.set(userId, now);
  const [c] = await tx.insert(ideaComment).values({ ideaId: id, authorId: userId, text }).returning();
  await tx.update(idea).set({ comments: sql`${idea.comments} + 1` }).where(eq(idea.id, id));
  return { id: c!.id, text, team: false, author: { id: me.id, nickname: me.nickname, avatar: me.avatar }, mine: true, createdAt: c!.createdAt.getTime() } satisfies IdeaCommentOut;
}

/** Top ideas for the landing site: no ids of players, only nicknames. */
export async function publicIdeas(q: Q) {
  const rows = await q
    .select({ id: idea.id, title: idea.title, status: idea.status, votes: idea.votes, comments: idea.comments, nickname: player.nickname })
    .from(idea)
    .innerJoin(player, eq(player.id, idea.authorId))
    .where(and(eq(idea.hidden, false), inArray(idea.status, ["open", "planned", "started"])))
    .orderBy(desc(idea.votes), desc(idea.createdAt))
    .limit(8);
  const [done] = await q
    .select({ n: sql<number>`count(*)::int` })
    .from(idea)
    .where(and(eq(idea.hidden, false), eq(idea.status, "done")));
  return { ideas: rows, done: done?.n ?? 0 };
}

// ---- Team actions (from the Telegram support chat) ---------------------------

/** Sets an idea's status. The author hears about it; when it ships, everyone who voted does too. */
export async function setIdeaStatus(id: number, status: IdeaStatus | "hidden") {
  const [row] =
    status === "hidden"
      ? await db.update(idea).set({ hidden: true }).where(eq(idea.id, id)).returning()
      : await db
          .update(idea)
          .set({ status, hidden: false, statusAt: new Date() })
          .where(and(eq(idea.id, id), or(ne(idea.status, status), eq(idea.hidden, true))))
          .returning();
  if (!row || status === "hidden") return row ?? null;
  const label = IDEA_STATUS_LABEL[status];
  if (status !== "open") notify(row.authorId, `${label.emoji} Your idea: ${label.en}`, row.title.slice(0, 140));
  if (status === "done") {
    const voters = await db
      .select({ id: ideaVote.playerId })
      .from(ideaVote)
      .where(and(eq(ideaVote.ideaId, id), ne(ideaVote.playerId, row.authorId)))
      .limit(1000);
    for (const v of voters) notify(v.id, "✅ An idea you voted for is in the game", row.title.slice(0, 140));
  }
  return row;
}

/** A comment from the team. It also becomes the idea's answer, shown on the board. */
export async function teamComment(id: number, raw: string) {
  const text = cleanText(raw, IDEA_COMMENT_MAX * 2);
  if (!text) return null;
  return db.transaction(async (tx) => {
    const [row] = await tx.select({ authorId: idea.authorId, title: idea.title }).from(idea).where(eq(idea.id, id)).for("update");
    if (!row) return null;
    const [c] = await tx.insert(ideaComment).values({ ideaId: id, authorId: null, text }).returning();
    await tx
      .update(idea)
      .set({ comments: sql`${idea.comments} + 1`, reply: text })
      .where(eq(idea.id, id));
    notify(row.authorId, "📦 The team answered your idea", text.slice(0, 140));
    return c!;
  });
}

// ---- Support chat --------------------------------------------------------------

export type SupportOut = { id: number; text: string; team: boolean; createdAt: number };
const supportShape = (r: typeof supportMessage.$inferSelect): SupportOut => ({ id: r.id, text: r.text, team: r.staff, createdAt: r.createdAt.getTime() });

/** The player's conversation with the team, oldest first. Opening it marks the team's answers read. */
export async function supportThread(userId: string) {
  const rows = await db.select().from(supportMessage).where(eq(supportMessage.playerId, userId)).orderBy(desc(supportMessage.id)).limit(100);
  await db
    .update(supportMessage)
    .set({ readAt: new Date() })
    .where(and(eq(supportMessage.playerId, userId), eq(supportMessage.staff, true), isNull(supportMessage.readAt)));
  return { messages: rows.reverse().map(supportShape) };
}

export async function supportUnread(q: Q, userId: string) {
  const [r] = await q
    .select({ n: sql<number>`count(*)::int` })
    .from(supportMessage)
    .where(and(eq(supportMessage.playerId, userId), eq(supportMessage.staff, true), isNull(supportMessage.readAt)));
  return r?.n ?? 0;
}

const SUPPORT_COOLDOWN_MS = 2_000;
const SUPPORT_PER_HOUR = 30;
const lastSupport = new Map<string, number>();

const CONTEXT_KEYS = ["version", "platform", "screen", "telegram", "lang", "page"] as const;
function cleanContext(raw: unknown): Record<string, string> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out: Record<string, string> = {};
  for (const k of CONTEXT_KEYS) {
    const v = (raw as Record<string, unknown>)[k];
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") out[k] = cleanText(String(v), 200, true);
  }
  return Object.keys(out).length ? out : null;
}

/** A message from the player to the team. Banned players can write too: it's how they appeal. */
export async function sendSupport(userId: string, raw: unknown, rawContext?: unknown) {
  if (typeof raw !== "string") fail("invalid_text", 400);
  const text = cleanText(raw as string, SUPPORT_MAX_LENGTH);
  if (!text) fail("invalid_text", 400);
  const now = Date.now();
  if (now - (lastSupport.get(userId) ?? 0) < SUPPORT_COOLDOWN_MS) fail("chatTooFast", 429);
  const [me] = await db.select({ nickname: player.nickname, level: player.level, money: player.money }).from(player).where(eq(player.id, userId));
  if (!me) fail("noAccount", 404);
  const [hour] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(supportMessage)
    .where(and(eq(supportMessage.playerId, userId), eq(supportMessage.staff, false), gt(supportMessage.createdAt, sql`now() - interval '1 hour'`)));
  if ((hour?.n ?? 0) >= SUPPORT_PER_HOUR) fail("chatTooFast", 429);
  lastSupport.set(userId, now);
  const context = cleanContext(rawContext);
  const [row] = await db.insert(supportMessage).values({ playerId: userId, text, context }).returning();
  const tgId = await staffSupportPosted({ playerId: userId, nickname: me!.nickname, level: me!.level, money: Number(me!.money), text, context }).catch((e) => {
    console.error("[support] forward failed", e);
    return null;
  });
  if (tgId) await db.update(supportMessage).set({ tgMessageId: tgId }).where(eq(supportMessage.id, row!.id));
  return supportShape(row!);
}

/** An answer from the team, typed in Telegram as a reply. `tgMessageId` is the team's own message. */
export async function teamSupportReply(playerId: string, raw: string, tgMessageId?: number) {
  const text = cleanText(raw, SUPPORT_MAX_LENGTH);
  if (!text) return null;
  const [row] = await db.insert(supportMessage).values({ playerId, text, staff: true, tgMessageId }).returning();
  const out = supportShape(row!);
  toUser(playerId, "support", out);
  if (!onlinePlayers().has(playerId)) notify(playerId, "📦 Package support answered", text.slice(0, 140));
  return out;
}

/** Which player a message in the team's chat is about: a support message or an idea post. */
export async function staffTarget(tgMessageId: number): Promise<{ playerId: string } | { ideaId: number } | null> {
  const [s] = await db.select({ playerId: supportMessage.playerId }).from(supportMessage).where(eq(supportMessage.tgMessageId, tgMessageId)).limit(1);
  if (s) return s;
  const [i] = await db.select({ ideaId: idea.id }).from(idea).where(eq(idea.tgMessageId, tgMessageId)).limit(1);
  return i ?? null;
}
