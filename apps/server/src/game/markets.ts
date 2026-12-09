import { and, asc, desc, eq, gt, gte, inArray, isNull, ne, sql } from "drizzle-orm";
import {
  BIDS,
  cityAt,
  deliveryPlan,
  itemByName,
  soloBuyPrice,
  soloCatalog,
  soloSellPrice,
  tradeExp,
  type AirportRow,
  type CityRow,
  type Coords,
  type DeliveryLeg,
  type MarketRow,
} from "@package/game";
import airportRows from "@package/game/airports.json";
import cityRows from "@package/game/cities.json";
import marketRows from "@package/game/markets.json";
import type { Q, Tx } from "../db";
import { bid, building, entity, follow, inventoryItem, marketOrder, player, STATIC_KINDS_SQL, trade, truck } from "../db/schema";
import { fail } from "../http";
import { placeAt } from "./entities";
import { notify } from "./events";
import { addToBuilding, takeFromStorages } from "./inventory";
import { onJob, schedule } from "./jobs";
import { charge, credit, giveExperience, lockPlayer } from "./player";
import { refresh } from "./sync";
import { roadRoute } from "./router";
import { playerNow } from "./travel";
import type { Effects } from "./tx";

const airports = airportRows as AirportRow[];
const cities = cityRows as CityRow[];
const cityName = (id: number | null) => (id != null && cities[id] ? cities[id][0] : null);
const cityCountry = (id: number | null) => (id != null && cities[id] ? cities[id][1] : null);

// ---- Markets: real places from markets.json ------------------------------------

export type Market = { id: number; name: string | null; lat: number; lng: number; cityId: number | null };
const marketCols = { id: entity.id, name: building.name, lat: entity.lat, lng: entity.lng, cityId: building.cityId };
const selectMarkets = (q: Q) => q.select(marketCols).from(entity).innerJoin(building, eq(building.id, entity.id));
const publicMarket = (m: Market) => ({ ...m, name: m.name ?? "Market", city: cityName(m.cityId) });

const pt = (c: Coords) => sql`extensions.st_setsrid(extensions.st_makepoint(${c.lng}, ${c.lat}), 4326)::extensions.geography`;

/** Markets nearest to a point, closest first. */
export async function marketsNear(q: Q, at: Coords, limit = 5) {
  const rows = await q
    .select({ ...marketCols, metres: sql<number>`extensions.st_distance(${entity.geog}, ${pt(at)})` })
    .from(entity)
    .innerJoin(building, eq(building.id, entity.id))
    .where(and(eq(entity.kind, "market"), sql`${building.name} is not null`))
    .orderBy(sql`${entity.geog} operator(extensions.<->) ${pt(at)}`)
    .limit(limit);
  return rows.map((m) => ({ ...publicMarket(m), metres: Math.round(m.metres) }));
}

async function getMarketRow(q: Q, id: number) {
  const [m] = await selectMarkets(q).where(and(eq(entity.kind, "market"), eq(entity.id, id)));
  return m ?? fail("marketNotFound", 404);
}

/**
 * Puts the markets from markets.json on the map (idempotent), then moves what
 * the old per-resource-group markets held into the nearest new one and removes
 * the old markets. Runs on server start.
 */
