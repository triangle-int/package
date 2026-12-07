import type { Server, ServerWebSocket } from "bun";
import { sendToUser } from "../push";
import { sendTelegramNotice } from "../telegram/notify";

import { areaOf, isArea, MAX_AREAS, type Coords } from "@package/game";

// Live updates over /api/ws on the main port (Bun pub/sub). Topics:
// - `user:<id>`: the player's own snapshot and notices;
// - `area:<h3 res-6 cell>`: changes inside that part of the map. Clients send
//   {"view": [cells]} whenever their screen moves (see areasForView).
// One instance for now; a second one would need Redis (or Postgres) pub/sub to fan out.
/** `away`: the app is in the background (tab hidden, Telegram Mini App minimized). */
export type SocketData = { userId: string; areas?: Set<string>; away?: boolean };
let server: Server<SocketData> | null = null;
export const attachServer = (s: Server<SocketData>) => {
  server = s;
};

const connections = new Map<string, Set<ServerWebSocket<SocketData>>>();
export const onlinePlayers = () => new Set(connections.keys());
/** Has the game open and in front: they see changes live, so no Telegram message. */
const watching = (userId: string) => [...(connections.get(userId) ?? [])].some((ws) => !ws.data.away);
/** Returns true for the player's first open socket (they just came online). */
export const socketOpened = (ws: ServerWebSocket<SocketData>) => {
  ws.subscribe(`user:${ws.data.userId}`);
  ws.subscribe(PLAYERS_TOPIC);
  const set = connections.get(ws.data.userId) ?? new Set();
  set.add(ws);
  connections.set(ws.data.userId, set);
  return set.size === 1;
};
/** Returns true when that was the player's last socket (they went offline). */
export const socketClosed = (ws: ServerWebSocket<SocketData>) => {
  const set = connections.get(ws.data.userId);
  set?.delete(ws);
  if (set?.size) return false;
  connections.delete(ws.data.userId);
  return true;
};
export const setAway = (ws: ServerWebSocket<SocketData>, away: boolean) => {
  ws.data.away = away;
};

const replacer = (_: string, v: unknown) => (typeof v === "bigint" ? Number(v) : v);
const send = (topic: string, channel: string, data: unknown) =>
  server?.publish(topic, JSON.stringify({ channel, data }, replacer));

export const toUser = (userId: string, channel: string, data: unknown) => send(`user:${userId}`, channel, data);
/** Every signed-in player (city orders posted and won). */
const PLAYERS_TOPIC = "players";
export const toPlayers = (channel: string, data: unknown) => send(PLAYERS_TOPIC, channel, data);
/** The landing site's live map (no sign-in): see live.ts. */
export const PUBLIC_TOPIC = "public";
export const toPublic = (channel: string, data: unknown) => send(PUBLIC_TOPIC, channel, data);
export const publicSubscribers = () => server?.subscriberCount(PUBLIC_TOPIC) ?? 0;

/** Publishes to every area the given points fall in (each area once). */
export function toAreas(points: Coords[], channel: string, data: unknown) {
  for (const a of new Set(points.map(areaOf))) send(`area:${a}`, channel, data);
}

/** Publishes to the given areas (H3 res-6 cell ids). */
export function toAreaIds(areas: Iterable<string>, channel: string, data: unknown) {
  for (const a of areas) send(`area:${a}`, channel, data);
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
 * players who don't have the game open in front of them (they'd see it live anyway).
 */
export const notify = (userId: string, title: string, body: string, url = "/") => {
  sendToUser(userId, { title, body, url }).catch((e) => console.error("[notify]", e));
  if (watching(userId)) return console.log("[notify] in game, no Telegram message", userId);
  sendTelegramNotice(userId, title, body).catch((e) => console.error("[notify] telegram", e));
};
