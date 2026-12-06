import type { Server, ServerWebSocket } from "bun";
import { sendToUser } from "../push";
import { sendTelegramNotice } from "../telegram/notify";

import { areaOf, isArea, MAX_AREAS, type Coords } from "@package/game";

// Live updates over /api/ws on the main port (Bun pub/sub). Topics:
// - `user:<id>`: the player's own snapshot and notices;
// - `area:<h3 res-6 cell>`: changes inside that part of the map. Clients send
//   {"view": [cells]} whenever their screen moves (see areasForView).
// One instance for now; a second one would need Redis (or Postgres) pub/sub to fan out.
export type SocketData = { userId: string; areas?: Set<string> };
let server: Server<SocketData> | null = null;
export const attachServer = (s: Server<SocketData>) => {
  server = s;
};

const connections = new Map<string, number>();
export const onlinePlayers = () => new Set(connections.keys());
export const socketOpened = (ws: ServerWebSocket<SocketData>) => {
  ws.subscribe(`user:${ws.data.userId}`);
  connections.set(ws.data.userId, (connections.get(ws.data.userId) ?? 0) + 1);
};
export const socketClosed = (ws: ServerWebSocket<SocketData>) => {
  const n = (connections.get(ws.data.userId) ?? 1) - 1;
  if (n <= 0) connections.delete(ws.data.userId);
  else connections.set(ws.data.userId, n);
};

const replacer = (_: string, v: unknown) => (typeof v === "bigint" ? Number(v) : v);
const send = (topic: string, channel: string, data: unknown) =>
  server?.publish(topic, JSON.stringify({ channel, data }, replacer));

export const toUser = (userId: string, channel: string, data: unknown) => send(`user:${userId}`, channel, data);
/** The landing site's live map (no sign-in): see live.ts. */
export const PUBLIC_TOPIC = "public";
export const toPublic = (channel: string, data: unknown) => send(PUBLIC_TOPIC, channel, data);
export const publicSubscribers = () => server?.subscriberCount(PUBLIC_TOPIC) ?? 0;

/** Publishes to every area the given points fall in (each area once). */
export function toAreas(points: Coords[], channel: string, data: unknown) {
  for (const a of new Set(points.map(areaOf))) send(`area:${a}`, channel, data);
}

/** Replaces a socket's area subscriptions with the cells it sent. */
export function setView(ws: ServerWebSocket<SocketData>, cells: unknown) {
  if (!Array.isArray(cells)) return;
  const next = new Set(cells.slice(0, MAX_AREAS).filter(isArea));
  const prev = ws.data.areas ?? new Set<string>();
  for (const a of prev) if (!next.has(a)) ws.unsubscribe(`area:${a}`);
  for (const a of next) if (!prev.has(a)) ws.subscribe(`area:${a}`);
  ws.data.areas = next;
}

/**
 * Web push to all of a player's devices, plus a Telegram bot message for Telegram
 * players who aren't in the game right now (they'd see it live anyway).
 */
export const notify = (userId: string, title: string, body: string, url = "/") => {
  sendToUser(userId, { title, body, url }).catch((e) => console.error("[notify]", e));
  if (!connections.has(userId)) sendTelegramNotice(userId, title, body).catch((e) => console.error("[notify] telegram", e));
};