export async function seedMarkets(tx: Tx, rows: MarketRow[] = marketRows as MarketRow[]) {
  const [{ n }] = await tx.execute<{ n: number }>(
    sql`select count(*)::int as n from building b join entity e on e.id = b.id where e.kind = 'market' and b.name is not null`,
  );
  if (n < rows.length) {
    for (let i = 0; i < rows.length; i += 500) {
      const chunk = rows.slice(i, i + 500);
      const ents = await tx
        .insert(entity)
        .values(chunk.map(([, lat, lng]) => ({ kind: "market" as const, ...placeAt({ lat, lng }) })))
        .onConflictDoNothing({
          target: entity.cell,
          where: STATIC_KINDS_SQL,
        })
        .returning({ id: entity.id, cell: entity.cell });
      const byCell = new Map(ents.map((e) => [e.cell, e.id]));
      const details = chunk.flatMap(([name, lat, lng, cityId]) => {
        const id = byCell.get(placeAt({ lat, lng }).cell);
        return id ? [{ id, name, cityId }] : [];
      });
      if (details.length) await tx.insert(building).values(details);
    }
  }

  // Old markets (no name): move their goods and inbound trucks to the nearest new market.
  const old = await tx
    .select({ id: entity.id })
    .from(entity)
    .innerJoin(building, eq(building.id, entity.id))
    .where(and(eq(entity.kind, "market"), isNull(building.name)));
  const legacy = await tx
    .select({ id: trade.id, ownerId: trade.ownerId, name: trade.name, count: trade.count, price: trade.price })
    .from(trade)
    .where(isNull(trade.marketId));
  const stash = await tx
    .select({ id: inventoryItem.id, playerId: inventoryItem.playerId, name: inventoryItem.name, count: inventoryItem.count })
    .from(inventoryItem)
    .where(sql`${inventoryItem.playerId} is not null`);
  if (old.length === 0 && legacy.length === 0 && stash.length === 0) return;

  const homeOf = new Map<string, number | null>();
  const home = async (playerId: string) => {
    if (!homeOf.has(playerId)) {
      const [e] = await tx
        .select({ lat: entity.lat, lng: entity.lng })
        .from(entity)
        .where(and(eq(entity.ownerId, playerId), eq(entity.kind, "player")));
      const [m] = e ? await marketsNear(tx, e, 1) : [];
      homeOf.set(playerId, m?.id ?? null);
    }
    return homeOf.get(playerId)!;
  };
  for (const t of legacy) {
    const m = await home(t.ownerId);
    await tx.delete(trade).where(eq(trade.id, t.id));
    if (m && t.count > 0n) await addToTrade(tx, t.ownerId, m, t.name, t.count, t.price);
  }
  for (const s of stash) {
    const m = await home(s.playerId!);
    await tx.delete(inventoryItem).where(eq(inventoryItem.id, s.id));
    if (m && s.count > 0n) await addToTrade(tx, s.playerId!, m, s.name, s.count);
  }
  for (const o of old) {
    const inbound = await tx
      .select({ id: truck.id, lat: entity.toLat, lng: entity.toLng })
      .from(truck)
      .innerJoin(entity, eq(entity.id, truck.id))
      .where(eq(truck.toId, o.id));
    for (const t of inbound) {
      const [m] = await marketsNear(tx, { lat: t.lat!, lng: t.lng! }, 2);
      if (m && m.id !== o.id) await tx.update(truck).set({ toId: m.id }).where(eq(truck.id, t.id));
    }
    await tx.delete(entity).where(eq(entity.id, o.id));
  }
}

// ---- Goods in markets -------------------------------------------------------------

/** Adds goods to a player's stock in a market (truck arrivals, deliveries, purchases). */
export async function addToTrade(tx: Tx, ownerId: string, marketId: number, name: string, count: bigint | number, price = 0) {
  const n = BigInt(count);
  if (n <= 0n) return;
  await tx
    .insert(trade)
    .values({ ownerId, marketId, name, count: n, price })
    .onConflictDoUpdate({
      target: [trade.ownerId, trade.marketId, trade.name],
      set: { count: sql`${trade.count} + ${n}`, updatedAt: new Date() },
    });
}

export async function takeFromTrade(tx: Tx, ownerId: string, marketId: number, name: string, count: bigint | number, code = "notEnoughResources") {
  const n = BigInt(count);
  const rows = await tx
    .update(trade)
    .set({ count: sql`${trade.count} - ${n}` })
    .where(and(eq(trade.ownerId, ownerId), eq(trade.marketId, marketId), eq(trade.name, name), gte(trade.count, n)))
    .returning({ id: trade.id });
  if (rows.length === 0) fail(code);
}

/** A player's goods in every market, for the inventory and the send screen. */
export async function goodsInMarkets(q: Q, playerId: string) {
  const rows = await q
    .select({ id: trade.id, marketId: trade.marketId, name: trade.name, count: trade.count, price: trade.price, market: building.name, cityId: building.cityId })
    .from(trade)
    .innerJoin(building, eq(building.id, trade.marketId))
    .where(and(eq(trade.ownerId, playerId), gt(trade.count, 0n)))
    .orderBy(asc(building.name), asc(trade.name));
  return rows.map(({ cityId, ...r }) => ({ ...r, city: cityName(cityId) }));
}

/** A market tapped on the map: what it is, your goods there, how many listings. */
export async function getMarket(q: Q, playerId: string, id: number) {
  const m = await getMarketRow(q, id);
  const [mine, [{ listings }]] = await Promise.all([
    q
      .select({ id: trade.id, name: trade.name, count: trade.count, price: trade.price })
      .from(trade)
      .where(and(eq(trade.ownerId, playerId), eq(trade.marketId, id), gt(trade.count, 0n))),
    q
      .select({ listings: sql<number>`count(*)::int` })
      .from(trade)
      .where(and(eq(trade.marketId, id), gt(trade.price, 0), gt(trade.count, 0n))),
  ]);
  return { ...publicMarket(m), kind: "market", mine, listings };
}

/** The market a player buys into by default: the nearest one to where they are now. */
export async function homeMarket(q: Q, playerId: string) {
  const now = await playerNow(q, playerId);
  if (!now) fail("noAccount", 404);
  return (await marketsNear(q, now!.at, 6)) ?? [];
}

// ---- Shops and reputation -------------------------------------------------------

