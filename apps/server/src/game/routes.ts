import { BIDS, MAX_VIEW_M, TRUCK_TYPES, config, taxiClass } from "@package/game";
import { requireUser, type AuthUser } from "../auth";
import { db, type Tx } from "../db";
import { getBuilding } from "./entities";
import { body, bool, coords, errorResponse, fail, int, json, num, str } from "../http";
import { createAccount, me, startIn, setLocation, setNotifications, setTutorial } from "./account";
import { activateBooster, buyBooster } from "./boosters";
import {
  buildBusiness,
  buildUpgrader,
  buildingsInView,
  buildSatellite,
  buildStorage,
  buildGasStation,
  getGasStation,
  checkBounds,
  ownBuildings,
  removeBuilding,
} from "./buildings";
import { collectBusiness, collectSatellite, getBusiness, upgradeBusiness } from "./business";
import { getUpgrader, setRecipe, upgradeUpgrader } from "./upgrader";
import { claimCave, getCave } from "./caves";
import { buildingStock } from "./inventory";
import {
  buyTrade,
  cancelBid,
  catalog,
  getMarket,
  homeMarket,
  itemOffers,
  myBids,
  myOrders,
  myShop,
  placeBid,
  sellToBid,
  listShops,
  rateOrder,
  setFollow,
  setTradePrice,
  shopProfile,
  soloBuy,
  soloCatalogWithRates,
  soloSell,
} from "./markets";
import { assertNotBanned } from "./player";
import { createPost, feed, myPosts, promotePost, promoQuote } from "./social";
import { refresh } from "./sync";
import { createSchedule, deliveryTargets, mySchedules, quote, removeSchedule, sendTruck, trucksInView, type Order } from "./trucks";
import { boardTaxi, cancelTaxi, stopWalk, travel, travelQuote, type Trip } from "./travel";
import { inTx, type Effects } from "./tx";
import { live } from "./live";
import { ruinsInView } from "./ruins";
import { farView } from "./far";
import { allPlayers, announce, playersInView } from "./presence";
import { capture } from "../analytics";
import { blockedIds, isReason, playerCard, report, say, setBlock } from "./chat";
import { contracts } from "./contracts";
import { leaderboard } from "./season";
import { answerOffer, letterbox, letters, sendLetter } from "./letters";
import { commentIdea, createIdea, getIdea, isIdeaTab, listIdeas, sendSupport, supportThread, supportUnread, voteIdea } from "./feedback";
import {
  army,
  buildWall,
  buildWorkbench,
  craftUnits,
  crewsInView,
  moveOrder,
  postsInView,
  defenseOf,
  getRaid,
  getWall,
  getWorkbench,
  parseStack,
  recallCrew,
  repairWall,
  sendCrew,
  upgradeWall,
  upgradeWorkbench,
} from "./pvp";
import { isUnitType } from "@package/game";

type Ctx = {
  req: Request;
  user: AuthUser;
  params: Record<string, string>;
  query: URLSearchParams;
  id: () => number;
  body: () => Promise<Record<string, unknown>>;
};
type MutCtx = Ctx & { tx: Tx; fx: Effects };

function trip(b: Record<string, unknown>): Trip {
  if (b.mode === "walk" || b.mode === "taxi")
    return {
      mode: b.mode,
      to: coords((b.to ?? {}) as Record<string, unknown>),
      class: b.mode === "taxi" && typeof b.class === "string" ? taxiClass(b.class).id : undefined,
    };
  if (b.mode === "plane") return { mode: "plane", airport: str(b.airport, "airport", 8).toUpperCase() };
  return fail("invalid_mode", 400);
}

function context(req: Request & { params?: Record<string, string> }, user: AuthUser): Ctx {
  const params = req.params ?? {};
  let parsed: Promise<Record<string, unknown>> | null = null;
  return {
    req,
    user,
    params,
    query: new URL(req.url).searchParams,
    id: () => int(params.id, "id", 1),
    body: () => (parsed ??= body(req)),
  };
}

/** Read-only endpoint. */
const read =
  (fn: (c: Ctx) => unknown) =>
  async (req: Request): Promise<Response> => {
    try {
      const user = await requireUser(req);
      if (!user) return json({ error: "unauthorized" }, 401);
      return json(await fn(context(req, user)));
    } catch (e) {
      return errorResponse(e);
    }
  };

