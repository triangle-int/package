import { describe, expect, test } from "bun:test";
import { and, eq, inArray, sql } from "drizzle-orm";
import { businessBuildCost, cellCenter, cellOf, cellsInRadius, config, decodePath, distance, encodePath, CAVE, pathLength, upgraderUpgradeResources, UPGRADE_RATIO, PLANE, resourcesOfLevel, type Path } from "@package/game";
import { makeUser } from "./db";
import { db } from "../src/db";
import { bid, building, entity, inventoryItem, job, player, trade, truck } from "../src/db/schema";
import { GameError } from "../src/http";
import { createAccount, me, setLocation } from "../src/game/account";
import { activateBooster, buyBooster } from "../src/game/boosters";
import { buildBusiness, buildingsInView, buildUpgrader, buildGasStation, buildSatellite, buildStorage, getGasStation, removeBuilding } from "../src/game/buildings";
import { collectBusiness, collectSatellite, upgradeBusiness } from "../src/game/business";
import { getUpgrader, setRecipe, upgradeUpgrader } from "../src/game/upgrader";
import { claimCave, getCave, spawnCaves, topUpCaves } from "../src/game/caves";
import { addToBuilding, takeFromBuilding } from "../src/game/inventory";
import { drain } from "../src/game/jobs";
import { addToTrade, buyTrade, cancelBid, itemOffers, myBids, placeBid, sellToBid, listShops, myOrders, myShop, rateOrder, seedMarkets, setFollow, setTradePrice, shopProfile, soloBuy, soloSell } from "../src/game/markets";
import { placeAt } from "../src/game/entities";
import { createPost, feed, myPosts, promotePost, promoQuote } from "../src/game/social";
import { BIDS, mixFeed, type MarketRow } from "@package/game";
import { createSchedule, deliveryTargets, quote, sendTruck, trucksInView } from "../src/game/trucks";
import { boardTaxi, cancelTaxi, stopWalk, travel, travelQuote, type Trip } from "../src/game/travel";
import { inTx } from "../src/game/tx";
import { setPlayAreasForTest } from "../src/game/area";
import { buildSnapshot } from "../src/game/live";
import { playersInView } from "../src/game/presence";
import { blockedIds, playerCard, report, resetChat, say, setBlock } from "../src/game/chat";
import { playerReport } from "../src/db/schema";
import { answerOffer, letterbox, letters, resetLetters, sendLetter } from "../src/game/letters";
import { socketClosed, socketOpened } from "../src/game/events";
import { contracts, postRound } from "../src/game/contracts";
import { closeSeason, leaderboard } from "../src/game/season";
import { contract } from "../src/db/schema";
import { CONTRACT, previousSeasonId, prizeFor, seasonEnd, seasonId, seasonStart } from "@package/game";
import type { Order } from "../src/game/trucks";

const HOME = { lat: 42.8746, lng: 74.5698 }; // Bishkek
const near = (dLat: number, dLng = 0) => ({ lat: HOME.lat + dLat, lng: HOME.lng + dLng });
const code = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (e instanceof GameError) return e.code;
    throw e;
  }
  return null;
};
const money = async (id: string) => (await db.select().from(player).where(eq(player.id, id)))[0].money;
const go = (id: string, at: { lat: number; lng: number }) => inTx((tx) => setLocation(tx, id, at));
const setMoney = (id: string, m: number) => db.update(player).set({ money: BigInt(m) }).where(eq(player.id, id));
// Test markets: one in Bishkek (where test players live) and one in another city ~110 km north.
const TEST_MARKETS: MarketRow[] = [
  ["Bishkek Bazaar", HOME.lat + 0.004, HOME.lng, 646],
  ["North Market", HOME.lat + 1.03, HOME.lng, 647],
  ["Moscow Market", 55.7558, 37.6173, 20],
];
let seeded = false;
const seedTestMarkets = async () => {
  if (!seeded) await inTx((tx) => seedMarkets(tx, TEST_MARKETS));
  seeded = true;
};
let n = 0;
async function newPlayer() {
  const id = await makeUser();
  await inTx((tx) => createAccount(tx, id, `player${++n}`, config.avatars[0], HOME));
  return id;
}

/** A cave of `res` owned by `id` at `at`, with `stock` already dug out. */
async function ownCave(id: string, at: { lat: number; lng: number }, res = resourcesOfLevel(1)[0].name, stock = 1000) {
  const [e] = await db.insert(entity).values({ kind: "cave", ownerId: id, ...placeAt(at) }).returning({ id: entity.id });
  await db.insert(building).values({ id: e.id, resource: res, reserve: BigInt(CAVE.reserve), enabled: true });
  await addToBuilding(db, e.id, res, stock);
  return { id: e.id, resource: res };
}
const setLevel = (id: string, level: number) => db.update(player).set({ level }).where(eq(player.id, id));

/** The ordered taxi has driven up to the player. */
const taxiHere = (id: string) =>
  db
    .update(entity)
    .set({ departsAt: new Date(Date.now() - 60_000), arrivesAt: new Date(Date.now() - 1000) })
    .where(and(eq(entity.ownerId, id), eq(entity.kind, "taxi")));
/** Order a taxi, let it arrive, get in. */
const ride = async (id: string, trip: Omit<Extract<Trip, { mode: "walk" | "taxi" }>, "mode">) => {
  const o = await inTx((tx, fx) => travel(tx, fx, id, { mode: "taxi", ...trip }));
  await taxiHere(id);
  return { ...(await inTx((tx, fx) => boardTaxi(tx, fx, id))), cost: o.cost };
};

describe("account", () => {
  test("starts with the original balance and rejects taken nicknames", async () => {
    const id = await newPlayer();
    const p = await me(db, id);
    expect(p!.money).toBe(BigInt(config.startMoney));
    expect(p!.gems).toBe(BigInt(config.startGems));
    const other = await makeUser();
    expect(await code(inTx((tx) => createAccount(tx, other, `PLAYER${n}`, config.avatars[0], HOME)))).toBe("nicknameTaken");
    expect(await code(inTx((tx) => createAccount(tx, other, "x", config.avatars[0], HOME)))).toBe("invalid_nickname");
  });

  test("a session whose user was deleted gets unauthorized, not an internal error", async () => {
    const gone = crypto.randomUUID();
    expect(await code(inTx((tx) => createAccount(tx, gone, `ghost${++n}`, config.avatars[0], HOME)))).toBe("unauthorized");
  });
});

describe("buildings", () => {
  test("one building per cell, costs money, gives experience", async () => {
    const id = await newPlayer();
    const b = await go(id, near(0.01)).then(() => inTx((tx, fx) => buildBusiness(tx, fx, id, near(0.01))));
    expect(b.kind).toBe("business");
    expect(await money(id)).toBe(BigInt(config.startMoney - config.businessCosts[0]));
    expect((await me(db, id))!.experience).toBe(BigInt(config.expForBusiness));
    const other = await newPlayer();
    expect(await code(go(other, near(0.01)).then(() => inTx((tx, fx) => buildBusiness(tx, fx, other, near(0.01)))))).toBe("cellTaken");
  });

  test("storage limit and slots", async () => {
    const id = await newPlayer();
    const a = await go(id, near(0.02)).then(() => inTx((tx, fx) => buildStorage(tx, fx, id, near(0.02))));
    const b = await go(id, near(0.025)).then(() => inTx((tx, fx) => buildStorage(tx, fx, id, near(0.025))));
    expect([a.level, b.level]).toEqual([0, 1]);
    expect(await code(go(id, near(0.06)).then(() => inTx((tx, fx) => buildStorage(tx, fx, id, near(0.06)))))).toBe("tooManyStorages");
  });

  test("the first upgrader unlocks at level 10, one more every 10 levels", async () => {
    const id = await newPlayer();
    const build = (at: { lat: number; lng: number }) => go(id, at).then(() => inTx((tx, fx) => buildUpgrader(tx, fx, id, at)));
    expect(await code(build(near(0.5)))).toBe("tooManyUpgraders");
    // Level 10 as shown (player.level counts from 0).
    await setLevel(id, 9);
    expect((await build(near(0.5))).kind).toBe("upgrader");
    expect(await code(build(near(0.51)))).toBe("tooManyUpgraders");
    await setLevel(id, 19);
    expect((await build(near(0.51))).kind).toBe("upgrader");
  });

  test("concurrent spending can't overdraw", async () => {
    const id = await newPlayer();
    // Exactly enough for two: the second one costs 5% more.
    await setMoney(id, businessBuildCost(0) + businessBuildCost(1));
    await go(id, near(0.1));
    const cells = cellsInRadius(cellOf(near(0.1)), 1).slice(0, 6);
    const tries = cells.map((c) => inTx((tx, fx) => buildBusiness(tx, fx, id, cellCenter(c))));
    const results = await Promise.allSettled(tries);
    expect(results.filter((r) => r.status === "fulfilled").length).toBe(2);
    expect(await money(id)).toBe(0n);
  });

  test("removing a business takes its experience back", async () => {
    const id = await newPlayer();
    const b = await go(id, near(0.03)).then(() => inTx((tx, fx) => buildBusiness(tx, fx, id, near(0.03))));
    await inTx((tx, fx) => removeBuilding(tx, fx, id, b.id));
    expect((await me(db, id))!.experience).toBe(0n);
  });
});