/** Sales stats per seller, from completed purchases. */
export async function sellerStats(q: Q, ids: string[]) {
  if (ids.length === 0) return new Map<string, { sales: number; sold: number; rating: number | null; ratings: number }>();
  const rows = await q
    .select({
      id: marketOrder.sellerId,
      sales: sql<number>`count(*)::int`,
      sold: sql<number>`coalesce(sum(${marketOrder.count}), 0)::float8`,
      rating: sql<number | null>`round(avg(${marketOrder.rating})::numeric, 1)::float8`,
      ratings: sql<number>`count(${marketOrder.rating})::int`,
    })
    .from(marketOrder)
    .where(inArray(marketOrder.sellerId, ids))
    .groupBy(marketOrder.sellerId);
  return new Map(rows.map((r) => [r.id!, { sales: r.sales, sold: r.sold, rating: r.rating, ratings: r.ratings }]));
}

/** Going rates for items: lowest, average and highest listed price. */
async function priceStats(q: Q, names: string[]) {
  if (names.length === 0) return new Map<string, { min: number; average: number; max: number; sellers: number }>();
  const rows = await q
    .select({
      name: trade.name,
      min: sql<number>`min(${trade.price})::int`,
      average: sql<number>`round(avg(${trade.price}))::int`,
      max: sql<number>`max(${trade.price})::int`,
      sellers: sql<number>`count(distinct ${trade.ownerId})::int`,
    })
    .from(trade)
    .where(and(inArray(trade.name, names), gt(trade.price, 0), gt(trade.count, 0n)))
    .groupBy(trade.name);
  return new Map(rows.map((r) => [r.name, r]));
}

type ShopFilter = "city" | "following" | "top" | "all";

/**
 * Shops (players with listings) for the Bazaar. "city": selling in the city
 * you're in; "following": shops you follow; "top": most goods sold this week.
 */
export async function listShops(q: Q, playerId: string, filter: ShopFilter, page = 0) {
  const now = await playerNow(q, playerId);
  const here = now ? cityAt(cities, now.at) : null;
  const listed = and(gt(trade.price, 0), gt(trade.count, 0n));
  const where =
    filter === "city"
      ? here
        ? and(listed, eq(building.cityId, here.id))
        : sql`false`
      : filter === "following"
        ? and(listed, sql`${trade.ownerId} in (select shop_id from follow where follower_id = ${playerId})`)
        : listed;
  const since = new Date(Date.now() - 7 * 24 * 3600_000);
  const order =
    filter === "top"
      ? sql`(select coalesce(sum(o.count), 0) from market_order o where o.seller_id = ${trade.ownerId} and o.created_at > ${since}) desc`
      : sql`max(${trade.updatedAt}) desc`;
  const owners = await q
    .select({ id: trade.ownerId })
    .from(trade)
    .innerJoin(building, eq(building.id, trade.marketId))
    .where(where)
    .groupBy(trade.ownerId)
    .orderBy(order)
    .limit(20)
    .offset(page * 20);
  return { city: here?.name ?? null, shops: await shopCards(q, playerId, owners.map((o) => o.id)) };
}

/** Shop cards: owner, stats, up to 4 goods (cheapest first), follow state. */
export async function shopCards(q: Q, viewerId: string, ids: string[]) {
  if (ids.length === 0) return [];
  const [owners, goods, stats, followers, mine] = await Promise.all([
    q.select({ id: player.id, nickname: player.nickname, avatar: player.avatar, level: player.level, createdAt: player.createdAt }).from(player).where(inArray(player.id, ids)),
    q
      .select({ id: trade.id, ownerId: trade.ownerId, name: trade.name, count: trade.count, price: trade.price, marketId: trade.marketId, market: building.name, cityId: building.cityId })
      .from(trade)
      .innerJoin(building, eq(building.id, trade.marketId))
      .where(and(inArray(trade.ownerId, ids), gt(trade.price, 0), gt(trade.count, 0n)))
      .orderBy(asc(trade.price)),
    sellerStats(q, ids),
    q.select({ id: follow.shopId, n: sql<number>`count(*)::int` }).from(follow).where(inArray(follow.shopId, ids)).groupBy(follow.shopId),
    q.select({ id: follow.shopId }).from(follow).where(and(eq(follow.followerId, viewerId), inArray(follow.shopId, ids))),
  ]);
  const followerCount = new Map(followers.map((f) => [f.id, f.n]));
  const following = new Set(mine.map((f) => f.id));
  const byId = new Map(owners.map((o) => [o.id, o]));
  return ids.flatMap((id) => {
    const o = byId.get(id);
    if (!o) return [];
    const own = goods.filter((g) => g.ownerId === id);
    const cityIds = [...new Set(own.map((g) => g.cityId))];
    return [
      {
        ...o,
        city: cityName(cityIds[0] ?? null),
        goods: own.slice(0, 8).map(({ ownerId: _o, cityId, ...g }) => ({ ...g, city: cityName(cityId) })),
        listed: own.length,
        ...(stats.get(id) ?? { sales: 0, sold: 0, rating: null, ratings: 0 }),
        followers: followerCount.get(id) ?? 0,
        following: following.has(id),
      },
    ];
  });
}

