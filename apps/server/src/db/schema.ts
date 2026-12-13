import { sql } from "drizzle-orm";
import {
  bigint,
  customType,
  bigserial,
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  serial,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { authUsers } from "drizzle-orm/supabase";

// Users live in Supabase Auth (auth.users); `player.id` is the auth user id.
// RLS is on with no policies everywhere: only the Bun server (DB owner) reads these.

const ts = (name: string) => timestamp(name, { withTimezone: true });
const money = (name: string) => bigint(name, { mode: "bigint" });

// PostGIS lives in Supabase's `extensions` schema (see the postgis migration).
const geography = (kind: "Point" | "LineString") =>
  customType<{ data: string; driverData: string }>({
    dataType: () => `extensions.geography(${kind}, 4326)`,
  });
const point = geography("Point");
const line = geography("LineString");

/** Account and wallet. The player's position on the map is their `entity` row (kind "player"). */
export const player = pgTable(
  "player",
  {
    id: uuid("id")
      .primaryKey()
      .references(() => authUsers.id, { onDelete: "cascade" }),
    nickname: text("nickname").notNull(),
    avatar: text("avatar").notNull(),
    money: money("money").notNull(),
    gems: money("gems").notNull(),
    level: integer("level").notNull().default(0),
    experience: money("experience").notNull().default(sql`0`),
    tutorial: text("tutorial"),
    /** Game notifications as Telegram bot messages (Telegram accounts only). */
    telegramNotify: boolean("telegram_notify").notNull().default(true),
    /** First raid launched: it ends new-player protection early. */
    pvpSince: ts("pvp_since"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("player_nickname_idx").on(sql`lower(${t.nickname})`)],
).enableRLS();

export const ban = pgTable("ban", {
  playerId: uuid("player_id")
    .primaryKey()
    .references(() => player.id, { onDelete: "cascade" }),
  reason: text("reason").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
}).enableRLS();

export const booster = pgTable(
  "booster",
  {
    id: serial("id").primaryKey(),
    playerId: uuid("player_id")
      .notNull()
      .references(() => player.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    endsAt: ts("ends_at").notNull(),
  },
  (t) => [uniqueIndex("booster_player_type_idx").on(t.playerId, t.type)],
).enableRLS();

export const STATIC_KINDS = ["business", "upgrader", "cave", "storage", "satellite", "market", "gas_station", "workbench", "wall"] as const;
/**
 * The partial-index predicate for one-building-per-cell; ON CONFLICT clauses must repeat it.
 * It still names the removed "factory" and "workshop" kinds: the server still running during a
 * deploy repeats the old list, which must stay a subset of this one so its ON CONFLICT still
 * finds the index. No rows of those kinds are left, so they do no harm.
 */
export const STATIC_KINDS_SQL = sql.raw(`kind in (${[...STATIC_KINDS, "factory", "workshop"].map((k) => `'${k}'`).join(", ")})`);
/** "taxi": one you ordered, driving to pick you up (see travel.ts). "crew": units on the road (see pvp.ts). */
export type EntityKind = (typeof STATIC_KINDS)[number] | "truck" | "player" | "taxi" | "crew";

/**
 * Everything on the map, in one table: buildings, markets, trucks, players
 * (and later NPCs). Kind-specific fields live in detail tables keyed by `id`.
 *
 * - `lat`/`lng` is the position (for movers: where they set off). `geog` is
 *   generated from it and GiST-indexed for radius and box queries.
 * - Movers also have `to_lat`/`to_lng` and `departs_at`/`arrives_at`; clients
 *   interpolate between them. `path` (generated, GiST) finds routes crossing a view.
 * - `cell` is the H3 resolution-10 cell (as bigint); static kinds take one cell each.
 * - `area` is the H3 resolution-6 cell for live-update subscriptions.
 */
export const entity = pgTable(
  "entity",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    kind: text("kind").$type<EntityKind>().notNull(),
    ownerId: uuid("owner_id").references(() => player.id, { onDelete: "cascade" }),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    geog: point("geog")
      .notNull()
      .generatedAlwaysAs(sql`extensions.st_setsrid(extensions.st_makepoint(lng, lat), 4326)::extensions.geography`),
    cell: bigint("cell", { mode: "bigint" }).notNull(),
    area: bigint("area", { mode: "bigint" }).notNull(),
    level: integer("level").notNull().default(1),
    toLat: doublePrecision("to_lat"),
    toLng: doublePrecision("to_lng"),
    /** The way a mover goes, start to end: roads for taxis and trucks, a straight line otherwise. Set with `routeTo`. */
    path: line("path"),
    /** The same path as an encoded polyline for clients; null when it's a straight line. */
    route: text("route"),
    departsAt: ts("departs_at"),
    arrivesAt: ts("arrives_at"),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("entity_geog_idx").using("gist", t.geog),
    index("entity_path_idx").using("gist", t.path),
    index("entity_area_idx").on(t.area),
    index("entity_owner_idx").on(t.ownerId, t.kind),
    uniqueIndex("entity_static_cell_idx")
      .on(t.cell)
      .where(STATIC_KINDS_SQL),
    uniqueIndex("entity_player_idx").on(t.ownerId).where(sql`kind = 'player'`),
  ],
).enableRLS();

/**
 * Buildings and markets. Markets have no owner and trade every good; they stand
 * at real places (`markets.json`) and carry that place's `name` and `cityId`.
 */
export const building = pgTable("building", {
  id: bigint("id", { mode: "number" })
    .primaryKey()
    .references(() => entity.id, { onDelete: "cascade" }),
  name: text("name"),
  cityId: integer("city_id"),
  resource: text("resource"),
  upgrade1: text("upgrade1"),
  upgrade2: text("upgrade2"),
  upgrade3: text("upgrade3"),
  enabled: boolean("enabled").notNull().default(false),
  commission: real("commission"),
  /** Business: last collection. Cave, upgrader: work counted up to here. */
  tickedAt: ts("ticked_at").notNull().defaultNow(),
  /** Cave: units still in the ground. */
  reserve: money("reserve"),
  paidAt: ts("paid_at").notNull().defaultNow(),
  turnedOffAt: ts("turned_off_at").notNull().defaultNow(),
  /** Wall: hit points left (0 = breached, a gap in the ring until repaired). */
  hp: integer("hp"),
  /** Storage, business: can't be raided again until then. */
  shieldUntil: ts("shield_until"),
}).enableRLS();

/**
 * Stock held in a building (cave and upgrader goods, storage contents), or by a player
 * at the markets (`playerId` set, `entityId` null): bought trades wait there
 * until a truck brings them to a storage.
 */
export const inventoryItem = pgTable(
  "inventory_item",
  {
    id: serial("id").primaryKey(),
    name: text("name").notNull(),
    count: money("count").notNull(),
    entityId: bigint("entity_id", { mode: "number" }).references(() => entity.id, { onDelete: "cascade" }),
    playerId: uuid("player_id").references(() => player.id, { onDelete: "cascade" }),
  },
  (t) => [
    uniqueIndex("inventory_entity_idx").on(t.entityId, t.name),
    uniqueIndex("inventory_player_idx").on(t.playerId, t.name),
  ],
).enableRLS();

/**
 * A player's goods in one market. With a `price` they are listed for others to
 * buy; at 0 they just wait there (bought goods, or goods not priced yet).
 */
export const trade = pgTable(
  "trade",
  {
    id: serial("id").primaryKey(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => player.id, { onDelete: "cascade" }),
    /** Null only for goods from before markets had places; the server moves them on start. */
    marketId: bigint("market_id", { mode: "number" }).references(() => entity.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    count: money("count").notNull(),
    price: integer("price").notNull().default(0),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    unique("trade_owner_market_name_key").on(t.ownerId, t.marketId, t.name).nullsNotDistinct(),
    index("trade_name_idx").on(t.name, t.price),
    index("trade_market_idx").on(t.marketId),
  ],
).enableRLS();

/**
 * A purchase from another player. Goods bought in another market are carried
 * to the buyer's market for free but take time (`legs`: truck, plane, truck);
 * in the same market they arrive at once. Also the sales record behind shop
 * reputation, with the buyer's `rating` (1-5) once it arrived.
 */
export const marketOrder = pgTable(
  "market_order",
  {
    id: serial("id").primaryKey(),
    buyerId: uuid("buyer_id")
      .notNull()
      .references(() => player.id, { onDelete: "cascade" }),
    sellerId: uuid("seller_id").references(() => player.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    count: money("count").notNull(),
    price: integer("price").notNull(),
    fromMarketId: bigint("from_market_id", { mode: "number" }).references(() => entity.id, { onDelete: "set null" }),
    toMarketId: bigint("to_market_id", { mode: "number" }).references(() => entity.id, { onDelete: "set null" }),
    mode: text("mode").$type<"here" | "truck" | "plane">().notNull(),
    legs: jsonb("legs").$type<unknown[]>().notNull().default([]),
    createdAt: ts("created_at").notNull().defaultNow(),
    arrivesAt: ts("arrives_at").notNull(),
    arrived: boolean("arrived").notNull().default(false),
    rating: integer("rating"),
  },
  (t) => [
    index("market_order_buyer_idx").on(t.buyerId, t.createdAt),
    index("market_order_seller_idx").on(t.sellerId, t.createdAt),
    index("market_order_name_idx").on(t.name, t.createdAt),
  ],
).enableRLS();

/**
 * A buy offer: a player wants `count` of a good at `price` each, delivered to
 * `marketId`. The money for what's left is held when it's placed (refunded on
 * cancel). Other players sell into it from goods they have in any market; the
 * goods travel like a purchase (a market_order) and the seller is paid at once.
 */
export const bid = pgTable(
  "bid",
  {
    id: serial("id").primaryKey(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => player.id, { onDelete: "cascade" }),
    marketId: bigint("market_id", { mode: "number" })
      .notNull()
      .references(() => entity.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** Still wanted. The offer closes when it reaches 0. */
    count: money("count").notNull(),
    /** Asked for at first, to show progress. */
    total: money("total").notNull(),
    price: integer("price").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("bid_name_idx").on(t.name, t.price), index("bid_owner_idx").on(t.ownerId)],
).enableRLS();

/** Who follows which shop (a shop is a player who sells). */
export const follow = pgTable(
  "follow",
  {
    followerId: uuid("follower_id")
      .notNull()
      .references(() => player.id, { onDelete: "cascade" }),
    shopId: uuid("shop_id")
      .notNull()
      .references(() => player.id, { onDelete: "cascade" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.followerId, t.shopId] }), index("follow_shop_idx").on(t.shopId)],
).enableRLS();

/**
 * A shop's post in the Bazaar feed, about one of its listings, written from a
 * ready-made line (`template`). Price, count and place are kept as posted.
 * A paid promotion pins it near the top of feeds of `promoAudience` until `promoUntil`.
 */
export const post = pgTable(
  "post",
  {
    id: serial("id").primaryKey(),
    authorId: uuid("author_id")
      .notNull()
      .references(() => player.id, { onDelete: "cascade" }),
    tradeId: integer("trade_id").references(() => trade.id, { onDelete: "set null" }),
    template: text("template").notNull(),
    name: text("name").notNull(),
    price: integer("price").notNull(),
    count: money("count").notNull(),
    marketId: bigint("market_id", { mode: "number" }).references(() => entity.id, { onDelete: "set null" }),
    cityId: integer("city_id"),
    country: text("country"),
    createdAt: ts("created_at").notNull().defaultNow(),
    promoAudience: text("promo_audience").$type<"city" | "country" | "followers">(),
    promoUntil: ts("promo_until"),
    promoCost: money("promo_cost").notNull().default(sql`0`),
  },
  (t) => [
    index("post_author_idx").on(t.authorId, t.createdAt),
    index("post_city_idx").on(t.cityId, t.createdAt),
    index("post_country_idx").on(t.country, t.createdAt),
    index("post_promo_idx").on(t.promoUntil),
  ],
).enableRLS();

export const truckSchedule = pgTable(
  "truck_schedule",
  {
    id: serial("id").primaryKey(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => player.id, { onDelete: "cascade" }),
    fromId: bigint("from_id", { mode: "number" })
      .notNull()
      .references(() => entity.id, { onDelete: "cascade" }),
    toId: bigint("to_id", { mode: "number" })
      .notNull()
      .references(() => entity.id, { onDelete: "cascade" }),
    type: integer("type").notNull(),
    resource: text("resource").notNull(),
    count: integer("count").notNull(),
    interval: integer("interval").notNull(),
    nextAt: ts("next_at").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("truck_schedule_owner_idx").on(t.ownerId)],
).enableRLS();

/** Truck details. Position, route and timing are on its `entity` row. */
export const truck = pgTable(
  "truck",
  {
    id: bigint("id", { mode: "number" })
      .primaryKey()
      .references(() => entity.id, { onDelete: "cascade" }),
    type: integer("type").notNull(),
    resource: text("resource").notNull(),
    count: money("count").notNull(),
    fromId: bigint("from_id", { mode: "number" }).references(() => entity.id, { onDelete: "set null" }),
    toId: bigint("to_id", { mode: "number" })
      .notNull()
      .references(() => entity.id, { onDelete: "cascade" }),
    scheduleId: integer("schedule_id").references(() => truckSchedule.id, { onDelete: "set null" }),
    /** Racing for this city order: the first truck in with the goods wins it. */
    contractId: integer("contract_id").references(() => contract.id, { onDelete: "set null" }),
  },
  (t) => [index("truck_to_idx").on(t.toId), index("truck_schedule_idx").on(t.scheduleId)],
).enableRLS();

/**
 * Durable job queue (replaces the old in-memory timers): truck arrivals,
 * scheduled deliveries. `key` dedupes recurring jobs.
 */
export const job = pgTable(
  "job",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    kind: text("kind").notNull(),
    key: text("key"),
    runAt: ts("run_at").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    attempts: integer("attempts").notNull().default(0),
    lockedUntil: ts("locked_until"),
  },
  (t) => [uniqueIndex("job_key_idx").on(t.key), index("job_run_at_idx").on(t.runAt)],
).enableRLS();

/**
 * The game clock: one row, `beatAt` is the last server tick. A gap longer than
 * a few ticks means the server was down; every game timer is then pushed back
 * by that gap, so game time stands still while the server is off.
 */
export const gameClock = pgTable("game_clock", {
  id: integer("id").primaryKey().default(1),
  beatAt: ts("beat_at").notNull(),
}).enableRLS();

// Web push subscriptions, one row per browser/device.
export const pushSubscription = pgTable(
  "push_subscription",
  {
    endpoint: text("endpoint").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => authUsers.id, { onDelete: "cascade" }),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("push_user_idx").on(t.userId)],
).enableRLS();

/**
 * Gem purchases paid with Telegram Stars. A row is created when the invoice is
 * made (`pending`) and flips to `paid` exactly once, on Telegram's
 * successful_payment; the unique charge id makes a repeated webhook a no-op.
 */
export const starPurchase = pgTable(
  "star_purchase",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    playerId: uuid("player_id")
      .notNull()
      .references(() => player.id, { onDelete: "cascade" }),
    pack: text("pack").notNull(),
    stars: integer("stars").notNull(),
    gems: integer("gems").notNull(),
    status: text("status").$type<"pending" | "paid" | "refunded">().notNull().default("pending"),
    telegramUserId: bigint("telegram_user_id", { mode: "number" }),
    chargeId: text("charge_id"),
    createdAt: ts("created_at").notNull().defaultNow(),
    paidAt: ts("paid_at"),
  },
  (t) => [uniqueIndex("star_purchase_charge_idx").on(t.chargeId), index("star_purchase_player_idx").on(t.playerId)],
).enableRLS();

/** A player who doesn't want to see or hear another one: their bubbles and letters are hidden. */
export const playerBlock = pgTable(
  "player_block",
  {
    blockerId: uuid("blocker_id")
      .notNull()
      .references(() => player.id, { onDelete: "cascade" }),
    blockedId: uuid("blocked_id")
      .notNull()
      .references(() => player.id, { onDelete: "cascade" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.blockerId, t.blockedId] })],
).enableRLS();

