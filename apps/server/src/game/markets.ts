import { and, asc, desc, eq, gt, ilike, inArray, sql } from "drizzle-orm";
import { config, itemByName, items, soloBuyPrice, soloCatalog, soloSellPrice, tradeExp } from "@package/game";
import type { Q, Tx } from "../db";
import { building, inventoryItem, player, trade } from "../db/schema";
import { fail } from "../http";
import { notify } from "./events";
import { refresh } from "./sync";
import { addToBuilding, addToPlayer, takeFromStorages } from "./inventory";
import { charge, credit, giveExperience, lockPlayer } from "./player";
import type { Effects } from "./tx";

// ---- Markets (map buildings, one per resource group) -----------------------------

export async function getMarket(q: Q, playerId: string, id: number) {
  const [m] = await q.select().from(building).where(and(eq(building.id, id), eq(building.kind, "market")));
  if (!m) fail("marketNotFound", 404);
  const names = items.filter((i) => i.type === "resource" && i.group === m.level).map((i) => i.name);
  const inventory = await q
    .select({ name: inventoryItem.name, count: inventoryItem.count })
    .from(inventoryItem)
    .where(and(eq(inventoryItem.playerId, playerId), inArray(inventoryItem.name, names), gt(inventoryItem.count, 0n)));
  return { ...m, resources: names, inventory };
}

// ---- Trades (player-to-player listings) -------------------------------------------

/** Goods delivered to a market are added to the owner's listing for that item. */
export async function addToTrade(tx: Tx, ownerId: string, name: string, count: bigint) {
  await tx
    .insert(trade)
    .values({ ownerId, name, count })
    .onConflictDoUpdate({ target: [trade.ownerId, trade.name], set: { count: sql`${trade.count} + ${count}` } });
}

export async function listTrades(q: Q, page: number, resources: string[], nickname: string) {
  return q
    .select({
      id: trade.id,
      name: trade.name,
      count: trade.count,
      price: trade.price,
      owner: { id: player.id, nickname: player.nickname, avatar: player.avatar },
    })
    .from(trade)
    .innerJoin(player, eq(player.id, trade.ownerId))
    .where(
      and(
        gt(trade.price, 0),
        gt(trade.count, 0n),
        resources.length ? inArray(trade.name, resources) : undefined,
        nickname ? ilike(player.nickname, nickname.replace(/[%_\\]/g, "\\$&")) : undefined,
      ),
    )
    .orderBy(asc(trade.price), desc(trade.count))
    .limit(config.tradesPerPage)
    .offset(page * config.tradesPerPage);
}

/** A player's own listings with the going rate for each item. */
export async function myTrades(q: Q, playerId: string) {
  const mine = await q.select().from(trade).where(eq(trade.ownerId, playerId));
  if (mine.length === 0) return [];
  const stats = await q
    .select({
      name: trade.name,
      min: sql<number>`min(${trade.price})::int`,
      average: sql<number>`round(avg(${trade.price}))::int`,
    })
    .from(trade)
    .where(and(inArray(trade.name, mine.map((t) => t.name)), gt(trade.price, 0), gt(trade.count, 0n)))
    .groupBy(trade.name);
  const byName = new Map(stats.map((s) => [s.name, s]));
  return mine.map((t) => ({ ...t, min: byName.get(t.name)?.min ?? 0, average: byName.get(t.name)?.average ?? 0 }));
}

export async function setTradePrice(tx: Tx, playerId: string, id: number, price: number) {
  const [t] = await tx
    .update(trade)
    .set({ price })
    .where(and(eq(trade.id, id), eq(trade.ownerId, playerId)))
    .returning();
  if (!t) fail("tradeNotFound", 404);
  return t;
}

export async function buyTrade(tx: Tx, fx: Effects, playerId: string, id: number, count: number) {
  const p = await lockPlayer(tx, playerId);
  const [t] = await tx.select().from(trade).where(eq(trade.id, id)).for("update");
  if (!t || t.price <= 0) fail("tradeNotFound", 404);
  if (t.ownerId === p.id) fail("ownTrade");
  if (t.count < BigInt(count)) fail("notEnoughResources");
  const cost = BigInt(count) * BigInt(t.price);
  await charge(tx, p, cost);
  await tx.update(trade).set({ count: sql`${trade.count} - ${count}` }).where(eq(trade.id, t.id));
  await credit(tx, t.ownerId, cost);
  await addToPlayer(tx, p.id, t.name, count);
  await giveExperience(tx, p, tradeExp(itemByName.get(t.name)?.level ?? 1), fx);
  const emoji = itemByName.get(t.name)?.emoji ?? t.name;
  fx.push(() => refresh(t.ownerId));
  fx.push(() => notify(t.ownerId, "💵 New Sale!", `${p.nickname} bought ${count} ${emoji} from you.`));
  return { cost };
}

// ---- Solo market (fixed prices against the game) -------------------------------------

export { soloCatalog };

const soloItem = (name: string) => {
  const item = itemByName.get(name);
  if (!item || item.type !== "resource") fail("resourceNotFound", 400);
  return item!;
};

export async function soloBuy(tx: Tx, playerId: string, name: string, count: number) {
  const item = soloItem(name);
  const p = await lockPlayer(tx, playerId);
  const [storage] = await tx
    .select({ id: building.id })
    .from(building)
    .where(and(eq(building.ownerId, p.id), eq(building.kind, "storage")))
    .orderBy(asc(building.level))
    .limit(1);
  if (!storage) fail("storageNotFound");
  const unitPrice = soloBuyPrice(item.group!, item.level!);
  await charge(tx, p, BigInt(unitPrice) * BigInt(count));
  await addToBuilding(tx, storage.id, name, count);
  return { money: p.money, unitPrice };
}

export async function soloSell(tx: Tx, playerId: string, name: string, count: number) {
  const item = soloItem(name);
  const p = await lockPlayer(tx, playerId);
  const unitPrice = soloSellPrice(item.group!, item.level!);
  await takeFromStorages(tx, p.id, name, count);
  const revenue = BigInt(unitPrice) * BigInt(count);
  await credit(tx, p.id, revenue);
  return { money: p.money + revenue, unitPrice };
}