/**
 * A shop's page: everything it sells, reputation from real trades (rating,
 * goods sold, prices against the going rate) and the latest review.
 */
export async function shopProfile(q: Q, viewerId: string, shopId: string) {
  const [card] = await shopCards(q, viewerId, [shopId]);
  if (!card) {
    const [o] = await q.select({ id: player.id }).from(player).where(eq(player.id, shopId));
    if (!o) fail("shopNotFound", 404);
  }
  const [goods, rates, [review], [ownFactory]] = await Promise.all([
    q
      .select({ id: trade.id, name: trade.name, count: trade.count, price: trade.price, marketId: trade.marketId, market: building.name, cityId: building.cityId })
      .from(trade)
      .innerJoin(building, eq(building.id, trade.marketId))
      .where(and(eq(trade.ownerId, shopId), gt(trade.price, 0), gt(trade.count, 0n)))
      .orderBy(asc(trade.price)),
    (async () => {
      const names = (await q.selectDistinct({ name: trade.name }).from(trade).where(and(eq(trade.ownerId, shopId), gt(trade.price, 0)))).map((r) => r.name);
      return priceStats(q, names);
    })(),
    q
      .select({ rating: marketOrder.rating, name: marketOrder.name, count: marketOrder.count, buyer: { id: player.id, nickname: player.nickname, avatar: player.avatar }, at: marketOrder.createdAt })
      .from(marketOrder)
      .innerJoin(player, eq(player.id, marketOrder.buyerId))
      .where(and(eq(marketOrder.sellerId, shopId), sql`${marketOrder.rating} is not null`))
      .orderBy(desc(marketOrder.createdAt))
      .limit(1),
    q.select({ id: entity.id }).from(entity).where(and(eq(entity.ownerId, shopId), inArray(entity.kind, ["cave", "upgrader"]))).limit(1),
  ]);
  const [owner] = card ? [card] : await shopCards(q, viewerId, [shopId]);
  // Price against the going rate, weighted by what's listed.
  let mine = 0;
  let going = 0;
  for (const g of goods) {
    const r = rates.get(g.name);
    if (!r) continue;
    mine += g.price;
    going += r.average;
  }
  const vsAverage = going > 0 ? Math.round(((mine - going) / going) * 100) : 0;
  const s = owner ?? { sales: 0, sold: 0, rating: null, ratings: 0 };
  const badges = [
    ...(going > 0 && vsAverage <= 0 ? ["fairPrices"] : []),
    ...(ownFactory ? ["ownFactory"] : []),
    ...(s.sold >= 1000 ? ["club1k"] : []),
  ];
  return {
    ...(owner ?? { id: shopId, goods: [], listed: 0, followers: 0, following: false }),
    goods: goods.map(({ cityId, ...g }) => ({ ...g, city: cityName(cityId) })),
    vsAverage,
    badges,
    review: review ?? null,
  };
}

export async function setFollow(tx: Tx, playerId: string, shopId: string, on: boolean) {
  if (playerId === shopId) fail("ownShop");
  if (on) {
    const [s] = await tx.select({ id: player.id }).from(player).where(eq(player.id, shopId));
    if (!s) fail("shopNotFound", 404);
    await tx.insert(follow).values({ followerId: playerId, shopId }).onConflictDoNothing();
  } else await tx.delete(follow).where(and(eq(follow.followerId, playerId), eq(follow.shopId, shopId)));
  return { following: on };
}

// ---- Buying: here, across town, or from another city -------------------------------

/**
 * Everyone selling an item, as seen from the market you'd receive it in:
 * here first, then elsewhere in the city (truck), then other cities (plane),
 * each with the time it takes. Delivery is free.
 */
