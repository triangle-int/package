// "Log in with Telegram" on the website (outside the Mini App), via Telegram's
// OpenID Connect provider: authorization code + PKCE, code exchanged here with the
// client secret, ID token verified against Telegram's keys. The token's numeric
// `id` is the same Telegram user id the Mini App sees, so both land on one account.
import { createRemoteJWKSet, jwtVerify } from "jose";
import { botToken, webAppUrl } from "./bot";
import type { TelegramUser } from "./initdata";

const OIDC = "https://oauth.telegram.org";
const jwks = createRemoteJWKSet(new URL(`${OIDC}/.well-known/jwks.json`));

/** Client ID is the bot's id (the number before ":" in its token) unless set. */
export const clientId = process.env.TELEGRAM_CLIENT_ID ?? botToken.split(":")[0] ?? "";
const clientSecret = process.env.TELEGRAM_CLIENT_SECRET ?? "";
export const telegramLoginEnabled = clientId !== "" && clientSecret !== "";

/** Where Telegram sends the player back. Must be listed under Allowed URLs in @BotFather. */
// Trailing slash: BotFather saves Allowed URLs with one, and Telegram matches exactly.
export const loginRedirectUri = `${webAppUrl}/auth/telegram/`;

export async function exchangeLoginCode(code: string, codeVerifier: string): Promise<TelegramUser | null> {
  const res = await fetch(`${OIDC}/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
    },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: loginRedirectUri,
      client_id: clientId,
      code_verifier: codeVerifier,
    }),
  });
  const data = (await res.json().catch(() => null)) as { id_token?: string; error?: string } | null;
  if (!res.ok || !data?.id_token) {
    console.warn("[telegram] login code exchange failed", res.status, data?.error);
    return null;
  }
  try {
    const { payload } = await jwtVerify(data.id_token, jwks, { issuer: OIDC, audience: clientId });
    const id = Number(payload.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
      console.warn("[telegram] ID token has no numeric id (is the profile scope requested?)");
      return null;
    }
    return {
      id,
      first_name: typeof payload.given_name === "string" ? payload.given_name : typeof payload.name === "string" ? payload.name : undefined,
      last_name: typeof payload.family_name === "string" ? payload.family_name : undefined,
      username: typeof payload.preferred_username === "string" ? payload.preferred_username : undefined,
    };
  } catch (e) {
    console.warn("[telegram] ID token rejected:", (e as Error).message);
    return null;
  }
}
