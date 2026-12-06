// Game notifications as Telegram bot messages, for players who signed in with
// Telegram. They go out alongside web push (which doesn't work inside Telegram).
// Players turn them off in Profile or with /notifications in the bot.
import { eq } from "drizzle-orm";
import { authUsers } from "drizzle-orm/supabase";
import { db } from "../db";
import { player } from "../db/schema";
import { callBot, mainAppLink, telegramEnabled, webAppUrl } from "./bot";
import { telegramEmail, telegramIdFromEmail } from "./auth";

/** auth user id -> Telegram id (null: not a Telegram account). Ids never change, so cache them. */
const tgIds = new Map<string, number | null>();

export async function telegramIdOf(userId: string): Promise<number | null> {
  if (tgIds.has(userId)) return tgIds.get(userId)!;
  const [u] = await db.select({ email: authUsers.email }).from(authUsers).where(eq(authUsers.id, userId));
  const id = telegramIdFromEmail(u?.email ?? undefined);
  tgIds.set(userId, id);
  return id;
}

/** The player behind a Telegram account, if they have one. */
export async function playerForTelegram(telegramId: number) {
  const [row] = await db
    .select({ id: player.id, telegramNotify: player.telegramNotify })
    .from(player)
    .innerJoin(authUsers, eq(authUsers.id, player.id))
    .where(eq(authUsers.email, telegramEmail(telegramId)));
  return row ?? null;
}

export async function setTelegramNotify(userId: string, on: boolean) {
  await db.update(player).set({ telegramNotify: on }).where(eq(player.id, userId));
}

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export async function sendTelegramNotice(userId: string, title: string, body: string) {
  if (!telegramEnabled) return;
  const chatId = await telegramIdOf(userId);
  if (!chatId) return;
  const [p] = await db.select({ on: player.telegramNotify }).from(player).where(eq(player.id, userId));
  if (!p?.on) return;
  try {
    await callBot("sendMessage", {
      chat_id: chatId,
      text: `<b>${escape(title)}</b>\n${escape(body)}`,
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [[mainAppLink ? { text: "▶️ Open Package", url: mainAppLink } : { text: "▶️ Open Package", web_app: { url: webAppUrl } }]],
      },
    });
    console.log("[telegram] notice sent", userId);
  } catch (e) {
    // Forbidden: the player blocked the bot or never let it write to them. Nothing to do.
    if (!/Forbidden|chat not found/i.test(String(e))) console.error("[telegram] notice failed", e);
  }
}