export async function itemOffers(q: Q, playerId: string, name: string, toMarketId?: number) {
  if (!itemByName.has(name)) fail("resourceNotFound", 404);
  const to = toMarketId ? await getMarketRow(q, toMarketId) : (await homeMarket(q, playerId))[0];
  if (!to) fail("marketNotFound", 404);
  const offerCols = {
    id: trade.id,
    count: trade.count,
    price: trade.price,
    marketId: trade.marketId,
    market: building.name,
    cityId: building.cityId,
    lat: entity.lat,
    lng: entity.lng,
    seller: { id: player.id, nickname: player.nickname, avatar: player.avatar },
  };
  const base = and(eq(trade.name, name), gt(trade.price, 0), gt(trade.count, 0n), ne(trade.ownerId, playerId));
  const from = (w: ReturnType<typeof and>) =>
    q
      .select(offerCols)
      .from(trade)
      .innerJoin(building, eq(building.id, trade.marketId))
      .innerJoin(entity, eq(entity.id, trade.marketId))
      .innerJoin(player, eq(player.id, trade.ownerId))
      .where(w)
      .orderBy(asc(trade.price))
      .limit(40);
  // Every seller in your city, plus the cheapest elsewhere.
  const [local, far] = await Promise.all([
    to.cityId != null ? from(and(base, eq(building.cityId, to.cityId))) : from(and(base, eq(trade.marketId, to.id))),
    from(and(base, to.cityId != null ? sql`${building.cityId} is distinct from ${to.cityId}` : ne(trade.marketId, to.id))),
  ]);
  const rows = [...local, ...far];
  const stats = await sellerStats(q, [...new Set(rows.map((r) => r.seller.id))]);
  const [rate] = (await priceStats(q, [name])).values();
  const offers = rows.map(({ lat, lng, cityId, marketId, ...o }) => {
    const plan = deliveryPlan({ id: marketId!, lat, lng, cityId }, { id: to.id, lat: to.lat, lng: to.lng, cityId: to.cityId }, airports);
    return {
      ...o,
      marketId,
      city: cityName(cityId),
      mode: plan.mode,
      seconds: plan.seconds,
      seller: { ...o.seller, ...(stats.get(o.seller.id) ?? { sales: 0, sold: 0, rating: null, ratings: 0 }) },
    };
  });
  const rank = { here: 0, truck: 1, plane: 2 } as const;
  offers.sort((a, b) => rank[a.mode] - rank[b.mode] || a.price - b.price);
  const item = itemByName.get(name)!;
  return {
    name,
    to: publicMarket(to),
    offers,
    bids: await bidsFor(q, playerId, name),
    average: rate?.average ?? 0,
    min: rate?.min ?? 0,
    statePrice: soloSellPrice(item.group ?? 1, item.level ?? 1),
  };
}

const orderKey = (id: number) => `order:${id}`;

/**
 * Buys from a listing. Goods go to `toMarketId` (default: the market nearest
 * to you): at once if it's the seller's market, else carried over for free.
 */
export async function buyTrade(tx: Tx, fx: Effects, playerId: string, id: number, count: number, toMarketId?: number) {
  const p = await lockPlayer(tx, playerId);
  const [t] = await tx.select().from(trade).where(eq(trade.id, id)).for("update");
  if (!t || t.price <= 0 || !t.marketId) fail("tradeNotFound", 404);
  return sellFromTrade(tx, fx, p, t!, count, t!.price, toMarketId);
}

/**
 * Moves `count` goods from a seller's stock in a market to the buyer at `price` each:
 * the buyer pays, the seller is paid, and the goods travel to the buyer's market.
 * Used by the Bazaar (listed price) and by deals agreed in letters (agreed price).
 * The buyer's and trade's rows must already be locked.
 */
export async function sellFromTrade(
  tx: Tx,
  fx: Effects,
  p: Awaited<ReturnType<typeof lockPlayer>>,
  t: typeof trade.$inferSelect,
  count: number,
  price: number,
  toMarketId?: number,
) {
  if (!t.marketId) fail("tradeNotFound", 404);
  if (t.ownerId === p.id) fail("ownTrade");
  if (t.count < BigInt(count)) fail("notEnoughResources");
  const to = toMarketId ? await getMarketRow(tx, toMarketId) : (await homeMarket(tx, p.id))[0];
  if (!to) fail("marketNotFound", 404);
  const cost = BigInt(count) * BigInt(price);
  await charge(tx, p, cost);
  const r = await shipSale(tx, p.id, t, count, price, to);
  await giveExperience(tx, p, tradeExp(itemByName.get(t.name)?.level ?? 1), fx);
  const emoji = itemByName.get(t.name)?.emoji ?? t.name;
  fx.push(() => refresh(t.ownerId));
  fx.push(() => notify(t.ownerId, "💵 New Sale!", `${p.nickname} bought ${count} ${emoji} from you.`));
  return { cost, order: r.order };
}

/**
 * The paid-for part of a sale: takes the goods from the seller's lot, pays the
 * seller, and sends the goods to the buyer's market (at once if it's the same
 * market, else a free delivery that arrives later). The buyer's money is
 * already taken; the trade row must be locked.
 */
async function shipSale(tx: Tx, buyerId: string, t: typeof trade.$inferSelect, count: number, price: number, to: Market) {
  const from = await getMarketRow(tx, t.marketId!);
  const cost = BigInt(count) * BigInt(price);
  await tx.update(trade).set({ count: sql`${trade.count} - ${count}` }).where(eq(trade.id, t.id));
  await credit(tx, t.ownerId, cost);

  const plan = deliveryPlan(from, to, airports);
  const arrivesAt = new Date(Date.now() + plan.seconds * 1000);
  const [o] = await tx
    .insert(marketOrder)
    .values({
      buyerId,
      sellerId: t.ownerId,
      name: t.name,
      count: BigInt(count),
      price,
      fromMarketId: from.id,
      toMarketId: to.id,
      mode: plan.mode,
      legs: plan.legs,
      arrivesAt,
      arrived: plan.mode === "here",
    })
    .returning();
  if (plan.mode === "here") await addToTrade(tx, buyerId, to.id, t.name, count);
  else await schedule(tx, "orderArrive", orderKey(o.id), arrivesAt, { orderId: o.id });
  return { order: { ...o, from: publicMarket(from), to: publicMarket(to) } };
}