describe("businesses and satellites", () => {
  test("collect pays per minute, capped at 12 hours", async () => {
    const id = await newPlayer();
    const b = await go(id, near(0.04)).then(() => inTx((tx, fx) => buildBusiness(tx, fx, id, near(0.04))));
    await db.update(building).set({ tickedAt: new Date(Date.now() - 24 * 3600_000) }).where(eq(building.id, b.id));
    const before = await money(id);
    const { money: earned } = await inTx((tx, fx) => collectBusiness(tx, fx, id, b.id));
    // 1/min at level 1, 12h cap, no tax.
    expect(earned).toBe(config.businessMoneyPerMinute[0] * 12 * 60);
    expect(await money(id)).toBe(before + BigInt(earned));
  });

  test("upgrade takes the requested resource from storages", async () => {
    const id = await newPlayer();
    const b = await go(id, near(0.05)).then(() => inTx((tx, fx) => buildBusiness(tx, fx, id, near(0.05))));
    const s = await go(id, near(0.07)).then(() => inTx((tx, fx) => buildStorage(tx, fx, id, near(0.07))));
    expect(await code(inTx((tx, fx) => upgradeBusiness(tx, fx, id, b.id)))).toBe("notEnoughResources");
    await inTx((tx) => addToBuilding(tx, s.id, b.upgrade1!, 10));
    const u = await inTx((tx, fx) => upgradeBusiness(tx, fx, id, b.id));
    expect(u.level).toBe(2);
    const left = await db.select().from(inventoryItem).where(eq(inventoryItem.entityId, s.id));
    expect(left[0].count).toBe(BigInt(10 - config.businessCosts[1]));
  });

  test("satellite collects businesses in its radius", async () => {
    const id = await newPlayer();
    await setMoney(id, 1_000_000);
    const ids = [];
    const [center, ...ring] = cellsInRadius(cellOf(near(0.3)), 1);
    for (const cell of ring.slice(0, 5)) ids.push((await go(id, cellCenter(cell)).then(() => inTx((tx, fx) => buildBusiness(tx, fx, id, cellCenter(cell))))).id);
    await db.execute(sql`update building set ticked_at = now() - interval '1 hour' where id in (select id from entity where owner_id = ${id})`);
    const sat = await go(id, cellCenter(center)).then(() => inTx((tx, fx) => buildSatellite(tx, fx, id, cellCenter(center), 1)));
    const r = await inTx((tx, fx) => collectSatellite(tx, fx, id, sat.id));
    expect(r.businesses).toBe(5);
    expect(r.money).toBeGreaterThan(0);
  });
});

