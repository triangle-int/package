import { sql } from "drizzle-orm";
import {
  bigint,
  bigserial,
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { authUsers } from "drizzle-orm/supabase";

// Users live in Supabase Auth (auth.users); `player.id` is the auth user id.
// RLS is on with no policies everywhere: only the Bun server (DB owner) reads these.

const ts = (name: string) => timestamp(name, { withTimezone: true });
const money = (name: string) => bigint(name, { mode: "bigint" });

export const player = pgTable(
  "player",
  {
    id: uuid("id")
      .primaryKey()
      .references(() => authUsers.id, { onDelete: "cascade" }),
    nickname: text("nickname").notNull(),
    avatar: text("avatar").notNull(),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    locationAt: ts("location_at").notNull().defaultNow(),
    money: money("money").notNull(),
    gems: money("gems").notNull(),
    level: integer("level").notNull().default(0),
    experience: money("experience").notNull().default(sql`0`),
    tutorial: text("tutorial"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("player_nickname_idx").on(sql`lower(${t.nickname})`), index("player_location_idx").on(t.lat, t.lng)],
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

/** One building per H3 cell. Markets have no owner; their `level` is the resource group they trade. */
export const building = pgTable(
  "building",
  {
    id: serial("id").primaryKey(),
    kind: text("kind").$type<"business" | "factory" | "storage" | "satellite" | "market">().notNull(),
    cell: text("cell").notNull(),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    ownerId: uuid("owner_id").references(() => player.id, { onDelete: "cascade" }),
    level: integer("level").notNull().default(1),
    resource: text("resource"),
    upgrade1: text("upgrade1"),
    upgrade2: text("upgrade2"),
    upgrade3: text("upgrade3"),
    enabled: boolean("enabled").notNull().default(false),
    commission: real("commission"),
    /** Business: last collection. Factory: production counted up to here. */
    tickedAt: ts("ticked_at").notNull().defaultNow(),
    paidAt: ts("paid_at").notNull().defaultNow(),
    turnedOffAt: ts("turned_off_at").notNull().defaultNow(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("building_cell_idx").on(t.cell),
    index("building_location_idx").on(t.lat, t.lng),
    index("building_owner_idx").on(t.ownerId, t.kind),
  ],
).enableRLS();

/**
 * Stock held in a building (factory output, storage contents), or by a player
 * at the markets (`playerId` set, `buildingId` null): bought trades wait there
 * until a truck brings them to a storage.
 */
export const inventoryItem = pgTable(
  "inventory_item",
  {
    id: serial("id").primaryKey(),
    name: text("name").notNull(),
    count: money("count").notNull(),
    buildingId: integer("building_id").references(() => building.id, { onDelete: "cascade" }),
    playerId: uuid("player_id").references(() => player.id, { onDelete: "cascade" }),
  },
  (t) => [
    uniqueIndex("inventory_building_idx").on(t.buildingId, t.name),
    uniqueIndex("inventory_player_idx").on(t.playerId, t.name),
  ],
).enableRLS();

/** Goods a player has delivered to markets, listed for sale once priced. */
export const trade = pgTable(
  "trade",
  {
    id: serial("id").primaryKey(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => player.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    count: money("count").notNull(),
    price: integer("price").notNull().default(0),
  },
  (t) => [uniqueIndex("trade_owner_name_idx").on(t.ownerId, t.name), index("trade_name_idx").on(t.name, t.price)],
).enableRLS();

export const truckSchedule = pgTable(
  "truck_schedule",
  {
    id: serial("id").primaryKey(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => player.id, { onDelete: "cascade" }),
    fromId: integer("from_id")
      .notNull()
      .references(() => building.id, { onDelete: "cascade" }),
    toId: integer("to_id")
      .notNull()
      .references(() => building.id, { onDelete: "cascade" }),
    type: integer("type").notNull(),
    resource: text("resource").notNull(),
    count: integer("count").notNull(),
    interval: integer("interval").notNull(),
    nextAt: ts("next_at").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("truck_schedule_owner_idx").on(t.ownerId)],
).enableRLS();

export const truck = pgTable(
  "truck",
  {
    id: serial("id").primaryKey(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => player.id, { onDelete: "cascade" }),
    type: integer("type").notNull(),
    resource: text("resource").notNull(),
    count: money("count").notNull(),
    fromId: integer("from_id").references(() => building.id, { onDelete: "set null" }),
    toId: integer("to_id")
      .notNull()
      .references(() => building.id, { onDelete: "cascade" }),
    fromLat: doublePrecision("from_lat").notNull(),
    fromLng: doublePrecision("from_lng").notNull(),
    toLat: doublePrecision("to_lat").notNull(),
    toLng: doublePrecision("to_lng").notNull(),
    startedAt: ts("started_at").notNull(),
    arrivesAt: ts("arrives_at").notNull(),
    scheduleId: integer("schedule_id").references(() => truckSchedule.id, { onDelete: "set null" }),
  },
  (t) => [index("truck_owner_idx").on(t.ownerId), index("truck_to_idx").on(t.toId)],
).enableRLS();

/**
 * Durable job queue (replaces the old in-memory timers): truck arrivals,
 * factory fees, scheduled deliveries. `key` dedupes recurring jobs.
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
