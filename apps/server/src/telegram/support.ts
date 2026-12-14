// The team's side of the ideas board and the support chat, in Telegram.
//
// Set TELEGRAM_SUPPORT_CHAT_ID (Fly secret) to the chat where the bot should post:
// your private chat with the bot, or a group of the team with the bot in it.
// Send /chatid to the bot in that chat to learn its id.
//
// - A player's support message arrives as a bot message. Reply to it to answer;
//   the answer shows up in the player's Help tab (and as a push or Telegram
//   notice when they're away).
// - A new idea arrives with status buttons. Reply to it to post a team comment,
//   which also becomes the idea's answer on the board.
import { IDEA_STATUS_LABEL, isIdeaStatus, type IdeaStatus } from "@package/game";
import { callBot, telegramEnabled } from "./bot";
import { setIdeaStatus, staffTarget, teamComment, teamSupportReply } from "../game/feedback";

const chatId = () => {
  const raw = process.env.TELEGRAM_SUPPORT_CHAT_ID?.trim();
  return raw && /^-?\d+$/.test(raw) ? Number(raw) : null;
};
export const supportChatOn = () => telegramEnabled && chatId() != null;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

async function post(text: string, extra: Record<string, unknown> = {}): Promise<number | null> {
  const chat = chatId();
  if (!telegramEnabled || chat == null) return null;
  const m = await callBot<{ message_id: number }>("sendMessage", {
    chat_id: chat,
    text: text.slice(0, 4000),
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
    ...extra,
  });
  return m.message_id;
}

export function staffSupportPosted(m: { playerId: string; nickname: string; level: number; money: number; text: string; context: Record<string, string> | null }) {
  const ctx = m.context ? Object.entries(m.context).map(([k, v]) => `${k}: ${esc(v)}`).join("\n") : "";
  return post(
    `🆘 <b>${esc(m.nickname)}</b>, level ${m.level + 1}, $${m.money.toLocaleString("en")}\n\n` +
      `${esc(m.text)}\n\n` +
      (ctx ? `<i>${ctx}</i>\n` : "") +
      `<code>${m.playerId}</code>\n↩️ Reply to this message to answer.`,
  );
}

const STATUS_BUTTONS: (IdeaStatus | "hidden")[] = ["planned", "started", "done", "declined", "hidden"];
const buttonLabel = (s: IdeaStatus | "hidden") => (s === "hidden" ? "🙈 Hide" : `${IDEA_STATUS_LABEL[s].emoji} ${IDEA_STATUS_LABEL[s].en}`);
const keyboard = (id: number) => ({
  inline_keyboard: [STATUS_BUTTONS.slice(0, 3), STATUS_BUTTONS.slice(3)].map((row) => row.map((s) => ({ text: buttonLabel(s), callback_data: `idea:${id}:${s}` }))),
});

// Telegram caps a message at 4096 characters and post() cuts the raw HTML at 4000,
// which could split a tag or an entity and fail the whole send. Ideas can be
// longer than that, so clip the escaped body to a budget that leaves room for
// the header and title.
const IDEA_TG_BODY = 3300;

export function ideaBodyForTelegram(body: string, budget = IDEA_TG_BODY): string {
  if (esc(body).length <= budget) return esc(body);
  let cut = 0;
  for (let used = 0; cut < body.length; cut++) {
    used += esc(body[cut]!).length;
    if (used > budget) break;
  }
  // Don't leave half of an emoji (a lone surrogate) at the cut.
  if (cut > 0 && /[\ud800-\udbff]/.test(body[cut - 1]!)) cut--;
  return `${esc(body.slice(0, cut).trimEnd())}...\n<i>(cut, ${body.length} characters in total, read the rest in the game)</i>`;
}

export function staffIdeaPosted(i: { id: number; title: string; body: string; nickname: string; level: number }) {
  return post(
    `💡 <b>New idea #${i.id}</b> from ${esc(i.nickname)} (level ${i.level + 1})\n\n<b>${esc(i.title)}</b>\n${ideaBodyForTelegram(i.body)}\n\n↩️ Reply to post a team answer. Buttons set the status.`,
    { reply_markup: keyboard(i.id) },
  ).catch((e) => {
    console.error("[support] idea post failed", e);
    return null;
  });
}

/** A tick on the team's message, so they see it reached the player. */
const ack = (chat: number, messageId: number, emoji = "👍") =>
  callBot("setMessageReaction", { chat_id: chat, message_id: messageId, reaction: [{ type: "emoji", emoji }] }).catch(() => {});

/** Handles updates from the team's chat. Returns false for anything else. */
export async function handleStaffUpdate(update: any): Promise<boolean> {
  const chat = chatId();
  if (chat == null) return false;

  const q = update.callback_query;
  if (q) {
    const m = /^idea:(\d+):(\w+)$/.exec(String(q.data ?? ""));
    if (!m || q.message?.chat?.id !== chat) return false;
    const id = Number(m[1]);
    const status = m[2] === "hidden" ? "hidden" : isIdeaStatus(m[2]) ? m[2] : null;
    if (!status) return true;
    const row = await setIdeaStatus(id, status);
    const label = buttonLabel(status);
    await callBot("answerCallbackQuery", { callback_query_id: q.id, text: row ? `#${id}: ${label}` : `#${id} already ${label}` }).catch(() => {});
    if (row && typeof q.message?.text === "string") {
      const base = q.message.text.replace(/\n\nStatus: .*$/s, "");
      await callBot("editMessageText", {
        chat_id: chat,
        message_id: q.message.message_id,
        text: `${base}\n\nStatus: ${label}`,
        reply_markup: keyboard(id),
      }).catch(() => {});
    }
    return true;
  }

  const msg = update.message;
  if (!msg || msg.chat?.id !== chat) return false;
  const text = typeof msg.text === "string" ? msg.text : typeof msg.caption === "string" ? msg.caption : "";
  const replyTo = msg.reply_to_message?.message_id;
  // Commands, payments and plain chatter go on to the usual handler (which ignores chatter).
  if (!replyTo || !text || text.startsWith("/")) return false;
  const target = await staffTarget(Number(replyTo));
  if (!target) {
    await callBot("sendMessage", { chat_id: chat, text: "That message isn't a player's. Reply to a 🆘 message or a 💡 idea.", reply_parameters: { message_id: msg.message_id } }).catch(() => {});
    return true;
  }
  if ("playerId" in target) {
    await teamSupportReply(target.playerId, text, msg.message_id);
  } else {
    await teamComment(target.ideaId, text);
  }
  await ack(chat, msg.message_id);
  return true;
}