describe("caves, upgraders, trucks and jobs", () => {
  test("caves: claimed on the spot, dig while owned, collapse when dug out and shipped", async () => {
    const id = await newPlayer();
    await setMoney(id, 1_000_000);
    const at = near(-0.5, 0.3);
    const [c] = await inTx((tx) => spawnCaves(tx, 1, [{ name: "test", lat: at.lat, lng: at.lng, radiusM: 10 }]));
    expect(c.kind).toBe("cave");
    // Nobody owns it, so it digs nothing.
    await db.update(building).set({ tickedAt: new Date(Date.now() - 60 * 60_000) }).where(eq(building.id, c.id));
    expect((await db.transaction((tx) => getCave(tx, c.id))).inventory).toEqual([]);

    const far = near(-0.6, 0.3);
    await go(id, far);
    expect(await code(inTx((tx, fx) => claimCave(tx, fx, id, c.id)))).toBe("tooFarAway");
    await go(id, at);
    await inTx((tx, fx) => claimCave(tx, fx, id, c.id));
    expect(await money(id)).toBe(1_000_000n - BigInt(CAVE.claimCost));
    const other = await newPlayer();
    await go(other, at);
    expect(await code(inTx((tx, fx) => claimCave(tx, fx, other, c.id)))).toBe("caveTaken");

    // Ten minutes of digging.
    await db.update(building).set({ tickedAt: new Date(Date.now() - 10 * 60_000) }).where(eq(building.id, c.id));
    const read = await db.transaction((tx) => getCave(tx, c.id));
    const dug = read.inventory.find((i) => i.name === c.resource)!.count;
    expect(dug).toBeGreaterThanOrEqual(BigInt(CAVE.perMinute * 10 - 1));
    expect(read.reserve).toBe(BigInt(CAVE.reserve) - dug);

    // Almost dug out: it stops at what's left, and shipping the last of it brings the cave down.
    await db.update(building).set({ reserve: 5n, tickedAt: new Date(Date.now() - 60 * 60_000) }).where(eq(building.id, c.id));
    const last = await db.transaction((tx) => getCave(tx, c.id));
    const all = last.inventory.find((i) => i.name === c.resource)!.count;
    expect(all).toBe(dug + 5n);
    expect(last.reserve).toBe(0n);
    const s = await go(id, near(-0.505, 0.3)).then(() => inTx((tx, fx) => buildStorage(tx, fx, id, near(-0.505, 0.3))));
    const caves = async () => (await db.select({ n: sql<number>`count(*)::int` }).from(entity).where(eq(entity.kind, "cave")))[0].n;
    const before = await caves();
    await inTx((tx, fx) => sendTruck(tx, fx, id, { fromId: c.id, toId: s.id, type: 1, resource: c.resource!, count: Number(all) }));
    expect((await db.select().from(entity).where(eq(entity.id, c.id))).length).toBe(0);
    // Another one opened somewhere else.
    expect(await caves()).toBe(before);
  });

  test("three caves at most, and the map is topped up to the target", async () => {
    const id = await newPlayer();
    await setMoney(id, 1_000_000);
    for (let i = 0; i < CAVE.maxPerPlayer; i++) await ownCave(id, near(-0.7, 0.01 * i));
    const at = near(-0.7, 0.2);
    const [c] = await inTx((tx) => spawnCaves(tx, 1, [{ name: "test", lat: at.lat, lng: at.lng, radiusM: 10 }]));
    await go(id, at);
    expect(await code(inTx((tx, fx) => claimCave(tx, fx, id, c.id)))).toBe("tooManyCaves");

    setPlayAreasForTest([{ name: "Moscow", lat: 55.752, lng: 37.6178, radiusM: 45_000 }]);
    try {
      const opened = await inTx((tx) => topUpCaves(tx));
      expect(opened).toBeGreaterThan(CAVE.count * 0.9);
      const placed = await db.select({ lat: entity.lat, lng: entity.lng }).from(entity).where(eq(entity.kind, "cave"));
      const moscow = placed.filter((p) => distance(p, { lat: 55.752, lng: 37.6178 }) <= CAVE.spreadM + 200);
      expect(moscow.length).toBeGreaterThanOrEqual(opened);
      // Running it again opens nothing more.
      expect(await inTx((tx) => topUpCaves(tx))).toBeLessThan(CAVE.count * 0.1);
    } finally {
      setPlayAreasForTest([]);
    }
  });

  test("upgraders turn 3 of a tier into 1 of the next, counting from when goods arrive", async () => {
    const id = await newPlayer();
    await setMoney(id, 1_000_000);
    await setLevel(id, 10);
    const cave = await ownCave(id, near(-0.8), "wheel", 1000);
    const u = await go(id, near(-0.805)).then(() => inTx((tx, fx) => buildUpgrader(tx, fx, id, near(-0.805))));
    expect(await code(inTx((tx, fx) => setRecipe(tx, fx, id, u.id, "wheel")))).toBe("invalidRecipe");
    expect(await code(inTx((tx, fx) => setRecipe(tx, fx, id, u.id, "motorized_wheelchair")))).toBe("recipeTierLocked");
    await inTx((tx, fx) => setRecipe(tx, fx, id, u.id, "kick_scooter"));

    // An hour idle with nothing to work on isn't banked.
    await db.update(building).set({ tickedAt: new Date(Date.now() - 60 * 60_000) }).where(eq(building.id, u.id));
    const sent = await inTx((tx, fx) => sendTruck(tx, fx, id, { fromId: cave.id, toId: u.id, type: 1, resource: "wheel", count: 300 }));
    await db.update(job).set({ runAt: new Date(0) }).where(eq(job.key, `truck:${sent.truck.id}`));
    await drain();
    const fresh = await db.transaction((tx) => getUpgrader(tx, u.id));
    expect(fresh.inventory.find((i) => i.name === "kick_scooter")?.count ?? 0n).toBeLessThan(5n);

    // Ten minutes later: 31 a minute at level 1, never more than the wheels allow.
    await db.update(building).set({ tickedAt: new Date(Date.now() - 10 * 60_000) }).where(eq(building.id, u.id));
    const after = await db.transaction((tx) => getUpgrader(tx, u.id));
    const made = after.inventory.find((i) => i.name === "kick_scooter")!.count;
    const wheels = after.inventory.find((i) => i.name === "wheel")?.count ?? 0n;
    expect(made).toBe(100n);
    expect(wheels).toBe(0n);
    expect(made * BigInt(UPGRADE_RATIO) + wheels).toBe(300n);

    // A part-made one isn't lost when someone looks: the clock only moves by whole ones while there are goods.
    await inTx((tx) => addToBuilding(tx, u.id, "wheel", 30));
    const half = new Date(Date.now() - 1_000);
    await db.update(building).set({ tickedAt: half }).where(eq(building.id, u.id));
    await db.transaction((tx) => getUpgrader(tx, u.id));
    const [{ tickedAt: kept }] = await db.select({ tickedAt: building.tickedAt }).from(building).where(eq(building.id, u.id));
    expect(kept.getTime()).toBe(half.getTime());
    await inTx((tx) => takeFromBuilding(tx, u.id, "wheel", 30));

    // Upgrade with the three requested goods, which must be in the upgrader itself, not in a storage.
    const s = await go(id, near(-0.81)).then(() => inTx((tx, fx) => buildStorage(tx, fx, id, near(-0.81))));
    const need = upgraderUpgradeResources(1);
    for (const r of [u.upgrade1!, u.upgrade2!, u.upgrade3!]) await inTx((tx) => addToBuilding(tx, s.id, r, need));
    expect(await code(inTx((tx, fx) => upgradeUpgrader(tx, fx, id, u.id)))).toBe("notEnoughResources");
    for (const r of [u.upgrade1!, u.upgrade2!, u.upgrade3!]) await inTx((tx) => addToBuilding(tx, u.id, r, need));
    const up = await inTx((tx, fx) => upgradeUpgrader(tx, fx, id, u.id));
    expect(up.level).toBe(2);
    // Goods it made go on by truck.
    await inTx((tx, fx) => sendTruck(tx, fx, id, { fromId: u.id, toId: s.id, type: 1, resource: "kick_scooter", count: 100 }));
  });

  test("truck delivers to storage; to market it becomes a trade another player can buy", async () => {
    const seller = await newPlayer();
    await setMoney(seller, 1_000_000);
    const res = resourcesOfLevel(1)[0];
    const f = await ownCave(seller, near(1), res.name);
    const s = await go(seller, near(1.05)).then(() => inTx((tx, fx) => buildStorage(tx, fx, seller, near(1.05))));

    const sent = await inTx((tx, fx) => sendTruck(tx, fx, seller, { fromId: f.id, toId: s.id, type: 1, resource: res.name, count: 50 }));
    expect(sent.cost).toBeGreaterThan(0);
    // The map view finds both buildings and the truck on its way.
    const view = { minLat: HOME.lat + 0.9, minLng: HOME.lng - 0.1, maxLat: HOME.lat + 1.1, maxLng: HOME.lng + 0.1 };
    const shown = (await buildingsInView(db, view)).map((b) => b.id);
    expect(shown).toEqual(expect.arrayContaining([f.id, s.id]));
    expect((await trucksInView(db, view)).map((t) => t.id)).toContain(sent.truck.id);
    await db.update(job).set({ runAt: new Date(0) }).where(eq(job.key, `truck:${sent.truck.id}`));
    await drain();
    expect((await db.select({ id: entity.id }).from(entity).where(eq(entity.id, sent.truck.id))).length).toBe(0);
    const [stored] = await db.select().from(inventoryItem).where(eq(inventoryItem.entityId, s.id));
    expect(stored.count).toBe(50n);

    await seedTestMarkets();
    const { destinations } = await deliveryTargets(db, seller);
    const market = destinations.find((d) => d.kind === "market" && d.name === "North Market")!;
    expect(market).toBeDefined();
    expect(await code(inTx((tx, fx) => sendTruck(tx, fx, seller, { fromId: f.id, toId: market.id, type: 1, resource: res.name, count: 1 })))).toBe("invalidTargets");
    const toMarket = await inTx((tx, fx) => sendTruck(tx, fx, seller, { fromId: s.id, toId: market.id, type: 1, resource: res.name, count: 20 }));
    await db.update(job).set({ runAt: new Date(0) }).where(eq(job.key, `truck:${toMarket.truck.id}`));
    await drain();
    const [t] = await db.select().from(trade).where(eq(trade.ownerId, seller));
    expect(t.count).toBe(20n);
    expect(t.marketId).toBe(market.id);
    await inTx((tx) => setTradePrice(tx, seller, t.id, 7));

    // The buyer is in Bishkek: a truck brings the goods from the town up north (same airport, no flight).
    const buyer = await newPlayer();
    expect(await code(inTx((tx, fx) => buyTrade(tx, fx, seller, t.id, 1)))).toBe("ownTrade");
    const offers = await itemOffers(db, buyer, res.name);
    expect(offers.to.name).toBe("Bishkek Bazaar");
    expect(offers.offers[0]).toMatchObject({ id: t.id, mode: "truck", price: 7 });
    expect(offers.offers[0].seconds).toBeGreaterThan(3600);
    // From Moscow it flies: truck to the airport, cargo plane, truck.
    const moscow = (await db.select({ id: building.id }).from(building).where(eq(building.name, "Moscow Market")))[0];
    await inTx((tx) => addToTrade(tx, seller, moscow.id, res.name, 3, 6));
    const fly = (await itemOffers(db, buyer, res.name)).offers.find((o) => o.marketId === moscow.id)!;
    expect(fly.mode).toBe("plane");
    expect((await itemOffers(db, buyer, res.name)).offers.map((o) => o.mode)).toEqual(["truck", "plane"]);
    const before = await money(seller);
    const bought = await inTx((tx, fx) => buyTrade(tx, fx, buyer, t.id, 5));
    expect(bought.order.mode).toBe("truck");
    expect(await money(seller)).toBe(before + 35n);
    expect((await me(db, buyer))!.inventory.market).toEqual([]);
    expect((await myOrders(db, buyer))[0]).toMatchObject({ arrived: false, count: 5n });
    await db.update(job).set({ runAt: new Date(0) }).where(eq(job.key, `order:${bought.order.id}`));
    await drain();
    const [got] = (await me(db, buyer))!.inventory.market;
    expect(got).toMatchObject({ name: res.name, count: 5n, market: "Bishkek Bazaar", price: 0 });
    await inTx((tx) => rateOrder(tx, buyer, bought.order.id, 5));
    expect(await code(inTx((tx) => rateOrder(tx, buyer, bought.order.id, 4)))).toBe("orderNotFound");

    // Resold in Bishkek, a local buyer gets it at once.
    await inTx((tx) => setTradePrice(tx, buyer, got.id, 9));
    const local = await newPlayer();
    const again = await inTx((tx, fx) => buyTrade(tx, fx, local, got.id, 2));
    expect(again.order.mode).toBe("here");
    expect((await me(db, local))!.inventory.market[0]).toMatchObject({ name: res.name, count: 2n });

    // Reputation and shops.
    const shop = await shopProfile(db, buyer, seller);
    expect(shop).toMatchObject({ sales: 1, sold: 5, rating: 5, listed: 2 });
    expect(shop.review).toMatchObject({ rating: 5 });
    await inTx((tx) => setFollow(tx, buyer, seller, true));
    expect((await listShops(db, buyer, "following")).shops.map((x) => x.id)).toEqual([seller]);
    expect((await listShops(db, buyer, "city")).shops.map((x) => x.id)).toEqual([buyer]);
    expect(await code(inTx((tx) => setFollow(tx, buyer, buyer, true)))).toBe("ownShop");
    const mine = await myShop(db, buyer);
    expect(mine.listings[0]).toMatchObject({ price: 9, rank: 3, min: 6, max: 9 });
    expect(mine.soldToday).toBe(2);
  });

  test("old markets hand their goods to the nearest real market", async () => {
    await seedTestMarkets();
    const id = await newPlayer();
    const [old] = await db.insert(entity).values({ kind: "market", ...placeAt(near(0.003)) }).returning({ id: entity.id });
    await db.insert(building).values({ id: old.id });
    await db.insert(trade).values({ ownerId: id, name: "wheel", count: 4n, price: 3 });
    await db.insert(inventoryItem).values({ playerId: id, name: "wheel", count: 6n });
    await inTx((tx) => seedMarkets(tx, TEST_MARKETS));
    const [t] = await db.select().from(trade).where(eq(trade.ownerId, id));
    expect(t.count).toBe(10n);
    expect((await db.select().from(entity).where(eq(entity.id, old.id))).length).toBe(0);
    expect((await db.select().from(inventoryItem).where(eq(inventoryItem.playerId, id))).length).toBe(0);
  });

  test("schedule sends now and re-arms", async () => {
    const id = await newPlayer();
    await setMoney(id, 1_000_000);
    const a = await go(id, near(2)).then(() => inTx((tx, fx) => buildStorage(tx, fx, id, near(2))));
    const b = await go(id, near(2.02)).then(() => inTx((tx, fx) => buildStorage(tx, fx, id, near(2.02))));
    const res = resourcesOfLevel(1)[0].name;
    await inTx((tx) => addToBuilding(tx, a.id, res, 100));
    const { schedule } = await inTx((tx, fx) => createSchedule(tx, fx, id, { fromId: a.id, toId: b.id, type: 0, resource: res, count: 10 }, 0));
    await db.update(job).set({ runAt: new Date(0) }).where(eq(job.key, `schedule:${schedule.id}`));
    await drain();
    const trucks = await db.select({ id: truck.id }).from(truck).where(eq(truck.scheduleId, schedule.id));
    // Two trips sent, minus any that already arrived during drain (none: they take minutes).
    expect(trucks.length).toBe(2);
    const [again] = await db.select().from(job).where(eq(job.key, `schedule:${schedule.id}`));
    expect(again.runAt.getTime()).toBeGreaterThan(Date.now() + 3500_000);
  });
});