onJob("orderArrive", async (tx, fx, { orderId }) => {
  const [o] = await tx.select().from(marketOrder).where(eq(marketOrder.id, orderId)).for("update");
  if (!o || o.arrived) return;
  await tx.update(marketOrder).set({ arrived: true }).where(eq(marketOrder.id, o.id));
  // The receiving market is gone (it can't be, but just in case): the goods go to the nearest one.
  const to = o.toMarketId ?? (await homeMarket(tx, o.buyerId))[0]?.id;
  if (!to) return;
  await addToTrade(tx, o.buyerId, to, o.name, o.count);
  const emoji = itemByName.get(o.name)?.emoji ?? o.name;
  fx.push(() => refresh(o.buyerId));
  fx.push(() => notify(o.buyerId, "📦 Your order arrived", `${o.count} ${emoji} are waiting at the market.`));
});

/** Rates a purchase that has arrived, once (1 to 5 stars); feeds the seller's reputation. */
export async function rateOrder(tx: Tx, playerId: string, id: number, rating: number) {
  const [o] = await tx
    .update(marketOrder)
    .set({ rating })
    .where(and(eq(marketOrder.id, id), eq(marketOrder.buyerId, playerId), eq(marketOrder.arrived, true), isNull(marketOrder.rating)))
    .returning({ id: marketOrder.id });
  if (!o) fail("orderNotFound", 404);
  return { rating };
}

/** Your purchases: on the way, and recently arrived (to rate). */
export async function myOrders(q: Q, playerId: string) {
  const fromM = sql<string | null>`(select name from building where id = ${marketOrder.fromMarketId})`;
  const toM = sql<string | null>`(select name from building where id = ${marketOrder.toMarketId})`;
  const fromCity = sql<number | null>`(select city_id from building where id = ${marketOrder.fromMarketId})`;
  const rows = await q
    .select({
      id: marketOrder.id,
      name: marketOrder.name,
      count: marketOrder.count,
      price: marketOrder.price,
      mode: marketOrder.mode,
      legs: marketOrder.legs,
      createdAt: marketOrder.createdAt,
      arrivesAt: marketOrder.arrivesAt,
      arrived: marketOrder.arrived,
      rating: marketOrder.rating,
      from: fromM,
      fromCity,
      to: toM,
      seller: { id: player.id, nickname: player.nickname, avatar: player.avatar },
    })
    .from(marketOrder)
    .leftJoin(player, eq(player.id, marketOrder.sellerId))
    .where(eq(marketOrder.buyerId, playerId))
    .orderBy(desc(marketOrder.createdAt))
    .limit(40);
  // Orders on the way get the road each truck leg drives, so the map can show it.
  return Promise.all(
    rows.map(async ({ fromCity, ...r }) => ({
      ...r,
      legs: r.arrived ? r.legs : await withRoads(r.legs as DeliveryLeg[]),
      fromCityName: cityName(fromCity),
    })),
  );
}

const withRoads = (legs: DeliveryLeg[]) =>
  Promise.all(legs.map(async (l) => (l.kind === "truck" ? { ...l, route: (await roadRoute(l.from, l.to))?.route ?? null } : l)));

/** Your shop: listings with the going rate, and today's takings. */
export async function myShop(q: Q, playerId: string) {
  const mine = await q
    .select({ id: trade.id, name: trade.name, count: trade.count, price: trade.price, marketId: trade.marketId, market: building.name, cityId: building.cityId })
    .from(trade)
    .innerJoin(building, eq(building.id, trade.marketId))
    .where(and(eq(trade.ownerId, playerId), gt(trade.count, 0n)))
    .orderBy(desc(trade.price), asc(trade.name));
  const names = [...new Set(mine.map((t) => t.name))];
  const [rates, bids] = await Promise.all([priceStats(q, names), bestBids(q, names, playerId)]);
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const [[day], stats] = await Promise.all([
    q
      .select({ earned: sql<number>`coalesce(sum(${marketOrder.count} * ${marketOrder.price}), 0)::float8`, sold: sql<number>`coalesce(sum(${marketOrder.count}), 0)::float8` })
      .from(marketOrder)
      .where(and(eq(marketOrder.sellerId, playerId), gte(marketOrder.createdAt, today))),
    sellerStats(q, [playerId]),
  ]);
  // Rank among sellers of the same item (cheapest is 1).
  const listings = await Promise.all(
    mine.map(async ({ cityId, ...t }) => {
      const r = rates.get(t.name);
      let rank = 0;
      let sellers = r?.sellers ?? 0;
      if (t.price > 0) {
        const [{ n }] = await q
          .select({ n: sql<number>`count(*)::int` })
          .from(trade)
          .where(and(eq(trade.name, t.name), gt(trade.price, 0), gt(trade.count, 0n), sql`${trade.price} < ${t.price}`));
        rank = n + 1;
      }
      return { ...t, city: cityName(cityId), min: r?.min ?? 0, average: r?.average ?? 0, max: r?.max ?? 0, sellers, rank, bid: bids.get(t.name) ?? 0 };
    }),
  );
  return { listings, earnedToday: day.earned, soldToday: day.sold, ...(stats.get(playerId) ?? { sales: 0, sold: 0, rating: null, ratings: 0 }) };
}

