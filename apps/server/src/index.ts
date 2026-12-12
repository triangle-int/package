import { join, normalize } from "node:path";
import { requireUser, verifyToken } from "./auth";
import { attachServer, setAway, setView, socketClosed, socketOpened, type SocketData } from "./game/events";
import { startWorker } from "./game/jobs";
import { announce, announceGone } from "./game/presence";
import { playAreas } from "./game/area";
import { gameRoutes } from "./game/routes";
import { db } from "./db";
import { founders, veterans } from "./game/ruins";
import { warmRouter } from "./game/router";
import { PUBLIC_TOPIC, startPulse, worldSnapshot } from "./game/live";
import { errorResponse, json } from "./http";
import { saveSubscription, vapidPublicKey } from "./push";
import { saveNativeToken } from "./native-push";
import { setupBot } from "./telegram/bot";
import { telegramRoutes } from "./telegram/routes";
// Job handlers register themselves on import.
import "./game/upgrader";
import "./game/trucks";
import "./game/travel";
import "./game/markets";
import { ensureContractJob } from "./game/contracts";
import { ensureSeasonJob } from "./game/season";
import { seedMarkets } from "./game/markets";
import { topUpCaves } from "./game/caves";
import { inTx } from "./game/tx";

const port = Number(process.env.PORT ?? 3000);
const webRoot = process.env.WEB_ROOT ?? join(import.meta.dir, "../../web/build");

// Serves the built PWA when the server hosts it (local dev); unknown paths fall back to index.html.
async function serveStatic(pathname: string) {
  const safe = normalize(pathname).replace(/^(\.\.[/\\])+/, "");
  const file = Bun.file(join(webRoot, safe));
  if (safe !== "/" && (await file.exists())) {
    const headers: Record<string, string> = {};
    if (safe === "/service-worker.js") headers["Cache-Control"] = "no-cache";
    if (safe.startsWith("/_app/immutable/")) headers["Cache-Control"] = "public, max-age=31536000, immutable";
    return new Response(file, { headers });
  }
  if (safe.startsWith("/_app/") || /\.[a-z0-9]+$/i.test(safe)) return new Response("Not found", { status: 404 });
  return new Response(Bun.file(join(webRoot, "index.html")), { headers: { "Cache-Control": "no-cache" } });
}

type PendingSocket = { userId: string | null; timer?: Timer; public?: boolean };

// The landing site's live map: open to anyone, read only, capped.
const MAX_PUBLIC_SOCKETS = 5_000;
let publicSockets = 0;
const publicHeaders = { "Access-Control-Allow-Origin": "*", "Content-Type": "application/json" };