/** A complaint about a player, for a moderator to look at. `said` keeps their recent chat lines. */
export const playerReport = pgTable(
  "player_report",
  {
    id: serial("id").primaryKey(),
    reporterId: uuid("reporter_id")
      .notNull()
      .references(() => player.id, { onDelete: "cascade" }),
    targetId: uuid("target_id")
      .notNull()
      .references(() => player.id, { onDelete: "cascade" }),
    reason: text("reason").$type<"spam" | "abuse" | "name" | "cheating" | "other">().notNull(),
    said: jsonb("said").$type<{ text: string; at: number }[]>().notNull().default([]),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("player_report_target_idx").on(t.targetId, t.createdAt), uniqueIndex("player_report_once_idx").on(t.reporterId, t.targetId)],
).enableRLS();

export type LetterOffer = {
  tradeId: number;
  name: string;
  count: number;
  price: number;
  marketId: number;
  market: string | null;
  status: "open" | "accepted" | "declined" | "withdrawn";
  orderId?: number;
};

/**
 * A private letter between two players. It flies across the map from where the
 * sender was to where the receiver is, landing at `arrivesAt`.
 */
export const letter = pgTable(
  "letter",
  {
    id: serial("id").primaryKey(),
    fromId: uuid("from_id")
      .notNull()
      .references(() => player.id, { onDelete: "cascade" }),
    toId: uuid("to_id")
      .notNull()
      .references(() => player.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    fromLat: doublePrecision("from_lat").notNull(),
    fromLng: doublePrecision("from_lng").notNull(),
    toLat: doublePrecision("to_lat").notNull(),
    toLng: doublePrecision("to_lng").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    arrivesAt: ts("arrives_at").notNull(),
    readAt: ts("read_at"),
    /** A deal: the sender offers goods from their stock in a market at an agreed price. */
    offer: jsonb("offer").$type<LetterOffer>(),
  },
  (t) => [index("letter_to_idx").on(t.toId, t.createdAt), index("letter_from_idx").on(t.fromId, t.createdAt)],
).enableRLS();

/**
 * The founders wall on the landing site: the top players of the original
 * Package (2021). Loaded by hand from the old data (never kept in this repo);
 * `hidden` takes someone off the wall without losing their row.
 */
export const founder = pgTable("founder", {
  id: serial("id").primaryKey(),
  rank: integer("rank").notNull(),
  nickname: text("nickname").notNull(),
  /** An avatar from `config.avatars`, mapped from their old one. */
  avatar: text("avatar"),
  businesses: integer("businesses").notNull(),
  bestLevel: integer("best_level").notNull(),
  trades: integer("trades").notNull().default(0),
  hidden: boolean("hidden").notNull().default(false),
}).enableRLS();

/**
 * Ruins of 2021 (see packages/game/src/ruins.ts): one per H3 resolution-9 cell
 * where two or more original players built. Loaded by hand from the old data.
 * The first business built in the cell rebuilds it (`rebuilt_by`) and gets the salvage.
 */
export const ruin = pgTable(
  "ruin",
  {
    id: serial("id").primaryKey(),
    /** H3 resolution-9 cell, as a bigint. `lat`/`lng` is its centre. */
    cell: bigint("cell", { mode: "bigint" }).notNull(),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    /** How many 2021 businesses stood in the cell, and the highest level among them. */
    businesses: integer("businesses").notNull(),
    bestLevel: integer("best_level").notNull(),
    rebuiltBy: uuid("rebuilt_by").references(() => player.id, { onDelete: "set null" }),
    rebuiltAt: ts("rebuilt_at"),
  },
  (t) => [uniqueIndex("ruin_cell_idx").on(t.cell), index("ruin_lat_lng_idx").on(t.lat, t.lng)],
).enableRLS();

/**
 * Everyone who played the original Package (2021), by nickname only, for the
 * wall under the founders. Loaded by hand from the old data, like `founder`.
 */
export const veteran = pgTable("veteran", {
  nickname: text("nickname").primaryKey(),
}).enableRLS();

/**
 * City orders: the city asks for goods at a market, and the first truck to
 * arrive with them before `endsAt` wins the reward and season points.
 */
export const contract = pgTable(
  "contract",
  {
    id: serial("id").primaryKey(),
    marketId: bigint("market_id", { mode: "number" })
      .notNull()
      .references(() => entity.id, { onDelete: "cascade" }),
    resource: text("resource").notNull(),
    count: integer("count").notNull(),
    reward: money("reward").notNull(),
    points: integer("points").notNull(),
    exp: integer("exp").notNull(),
    postedAt: ts("posted_at").notNull().defaultNow(),
    endsAt: ts("ends_at").notNull(),
    winnerId: uuid("winner_id").references(() => player.id, { onDelete: "set null" }),
    wonAt: ts("won_at"),
  },
  (t) => [index("contract_ends_idx").on(t.endsAt), index("contract_winner_idx").on(t.winnerId)],
).enableRLS();

/** A player's score in one weekly season (`season` is its Monday, like "2026-12-07"). */
export const seasonScore = pgTable(
  "season_score",
  {
    season: text("season").notNull(),
    playerId: uuid("player_id")
      .notNull()
      .references(() => player.id, { onDelete: "cascade" }),
    /** Points from city orders won. */
    points: integer("points").notNull().default(0),
    wins: integer("wins").notNull().default(0),
    /** Experience earned this season. */
    growth: money("growth").notNull().default(sql`0`),
    /** Dollars stolen in raids (goods at State prices plus cash). */
    raided: money("raided").notNull().default(sql`0`),
    /** Raids held: the attackers lost, retreated or the wall stood. */
    held: integer("held").notNull().default(0),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.season, t.playerId] }),
    index("season_points_idx").on(t.season, t.points),
    index("season_growth_idx").on(t.season, t.growth),
    index("season_raided_idx").on(t.season, t.raided),
    index("season_held_idx").on(t.season, t.held),
  ],
).enableRLS();