/**
 * Game action: one transaction (players lock their own row first, so actions
 * can't race), side effects after commit, then a fresh snapshot to the player's sockets.
 */
type Track = {
  /** PostHog event sent after the action commits (see analytics.ts). */
  event: string;
  /** Event properties, from the request body and the result. Only pick what's worth charting. */
  props?: (b: Record<string, unknown>, result: any) => Record<string, unknown>;
};

const act =
  (fn: (c: MutCtx) => unknown, opts: { needsAccount?: boolean; track?: Track } = {}) =>
  async (req: Request): Promise<Response> => {
    try {
      const user = await requireUser(req);
      if (!user) return json({ error: "unauthorized" }, 401);
      const ctx = context(req, user);
      const b = req.headers.get("content-type")?.includes("json") ? await ctx.body() : {};
      const result = await inTx(async (tx, fx) => {
        if (opts.needsAccount !== false) await assertNotBanned(tx, user.id);
        return fn({ ...ctx, tx, fx });
      });
      refresh(user.id);
      if (opts.track) {
        let props: Record<string, unknown> = {};
        try {
          props = opts.track.props?.(b, result) ?? {};
        } catch {}
        capture(user.id, opts.track.event, props);
      }
      return json(result ?? { ok: true });
    } catch (e) {
      return errorResponse(e);
    }
  };

const bounds = (q: URLSearchParams) => {
  const b = {
    minLat: num(q.get("minLat"), "minLat", -90, 90),
    minLng: num(q.get("minLng"), "minLng", -180, 180),
    maxLat: num(q.get("maxLat"), "maxLat", -90, 90),
    maxLng: num(q.get("maxLng"), "maxLng", -180, 180),
  };
  checkBounds(b, MAX_VIEW_M);
  return b;
};

const order = (b: Record<string, unknown>): Order => ({
  fromId: int(b.fromId, "fromId", 1),
  toId: int(b.toId, "toId", 1),
  type: int(b.type, "type", 0, TRUCK_TYPES.length - 1),
  count: int(b.count, "count", 1),
  resource: b.resource == null ? undefined : str(b.resource, "resource", 64),
  contractId: b.contractId == null ? undefined : int(b.contractId, "contractId", 1),
});

const t = (event: string, props?: Track["props"]): { track: Track } => ({ track: { event, props } });

const count = (v: unknown) => int(v, "count", 1, 1_000_000_000);
const uuid = (v: unknown, name = "shop") => {
  const s = str(v, name, 36);
  return /^[0-9a-f-]{36}$/i.test(s) ? s : fail(`invalid_${name}`, 400);
};

