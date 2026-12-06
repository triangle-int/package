// Telegram bot: Bot API calls, webhook secret, and one-time setup on start.
// TELEGRAM_BOT_TOKEN is a Fly secret; without it every Telegram feature stays off.
import { createHmac } from "node:crypto";

export const botToken = process.env.TELEGRAM_BOT_TOKEN ?? "";
export const telegramEnabled = botToken !== "";

/** Where the Mini App lives, and where Telegram sends updates. */
export const webAppUrl = process.env.WEB_APP_URL ?? "https://play.packagegame.com";
const publicApiUrl = process.env.PUBLIC_API_URL ?? "https://packagegame-api.fly.dev";

// Derived from the token so there's no second secret to manage. Telegram sends
// it back in X-Telegram-Bot-Api-Secret-Token on every webhook call.
export const webhookSecret = telegramEnabled ? createHmac("sha256", botToken).update("webhook").digest("hex") : "";

export class TelegramApiError extends Error {}

export async function callBot<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  if (!telegramEnabled) throw new TelegramApiError("TELEGRAM_BOT_TOKEN is not set");
  const res = await fetch(`https://api.telegram.org/bot${botToken}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  const data = (await res.json().catch(() => null)) as { ok: boolean; result?: T; description?: string } | null;
  if (!data?.ok) throw new TelegramApiError(`${method}: ${data?.description ?? res.status}`);
  return data.result as T;
}

/** Points the bot at this server and puts a "Play" button next to the chat input. Safe to repeat. */
export async function setupBot() {
  if (!telegramEnabled) return;
  try {
    await callBot("setWebhook", {
      url: `${publicApiUrl}/api/telegram/webhook`,
      secret_token: webhookSecret,
      allowed_updates: ["message", "pre_checkout_query"],
    });
    await callBot("setChatMenuButton", { menu_button: { type: "web_app", text: "Play", web_app: { url: webAppUrl } } });
    await callBot("setMyCommands", {
      commands: [
        { command: "start", description: "Play Package" },
        { command: "paysupport", description: "Help with a purchase" },
      ],
    });
    console.log("[telegram] webhook and menu button set");
  } catch (e) {
    console.error("[telegram] setup failed", e);
  }
}
