// Push to the iOS and Android apps (apps/native). Web push stays in push.ts.
// - iOS: APNs over HTTP/2 with a .p8 token key (JWT, ES256).
// - Android: FCM HTTP v1 with a Firebase service account (OAuth token, RS256).
// Each side is off until its secrets are set, so the server runs fine without them.
import { connect, type ClientHttp2Session } from "node:http2";
import { eq } from "drizzle-orm";
import { importPKCS8, SignJWT } from "jose";
import { db } from "./db";
import { nativePushToken } from "./db/schema";

export type NativePlatform = "ios" | "android";
type Payload = { title: string; body: string; url?: string };

const apns = {
  key: process.env.APNS_KEY_P8?.replace(/\\n/g, "\n"),
  keyId: process.env.APNS_KEY_ID,
  teamId: process.env.APNS_TEAM_ID,
  topic: process.env.APNS_TOPIC ?? "com.triangle-interactive.package",
  host: process.env.APNS_SANDBOX === "1" ? "https://api.sandbox.push.apple.com" : "https://api.push.apple.com",
};
const apnsEnabled = Boolean(apns.key && apns.keyId && apns.teamId);

type ServiceAccount = { project_id: string; client_email: string; private_key: string };
const fcmAccount: ServiceAccount | null = (() => {
  const raw = process.env.FCM_SERVICE_ACCOUNT;
  if (!raw) return null;
  try {
    return JSON.parse(raw.trim().startsWith("{") ? raw : Buffer.from(raw, "base64").toString());
  } catch {
    console.error("[native-push] FCM_SERVICE_ACCOUNT is not valid JSON or base64 JSON");
    return null;
  }
})();

if (!apnsEnabled) console.warn("[native-push] APNs off (set APNS_KEY_P8, APNS_KEY_ID, APNS_TEAM_ID)");
if (!fcmAccount) console.warn("[native-push] FCM off (set FCM_SERVICE_ACCOUNT)");

export async function saveNativeToken(userId: string, token: string, platform: NativePlatform) {
  await db
    .insert(nativePushToken)
    .values({ token, userId, platform })
    .onConflictDoUpdate({ target: nativePushToken.token, set: { userId, platform } });
}

const forget = (token: string) => db.delete(nativePushToken).where(eq(nativePushToken.token, token));

// APNs wants a provider token no older than an hour and no newer than 20 minutes apart.
let apnsJwt: { value: string; at: number } | null = null;
async function apnsToken() {
  if (apnsJwt && Date.now() - apnsJwt.at < 40 * 60_000) return apnsJwt.value;
  const key = await importPKCS8(apns.key!, "ES256");
  const value = await new SignJWT({})
    .setProtectedHeader({ alg: "ES256", kid: apns.keyId! })
    .setIssuer(apns.teamId!)
    .setIssuedAt()
    .sign(key);
  apnsJwt = { value, at: Date.now() };
  return value;
}

let apnsSession: ClientHttp2Session | null = null;
function apnsClient() {
  if (apnsSession && !apnsSession.closed && !apnsSession.destroyed) return apnsSession;
  apnsSession = connect(apns.host);
  apnsSession.on("error", (e) => console.error("[native-push] apns session", e));
  apnsSession.on("close", () => (apnsSession = null));
  return apnsSession;
}

/** Sends one APNs push. Resolves to the HTTP status and APNs reason, if any. */
async function sendApns(token: string, p: Payload): Promise<{ status: number; reason?: string }> {
  const jwt = await apnsToken();
  const body = JSON.stringify({ aps: { alert: { title: p.title, body: p.body }, sound: "default" }, url: p.url ?? "/" });
  return new Promise((resolve, reject) => {
    const req = apnsClient().request({
      ":method": "POST",
      ":path": `/3/device/${token}`,
      authorization: `bearer ${jwt}`,
      "apns-topic": apns.topic,
      "apns-push-type": "alert",
      "apns-expiration": String(Math.floor(Date.now() / 1000) + 3600),
      "content-type": "application/json",
    });
    let status = 0;
    let data = "";
    req.on("response", (h) => (status = Number(h[":status"])));
    req.on("data", (c) => (data += c));
    req.on("end", () => resolve({ status, reason: data ? JSON.parse(data).reason : undefined }));
    req.on("error", reject);
    req.end(body);
  });
}

let fcmAccess: { value: string; until: number } | null = null;
async function fcmToken() {
  if (fcmAccess && Date.now() < fcmAccess.until) return fcmAccess.value;
  const key = await importPKCS8(fcmAccount!.private_key, "RS256");
  const assertion = await new SignJWT({ scope: "https://www.googleapis.com/auth/firebase.messaging" })
    .setProtectedHeader({ alg: "RS256", typ: "JWT" })
    .setIssuer(fcmAccount!.client_email)
    .setAudience("https://oauth2.googleapis.com/token")
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(key);
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
  });
  if (!res.ok) throw new Error(`FCM auth ${res.status}: ${await res.text()}`);
  const { access_token, expires_in } = (await res.json()) as { access_token: string; expires_in: number };
  fcmAccess = { value: access_token, until: Date.now() + (expires_in - 300) * 1000 };
  return access_token;
}

async function sendFcm(token: string, p: Payload): Promise<{ status: number; reason?: string }> {
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${fcmAccount!.project_id}/messages:send`, {
    method: "POST",
    headers: { Authorization: `Bearer ${await fcmToken()}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      message: {
        token,
        notification: { title: p.title, body: p.body },
        data: { url: p.url ?? "/" },
        android: { priority: "high", ttl: "3600s" },
      },
    }),
  });
  if (res.ok) return { status: res.status };
  const err = (await res.json().catch(() => null)) as { error?: { status?: string } } | null;
  return { status: res.status, reason: err?.error?.status };
}

/** Sends to every app install of this player; drops tokens the platform says are gone. */
export async function sendNativeToUser(userId: string, payload: Payload) {
  if (!apnsEnabled && !fcmAccount) return { sent: 0, failed: 0 };
  const rows = await db.select().from(nativePushToken).where(eq(nativePushToken.userId, userId));
  let sent = 0;
  let failed = 0;
  for (const row of rows) {
    try {
      if (row.platform === "ios" && !apnsEnabled) continue;
      if (row.platform === "android" && !fcmAccount) continue;
      const r = row.platform === "ios" ? await sendApns(row.token, payload) : await sendFcm(row.token, payload);
      if (r.status === 200) {
        sent++;
        continue;
      }
      failed++;
      const gone =
        r.status === 410 ||
        r.reason === "BadDeviceToken" ||
        r.reason === "Unregistered" ||
        r.reason === "UNREGISTERED" ||
        (r.status === 404 && row.platform === "android");
      if (gone) await forget(row.token);
      else console.error("[native-push] send failed", row.platform, r.status, r.reason);
    } catch (e) {
      failed++;
      console.error("[native-push] send error", row.platform, e);
    }
  }
  return { sent, failed };
}