/** Gems paid to the top of each board when a season ends. One row per place. */
export const seasonPrize = pgTable(
  "season_prize",
  {
    season: text("season").notNull(),
    board: text("board").notNull(),
    place: integer("place").notNull(),
    playerId: uuid("player_id")
      .notNull()
      .references(() => player.id, { onDelete: "cascade" }),
    score: bigint("score", { mode: "number" }).notNull(),
    gems: integer("gems").notNull(),
  },
  (t) => [primaryKey({ columns: [t.season, t.board, t.place] }), index("season_prize_player_idx").on(t.playerId)],
).enableRLS();

// ---- PvP: crews, raids and defense (see game/pvp.ts) ----------------------------------

/**
 * Units a player has, counted per place: stationed at a building (`buildingId`)
 * or out on the road in a crew (`crewId`). Exactly one of the two is set.
 */
export const unitStack = pgTable(
  "unit_stack",
  {
    id: serial("id").primaryKey(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => player.id, { onDelete: "cascade" }),
    buildingId: bigint("building_id", { mode: "number" }).references(() => entity.id, { onDelete: "cascade" }),
    crewId: bigint("crew_id", { mode: "number" }).references(() => entity.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    count: integer("count").notNull(),
  },
  (t) => [
    uniqueIndex("unit_stack_building_idx").on(t.buildingId, t.type).where(sql`building_id is not null`),
    uniqueIndex("unit_stack_crew_idx").on(t.crewId, t.type).where(sql`crew_id is not null`),
    index("unit_stack_owner_idx").on(t.ownerId),
  ],
).enableRLS();

/**
 * One unit, its own thing on the map until it dies: stationed at a building
 * (`buildingId`) or in a group (`crewId`: a crew entity, moving or standing in
 * the open). Exactly one of the two is set. Replaces `unit_stack` (left unused,
 * dropped in a later release).
 */
export const unit = pgTable(
  "unit",
  {
    id: serial("id").primaryKey(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => player.id, { onDelete: "cascade" }),
    buildingId: bigint("building_id", { mode: "number" }).references(() => entity.id, { onDelete: "cascade" }),
    crewId: bigint("crew_id", { mode: "number" }).references(() => entity.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    hp: integer("hp").notNull(),
  },
  (t) => [
    index("unit_building_idx").on(t.buildingId).where(sql`building_id is not null`),
    index("unit_crew_idx").on(t.crewId).where(sql`crew_id is not null`),
    index("unit_owner_idx").on(t.ownerId),
  ],
).enableRLS();

/**
 * A batch of units being made at a workbench. The server tick works the first
 * batch of each workbench: `leftMs` is the work left on its current unit (at
 * normal speed); each finished unit lands at the workbench and `count` goes
 * down. `doneAt` is only the estimate the tick last wrote.
 */
export const unitCraft = pgTable(
  "unit_craft",
  {
    id: serial("id").primaryKey(),
    workbenchId: bigint("workbench_id", { mode: "number" })
      .notNull()
      .references(() => entity.id, { onDelete: "cascade" }),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => player.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    count: integer("count").notNull(),
    startsAt: ts("starts_at").notNull(),
    doneAt: ts("done_at").notNull(),
    leftMs: integer("left_ms"),
  },
  (t) => [index("unit_craft_workbench_idx").on(t.workbenchId, t.doneAt)],
).enableRLS();

/**
 * A crew on the road. Position, route and timing are on its `entity` row (kind
 * "crew"); its units are `unit_stack` rows with its id. An attack crew gears up
 * at its building until `entity.departs_at`, fights at `arrives_at`, then
 * drives home with the loot.
 */
export const crew = pgTable(
  "crew",
  {
    id: bigint("id", { mode: "number" })
      .primaryKey()
      .references(() => entity.id, { onDelete: "cascade" }),
    mission: text("mission").$type<"attack" | "move">().notNull(),
    /** `idle`: standing in the open at the entity's spot, no route. */
    phase: text("phase").$type<"outbound" | "returning" | "idle">().notNull(),
    fromId: bigint("from_id", { mode: "number" }).references(() => entity.id, { onDelete: "set null" }),
    targetId: bigint("target_id", { mode: "number" }).references(() => entity.id, { onDelete: "set null" }),
    defenderId: uuid("defender_id").references(() => player.id, { onDelete: "set null" }),
    raidId: integer("raid_id"),
    /** Goods and cash on the way home. */
    loot: jsonb("loot").$type<{ goods: { name: string; count: number }[]; cash: number }>(),
  },
  (t) => [index("crew_target_idx").on(t.targetId), index("crew_defender_idx").on(t.defenderId)],
).enableRLS();

/** Every raid launched, with its outcome: the daily limits, the history and the replay. */
export const raid = pgTable(
  "raid",
  {
    id: serial("id").primaryKey(),
    attackerId: uuid("attacker_id")
      .notNull()
      .references(() => player.id, { onDelete: "cascade" }),
    defenderId: uuid("defender_id")
      .notNull()
      .references(() => player.id, { onDelete: "cascade" }),
    targetId: bigint("target_id", { mode: "number" }).references(() => entity.id, { onDelete: "set null" }),
    targetKind: text("target_kind").notNull(),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    crew: jsonb("crew").$type<Record<string, number>>().notNull(),
    status: text("status").$type<"coming" | "won" | "lost" | "retreat" | "held" | "recalled" | "gone">().notNull().default("coming"),
    /** The fight, the wall and the loot, for the replay. */
    result: jsonb("result").$type<Record<string, unknown>>(),
    launchedAt: ts("launched_at").notNull().defaultNow(),
    arrivesAt: ts("arrives_at").notNull(),
  },
  (t) => [index("raid_attacker_idx").on(t.attackerId, t.launchedAt), index("raid_defender_idx").on(t.defenderId, t.launchedAt)],
).enableRLS();

/**
 * The ideas board: players suggest things and vote for them. The team sets the
 * status and answers from the support chat in Telegram (see game/feedback.ts).
 * `votes` and `comments` are counters kept in step with their tables.
 */
export const idea = pgTable(
  "idea",
  {
    id: serial("id").primaryKey(),
    authorId: uuid("author_id")
      .notNull()
      .references(() => player.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    body: text("body").notNull().default(""),
    status: text("status").$type<"open" | "planned" | "started" | "done" | "declined">().notNull().default("open"),
    /** The team's answer, shown under the status. */
    reply: text("reply"),
    votes: integer("votes").notNull().default(0),
    comments: integer("comments").notNull().default(0),
    /** Taken off the board by the team (spam, duplicate). */
    hidden: boolean("hidden").notNull().default(false),
    /** The bot's post about it in the support chat, so a reply there becomes a team comment. */
    tgMessageId: integer("tg_message_id"),
    createdAt: ts("created_at").notNull().defaultNow(),
    statusAt: ts("status_at"),
  },
  (t) => [index("idea_votes_idx").on(t.votes), index("idea_author_idx").on(t.authorId, t.createdAt), index("idea_tg_idx").on(t.tgMessageId)],
).enableRLS();

export const ideaVote = pgTable(
  "idea_vote",
  {
    ideaId: integer("idea_id")
      .notNull()
      .references(() => idea.id, { onDelete: "cascade" }),
    playerId: uuid("player_id")
      .notNull()
      .references(() => player.id, { onDelete: "cascade" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.ideaId, t.playerId] }), index("idea_vote_player_idx").on(t.playerId)],
).enableRLS();

/** A comment under an idea. `authorId` is null for the team's comments. */
export const ideaComment = pgTable(
  "idea_comment",
  {
    id: serial("id").primaryKey(),
    ideaId: integer("idea_id")
      .notNull()
      .references(() => idea.id, { onDelete: "cascade" }),
    authorId: uuid("author_id").references(() => player.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("idea_comment_idea_idx").on(t.ideaId, t.createdAt)],
).enableRLS();

/**
 * The support chat: one conversation per player with the Package team.
 * The player's messages are forwarded to the team's Telegram chat (`tgMessageId`
 * is the bot's copy there); a reply to that copy comes back as a `staff` message.
 */
export const supportMessage = pgTable(
  "support_message",
  {
    id: serial("id").primaryKey(),
    playerId: uuid("player_id")
      .notNull()
      .references(() => player.id, { onDelete: "cascade" }),
    staff: boolean("staff").notNull().default(false),
    text: text("text").notNull(),
    /** What the app sent along with a player's message: version, device, screen. */
    context: jsonb("context").$type<Record<string, string>>(),
    tgMessageId: integer("tg_message_id"),
    createdAt: ts("created_at").notNull().defaultNow(),
    /** Staff messages: when the player saw it. */
    readAt: ts("read_at"),
  },
  (t) => [index("support_player_idx").on(t.playerId, t.createdAt), index("support_tg_idx").on(t.tgMessageId)],
).enableRLS();