describe("buy offers", () => {
  const marketId = async (name: string) => (await db.select({ id: building.id }).from(building).where(eq(building.name, name)))[0].id;

  test("money is held, sellers fill it from any market, the rest is refunded on cancel", async () => {
    await seedTestMarkets();
    const [buyer, near1, far1] = [await newPlayer(), await newPlayer(), await newPlayer()];
    await setMoney(buyer, 1000);
    const res = resourcesOfLevel(1)[0].name;
    const bishkek = await marketId("Bishkek Bazaar");
    const north = await marketId("North Market");

    expect(await code(inTx((tx) => placeBid(tx, buyer, { name: "nope", count: 1, price: 1 })))).toBe("resourceNotFound");
    expect(await code(inTx((tx) => placeBid(tx, buyer, { name: res, count: 101, price: 10 })))).toBe("notEnoughMoney");
    // Defaults to the market nearest to the buyer; the money is held at once.
    const { bid: b } = await inTx((tx) => placeBid(tx, buyer, { name: res, count: 50, price: 10 }));
    expect(b).toMatchObject({ marketId: bishkek, count: 50n, total: 50n, price: 10 });
    expect(await money(buyer)).toBe(500n);

    // A seller with goods in the same market: the buyer has them at once.
    await inTx((tx) => addToTrade(tx, near1, bishkek, res, 30, 0));
    const offers = await itemOffers(db, near1, res);
    expect(offers.bids[0]).toMatchObject({ id: b.id, price: 10, count: 50n, buyer: { id: buyer } });
    const lot = offers.bids[0].lot!;
    expect(lot).toMatchObject({ mode: "here", count: 30n });
    expect(await code(inTx((tx, fx) => sellToBid(tx, fx, buyer, b.id, lot.tradeId, 1)))).toBe("ownBid");
    expect(await code(inTx((tx, fx) => sellToBid(tx, fx, near1, b.id, lot.tradeId, 31)))).toBe("notEnoughResources");
    const before = await money(near1);
    const sold = await inTx((tx, fx) => sellToBid(tx, fx, near1, b.id, lot.tradeId, 20));
    expect(sold).toMatchObject({ earned: 200n, left: 30n });
    expect(sold.order.mode).toBe("here");
    expect(await money(near1)).toBe(before + 200n);
    const got = (await me(db, buyer))!.inventory.market.find((g) => g.name === res)!;
    expect(got).toMatchObject({ count: 20n, market: "Bishkek Bazaar" });

    // A seller up north: their goods go by truck, and the offer can't take more than is left.
    await inTx((tx) => addToTrade(tx, far1, north, res, 100, 0));
    const farLot = (await itemOffers(db, far1, res)).bids.find((x) => x.id === b.id)!.lot!;
    expect(farLot.mode).toBe("truck");
    expect(await code(inTx((tx, fx) => sellToBid(tx, fx, far1, b.id, farLot.tradeId, 31)))).toBe("bidTooSmall");
    const shipped = await inTx((tx, fx) => sellToBid(tx, fx, far1, b.id, farLot.tradeId, 10));
    expect(shipped.order.mode).toBe("truck");
    expect((await myOrders(db, buyer))[0]).toMatchObject({ arrived: false, count: 10n, price: 10 });
    await db.update(job).set({ runAt: new Date(0) }).where(eq(job.key, `order:${shipped.order.id}`));
    await drain();
    expect((await me(db, buyer))!.inventory.market.find((g) => g.name === res)!.count).toBe(30n);

    // The rest is refunded on cancel; only the owner can cancel.
    expect((await myBids(db, buyer))[0]).toMatchObject({ id: b.id, count: 20n, total: 50n });
    expect((await myShop(db, far1)).listings.find((l) => l.name === res)!.bid).toBe(10);
    expect(await code(inTx((tx) => cancelBid(tx, far1, b.id)))).toBe("bidNotFound");
    expect(await inTx((tx) => cancelBid(tx, buyer, b.id))).toEqual({ refund: 200n });
    expect(await money(buyer)).toBe(700n);
    expect(await code(inTx((tx, fx) => sellToBid(tx, fx, far1, b.id, farLot.tradeId, 1)))).toBe("bidNotFound");

    // Filled in full, the offer closes.
    const { bid: small } = await inTx((tx) => placeBid(tx, buyer, { name: res, count: 5, price: 2, marketId: north }));
    await inTx((tx, fx) => sellToBid(tx, fx, far1, small.id, farLot.tradeId, 5));
    expect((await db.select().from(bid).where(eq(bid.id, small.id))).length).toBe(0);

    // A limit on open offers.
    await setMoney(buyer, 1_000_000);
    for (let i = 0; i < BIDS.maxOpen; i++) await inTx((tx) => placeBid(tx, buyer, { name: res, count: 1, price: 1 }));
    expect(await code(inTx((tx) => placeBid(tx, buyer, { name: res, count: 1, price: 1 })))).toBe("tooManyBids");
  });
});

describe("bazaar feed", () => {
  const bazaarId = async () => (await db.select({ id: building.id }).from(building).where(eq(building.name, "Bishkek Bazaar")))[0].id;
  const listed = async (owner: string, name: string, price: number) => {
    const m = await bazaarId();
    await inTx((tx) => addToTrade(tx, owner, m, name, 20, price));
    return (await db.select().from(trade).where(and(eq(trade.ownerId, owner), eq(trade.marketId, m), eq(trade.name, name))))[0].id;
  };

  test("posts about listings, a daily limit, paid promotions priced by demand", async () => {
    await seedTestMarkets();
    const [a, b, viewer] = [await newPlayer(), await newPlayer(), await newPlayer()];
    const t = await listed(a, "wheel", 12);
    for (const tpl of ["fresh", "deal", "bulk"]) await inTx((tx) => createPost(tx, a, t, tpl));
    expect(await code(inTx((tx) => createPost(tx, a, t, "local")))).toBe("postLimit");
    expect((await myPosts(db, a)).left).toBe(0);
    expect(await code(inTx((tx) => createPost(tx, b, t, "fresh")))).toBe("tradeNotFound");
    const tb = await listed(b, "drum", 30);
    await inTx((tx) => setTradePrice(tx, b, tb, 0));
    expect(await code(inTx((tx) => createPost(tx, b, tb, "fresh")))).toBe("notListed");
    await inTx((tx) => setTradePrice(tx, b, tb, 30));
    const { id: pb } = await inTx((tx) => createPost(tx, b, tb, "deal"));

    // The viewer in Bishkek sees both shops' posts; nobody sees their own.
    const f = await feed(db, viewer);
    const ids = (await myPosts(db, a)).posts.map((p) => p.id);
    expect(f.items.filter((i) => ids.includes(i.id)).length).toBe(3);
    expect(f.items.some((i) => i.id === pb && i.onSale && i.livePrice === 30)).toBe(true);
    expect((await feed(db, a)).items.some((i) => ids.includes(i.id))).toBe(false);

    // Promotion: city price for 2 hours, then the next one for the same city costs more.
    const before = await money(a);
    const q = await promoQuote(db, a, ids[0], 2);
    const { cost } = await inTx((tx) => promotePost(tx, a, ids[0], "city", 2));
    expect(cost).toBe(q.city.cost);
    expect(await money(a)).toBe(before - BigInt(cost));
    expect(await code(inTx((tx) => promotePost(tx, a, ids[0], "city", 2)))).toBe("alreadyPromoted");
    expect((await promoQuote(db, b, pb, 2)).city.cost).toBeGreaterThan(cost);
    expect(await code(inTx((tx) => promotePost(tx, b, ids[0], "city", 2)))).toBe("postNotFound");
    const top = (await feed(db, viewer)).items[0];
    expect(top.promoted).toBe(true);
  });

  test("feed layout: promoted slots, every 4th slot for new shops", () => {
    const out = mixFeed(["P1"], ["N1", "N2"], ["o1", "o2", "o3", "o4", "o5", "o6"]);
    expect(out.map((x) => x.post)).toEqual(["P1", "o1", "o2", "N1", "o3", "o4", "o5", "N2", "o6"]);
  });
});

