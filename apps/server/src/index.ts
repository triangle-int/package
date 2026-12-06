import { join, normalize } from "node:path";
import { requireUser, verifyToken } from "./auth";
import { attachServer, setView, socketClosed, socketOpened, type SocketData } from "./game/events";
import { startWorker } from "./game/jobs";
import { gameRoutes } from "./game/routes";
import { errorResponse, json } from "./http";
import { saveSubscription, sendToUser, vapidPublicKey } from "./push";
// Job handlers register themselves on import.
import "./game/factory";
import "./game/trucks";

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

type PendingSocket = { userId: string | null; timer?: Timer };

const server = Bun.serve<SocketData | PendingSocket>({
  port,
  hostname: process.env.HOST ?? "0.0.0.0",
  routes: {
    "/api/health": () => json({ ok: true }),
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
    // Spike test button: pushes after `delay` seconds. Goes away with the new app screens.
    "/api/push/test": {
      POST: async (req: Request) => {
        const user = await requireUser(req);
        if (!user) return json({ error: "unauthorized" }, 401);
        const { delay = 10 } = (await req.json().catch(() => ({}))) as { delay?: number };
        const seconds = Math.min(Math.max(Number(delay) || 0, 0), 300);
        setTimeout(() => {
          sendToUser(user.id, { title: "Truck arrived 🚚", body: `Your test delivery arrived after ${seconds}s.`, url: "/" });
        }, seconds * 1000);
        return json({ ok: true, seconds });
      },
    },
    // Live updates. Browsers can't set headers on websockets, so the client
    // sends its access token as the first message instead of in the URL.
    "/api/ws": (req: Request, srv: Bun.Server<PendingSocket>) =>
      srv.upgrade(req, { data: { userId: null } }) ? undefined : new Response("Upgrade required", { status: 426 }),
    ...gameRoutes,
    "/api/*": () => json({ error: "notFound" }, 404),
  },
  websocket: {
    idleTimeout: 120,
    open(ws) {
      const d = ws.data as PendingSocket;
      d.timer = setTimeout(() => d.userId || ws.close(4001, "unauthorized"), 10_000);
    },
    async message(ws, message) {
      const d = ws.data as PendingSocket;
      let msg: any;
      try {
        msg = JSON.parse(String(message));
      } catch {
        return;
      }
      // After sign-in the only message is the map view: {"view": [area cells]}.
      if (d.userId) return setView(ws as any, msg?.view);
      const token = msg?.token;
      const user = typeof token === "string" ? await verifyToken(token) : null;
      if (!user) return ws.close(4001, "unauthorized");
      clearTimeout(d.timer);
      d.userId = user.id;
      socketOpened(ws as any);
      ws.send(JSON.stringify({ channel: "ready", data: null }));
    },
    close(ws) {
      const d = ws.data as PendingSocket;
      clearTimeout(d.timer);
      if (d.userId) socketClosed(ws as any);
    },
  },
  fetch(req) {
    return serveStatic(new URL(req.url).pathname);
  },
});

attachServer(server as any);
if (process.env.JOBS !== "off") startWorker();
console.log(`Package server on http://${server.hostname}:${server.port}`);