/** Sets a price to list your goods in that market; 0 takes them off sale. */
export async function setTradePrice(tx: Tx, playerId: string, id: number, price: number) {
  const [t] = await tx
    .update(trade)
    .set({ price, updatedAt: new Date() })
    .where(and(eq(trade.id, id), eq(trade.ownerId, playerId)))
    .returning();
  if (!t) fail("tradeNotFound", 404);
  return t;
}

/** Items on sale anywhere: cheapest price and how many sellers, for search and categories. */
export async function catalog(q: Q) {
  const rows = await q
    .select({
      name: trade.name,
      min: sql<number>`min(${trade.price})::int`,
      sellers: sql<number>`count(distinct ${trade.ownerId})::int`,
      count: sql<number>`sum(${trade.count})::float8`,
    })
    .from(trade)
    .where(and(gt(trade.price, 0), gt(trade.count, 0n)))
    .groupBy(trade.name);
  return rows;
}


// ---- Buy offers: ask for goods at your price, others sell into it ---------------------

/** Places a buy offer. The money for all of it is held now and comes back for whatever is cancelled. */
export async function placeBid(tx: Tx, playerId: string, b: { name: string; count: number; price: number; marketId?: number }) {
  const item = itemByName.get(b.name);
  if (!item || item.type !== "resource") fail("resourceNotFound", 400);
  const p = await lockPlayer(tx, playerId);
  const [{ open }] = await tx.select({ open: sql<number>`count(*)::int` }).from(bid).where(eq(bid.ownerId, p.id));
  if (open >= BIDS.maxOpen) fail("tooManyBids");
  const to = b.marketId ? await getMarketRow(tx, b.marketId) : (await homeMarket(tx, p.id))[0];
  if (!to) fail("marketNotFound", 404);
  await charge(tx, p, BigInt(b.count) * BigInt(b.price));
  const [row] = await tx
    .insert(bid)
    .values({ ownerId: p.id, marketId: to.id, name: b.name, count: BigInt(b.count), total: BigInt(b.count), price: b.price })
    .returning();
  return { bid: { ...row, market: publicMarket(to).name }, money: p.money };
}

/** Takes a buy offer down and gives back the money held for what nobody sold yet. */
export async function cancelBid(tx: Tx, playerId: string, id: number) {
  const [b] = await tx.delete(bid).where(and(eq(bid.id, id), eq(bid.ownerId, playerId))).returning();
  if (!b) fail("bidNotFound", 404);
  const refund = b.count * BigInt(b.price);
  await credit(tx, playerId, refund);
  return { refund };
}

/**
 * Sells goods from one of your lots into someone's buy offer at their price.
 * You're paid at once; the goods go to the market they asked for, carried
 * over for free like any purchase.
 */
export async function sellToBid(tx: Tx, fx: Effects, playerId: string, id: number, tradeId: number, count: number) {
  const seller = await lockPlayer(tx, playerId);
  const [b] = await tx.select().from(bid).where(eq(bid.id, id)).for("update");
  if (!b || b.count <= 0n) fail("bidNotFound", 404);
  if (b!.ownerId === playerId) fail("ownBid");
  if (BigInt(count) > b!.count) fail("bidTooSmall");
  const [t] = await tx.select().from(trade).where(and(eq(trade.id, tradeId), eq(trade.ownerId, playerId))).for("update");
  if (!t || !t.marketId) fail("tradeNotFound", 404);
  if (t!.name !== b!.name) fail("wrongResource");
  if (t!.count < BigInt(count)) fail("notEnoughResources");
  const to = await getMarketRow(tx, b!.marketId);
  const { order } = await shipSale(tx, b!.ownerId, t!, count, b!.price, to);
  const left = b!.count - BigInt(count);
  if (left > 0n) await tx.update(bid).set({ count: left }).where(eq(bid.id, b!.id));
  else await tx.delete(bid).where(eq(bid.id, b!.id));
  await giveExperience(tx, seller, tradeExp(itemByName.get(b!.name)?.level ?? 1), fx);
  const emoji = itemByName.get(b!.name)?.emoji ?? b!.name;
  const when = order.mode === "here" ? "They're waiting at the market." : "They're on the way to your market.";
  fx.push(() => refresh(b!.ownerId));
  fx.push(() =>
    notify(b!.ownerId, left > 0n ? "📥 Buy offer filled in part" : "📥 Buy offer filled", `${seller.nickname} sold you ${count} ${emoji}. ${when}`),
  );
  return { earned: BigInt(count) * BigInt(b!.price), left, order };
}