export const gameRoutes = {
  // ---- Account
  "/api/me": { GET: read(({ user }) => me(db, user.id)) },
  "/api/account": {
    POST: act(
      async ({ tx, fx, user, body }) => {
        const b = await body();
        // New clients send the starting city and the server picks a random spot in it;
        // older cached clients still send the map centre.
        const at = b.cityId !== undefined ? startIn(int(b.cityId, "cityId", 0)) : coords(b);
        const p = await createAccount(tx, user.id, str(b.nickname, "nickname", 15), str(b.avatar, "avatar", 16), at);
        fx.push(() => live.joined(p.nickname, at));
        fx.push(() => announce(user.id));
        return p;
      },
      { needsAccount: false, ...t("account_created", (b, p) => ({ city_id: b.cityId, avatar: b.avatar, $set: { nickname: p?.nickname, avatar: p?.avatar } })) },
    ),
  },
  /** { telegram: boolean }: game notifications as Telegram bot messages. */
  "/api/me/notifications": {
    POST: act(async ({ tx, user, body }) => setNotifications(tx, user.id, bool((await body()).telegram, "telegram"))),
  },
  "/api/me/location": {
    POST: act(async ({ tx, fx, user, body }) => {
      await setLocation(tx, user.id, coords(await body()));
      fx.push(() => announce(user.id));
    }),
  },
  "/api/me/tutorial": {
    POST: act(async ({ tx, user, body }) => setTutorial(tx, user.id, str((await body()).tutorial, "tutorial", 64)), t("tutorial_step", (b) => ({ step: b.tutorial }))),
  },

  // ---- Players and talking on the map
  "/api/players/:pid": { GET: read(({ user, params }) => playerCard(db, user.id, uuid(params.pid, "player"))) },
  "/api/players/:pid/block": {
    POST: act(async ({ tx, user, params, body }) => setBlock(tx, user.id, uuid(params.pid, "player"), bool((await body()).on, "on")), t("player_blocked", (b) => ({ on: b.on }))),
  },
  "/api/players/:pid/report": {
    POST: act(
      async ({ tx, user, params, body }) => {
        const reason = (await body()).reason;
        if (!isReason(reason)) fail("invalid_reason", 400);
        return report(tx, user.id, uuid(params.pid, "player"), reason as never);
      },
      t("player_reported", (b) => ({ reason: b.reason })),
    ),
  },
  // ---- Ideas board and support chat (feedback.ts; the team answers in Telegram)
  /** ?tab=top|new|planned|done|mine, or ?q=words for similar ideas while writing one. */
  "/api/ideas": {
    GET: read(({ user, query }) => {
      const tab = query.get("tab") ?? "top";
      const q = query.get("q")?.slice(0, 80);
      return listIdeas(db, user.id, isIdeaTab(tab) ? tab : "top", q || undefined, q ? 5 : 50);
    }),
    POST: act(async ({ tx, fx, user, body }) => {
      const b = await body();
      return createIdea(tx, fx, user.id, b.title, b.body);
    }, t("idea_posted")),
  },
  "/api/ideas/:id": { GET: read(({ user, id }) => getIdea(db, user.id, id())) },
  /** { on: boolean } */
  "/api/ideas/:id/vote": {
    POST: act(async ({ tx, user, id, body }) => voteIdea(tx, user.id, id(), bool((await body()).on, "on")), t("idea_voted", (b) => ({ on: b.on }))),
  },
  "/api/ideas/:id/comments": {
    POST: act(async ({ tx, user, id, body }) => commentIdea(tx, user.id, id(), (await body()).text), t("idea_commented")),
  },
  "/api/support": {
    GET: read(({ user }) => supportThread(user.id)),
    // Not an `act`: banned players can still write to support.
    POST: async (req: Request): Promise<Response> => {
      try {
        const user = await requireUser(req);
        if (!user) return json({ error: "unauthorized" }, 401);
        const b = await body(req);
        const out = await sendSupport(user.id, b.text, b.context);
        capture(user.id, "support_sent", {});
        return json(out);
      } catch (e) {
        return errorResponse(e);
      }
    },
  },
  "/api/support/unread": { GET: read(async ({ user }) => ({ unread: await supportUnread(db, user.id) })) },

  // Letters: private messages that fly across the map.
  "/api/letters": { GET: read(({ user }) => letterbox(db, user.id)) },
  "/api/letters/:pid": {
    GET: read(({ user, params }) => letters(db, user.id, uuid(params.pid, "player"))),
    POST: async (req: Request & { params?: Record<string, string> }): Promise<Response> => {
      try {
        const user = await requireUser(req);
        if (!user) return json({ error: "unauthorized" }, 401);
        const b = await body(req);
        const o = b.offer as Record<string, unknown> | undefined;
        const offer = o ? { tradeId: int(o.tradeId, "tradeId", 1), count: int(o.count, "count", 1, 1_000_000_000), price: int(o.price, "price", 1, 1_000_000_000) } : undefined;
        const out = await sendLetter(user.id, uuid(req.params?.pid, "player"), b.text, offer);
        if (offer) capture(user.id, "offer_sent", { item: out.offer?.name, count: offer.count, price: offer.price });
        else capture(user.id, "letter_sent", {});
        return json(out);
      } catch (e) {
        return errorResponse(e);
      }
    },
  },
  /** { answer: "accept" | "decline" | "withdraw" } on a deal offered in a letter. */
  "/api/letters/offer/:id": {
    POST: act(async ({ tx, fx, user, id, body }) => {
      const a = (await body()).answer;
      if (a !== "accept" && a !== "decline" && a !== "withdraw") fail("invalid_answer", 400);
      return answerOffer(tx, fx, user.id, id(), a as "accept");
    }, t("offer_answered", (b) => ({ answer: b.answer }))),
  },
  "/api/blocks": { GET: read(async ({ user }) => ({ ids: await blockedIds(db, user.id) })) },
  /** { quick: "hi" } or { text }: a bubble over your character. */
  "/api/say": {
    POST: async (req: Request): Promise<Response> => {
      try {
        const user = await requireUser(req);
        if (!user) return json({ error: "unauthorized" }, 401);
        const b = await body(req);
        const line = await say(user.id, b);
        capture(user.id, "said", { quick: line.quick });
        return json(line);
      } catch (e) {
        return errorResponse(e);
      }
    },
  },

  // ---- Map
  "/api/map": {
    GET: read(async ({ user, query }) => {
      const b = bounds(query);
      const [buildings, trucks, players, ruins, crews, posts] = await Promise.all([
        buildingsInView(db, b),
        trucksInView(db, b),
        playersInView(db, user.id, b),
        ruinsInView(db, b),
        crewsInView(db, user.id, b),
        postsInView(db, b),
      ]);
      return { buildings, trucks, players, ruins, crews, posts };
    }),
  },

  // Zoomed out: the players and trucks on the move in a view of any size (all of them,
  // so they stay on the map at every zoom).
  "/api/map/movers": {
    GET: read(async ({ user, query }) => {
      const clamp = (name: string, lim: number) => Math.max(-lim, Math.min(lim, num(query.get(name), name)));
      const b = { minLat: clamp("minLat", 90), minLng: clamp("minLng", 180), maxLat: clamp("maxLat", 90), maxLng: clamp("maxLng", 180) };
      if (b.minLat > b.maxLat || b.minLng > b.maxLng) fail("invalid_bounds", 400);
      const [trucks, players] = await Promise.all([trucksInView(db, b), allPlayers(db, user.id)]);
      return { trucks, players };
    }),
  },

  // Zoomed out: every building in the view as merged dots, for a view of any size.
  "/api/map/far": {
    GET: read(({ user, query }) => {
      // Zoomed far out the view can wrap past the date line; clamp instead of refusing it.
      const clamp = (name: string, lim: number) => Math.max(-lim, Math.min(lim, num(query.get(name), name)));
      const v = {
        minLat: clamp("minLat", 90),
        minLng: clamp("minLng", 180),
        maxLat: clamp("maxLat", 90),
        maxLng: clamp("maxLng", 180),
        zoom: num(query.get("zoom"), "zoom", 0, 24),
      };
      if (v.minLat > v.maxLat || v.minLng > v.maxLng) fail("invalid_bounds", 400);
      return farView(v, user.id);
    }),
  },

  // ---- Buildings
  "/api/buildings": { GET: read(({ user }) => ownBuildings(db, user.id)) },
  "/api/buildings/business": { POST: act(async ({ tx, fx, user, body }) => buildBusiness(tx, fx, user.id, coords(await body())), t("building_built", () => ({ kind: "business" }))) },
  "/api/buildings/storage": { POST: act(async ({ tx, fx, user, body }) => buildStorage(tx, fx, user.id, coords(await body())), t("building_built", () => ({ kind: "storage" }))) },
  "/api/buildings/upgrader": { POST: act(async ({ tx, fx, user, body }) => buildUpgrader(tx, fx, user.id, coords(await body())), t("building_built", () => ({ kind: "upgrader" }))) },
  "/api/buildings/satellite": {
    POST: act(async ({ tx, fx, user, body }) => {
      const b = await body();
      return buildSatellite(tx, fx, user.id, coords(b), int(b.level, "level", 1, 3));
    }, t("building_built", (b) => ({ kind: "satellite", level: b.level }))),
  },
  "/api/buildings/gas-station": { POST: act(async ({ tx, fx, user, body }) => buildGasStation(tx, fx, user.id, coords(await body())), t("building_built", () => ({ kind: "gas_station" }))) },
  "/api/buildings/:id": { DELETE: act(({ tx, fx, user, id }) => removeBuilding(tx, fx, user.id, id()), t("building_removed")) },

  "/api/gas-station/:id": { GET: read(({ id }) => getGasStation(db, id())) },

  // ---- Businesses and satellites
  "/api/business/:id": { GET: read(({ id }) => getBusiness(db, id())) },
  "/api/business/:id/collect": { POST: act(({ tx, fx, user, id }) => collectBusiness(tx, fx, user.id, id()), t("business_collected")) },
  "/api/business/:id/upgrade": { POST: act(({ tx, fx, user, id }) => upgradeBusiness(tx, fx, user.id, id()), t("business_upgraded")) },
  "/api/satellite/:id/collect": { POST: act(({ tx, fx, user, id }) => collectSatellite(tx, fx, user.id, id()), t("satellite_collected")) },

  // ---- Caves, upgraders and storages
  // Reading a cave or an upgrader counts its work up to now, so it runs as a transaction too (no refresh needed).
  "/api/cave/:id": { GET: read(({ id }) => db.transaction((tx) => getCave(tx, id()))) },
  "/api/cave/:id/claim": { POST: act(({ tx, fx, user, id }) => claimCave(tx, fx, user.id, id()), t("cave_claimed")) },
  "/api/upgrader/:id": { GET: read(({ id }) => db.transaction((tx) => getUpgrader(tx, id()))) },
  "/api/upgrader/:id/recipe": {
    POST: act(async ({ tx, fx, user, id, body }) =>
      setRecipe(tx, fx, user.id, id(), str((await body()).resource, "resource", 64)),
    t("upgrader_recipe_set", (b) => ({ resource: b.resource }))),
  },
  "/api/upgrader/:id/upgrade": { POST: act(({ tx, fx, user, id }) => upgradeUpgrader(tx, fx, user.id, id()), t("upgrader_upgraded")) },
  "/api/storage/:id": {
    GET: read(async ({ user, id }) => {
      const s = await getBuilding(db, id());
      if (!s || s.kind !== "storage" || s.ownerId !== user.id) fail("storageNotFound", 404);
      return { ...s!, inventory: await buildingStock(db, [s!.id]) };
    }),
  },

  // ---- Markets, trades, solo market
  "/api/market/:id": { GET: read(({ user, id }) => getMarket(db, user.id, id())) },
  // The Bazaar: shops, item offers (here, across town, other cities), orders, your shop.
  "/api/bazaar/home": { GET: read(({ user }) => homeMarket(db, user.id)) },
  "/api/bazaar/catalog": { GET: read(() => catalog(db)) },
  "/api/bazaar/shops": {
    GET: read(({ user, query }) => {
      const f = query.get("filter");
      const filter = f === "following" || f === "top" || f === "all" ? f : "city";
      return listShops(db, user.id, filter, int(query.get("page") ?? 0, "page", 0, 1000));
    }),
  },
  "/api/bazaar/shops/:shop": {
    GET: read(({ user, params }) => shopProfile(db, user.id, uuid(params.shop))),
  },
  "/api/bazaar/shops/:shop/follow": {
    POST: act(async ({ tx, user, params, body }) => setFollow(tx, user.id, uuid(params.shop), bool((await body()).on, "on")), t("shop_followed", (b) => ({ on: b.on }))),
  },
  "/api/bazaar/items/:name": {
    GET: read(({ user, params, query }) =>
      itemOffers(db, user.id, str(params.name, "name", 64), query.get("to") ? int(query.get("to"), "to", 1) : undefined),
    ),
  },
  "/api/bazaar/orders": { GET: read(({ user }) => myOrders(db, user.id)) },
  "/api/bazaar/orders/:id/rate": {
    POST: act(async ({ tx, user, id, body }) => rateOrder(tx, user.id, id(), int((await body()).rating, "rating", 1, 5)), t("order_rated", (b) => ({ rating: b.rating }))),
  },
  "/api/bazaar/mine": { GET: read(({ user }) => myShop(db, user.id)) },
  // Feed: posts about listings (ready-made lines), paid promotions.
  "/api/bazaar/feed": { GET: read(({ user }) => feed(db, user.id)) },
  "/api/bazaar/posts": {
    GET: read(({ user }) => myPosts(db, user.id)),
    POST: act(async ({ tx, user, body }) => {
      const b = await body();
      return createPost(tx, user.id, int(b.tradeId, "tradeId", 1), str(b.template, "template", 16));
    }, t("post_created", (b) => ({ template: b.template }))),
  },
  "/api/bazaar/posts/:id/quote": {
    GET: read(({ user, id, query }) => promoQuote(db, user.id, id(), int(query.get("hours") ?? 3, "hours", 1, 12))),
  },
  "/api/bazaar/posts/:id/promote": {
    POST: act(async ({ tx, user, id, body }) => {
      const b = await body();
      return promotePost(tx, user.id, id(), str(b.audience, "audience", 16) as "city" | "country" | "followers", int(b.hours, "hours", 1, 12));
    }, t("post_promoted", (b) => ({ audience: b.audience, hours: b.hours }))),
  },
  "/api/trades/:id/price": {
    POST: act(async ({ tx, user, id, body }) => setTradePrice(tx, user.id, id(), int((await body()).price, "price", 0, 1_000_000_000)), t("trade_price_set")),
  },
  "/api/trades/:id/buy": {
    POST: act(async ({ tx, fx, user, id, body }) => {
      const b = await body();
      return buyTrade(tx, fx, user.id, id(), count(b.count), b.toMarketId == null ? undefined : int(b.toMarketId, "toMarketId", 1));
    }, t("trade_bought", (b) => ({ count: b.count, delivered: b.toMarketId != null }))),
  },
  // Buy offers: money held up front, others sell into them from goods in any market.
  "/api/bids": {
    GET: read(({ user }) => myBids(db, user.id)),
    POST: act(async ({ tx, user, body }) => {
      const b = await body();
      return placeBid(tx, user.id, {
        name: str(b.name, "name", 64),
        count: int(b.count, "count", 1, BIDS.maxCount),
        price: int(b.price, "price", 1, 1_000_000_000),
        marketId: b.marketId == null ? undefined : int(b.marketId, "marketId", 1),
      });
    }, t("bid_placed", (b) => ({ name: b.name, count: b.count, price: b.price }))),
  },
  "/api/bids/:id/cancel": { POST: act(({ tx, user, id }) => cancelBid(tx, user.id, id()), t("bid_cancelled")) },
  "/api/bids/:id/sell": {
    POST: act(async ({ tx, fx, user, id, body }) => {
      const b = await body();
      return sellToBid(tx, fx, user.id, id(), int(b.tradeId, "tradeId", 1), count(b.count));
    }, t("bid_sold", (b) => ({ count: b.count }))),
  },
  "/api/solo": { GET: read(() => soloCatalogWithRates(db)) },
  "/api/solo/buy": {
    POST: act(async ({ tx, user, body }) => {
      const b = await body();
      return soloBuy(tx, user.id, str(b.resource, "resource", 64), count(b.count));
    }, t("solo_bought", (b) => ({ resource: b.resource, count: b.count }))),
  },
  "/api/solo/sell": {
    POST: act(async ({ tx, user, body }) => {
      const b = await body();
      return soloSell(tx, user.id, str(b.resource, "resource", 64), count(b.count));
    }, t("solo_sold", (b) => ({ resource: b.resource, count: b.count }))),
  },

  // ---- Boosters
  "/api/boosters/buy": { POST: act(async ({ tx, user, body }) => buyBooster(tx, user.id, str((await body()).name, "name", 64)), t("booster_bought", (b) => ({ name: b.name }))) },
  "/api/boosters/activate": {
    POST: act(async ({ tx, user, body }) => activateBooster(tx, user.id, str((await body()).name, "name", 64)), t("booster_activated", (b) => ({ name: b.name }))),
  },

  // ---- Travel
  "/api/travel/quote": {
    POST: read(async ({ user, body }) => {
      const t = trip(await body());
      return db.transaction((tx) => travelQuote(tx, user.id, t));
    }),
  },
  "/api/travel": { POST: act(async ({ tx, fx, user, body }) => travel(tx, fx, user.id, trip(await body())), t("travel_started", (b) => ({ mode: b.mode, class: b.class, airport: b.airport }))) },
  "/api/travel/stop": { POST: act(({ tx, fx, user }) => stopWalk(tx, fx, user.id), t("walk_stopped")) },
  // Players get in on their own now; kept for app versions that still show a Get in button.
  "/api/travel/board": { POST: act(({ tx, fx, user }) => boardTaxi(tx, fx, user.id), t("taxi_boarded")) },
  "/api/travel/cancel": { POST: act(({ tx, fx, user }) => cancelTaxi(tx, fx, user.id), t("taxi_cancelled")) },

  // ---- Trucks
  "/api/trucks/targets": { GET: read(({ user }) => deliveryTargets(db, user.id)) },
  "/api/trucks/quote": {
    POST: read(async ({ user, body }) => {
      const o = order(await body());
      return db.transaction((tx) => quote(tx, user.id, o));
    }),
  },
  "/api/trucks": {
    POST: act(async ({ tx, fx, user, body }) => {
      const b = await body();
      const o = order(b);
      if (o.contractId != null && b.interval != null) fail("contractNoRepeat", 400);
      return b.interval == null
        ? sendTruck(tx, fx, user.id, o)
        : createSchedule(tx, fx, user.id, o, int(b.interval, "interval", 0, config.scheduleEvery.length - 1));
    }, { track: { event: "truck_sent", props: (b) => ({ type: b.type, count: b.count, resource: b.resource, scheduled: b.interval != null, interval: b.interval, race: b.contractId != null }) } }),
  },
  // ---- City orders and weekly seasons
  "/api/contracts": { GET: read(({ user }) => contracts(db, user.id)) },
  "/api/season": {
    GET: read(({ user, query }) => {
      const b = query.get("board");
      return leaderboard(db, user.id, b === "growth" || b === "raids" || b === "defense" ? b : "orders");
    }),
  },
  "/api/trucks/schedules": { GET: read(({ user }) => mySchedules(db, user.id)) },

  // ---- PvP: workbench, units, walls, crews and raids (pvp.ts; only players with the `pvp` flag)
  "/api/army": { GET: read(({ user }) => army(db, user.id)) },
  "/api/buildings/workbench": { POST: act(async ({ tx, fx, user, body }) => buildWorkbench(tx, fx, user.id, coords(await body())), t("building_built", () => ({ kind: "workbench" }))) },
  "/api/buildings/wall": { POST: act(async ({ tx, fx, user, body }) => buildWall(tx, fx, user.id, coords(await body())), t("building_built", () => ({ kind: "wall" }))) },
  "/api/workbench/:id": { GET: read(({ user, id }) => getWorkbench(db, user.id, id())) },
  "/api/workbench/:id/upgrade": { POST: act(({ tx, fx, user, id }) => upgradeWorkbench(tx, fx, user.id, id()), t("workbench_upgraded")) },
  "/api/workbench/:id/craft": {
    POST: act(async ({ tx, user, id, body }) => {
      const b = await body();
      if (!isUnitType(b.type)) fail("invalid_type", 400);
      return craftUnits(tx, user.id, id(), b.type as never, int(b.count, "count", 1, 1000));
    }, t("units_crafted", (b) => ({ type: b.type, count: b.count }))),
  },
  "/api/wall/:id": { GET: read(({ id }) => getWall(db, id())) },
  "/api/wall/:id/upgrade": { POST: act(({ tx, fx, user, id }) => upgradeWall(tx, fx, user.id, id()), t("wall_upgraded")) },
  "/api/wall/:id/repair": { POST: act(({ tx, fx, user, id }) => repairWall(tx, fx, user.id, id()), t("wall_repaired")) },
  "/api/defense/:id": { GET: read(({ user, id }) => defenseOf(db, user.id, id())) },
  /** { fromId, targetId, units: { raider: 10, ... }, mission: "attack" | "move" } */
  "/api/crews": {
    POST: act(async ({ tx, fx, user, body }) => {
      const b = await body();
      const mission = b.mission === "move" ? "move" : b.mission === "attack" ? "attack" : fail("invalid_mission", 400);
      return sendCrew(tx, fx, user.id, { fromId: int(b.fromId, "fromId", 1), targetId: int(b.targetId, "targetId", 1), units: parseStack(b.units), mission });
    }, t("crew_sent", (b) => ({ mission: b.mission, units: b.units }))),
  },
  /** { from: { buildingId } | { crewId }, units, to: { buildingId } | { lat, lng } } */
  "/api/units/move": {
    POST: act(async ({ tx, fx, user, body }) => {
      const b = await body();
      const f = (b.from ?? {}) as Record<string, unknown>;
      const from = f.crewId != null ? { crewId: int(f.crewId, "crewId", 1) } : { buildingId: int(f.buildingId, "buildingId", 1) };
      const t = (b.to ?? {}) as Record<string, unknown>;
      const to = t.buildingId != null ? { buildingId: int(t.buildingId, "buildingId", 1) } : { lat: num(t.lat, "lat", -90, 90), lng: num(t.lng, "lng", -180, 180) };
      return moveOrder(tx, fx, user.id, { from, to, units: parseStack(b.units) });
    }, t("units_moved", (b) => ({ units: b.units }))),
  },
  "/api/crews/:id/recall": { POST: act(({ tx, fx, user, id }) => recallCrew(tx, fx, user.id, id()), t("crew_recalled")) },
  "/api/raids/:id": { GET: read(({ user, id }) => getRaid(db, user.id, id())) },
  "/api/trucks/schedules/:id": { DELETE: act(({ tx, user, id }) => removeSchedule(tx, user.id, id()), t("truck_schedule_removed")) },
};