describe("markets and boosters", () => {
  test("solo market buy and sell", async () => {
    const id = await newPlayer();
    expect(await code(inTx((tx) => soloBuy(tx, id, resourcesOfLevel(1)[0].name, 1)))).toBe("storageNotFound");
    await go(id, near(3)).then(() => inTx((tx, fx) => buildStorage(tx, fx, id, near(3))));
    const r = resourcesOfLevel(1)[0].name;
    const bought = await inTx((tx) => soloBuy(tx, id, r, 2));
    const sold = await inTx((tx) => soloSell(tx, id, r, 2));
    expect(sold.money).toBe(bought.money + BigInt(sold.unitPrice * 2));
    expect(await code(inTx((tx) => soloSell(tx, id, r, 1)))).toBe("notEnoughResources");
  });

  test("boosters stack", async () => {
    const id = await newPlayer();
    await go(id, near(4)).then(() => inTx((tx, fx) => buildStorage(tx, fx, id, near(4))));
    await inTx((tx) => buyBooster(tx, id, "businessIncomeBooster"));
    await inTx((tx) => buyBooster(tx, id, "businessIncomeBooster"));
    const a = await inTx((tx) => activateBooster(tx, id, "businessIncomeBooster"));
    const b = await inTx((tx) => activateBooster(tx, id, "businessIncomeBooster"));
    expect(b.endsAt.getTime() - a.endsAt.getTime()).toBeCloseTo(config.boosterDuration * 3600_000, -4);
    expect((await me(db, id))!.gems).toBe(BigInt(config.startGems - 30));
  });
});

describe("build radius", () => {
  test("can't build far from your last location", async () => {
    const id = await newPlayer();
    expect(await code(inTx((tx, fx) => buildBusiness(tx, fx, id, near(0.02))))).toBe("tooFarAway");
  });
});

describe("travel", () => {
  const position = async (id: string) =>
    (await db.select().from(entity).where(and(eq(entity.ownerId, id), eq(entity.kind, "player"))))[0];
  const arrive = async (id: string) => {
    const e = await position(id);
    await db.update(job).set({ runAt: new Date(0) }).where(eq(job.key, `travel:${e.id}`));
    await drain();
  };

  test("a taxi drives to you first; you get in on your own, or cancel for your money back", async () => {
    const id = await newPlayer();
    const to = near(0.05, 0.31);
    const before = await money(id);
    const o = await inTx((tx, fx) => travel(tx, fx, id, { mode: "taxi", to, class: "comfort" }));
    expect(await money(id)).toBe(before - BigInt(o.cost));
    const m = (await me(db, id))!;
    expect(m.travel).toBeNull();
    expect(m.taxi!.class).toBe("comfort");
    expect(m.taxi!.to.lat).toBeCloseTo(HOME.lat, 6);
    expect(distance(m.taxi!.from, HOME)).toBeGreaterThan(150);
    expect(distance(m.taxi!.from, HOME)).toBeLessThan(850);
    // One taxi at a time, and you can't get in before it's there.
    expect(await code(inTx((tx, fx) => travel(tx, fx, id, { mode: "taxi", to })))).toBe("taxiOrdered");
    expect(await code(inTx((tx, fx) => boardTaxi(tx, fx, id)))).toBe("taxiNotHere");
    // Cancel: money back, taxi gone.
    expect((await inTx((tx, fx) => cancelTaxi(tx, fx, id))).refunded).toBe(o.cost);
    expect(await money(id)).toBe(before);
    expect((await me(db, id))!.taxi).toBeNull();
    expect((await db.select().from(entity).where(and(eq(entity.ownerId, id), eq(entity.kind, "taxi")))).length).toBe(0);

    // Order again: when it arrives you get in on your own, no button.
    const o2 = await inTx((tx, fx) => travel(tx, fx, id, { mode: "taxi", to }));
    await taxiHere(id);
    await db.update(job).set({ runAt: new Date(0) }).where(eq(job.key, `taxiHere:${id}`));
    await drain();
    const after = (await me(db, id))!;
    expect(after.taxi).toBeNull();
    expect(after.travel!.mode).toBe("taxi");
    expect(await money(id)).toBe(before - BigInt(o2.cost));
    expect(await code(inTx((tx, fx) => boardTaxi(tx, fx, id)))).toBe("noTaxi");
  });

  test("a taxi that waits too long leaves and refunds you", async () => {
    const id = await newPlayer();
    const before = await money(id);
    await inTx((tx, fx) => travel(tx, fx, id, { mode: "taxi", to: near(0.03) }));
    await db.update(job).set({ runAt: new Date(0) }).where(eq(job.key, `taxi:${id}`));
    await drain();
    expect(await money(id)).toBe(before);
    expect((await me(db, id))!.taxi).toBeNull();
  });

  test("taxi: pays, builds around where you are on the way, can't walk with GPS, arrives", async () => {
    const id = await newPlayer();
    const to = near(0.05, 0.31);
    const before = await money(id);
    const q = await db.transaction((tx) => travelQuote(tx, id, { mode: "taxi", to }));
    const t = await ride(id, { to });
    expect(t.cost).toBe(q.cost);
    expect(await money(id)).toBe(before - BigInt(q.cost));
    // Just left: still at home, so home is in reach.
    await inTx((tx, fx) => buildStorage(tx, fx, id, HOME));
    // Halfway: the build circle has moved with the taxi.
    await setMoney(id, 1_000_000);
    const e0 = await position(id);
    const total = e0.arrivesAt!.getTime() - e0.departsAt!.getTime();
    await db
      .update(entity)
      .set({ departsAt: new Date(Date.now() - total / 2), arrivesAt: new Date(Date.now() + total / 2) })
      .where(eq(entity.id, e0.id));
    expect(await code(inTx((tx, fx) => buildBusiness(tx, fx, id, near(0.001))))).toBe("tooFarAway");
    await inTx((tx, fx) => buildBusiness(tx, fx, id, near(0.025, 0.155)));
    expect(await code(go(id, near(0.001)))).toBe("travelling");
    expect(await code(inTx((tx, fx) => travel(tx, fx, id, { mode: "taxi", to: HOME })))).toBe("travelling");
    expect((await me(db, id))!.travel).not.toBeNull();
    await arrive(id);
    const e = await position(id);
    expect(e.lat).toBeCloseTo(to.lat, 6);
    expect(e.arrivesAt).toBeNull();
    expect((await me(db, id))!.travel).toBeNull();
    await inTx((tx, fx) => buildStorage(tx, fx, id, to));
  });

  test("taxi classes: faster costs more, and you pay the class you picked", async () => {
    const id = await newPlayer();
    await setMoney(id, 1_000_000);
    const to = near(0.05, 0.31);
    const q = (await db.transaction((tx) => travelQuote(tx, id, { mode: "taxi", to }))) as Awaited<ReturnType<typeof travelQuote>> & {
      options: { class: string; cost: number; seconds: number }[];
    };
    expect(q.options.map((o) => o.class)).toEqual(["economy", "comfort", "express"]);
    const [eco, , exp] = q.options;
    expect(exp.cost).toBeGreaterThan(eco.cost);
    expect(exp.seconds).toBeLessThan(eco.seconds);
    const before = await money(id);
    const t = await ride(id, { to, class: "express" });
    expect(t.cost).toBe(exp.cost);
    expect(await money(id)).toBe(before - BigInt(exp.cost));
    expect(Math.round((t.arrivesAt.getTime() - t.departsAt.getTime()) / 1000)).toBe(exp.seconds);
  });

  test("walking is free and short", async () => {
    const id = await newPlayer();
    const before = await money(id);
    expect(await code(inTx((tx, fx) => travel(tx, fx, id, { mode: "walk", to: near(0.05) })))).toBe("tooFarToWalk");
    const to = near(0.01);
    const t = await inTx((tx, fx) => travel(tx, fx, id, { mode: "walk", to }));
    expect(t.cost).toBe(0);
    expect(t.mode).toBe("walk");
    expect((await me(db, id))!.travel!.mode).toBe("walk");
    await arrive(id);
    expect((await position(id)).lat).toBeCloseTo(to.lat, 6);
    expect(await money(id)).toBe(before);
  });

  test("other online players see your walk live, at your exact spot", async () => {
    const [me1, other] = [await newPlayer(), await newPlayer()];
    const box = { minLng: HOME.lng - 0.05, minLat: HOME.lat - 0.05, maxLng: HOME.lng + 0.05, maxLat: HOME.lat + 0.05 };
    const sock = (userId: string) => ({ data: { userId }, subscribe() {}, unsubscribe() {} }) as any;
    expect(await playersInView(db, me1, box)).toEqual([]); // offline players don't show
    const ws = sock(other);
    socketOpened(ws);
    try {
      const to = near(0.01);
      await inTx((tx, fx) => travel(tx, fx, other, { mode: "walk", to }));
      const [seen] = await playersInView(db, me1, box);
      expect(seen.id).toBe(other);
      expect(seen.trip!.mode).toBe("walk");
      expect(seen.trip!.to.lat).toBeCloseTo(to.lat, 6);
      expect(seen.lat).toBeCloseTo(HOME.lat, 6); // exact: a game place
      await arrive(other);
      const [there] = await playersInView(db, me1, box);
      expect(there.trip).toBeNull();
      expect(there.lat).toBeCloseTo(to.lat, 6);
    } finally {
      socketClosed(ws);
    }
  });

  test("a walk can be stopped on the way; a taxi can't", async () => {
    const id = await newPlayer();
    expect(await code(inTx((tx, fx) => stopWalk(tx, fx, id)))).toBe("notTravelling");
    const to = near(0.02);
    await inTx((tx, fx) => travel(tx, fx, id, { mode: "walk", to }));
    // Halfway there.
    const e = await position(id);
    const total = e.arrivesAt!.getTime() - e.departsAt!.getTime();
    await db
      .update(entity)
      .set({ departsAt: new Date(Date.now() - total / 2), arrivesAt: new Date(Date.now() + total / 2) })
      .where(eq(entity.id, e.id));
    const at = await inTx((tx, fx) => stopWalk(tx, fx, id));
    expect(at.lat).toBeCloseTo(HOME.lat + 0.01, 3);
    const after = await position(id);
    expect(after.lat).toBeCloseTo(at.lat, 6);
    expect(after.arrivesAt).toBeNull();
    expect((await me(db, id))!.travel).toBeNull();
    expect((await db.select().from(job).where(eq(job.key, `travel:${e.id}`))).length).toBe(0);

    await ride(id, { to: near(0.05) });
    expect(await code(inTx((tx, fx) => stopWalk(tx, fx, id)))).toBe("notWalking");
  });

  test("planes fly from airport to airport", async () => {
    const id = await newPlayer();
    await setMoney(id, 1_000_000);
    expect(await code(inTx((tx, fx) => travel(tx, fx, id, { mode: "taxi", to: near(2) })))).toBe("tooFarForTaxi");
    // Flying unlocks at a level.
    expect(await code(inTx((tx, fx) => travel(tx, fx, id, { mode: "plane", airport: "ALA" })))).toBe("levelTooLowToFly");
    await db.update(player).set({ level: PLANE.minLevel - 1 }).where(eq(player.id, id));
    // The city centre has no airport: get to Manas first.
    expect(await code(inTx((tx, fx) => travel(tx, fx, id, { mode: "plane", airport: "ALA" })))).toBe("notAtAirport");
    const manas = { lat: 43.0613, lng: 74.4776 };
    await ride(id, { to: { lat: manas.lat + 0.005, lng: manas.lng } });
    await arrive(id);

    expect(await code(inTx((tx, fx) => travel(tx, fx, id, { mode: "plane", airport: "FRU" })))).toBe("sameAirport");
    expect(await code(inTx((tx, fx) => travel(tx, fx, id, { mode: "plane", airport: "XXX" })))).toBe("airportNotFound");
    const t = await inTx((tx, fx) => travel(tx, fx, id, { mode: "plane", airport: "ALA" }));
    // Boarding first: the plane takes off later and sits at the airport until then.
    expect(t.departsAt.getTime() - Date.now()).toBeGreaterThan(19 * 60_000);
    const m = (await me(db, id))!;
    expect(m.travel!.mode).toBe("plane");
    expect(await code(inTx((tx, fx) => buildStorage(tx, fx, id, manas)))).toBe("flying");
    expect(m.travel!.from.lat).toBeCloseTo(manas.lat, 4);
    await arrive(id);
    // Lands at Almaty's airport, not the city centre.
    const e = await position(id);
    expect(e.lat).toBeCloseTo(43.3543, 4);
    expect(e.lng).toBeCloseTo(77.0428, 4);
  });
});

