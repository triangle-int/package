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
// Supabase handles the Telegram login (provider `custom:telegram`) entirely.
// Supabase keeps only Telegram's `sub`, not the numeric user id the Mini App sees,
// so website and Mini App logins are separate accounts (Timur's call, 2026-12-06).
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
