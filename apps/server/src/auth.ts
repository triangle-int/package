import { createRemoteJWKSet, decodeJwt, decodeProtectedHeader, jwtVerify } from "jose";

// Sign-in is Supabase Auth. The client sends its access token as a bearer token.
// Tokens signed with the project's asymmetric key (ES256/RS256) are checked locally
// against the public keys (JWKS). Tokens signed with the legacy shared secret
// (HS256, still the default signing key on many projects) can't be checked that
// way, so we ask Supabase Auth itself (/auth/v1/user) and cache the answer until
// the token expires.
const supabaseUrl = process.env.SUPABASE_URL?.replace(/\/$/, "");
if (!supabaseUrl) throw new Error("SUPABASE_URL is not set");

const issuer = `${supabaseUrl}/auth/v1`;
const jwks = createRemoteJWKSet(new URL(process.env.SUPABASE_JWKS_URL ?? `${issuer}/.well-known/jwks.json`));
// Any project API key works for /auth/v1/user; the publishable key is public anyway.
const apiKey = process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.SUPABASE_SECRET_KEY ?? "";

export type AuthUser = { id: string; email?: string };

export async function requireUser(req: Request): Promise<AuthUser | null> {
  const header = req.headers.get("authorization");
  const token = header?.startsWith("Bearer ") ? header.slice(7) : null;
  return token ? verifyToken(token) : null;
}

const cache = new Map<string, { user: AuthUser; exp: number }>();

export async function verifyToken(token: string): Promise<AuthUser | null> {
  let alg: string | undefined;
  try {
    alg = decodeProtectedHeader(token).alg;
  } catch {
    return null;
  }
  if (alg !== "HS256") {
    try {
      const { payload } = await jwtVerify(token, jwks, { issuer, audience: "authenticated" });
      if (!payload.sub) return null;
      return { id: payload.sub, email: typeof payload.email === "string" ? payload.email : undefined };
    } catch (e) {
      console.warn("[auth] token rejected:", (e as Error).message);
      return null;
    }
  }
  return verifyWithSupabase(token);
}

async function verifyWithSupabase(token: string): Promise<AuthUser | null> {
  const now = Date.now() / 1000;
  const hit = cache.get(token);
  if (hit) {
    if (hit.exp > now) return hit.user;
    cache.delete(token);
  }
  let exp: number;
  try {
    const claims = decodeJwt(token);
    exp = typeof claims.exp === "number" ? claims.exp : 0;
    if (exp <= now || claims.iss !== issuer) return null;
  } catch {
    return null;
  }
  if (!apiKey) {
    console.warn("[auth] HS256 token but no SUPABASE_PUBLISHABLE_KEY/SUPABASE_SECRET_KEY to check it with");
    return null;
  }
  const res = await fetch(`${issuer}/user`, { headers: { apikey: apiKey, Authorization: `Bearer ${token}` } }).catch(() => null);
  if (!res?.ok) {
    if (res && res.status !== 401 && res.status !== 403) console.warn("[auth] /auth/v1/user answered", res.status);
    return null;
  }
  const u = (await res.json().catch(() => null)) as { id?: string; email?: string } | null;
  if (!u?.id) return null;
  const user = { id: u.id, email: u.email || undefined };
  if (cache.size > 10_000) cache.clear();
  cache.set(token, { user, exp });
  return user;
}