const bidCols = {
  id: bid.id,
  name: bid.name,
  count: bid.count,
  total: bid.total,
  price: bid.price,
  marketId: bid.marketId,
  market: building.name,
  cityId: building.cityId,
  lat: entity.lat,
  lng: entity.lng,
  createdAt: bid.createdAt,
  buyer: { id: player.id, nickname: player.nickname, avatar: player.avatar },
};

/**
 * Open buy offers for a good, best price first. Each one says which of your
 * lots of that good would fill it soonest, so you can sell with one tap.
 */
export async function bidsFor(q: Q, playerId: string, name: string) {
  const [rows, lots] = await Promise.all([
    q
      .select(bidCols)
      .from(bid)
      .innerJoin(building, eq(building.id, bid.marketId))
      .innerJoin(entity, eq(entity.id, bid.marketId))
      .innerJoin(player, eq(player.id, bid.ownerId))
      .where(and(eq(bid.name, name), gt(bid.count, 0n)))
      .orderBy(desc(bid.price), asc(bid.createdAt))
      .limit(40),
    q
      .select({ id: trade.id, count: trade.count, marketId: trade.marketId, market: building.name, cityId: building.cityId, lat: entity.lat, lng: entity.lng })
      .from(trade)
      .innerJoin(building, eq(building.id, trade.marketId))
      .innerJoin(entity, eq(entity.id, trade.marketId))
      .where(and(eq(trade.ownerId, playerId), eq(trade.name, name), gt(trade.count, 0n))),
  ]);
  return rows.map(({ lat, lng, cityId, ...b }) => {
    let lot: { tradeId: number; count: bigint; market: string | null; mode: "here" | "truck" | "plane"; seconds: number } | null = null;
    if (b.buyer.id !== playerId) {
      for (const l of lots) {
        const plan = deliveryPlan({ id: l.marketId!, lat: l.lat, lng: l.lng, cityId: l.cityId }, { id: b.marketId, lat, lng, cityId }, airports);
        if (!lot || plan.seconds < lot.seconds || (plan.seconds === lot.seconds && l.count > lot.count))
          lot = { tradeId: l.id, count: l.count, market: l.market, mode: plan.mode, seconds: plan.seconds };
      }
    }
    return { ...b, city: cityName(cityId), lot };
  });
}

/** Your open buy offers. */
export async function myBids(q: Q, playerId: string) {
  const rows = await q
    .select(bidCols)
    .from(bid)
    .innerJoin(building, eq(building.id, bid.marketId))
    .innerJoin(entity, eq(entity.id, bid.marketId))
    .innerJoin(player, eq(player.id, bid.ownerId))
    .where(eq(bid.ownerId, playerId))
    .orderBy(desc(bid.createdAt));
  return rows.map(({ lat: _a, lng: _b, cityId, ...b }) => ({ ...b, city: cityName(cityId), lot: null }));
}

/** Best buy offer price per good. */
async function bestBids(q: Q, names: string[], except?: string) {
  if (names.length === 0) return new Map<string, number>();
  const rows = await q
    .select({ name: bid.name, best: sql<number>`max(${bid.price})::int` })
    .from(bid)
    .where(and(inArray(bid.name, names), gt(bid.count, 0n), except ? ne(bid.ownerId, except) : undefined))
    .groupBy(bid.name);
  return new Map(rows.map((r) => [r.name, r.best]));
}

export { cityCountry };

// ---- Solo market (fixed prices against the game) -------------------------------------

export { soloCatalog };

/** State prices plus what each resource goes for on the Bazaar (average listed price, 0 if nobody sells it). */
export async function soloCatalogWithRates(q: Q) {
  const items = soloCatalog();
  const rates = await priceStats(q, items.map((i) => i.name));
  return items.map((i) => ({ ...i, bazaar: rates.get(i.name)?.average ?? 0 }));
}

const soloItem = (name: string) => {
  const item = itemByName.get(name);
  if (!item || item.type !== "resource") fail("resourceNotFound", 400);
  return item!;
};

export async function soloBuy(tx: Tx, playerId: string, name: string, count: number) {
  const item = soloItem(name);
  const p = await lockPlayer(tx, playerId);
  const [storage] = await tx
    .select({ id: entity.id })
    .from(entity)
    .where(and(eq(entity.ownerId, p.id), eq(entity.kind, "storage")))
    .orderBy(asc(entity.level))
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