describe("road routes", () => {
  // A stand-in Valhalla: drives north first, then east (an L), so the road is
  // longer than the straight line. Returns 400 for a point at lat 0 (no road).
  const asked: unknown[] = [];
  const valhalla = Bun.serve({
    port: 0,
    async fetch(req) {
      const b = (await req.json()) as { locations: { lat: number; lon: number }[] };
      asked.push(b);
      const [a, z] = b.locations;
      if (a.lat === 0 || z.lat === 0) return Response.json({ error: "No path could be found" }, { status: 400 });
      const shape = encodePath([[a.lon, a.lat], [a.lon, z.lat], [z.lon, z.lat]], 6);
      return Response.json({ trip: { legs: [{ shape }] } });
    },
  });
  const withRouter = async <T>(f: () => Promise<T>) => {
    process.env.ROUTER_URL = `http://localhost:${valhalla.port}/`;
    try {
      return await f();
    } finally {
      delete process.env.ROUTER_URL;
    }
  };

  test("a taxi follows the road: longer ride, same fare, path stored", async () => {
    const id = await newPlayer();
    const to = near(0.03, 0.04);
    const straight = await db.transaction((tx) => travelQuote(tx, id, { mode: "taxi", to }));
    expect(straight.route).toBeNull();
    const t = await withRouter(() => ride(id, { to }));
    expect(t.cost).toBe(straight.cost);
    const path = decodePath(t.route!);
    expect(path.length).toBe(3);
    const secs = (t.arrivesAt.getTime() - t.departsAt.getTime()) / 1000;
    expect(secs).toBeGreaterThan(straight.seconds * 1.2);
    expect(secs).toBeCloseTo(((pathLength(path) / 1000) / 60) * 3600, -1);
    expect((await me(db, id))!.travel!.route).toBe(t.route);
    const [row] = await db.execute<{ n: number }>(
      sql`select extensions.st_npoints(path::extensions.geometry) as n from entity where owner_id = ${id} and kind = 'player'`,
    );
    expect(Number(row.n)).toBe(3);
  });

  test("no road (or no router) falls back to a straight line", async () => {
    const id = await newPlayer();
    await go(id, { lat: 0, lng: 10 });
    const t = await withRouter(() => ride(id, { to: { lat: 0.01, lng: 10 } }));
    expect(t.route).toBeNull();
    const [row] = await db.execute<{ n: number }>(
      sql`select extensions.st_npoints(path::extensions.geometry) as n from entity where owner_id = ${id} and kind = 'player'`,
    );
    expect(Number(row.n)).toBe(2);
  });

  test("trucks follow the road and are found by their road in view", async () => {
    const id = await newPlayer();
    await setMoney(id, 1_000_000);
    const a = near(-1, 0.5);
    const b = near(-1.004, 0.506);
    const s = await go(id, b).then(() => inTx((tx, fx) => buildStorage(tx, fx, id, b)));
    const res = resourcesOfLevel(1)[0].name;
    const f = await ownCave(id, a, res);
    const sent = await withRouter(() => inTx((tx, fx) => sendTruck(tx, fx, id, { fromId: f.id, toId: s.id, type: 1, resource: res, count: 5 })));
    const path: Path = decodePath(sent.truck.route!);
    expect(path.length).toBe(3);
    // The corner of the L is outside the box around the two ends, and the truck is still seen there.
    const corner = path[1];
    const view = await trucksInView(db, { minLat: corner[1] - 0.0001, maxLat: corner[1] + 0.0001, minLng: corner[0] - 0.0001, maxLng: corner[0] + 0.0001 });
    expect(view.map((t) => t.id)).toContain(sent.truck.id);
    expect(view.find((t) => t.id === sent.truck.id)!.route).toBe(sent.truck.route);
  });
});


