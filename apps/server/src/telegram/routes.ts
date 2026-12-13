import { requireUser } from "../auth";
import { db } from "../db";
import { body, errorResponse, json, str } from "../http";
import { refresh } from "../game/sync";
import { botToken, callBot, mainAppLink, telegramEnabled, webAppUrl, webhookSecret } from "./bot";
import { telegramAuthEnabled, telegramSignInToken } from "./auth";
import { verifyInitData } from "./initdata";
import { clientId, exchangeLoginCode, loginRedirectUri, telegramLoginEnabled } from "./login";
import { capture } from "../analytics";
import { playerForTelegram, setTelegramNotify } from "./notify";
import { handleStaffUpdate } from "./support";
import { checkPreCheckout, completePayment, createInvoice, GEM_PACKS, type SuccessfulPayment } from "./stars";

// Telegram requires a /paysupport answer for bots that sell with Stars.
const supportContact = process.env.TELEGRAM_SUPPORT_CONTACT ?? "the Package community chat";
const SUPPORT_TEXT =
  `Problem with a purchase? Write to ${supportContact} with what you bought and when, and we'll sort it out. ` +
  "Gems are added to your account right after payment.";

async function handleUpdate(update: any) {
  // The team's chat: answers to support messages and idea statuses (support.ts).
  if (await handleStaffUpdate(update)) return;
  const q = update.pre_checkout_query;
  if (q) {
    const error = await checkPreCheckout(String(q.invoice_payload), String(q.currency), Number(q.total_amount));
    await callBot("answerPreCheckoutQuery", error ? { pre_checkout_query_id: q.id, ok: false, error_message: error } : { pre_checkout_query_id: q.id, ok: true });
    return;
  }
  const msg = update.message;
  if (!msg) return;
  if (msg.successful_payment) {
    const userId = await db.transaction((tx) => completePayment(tx, msg.successful_payment as SuccessfulPayment, Number(msg.from?.id)));
    if (userId) {
      refresh(userId);
      capture(userId, "gems_purchased", { stars: Number(msg.successful_payment.total_amount), $insert_id: String(msg.successful_payment.telegram_payment_charge_id) });
    }
    return;
  }
  const text = typeof msg.text === "string" ? msg.text : "";
  if (text.startsWith("/start")) {
    await callBot("sendMessage", {
      chat_id: msg.chat.id,
      text: "📦 Package: build businesses, run trucks, trade across real cities. Tap Play to start.",
      // A t.me link opens the Main App with its BotFather launch mode (fullscreen).
      reply_markup: {
        inline_keyboard: [[mainAppLink ? { text: "▶️ Play", url: mainAppLink } : { text: "▶️ Play", web_app: { url: webAppUrl } }]],
      },
    });
  } else if (text.startsWith("/notifications")) {
    const p = await playerForTelegram(Number(msg.from?.id));
    if (!p) {
      await callBot("sendMessage", { chat_id: msg.chat.id, text: "Open the game first to create your account. Tap /start." });
      return;
    }
    // Toggles. Profile in the game has the same switch.
    await setTelegramNotify(p.id, !p.telegramNotify);
    await callBot("sendMessage", {
      chat_id: msg.chat.id,
      text: p.telegramNotify
        ? "🔕 Notifications off. Send /notifications to turn them back on."
        : "🔔 Notifications on: deliveries, sales, taxis, flights and level ups.",
    });
  } else if (text.startsWith("/chatid")) {
    // For setting TELEGRAM_SUPPORT_CHAT_ID: works in any chat the bot is in.
    await callBot("sendMessage", { chat_id: msg.chat.id, text: `This chat's id: ${msg.chat.id}` });
  } else if (text.startsWith("/paysupport")) {
    await callBot("sendMessage", { chat_id: msg.chat.id, text: SUPPORT_TEXT });
  }
}

export const telegramRoutes = {
  /** Which Telegram features this server has turned on, and the gem packs. */
  "/api/telegram": () =>
    json({
      auth: telegramAuthEnabled,
      payments: telegramEnabled,
      packs: GEM_PACKS,
      login: telegramAuthEnabled && telegramLoginEnabled ? { clientId, redirectUri: loginRedirectUri } : null,
    }),

  /** Website login: { code, codeVerifier } from Telegram's OIDC redirect -> one-time Supabase token. */
  "/api/telegram/login": {
    POST: async (req: Request) => {
      try {
        if (!telegramAuthEnabled || !telegramLoginEnabled) return json({ error: "telegramDisabled" }, 503);
        const b = await body(req);
        const user = await exchangeLoginCode(str(b.code, "code", 2048), str(b.codeVerifier, "codeVerifier", 256));
        if (!user) return json({ error: "telegramLoginFailed" }, 401);
        return json(await telegramSignInToken(user));
      } catch (e) {
        return errorResponse(e);
      }
    },
  },

  /** Mini App sign-in: initData in, one-time Supabase token out (see auth.ts). */
  "/api/telegram/auth": {
    POST: async (req: Request) => {
      try {
        if (!telegramAuthEnabled) return json({ error: "telegramDisabled" }, 503);
        const initData = str((await body(req)).initData, "initData", 8192);
        const user = verifyInitData(initData, botToken);
        if (!user) return json({ error: "badInitData" }, 401);
        return json(await telegramSignInToken(user));
      } catch (e) {
        return errorResponse(e);
      }
    },
  },

  /** Starts a Stars purchase for the signed-in player: { pack } -> { purchaseId, link }. */
  "/api/telegram/invoice": {
    POST: async (req: Request) => {
      try {
        if (!telegramEnabled) return json({ error: "telegramDisabled" }, 503);
        const user = await requireUser(req);
        if (!user) return json({ error: "unauthorized" }, 401);
        return json(await createInvoice(user.id, str((await body(req)).pack, "pack", 32)));
      } catch (e) {
        return errorResponse(e);
      }
    },
  },

  /** Bot API webhook. A non-2xx answer makes Telegram retry, and payment handling is idempotent. */
  "/api/telegram/webhook": {
    POST: async (req: Request) => {
      if (!telegramEnabled || req.headers.get("x-telegram-bot-api-secret-token") !== webhookSecret)
        return new Response("Forbidden", { status: 403 });
      try {
        await handleUpdate(await req.json());
        return new Response("ok");
      } catch (e) {
        console.error("[telegram] update failed", e);
        return new Response("retry", { status: 500 });
      }
    },
  },
};
