// Signs Telegram Mini App players in to Supabase Auth.
//
// The client posts its initData; we verify it, then ask Supabase (admin API) for a
// one-time magic-link token for that Telegram account's auth user, creating the
// user on first visit. The client trades the token for a normal Supabase session
// with supabase.auth.verifyOtp, so the rest of the app and server don't change.
// Needs SUPABASE_SECRET_KEY (Fly secret) for the admin API.
import { botToken } from "./bot";
import type { TelegramUser } from "./initdata";

const supabaseUrl = process.env.SUPABASE_URL?.replace(/\/$/, "") ?? "";
const secretKey = process.env.SUPABASE_SECRET_KEY ?? "";
export const telegramAuthEnabled = botToken !== "" && secretKey !== "";

// Each Telegram account maps to one auth user with this synthetic address. It
// never receives mail; it only ties the account to its Telegram id.
const EMAIL_DOMAIN = "telegram.packagegame.com";
export const telegramEmail = (telegramId: number) => `tg${telegramId}@${EMAIL_DOMAIN}`;
export function telegramIdFromEmail(email: string | undefined): number | null {
  const m = email?.match(/^tg(\d+)@telegram\.packagegame\.com$/);
  return m ? Number(m[1]) : null;
}

function adminHeaders(): Record<string, string> {
  const h: Record<string, string> = { "Content-Type": "application/json", apikey: secretKey };
  // Legacy service_role keys are JWTs and go in Authorization too; new sb_secret_ keys go in apikey only.
  if (secretKey.startsWith("eyJ")) h.Authorization = `Bearer ${secretKey}`;
  return h;
}

export async function telegramSignInToken(user: TelegramUser): Promise<{ tokenHash: string; type: string }> {
  const res = await fetch(`${supabaseUrl}/auth/v1/admin/generate_link`, {
    method: "POST",
    headers: adminHeaders(),
    body: JSON.stringify({
      type: "magiclink",
      email: telegramEmail(user.id),
      data: {
        telegram_id: user.id,
        telegram_username: user.username ?? null,
        name: [user.first_name, user.last_name].filter(Boolean).join(" ") || null,
      },
    }),
  });
  const data = (await res.json().catch(() => null)) as { hashed_token?: string; verification_type?: string; msg?: string } | null;
  if (!res.ok || !data?.hashed_token) throw new Error(`generate_link ${res.status}: ${data?.msg ?? "no token"}`);
  return { tokenHash: data.hashed_token, type: data.verification_type ?? "magiclink" };
}

// ---- "Log in with Telegram" on the website: Supabase custom OIDC provider
//
// Supabase handles the Telegram login (provider `custom:telegram`) and, since
// Telegram gives no email, creates a fresh auth user for it. To keep one account
// per Telegram user, the client calls claimTelegramLogin right after: the
// tg<id>@ address is the account's key. If no account has it yet, this login's
// user takes it; if the Mini App (or an earlier login) already made that account,
// we hand back a sign-in token for it and delete the throwaway user.
export const TELEGRAM_PROVIDER = "custom:telegram";

let providerCheck: { at: number; enabled: boolean } | null = null;
/** Whether the custom:telegram provider exists and is on in Supabase (cached 5 min). */
export async function telegramLoginEnabled(): Promise<boolean> {
  if (!telegramAuthEnabled) return false;
  if (providerCheck && Date.now() - providerCheck.at < 5 * 60_000) return providerCheck.enabled;
  let enabled = false;
  try {
    const res = await fetch(`${supabaseUrl}/auth/v1/admin/custom-providers`, { headers: adminHeaders() });
    const data = (await res.json().catch(() => null)) as any;
    const list: any[] = Array.isArray(data) ? data : (data?.providers ?? data?.custom_providers ?? []);
    enabled = list.some((p) => p?.identifier === TELEGRAM_PROVIDER && p?.enabled !== false);
  } catch (e) {
    console.warn("[telegram] custom provider check failed", e);
  }
  providerCheck = { at: Date.now(), enabled };
  return enabled;
}

/** The numeric Telegram id on a Supabase Telegram identity (not `sub`, which differs). */
export function identityTelegramId(identityData: any): number | null {
  const raw = identityData?.id ?? identityData?.custom_claims?.id ?? identityData?.telegram_id;
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/** See above. Returns a sign-in token when the client must switch accounts, else null. */
export async function claimTelegramLogin(userId: string): Promise<{ tokenHash: string; type: string } | null> {
  const res = await fetch(`${supabaseUrl}/auth/v1/admin/users/${userId}`, { headers: adminHeaders() });
  const user = (await res.json().catch(() => null)) as any;
  if (!res.ok || !user) throw new Error(`get user ${res.status}`);
  const identity = (user.identities ?? []).find((i: any) => i?.provider === TELEGRAM_PROVIDER);
  if (!identity) return null; // not a Telegram login
  const telegramId = identityTelegramId(identity.identity_data);
  if (!telegramId) {
    console.warn("[telegram] Telegram identity has no numeric id; claims:", Object.keys(identity.identity_data ?? {}));
    throw new Error("telegram identity without id");
  }
  const email = telegramEmail(telegramId);
  if (user.email === email) return null;

  const update = await fetch(`${supabaseUrl}/auth/v1/admin/users/${userId}`, {
    method: "PUT",
    headers: adminHeaders(),
    body: JSON.stringify({ email, email_confirm: true, user_metadata: { telegram_id: telegramId } }),
  });
  if (update.ok) return null; // first account for this Telegram user: this one keeps it
  const err = (await update.json().catch(() => null)) as any;
  const exists = err?.error_code === "email_exists" || /already/i.test(String(err?.msg ?? err?.message ?? ""));
  if (!exists) throw new Error(`claim ${update.status}: ${err?.msg ?? ""}`);

  // The account exists already: sign in to it and drop this login's empty user.
  const token = await telegramSignInToken({ id: telegramId });
  const del = await fetch(`${supabaseUrl}/auth/v1/admin/users/${userId}`, { method: "DELETE", headers: adminHeaders() });
  if (!del.ok) console.warn("[telegram] could not delete duplicate login user", userId, del.status);
  return token;
}
