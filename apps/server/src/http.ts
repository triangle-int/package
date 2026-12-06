import type { AuthUser } from "./auth";

/** A rule violation the client can show. `code` matches the original game's error keys. */
export class GameError extends Error {
  constructor(
    public code: string,
    public status = 403,
  ) {
    super(code);
  }
}
export const fail = (code: string, status = 403): never => {
  throw new GameError(code, status);
};

// bigint columns (money, counts) go out as JSON numbers; values stay far below 2^53.
const replacer = (_: string, v: unknown) => (typeof v === "bigint" ? Number(v) : v);
export const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data ?? null, replacer), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

export function errorResponse(err: unknown) {
  if (err instanceof GameError) return json({ error: err.code }, err.status);
  if (err instanceof SyntaxError) return json({ error: "badJson" }, 400);
  console.error(err);
  return json({ error: "internal" }, 500);
}

// ---- Input parsing -----------------------------------------------------------

export async function body(req: Request): Promise<Record<string, unknown>> {
  const b = await req.json().catch(() => null);
  if (b == null || typeof b !== "object" || Array.isArray(b)) fail("badRequest", 400);
  return b as Record<string, unknown>;
}

export function int(v: unknown, name: string, min = -2147483648, max = 2147483647): number {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isInteger(n) || n < min || n > max) fail(`invalid_${name}`, 400);
  return n as number;
}
export function num(v: unknown, name: string, min = -Infinity, max = Infinity): number {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isFinite(n) || n < min || n > max) fail(`invalid_${name}`, 400);
  return n as number;
}
export function str(v: unknown, name: string, maxLen = 200): string {
  if (typeof v !== "string" || v.length === 0 || v.length > maxLen) fail(`invalid_${name}`, 400);
  return v as string;
}
export const bool = (v: unknown, name: string): boolean => (typeof v === "boolean" ? v : fail(`invalid_${name}`, 400));
export const coords = (b: Record<string, unknown>) => ({
  lat: num(b.lat, "lat", -85, 85),
  lng: num(b.lng, "lng", -180, 180),
});

export type Handler = (req: Request, user: AuthUser, url: URL) => Promise<unknown> | unknown;
