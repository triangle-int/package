import type { Server, ServerWebSocket } from "bun";
import { sendToUser } from "../push";

// Live updates over /api/ws on the main port (Bun pub/sub). Topics: `user:<id>` and `world`.
export type SocketData = { userId: string };
let server: Server<SocketData> | null = null;
export const attachServer = (s: Server<SocketData>) => {
  server = s;
};

const connections = new Map<string, number>();
export const onlinePlayers = () => new Set(connections.keys());
export const socketOpened = (ws: ServerWebSocket<SocketData>) => {
  ws.subscribe(`user:${ws.data.userId}`);
  ws.subscribe("world");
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
export const toWorld = (channel: string, data: unknown) => send("world", channel, data);

/** Web push to all of a player's devices. */
export const notify = (userId: string, title: string, body: string, url = "/") =>
  sendToUser(userId, { title, body, url }).catch((e) => console.error("[notify]", e));