describe("gas stations", () => {
  // A stand-in Valhalla /locate: the nearest road is right at the point, except
  // south of NO_ROAD_LAT where it is ~500 m away.
  const NO_ROAD_LAT = HOME.lat - 3.2;
  const valhalla = Bun.serve({
    port: 0,
    async fetch(req) {
      const b = (await req.json()) as { locations: { lat: number; lon: number }[] };
      const [p] = b.locations;
      const lat = p.lat < NO_ROAD_LAT ? p.lat + 0.0045 : p.lat;
      return Response.json([{ input_lat: p.lat, input_lon: p.lon, edges: [{ correlated_lat: lat, correlated_lon: p.lon }] }]);
    },
  });
  const withRouter = async <T>(f: () => Promise<T>) => {
    process.env.ROUTER_URL = `http://localhost:${valhalla.port}/`;
    try {
      return await f();
    } finally {
      delete process.env.ROUTER_URL;
    }
  };
  const station = async (id: string, at: { lat: number; lng: number }) => {
    await go(id, at);
    return withRouter(() => inTx((tx, fx) => buildGasStation(tx, fx, id, at)));
  };

  test("only by a road", async () => {
    const id = await newPlayer();
    await setMoney(id, 1_000_000);
    const off = near(-3.25, 2.2);
    await go(id, off);
    expect(await code(withRouter(() => inTx((tx, fx) => buildGasStation(tx, fx, id, off))))).toBe("notNearRoad");
    const s = await station(id, near(-3.15, 2.2));
    expect(s.kind).toBe("gas_station");
    const [p] = await db.select().from(player).where(eq(player.id, id));
    expect(p.money).toBe(1_000_000n - 2_500n);
  });

  test("each station on the way makes a truck 5% faster, whoever built it", async () => {
    const id = await newPlayer();
    const other = await newPlayer();
    await setMoney(id, 1_000_000);
    await setMoney(other, 1_000_000);
    // A straight 2.5 km road east (no router for trucks, so the line between the two).
    const a = near(-3.1, 2.2);
    const b = near(-3.1, 2.23);
    const s = await go(id, b).then(() => inTx((tx, fx) => buildStorage(tx, fx, id, b)));
    const res = resourcesOfLevel(1)[0].name;
    const f = await ownCave(id, a, res, 100);
    const o = { fromId: f.id, toId: s.id, type: 1, resource: res, count: 5 };
    const before = await db.transaction((tx) => quote(tx, id, o));
    expect(before.stations).toBe(0);

    // Two on the road (one of them someone else's), one 1 km off it.
    await station(id, near(-3.1, 2.21));
    const theirs = await station(other, near(-3.1, 2.22));
    await station(other, near(-3.11, 2.215));
    const after = await db.transaction((tx) => quote(tx, id, o));
    expect(after.stations).toBe(2);
    expect(after.duration).toBeCloseTo(before.duration / 1.1, 3);
    expect(after.cost).toBe(before.cost);

    const sent = await inTx((tx, fx) => sendTruck(tx, fx, id, o));
    expect(sent.stations).toBe(2);
    const secs = (sent.truck.arrivesAt.getTime() - sent.truck.startedAt.getTime()) / 1000;
    expect(secs).toBeCloseTo(after.duration, 0);
    // The station sees the truck going past.
    expect((await getGasStation(db, theirs.id)).passing).toBeGreaterThanOrEqual(1);
  });
});

describe("play area", () => {
  // A small circle around Moscow; the rest of the tests run with the whole world open.
  const MSK = { name: "Moscow", lat: 55.752, lng: 37.6178, radiusM: 45_000 };

  test("outside the area you can't sign up, build or travel; inside you can", async () => {
    const id = await newPlayer(); // in Bishkek, before the area is set
    await setMoney(id, 1_000_000);
    setPlayAreasForTest([MSK]);
    try {
      const other = await makeUser();
      expect(await code(inTx((tx) => createAccount(tx, other, "outsider", config.avatars[0], HOME)))).toBe("outsidePlayArea");
      expect(await code(inTx((tx, fx) => buildBusiness(tx, fx, id, HOME)))).toBe("outsidePlayArea");
      expect(await code(inTx((tx, fx) => travel(tx, fx, id, { mode: "taxi", to: near(0.01) })))).toBe("outsidePlayArea");
      expect(await code(go(id, near(0.001)))).toBe("outsidePlayArea");

      const inside = await makeUser();
      await inTx((tx) => createAccount(tx, inside, "insider", config.avatars[0], { lat: 55.75, lng: 37.62 }));
      await setMoney(inside, 1_000_000);
      const b = await inTx((tx, fx) => buildBusiness(tx, fx, inside, { lat: 55.7501, lng: 37.6201 }));
      expect(b.id).toBeGreaterThan(0);
    } finally {
      setPlayAreasForTest([]);
    }
  });
});

describe("public world", () => {
  test("the public world shows buildings, trucks and the feed without owner ids", async () => {
    const id = await newPlayer();
    await setMoney(id, 1_000_000);
    // A spot no other test builds on.
    const a = near(-2.37, 1.41);
    const b = near(-2.366, 1.416);
    const s = await go(id, b).then(() => inTx((tx, fx) => buildStorage(tx, fx, id, b)));
    await setLevel(id, 10);
    const f = await go(id, a).then(() => inTx((tx, fx) => buildUpgrader(tx, fx, id, a)));
    const res = resourcesOfLevel(2)[0];
    await addToBuilding(db, f.id, res.name, 10);
    const sent = await inTx((tx, fx) => sendTruck(tx, fx, id, { fromId: f.id, toId: s.id, type: 1, resource: res.name, count: 5 }));
    const world = await buildSnapshot();
    expect(world.buildings.map((x) => x.id)).toEqual(expect.arrayContaining([s.id, f.id]));
    expect(world.trucks.map((t) => t.id)).toContain(sent.truck.id);
    expect(world.stats.players).toBeGreaterThan(0);
    const nick = (await db.select().from(player).where(eq(player.id, id)))[0].nickname;
    expect(world.feed.some((i) => i.type === "built" && i.nickname === nick)).toBe(true);
    expect(world.feed.some((i) => i.type === "truck" && i.nickname === nick)).toBe(true);
    // Nothing in it points at an account.
    expect(JSON.stringify(world)).not.toContain(id);
  });
});

describe("players and talking on the map", () => {
  test("say: quick lines from the start, own words from level 3, filtered, rate limited", async () => {
    resetChat();
    const a = await newPlayer();
    const line = await say(a, { quick: "hi" });
    expect(line.text).toBe("👋 Hi");
    expect(line.lat).toBeCloseTo(HOME.lat, 6);
    expect(await code(say(a, { quick: "hi" }))).toBe("chatTooFast");
    resetChat();
    expect(await code(say(a, { text: "hello" }))).toBe("chatLevel");
    await db.update(player).set({ level: 2 }).where(eq(player.id, a));
    expect((await say(a, { text: "  ну ты сука  " })).text).toBe("ну ты ****");
    resetChat();
    expect(await code(say(a, { quick: "nope" }))).toBe("invalid_quick");
    expect(await code(say(a, { text: "   " }))).toBe("invalid_text");
  });

  test("player card, block and report", async () => {
    resetChat();
    const [a, b] = [await newPlayer(), await newPlayer()];
    await say(b, { quick: "lol" });
    const card = await playerCard(db, a, b);
    expect(card.nickname).toMatch(/^player/);
    expect(card.online).toBe(false);
    expect(card.trip).toBeNull();
    expect(card.blocked).toBe(false);
    expect(card.dealsTogether).toBe(0);
    expect(await code(playerCard(db, a, "00000000-0000-0000-0000-000000000000"))).toBe("playerNotFound");

    await inTx((tx) => setBlock(tx, a, b, true));
    await inTx((tx) => setBlock(tx, a, b, true)); // twice is fine
    expect(await blockedIds(db, a)).toEqual([b]);
    expect((await playerCard(db, a, b)).blocked).toBe(true);
    expect(await code(inTx((tx) => setBlock(tx, a, a, true)))).toBe("ownPlayer");
    await inTx((tx) => setBlock(tx, a, b, false));
    expect(await blockedIds(db, a)).toEqual([]);

    await inTx((tx) => report(tx, a, b, "spam"));
    await inTx((tx) => report(tx, a, b, "abuse")); // replaces the first
    const rows = await db.select().from(playerReport).where(eq(playerReport.targetId, b));
    expect(rows.length).toBe(1);
    expect(rows[0].reason).toBe("abuse");
    expect(rows[0].said.map((l) => l.text)).toEqual(["😂"]);
  });
});