const server = Bun.serve<SocketData | PendingSocket>({
  port,
  hostname: process.env.HOST ?? "0.0.0.0",
  routes: {
    "/api/health": () => json({ ok: true }),
    // Where the game can be played right now (empty: everywhere). Public: the sign-up screen needs it.
    "/api/play-area": async () => json({ areas: await playAreas() }),
    "/api/push/vapid": () => json({ publicKey: vapidPublicKey }),
    "/api/push/subscribe": {
      POST: async (req: Request) => {
        try {
          const user = await requireUser(req);
          if (!user) return json({ error: "unauthorized" }, 401);
          const sub = (await req.json()) as any;
          if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) return json({ error: "badSubscription" }, 400);
          await saveSubscription(user.id, sub, req.headers.get("user-agent"));
          return json({ ok: true });
        } catch (e) {
          return errorResponse(e);
        }
      },
    },
    // The iOS/Android app's device token (apps/native), for native push.
    "/api/push/native": {
      POST: async (req: Request) => {
        try {
          const user = await requireUser(req);
          if (!user) return json({ error: "unauthorized" }, 401);
          const { token, platform } = ((await req.json()) ?? {}) as { token?: unknown; platform?: unknown };
          if (typeof token !== "string" || token.length < 20 || token.length > 4096) return json({ error: "badToken" }, 400);
          if (platform !== "ios" && platform !== "android") return json({ error: "badPlatform" }, 400);
          await saveNativeToken(user.id, token, platform);
          return json({ ok: true });
        } catch (e) {
          return errorResponse(e);
        }
      },
    },
    // Live updates. Browsers can't set headers on websockets, so the client
    // sends its access token as the first message instead of in the URL.
    "/api/ws": (req: Request, srv: Bun.Server<PendingSocket>) =>
      srv.upgrade(req, { data: { userId: null } }) ? undefined : new Response("Upgrade required", { status: 426 }),
    "/api/public/world": async () => {
      try {
        return new Response(await worldSnapshot(), { headers: { ...publicHeaders, "Cache-Control": "public, max-age=5" } });
      } catch (e) {
        return errorResponse(e);
      }
    },
    // The landing site's founders wall: the original game's top players.
    "/api/public/founders": async () => {
      try {
        return new Response(JSON.stringify(await founders(db)), { headers: { ...publicHeaders, "Cache-Control": "public, max-age=300" } });
      } catch (e) {
        return errorResponse(e);
      }
    },
    // ...and under it, every player of the original game by nickname.
    "/api/public/veterans": async () => {
      try {
        return new Response(JSON.stringify(await veterans(db)), { headers: { ...publicHeaders, "Cache-Control": "public, max-age=300" } });
      } catch (e) {
        return errorResponse(e);
      }
    },
    "/api/public/ws": (req: Request, srv: Bun.Server<PendingSocket>) => {
      if (publicSockets >= MAX_PUBLIC_SOCKETS) return new Response("Busy", { status: 503 });
      return srv.upgrade(req, { data: { userId: null, public: true } }) ? undefined : new Response("Upgrade required", { status: 426 });
    },
    ...gameRoutes,
    ...telegramRoutes,
    "/api/*": () => json({ error: "notFound" }, 404),
  },
  websocket: {
    idleTimeout: 120,
    open(ws) {
      const d = ws.data as PendingSocket;
      if (d.public) {
        publicSockets++;
        ws.subscribe(PUBLIC_TOPIC);
        return;
      }
      d.timer = setTimeout(() => d.userId || ws.close(4001, "unauthorized"), 10_000);
    },
    async message(ws, message) {
      const d = ws.data as PendingSocket;
      if (d.public) return; // watchers only listen
      let msg: any;
      try {
        msg = JSON.parse(String(message));
      } catch {
        return;
      }
      // After sign-in: the map view {"view": [area cells]}, or {"away": bool} when the app goes to the background.
      if (d.userId) return typeof msg?.away === "boolean" ? setAway(ws as any, msg.away) : setView(ws as any, msg?.view);
      const token = msg?.token;
      const user = typeof token === "string" ? await verifyToken(token) : null;
      if (!user) return ws.close(4001, "unauthorized");
      clearTimeout(d.timer);
      d.userId = user.id;
      if (socketOpened(ws as any)) announce(user.id);
      ws.send(JSON.stringify({ channel: "ready", data: null }));
    },
    close(ws) {
      const d = ws.data as PendingSocket;
      if (d.public) {
        publicSockets--;
        return;
      }
      clearTimeout(d.timer);
      if (d.userId && socketClosed(ws as any)) announceGone(d.userId);
    },
  },
  fetch(req) {
    return serveStatic(new URL(req.url).pathname);
  },
});

attachServer(server as any);
if (process.env.JOBS !== "off") {
  // Markets at their real places (markets.json); old markets' goods move to the nearest one.
  await inTx((tx) => seedMarkets(tx)).catch((e) => console.error("[markets] seeding failed", e));
  // Caves appear by themselves: keep the play area stocked.
  await inTx((tx) => topUpCaves(tx))
    .then((n) => n && console.log(`[caves] opened ${n} new caves`))
    .catch((e) => console.error("[caves] top-up failed", e));
  // City orders every hour, and the weekly season payout.
  await inTx(async (tx) => {
    await ensureContractJob(tx);
    await ensureSeasonJob(tx);
  }).catch((e) => console.error("[contracts] job setup failed", e));
  startWorker();
}
startPulse();
warmRouter();
setupBot();
console.log(`Package server on http://${server.hostname}:${server.port}`);