describe("letters", () => {
  test("a letter flies from you to them, shows in both letterboxes, and reads", async () => {
    resetLetters();
    const [a, b] = [await newPlayer(), await newPlayer()];
    expect(await code(sendLetter(a, b, "hi"))).toBe("chatLevel");
    await db.update(player).set({ level: 2 }).where(inArray(player.id, [a, b]));
    await go(b, near(0.05)); // ~5.5 km away
    const l = await sendLetter(a, b, "  Steel for $92?  ");
    expect(l.text).toBe("Steel for $92?");
    expect(l.from.id).toBe(a);
    expect(l.toAt.lat).toBeCloseTo(HOME.lat + 0.05, 6);
    expect(l.arrivesAt - l.sentAt).toBeGreaterThan(2500);
    expect(l.arrivesAt - l.sentAt).toBeLessThanOrEqual(12_000);
    expect(await code(sendLetter(a, b, "again"))).toBe("chatTooFast");
    expect(await code(sendLetter(a, a, "me"))).toBe("ownPlayer");

    // Still in the air: not unread yet. Landed: unread until opened.
    expect((await letterbox(db, b)).unread).toBe(0);
    await db.execute(sql`update letter set arrives_at = now() - interval '1 second'`);
    const box = await letterbox(db, b);
    expect(box.unread).toBe(1);
    expect(box.threads[0].player.id).toBe(a);
    expect(box.threads[0].last.text).toBe("Steel for $92?");
    expect((await letterbox(db, a)).threads[0].last.mine).toBe(true);
    const t = await letters(db, b, a);
    expect(t.letters.map((x) => x.text)).toEqual(["Steel for $92?"]);
    expect((await letterbox(db, b)).unread).toBe(0);

    // Blocking stops letters both ways.
    await inTx((tx) => setBlock(tx, b, a, true));
    resetLetters();
    expect(await code(sendLetter(a, b, "hello?"))).toBe("theyBlocked");
    expect(await code(sendLetter(b, a, "hello?"))).toBe("youBlocked");
  });
  test("a deal in a letter: accept pays the agreed price and ships the goods, then it is closed", async () => {
    resetLetters();
    await seedTestMarkets();
    const [a, b, c] = [await newPlayer(), await newPlayer(), await newPlayer()];
    await db.update(player).set({ level: 2 }).where(inArray(player.id, [a, b, c]));
    const bazaar = (await db.select({ id: building.id }).from(building).where(eq(building.name, "Bishkek Bazaar")))[0];
    const res = resourcesOfLevel(1)[0];
    await inTx((tx) => addToTrade(tx, a, bazaar.id, res.name, 10, 0));
    const [t] = await db.select().from(trade).where(eq(trade.ownerId, a));
    expect(await code(sendLetter(b, a, "", { tradeId: t.id, count: 1, price: 5 }))).toBe("tradeNotFound");
    resetLetters();
    expect(await code(sendLetter(a, b, "", { tradeId: t.id, count: 11, price: 5 }))).toBe("notEnoughResources");
    resetLetters();
    const l = await sendLetter(a, b, "For you", { tradeId: t.id, count: 4, price: 15 });
    expect(l.offer).toMatchObject({ name: res.name, count: 4, price: 15, market: "Bishkek Bazaar", status: "open" });
    // Only the receiver answers; only the sender withdraws.
    expect(await code(inTx((tx, fx) => answerOffer(tx, fx, c, l.id, "accept")))).toBe("offerNotFound");
    expect(await code(inTx((tx, fx) => answerOffer(tx, fx, a, l.id, "accept")))).toBe("offerNotFound");
    expect(await code(inTx((tx, fx) => answerOffer(tx, fx, b, l.id, "withdraw")))).toBe("offerNotFound");
    await setMoney(b, 1000);
    const before = await money(a);
    const done = await inTx((tx, fx) => answerOffer(tx, fx, b, l.id, "accept"));
    expect(done.offer).toMatchObject({ status: "accepted" });
    expect(done.offer!.orderId).toBeGreaterThan(0);
    expect(await money(a)).toBe(before + 60n);
    expect(await money(b)).toBe(940n);
    expect((await db.select().from(trade).where(eq(trade.id, t.id)))[0].count).toBe(6n);
    expect(await code(inTx((tx, fx) => answerOffer(tx, fx, b, l.id, "accept")))).toBe("offerClosed");
    expect((await letters(db, b, a)).letters[0].offer!.status).toBe("accepted");

    // A second offer the sender takes back.
    resetLetters();
    const l2 = await sendLetter(a, b, null, { tradeId: t.id, count: 6, price: 20 });
    expect(l2.text).toBe("");
    expect((await inTx((tx, fx) => answerOffer(tx, fx, a, l2.id, "withdraw"))).offer!.status).toBe("withdrawn");
  });
});

describe("city orders and seasons", () => {
  test("the city posts orders, the first truck in wins, the season pays the top", async () => {
    await seedTestMarkets();
    const north = (await db.select({ id: building.id }).from(building).where(eq(building.name, "North Market")))[0].id;
    setPlayAreasForTest([{ name: "North", lat: HOME.lat + 1.03, lng: HOME.lng, radiusM: 5000 }]);
    const [id] = await inTx((tx, fx) => postRound(tx, fx));
    expect(await inTx((tx, fx) => postRound(tx, fx))).toEqual([]); // that market already has an open order
    setPlayAreasForTest([]);
    const [c] = await db.select().from(contract).where(eq(contract.id, id));
    expect(c.marketId).toBe(north);
    expect(c.count).toBeGreaterThanOrEqual(CONTRACT.minCount);

    // Two rivals with the goods in storages near the market.
    const racer = async (dLat: number) => {
      const p = await newPlayer();
      await setMoney(p, 1_000_000);
      const s = await go(p, near(dLat)).then(() => inTx((tx, fx) => buildStorage(tx, fx, p, near(dLat))));
      await inTx((tx) => addToBuilding(tx, s.id, c.resource, c.count + 10));
      await inTx((tx) => addToBuilding(tx, s.id, "wheel" === c.resource ? "drum" : "wheel", 500));
      return { p, s };
    };
    const a = await racer(1.012);
    const b = await racer(1.018);
    const race = (r: { p: string; s: { id: number } }, o: Partial<Order> = {}) =>
      inTx((tx, fx) => sendTruck(tx, fx, r.p, { fromId: r.s.id, toId: north, type: 1, resource: c.resource, count: c.count, contractId: id, ...o }));
    expect(await code(race(a, { count: c.count - 1 }))).toBe("contractTooFew");
    expect(await code(race(a, { resource: "wheel" === c.resource ? "drum" : "wheel" }))).toBe("contractWrongGoods");
    const ta = await race(a);
    const tb = await race(b, { count: c.count + 10 });
    expect((await contracts(db, a.p)).open.find((x) => x.id === id)).toMatchObject({ racers: 2 });

    // B's truck gets there first.
    const beforeB = await money(b.p);
    await db.update(job).set({ runAt: new Date(0) }).where(eq(job.key, `truck:${tb.truck.id}`));
    await db.update(entity).set({ arrivesAt: new Date(Date.now() - 1000) }).where(eq(entity.id, tb.truck.id));
    await drain();
    await db.update(job).set({ runAt: new Date(0) }).where(eq(job.key, `truck:${ta.truck.id}`));
    await drain();
    expect(await money(b.p)).toBe(beforeB + c.reward);
    const [won] = await db.select().from(contract).where(eq(contract.id, id));
    expect(won.winnerId).toBe(b.p);
    // The winner's extra goods and the loser's whole load stay in the market.
    const stock = async (p: string) => (await db.select().from(trade).where(and(eq(trade.ownerId, p), eq(trade.marketId, north))))[0]?.count;
    expect(await stock(b.p)).toBe(10n);
    expect(await stock(a.p)).toBe(BigInt(c.count));
    expect(await code(race(a))).toBe("contractClosed");
    expect((await contracts(db, b.p)).won[0]).toMatchObject({ id, mine: true, nickname: expect.any(String) });

    const board = await leaderboard(db, b.p, "orders");
    expect(board.rows[0]).toMatchObject({ id: b.p, score: c.points, wins: 1, place: 1 });
    expect(board.me).toMatchObject({ place: 1, score: c.points });
    expect((await leaderboard(db, a.p, "orders")).me).toBeNull();
    expect((await leaderboard(db, b.p, "growth")).me!.score).toBeGreaterThanOrEqual(c.exp);

    // The week ends: the top of each board gets gems, once.
    const gems = (await me(db, b.p))!.gems;
    const paid = await inTx((tx) => closeSeason(tx, board.season));
    expect(paid.find((x) => x.board === "orders")).toMatchObject({ place: 1, playerId: b.p, gems: prizeFor(1) });
    expect((await me(db, b.p))!.gems).toBeGreaterThanOrEqual(gems + BigInt(prizeFor(1)));
    expect(await inTx((tx) => closeSeason(tx, board.season))).toEqual([]);
  });

  test("a plain delivery that fits an open order races for it too", async () => {
    await seedTestMarkets();
    const bazaar = (await db.select({ id: building.id }).from(building).where(eq(building.name, "Bishkek Bazaar")))[0].id;
    const [c] = await db
      .insert(contract)
      .values({ marketId: bazaar, resource: "drum", count: 100, reward: 5000n, points: 20, exp: 100, endsAt: new Date(Date.now() + 3600_000) })
      .returning();
    const p = await newPlayer();
    await setMoney(p, 1_000_000);
    const s = await go(p, near(0.008)).then(() => inTx((tx, fx) => buildStorage(tx, fx, p, near(0.008))));
    await inTx((tx) => addToBuilding(tx, s.id, "drum", 100));
    // Sent from the market screen, not from the order: no contractId.
    const sent = await inTx((tx, fx) => sendTruck(tx, fx, p, { fromId: s.id, toId: bazaar, type: 1, resource: "drum", count: 100 }));
    expect(sent.truck.contractId).toBe(c.id);
    const before = await money(p);
    await db.update(job).set({ runAt: new Date(0) }).where(eq(job.key, `truck:${sent.truck.id}`));
    await drain();
    expect((await db.select().from(contract).where(eq(contract.id, c.id)))[0].winnerId).toBe(p);
    expect(await money(p)).toBe(before + 5000n);
  });

  test("seasons turn over on Monday at midnight in Moscow", () => {
    // Monday 2026-12-07 00:00 MSK is Sunday 21:00 UTC.
    const start = Date.UTC(2026, 11, 6, 21);
    expect(seasonStart(start)).toBe(start);
    expect(seasonStart(start - 1)).toBe(start - 7 * 24 * 3600_000);
    expect(seasonId(Date.UTC(2026, 11, 10, 12))).toBe("2026-12-07");
    expect(previousSeasonId(Date.UTC(2026, 11, 10, 12))).toBe("2026-11-30");
    expect(seasonEnd(start)).toBe(start + 7 * 24 * 3600_000);
  });
});
