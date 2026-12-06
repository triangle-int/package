import { and, desc, eq, gt, gte, inArray, ne, notInArray, or, sql } from "drizzle-orm";
import {
  cityAt,
  FREE_POSTS_PER_DAY,
  mixFeed,
  POST_TEMPLATES,
  PROMO,
  promoPrice,
  type CityRow,
  type PostTemplate,
  type PromoAudience,
} from "@package/game";
import cityRows from "@package/game/cities.json";
import type { Q, Tx } from "../db";
import { building, follow, marketOrder, player, post, trade } from "../db/schema";
import { fail } from "../http";
import { marketsNear, sellerStats } from "./markets";
import { charge, lockPlayer } from "./player";
import { playerNow } from "./travel";

const cities = cityRows as CityRow[];
const cityName = (id: number | null) => (id != null && cities[id] ? cities[id][0] : null);
const cityCountry = (id: number | null) => (id != null && cities[id] ? cities[id][1] : null);

/** The city a player counts as being in: where they are, or their nearest market's city. */
async function viewerPlace(q: Q, playerId: string) {
  const now = await playerNow(q, playerId);
  if (!now) return { cityId: null, country: null };
  const here = cityAt(cities, now.at);
  const cityId = here?.id ?? (await marketsNear(q, now.at, 1))[0]?.cityId ?? null;
  return { cityId, country: cityCountry(cityId) };
}

const dayStart = () => {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  return d;
};

async function postsToday(q: Q, playerId: string) {
  const [{ n }] = await q
    .select({ n: sql<number>`count(*)::int` })
    .from(post)
    .where(and(eq(post.authorId, playerId), gte(post.createdAt, dayStart())));
  return n;
}

/** Posts one of your listings to the feed with a ready-made line. */
export async function createPost(tx: Tx, playerId: string, tradeId: number, template: string) {
  if (!(template in POST_TEMPLATES)) fail("badRequest", 400);
  await lockPlayer(tx, playerId);
  const [t] = await tx
    .select({ id: trade.id, ownerId: trade.ownerId, name: trade.name, count: trade.count, price: trade.price, marketId: trade.marketId, cityId: building.cityId })
    .from(trade)
    .innerJoin(building, eq(building.id, trade.marketId))
    .where(eq(trade.id, tradeId));
  if (!t || t.ownerId !== playerId) fail("tradeNotFound", 404);
  if (t.price <= 0 || t.count <= 0n) fail("notListed");
  if ((await postsToday(tx, playerId)) >= FREE_POSTS_PER_DAY) fail("postLimit");
  const [p] = await tx
    .insert(post)
    .values({
      authorId: playerId,
      tradeId: t.id,
      template: template as PostTemplate,
      name: t.name,
      price: t.price,
      count: t.count,
      marketId: t.marketId,
      cityId: t.cityId,
      country: cityCountry(t.cityId),
    })
    .returning({ id: post.id });
  return { id: p.id };
}

/** Promotions running now for the same audience as a post (they push the price up). */
async function runningFor(q: Q, p: { authorId: string; cityId: number | null; country: string | null }, audience: PromoAudience) {
  const live = gt(post.promoUntil, new Date());
  const same =
    audience === "city"
      ? and(eq(post.promoAudience, "city"), p.cityId == null ? sql`false` : eq(post.cityId, p.cityId))
      : audience === "country"
        ? and(eq(post.promoAudience, "country"), p.country == null ? sql`false` : eq(post.country, p.country))
        : and(eq(post.promoAudience, "followers"), eq(post.authorId, p.authorId));
  const [{ n }] = await q.select({ n: sql<number>`count(*)::int` }).from(post).where(and(live, same));
  return n;
}

async function followerCount(q: Q, shopId: string) {
  const [{ n }] = await q.select({ n: sql<number>`count(*)::int` }).from(follow).where(eq(follow.shopId, shopId));
  return n;
}

async function ownPost(q: Q, playerId: string, id: number) {
  const [p] = await q.select().from(post).where(eq(post.id, id));
  if (!p || p.authorId !== playerId) fail("postNotFound", 404);
  return p!;
}

/** What promoting a post costs for each audience, for `hours` hours. */
export async function promoQuote(q: Q, playerId: string, id: number, hours: number) {
  const p = await ownPost(q, playerId, id);
  const followers = await followerCount(q, playerId);
  const quote = async (a: PromoAudience) => {
    const running = await runningFor(q, p, a);
    return { cost: promoPrice(a, hours, running, followers), running };
  };
  return {
    hours,
    city: { ...(await quote("city")), name: cityName(p.cityId) },
    country: { ...(await quote("country")), name: p.country },
    followers: { ...(await quote("followers")), followers },
  };
}

/** Pays to pin a post near the top of feeds for 1 to 12 hours. */
export async function promotePost(tx: Tx, playerId: string, id: number, audience: PromoAudience, hours: number) {
  if (!["city", "country", "followers"].includes(audience)) fail("badRequest", 400);
  if (hours < PROMO.minHours || hours > PROMO.maxHours) fail("badRequest", 400);
  const me = await lockPlayer(tx, playerId);
  const p = await ownPost(tx, playerId, id);
  if (p.promoUntil && p.promoUntil > new Date()) fail("alreadyPromoted");
  const cost = promoPrice(audience, hours, await runningFor(tx, p, audience), await followerCount(tx, playerId));
  await charge(tx, me, cost);
  const until = new Date(Date.now() + hours * 3600_000);
  await tx
    .update(post)
    .set({ promoAudience: audience, promoUntil: until, promoCost: sql`${post.promoCost} + ${cost}` })
    .where(eq(post.id, id));
  return { cost, until };
}

const postCols = {
  id: post.id,
  authorId: post.authorId,
  tradeId: post.tradeId,
  template: post.template,
  name: post.name,
  price: post.price,
  count: post.count,
  marketId: post.marketId,
  market: building.name,
  cityId: post.cityId,
  createdAt: post.createdAt,
  promoAudience: post.promoAudience,
  promoUntil: post.promoUntil,
  // The listing as it is now: still on sale, and at what price.
  livePrice: sql<number | null>`(select price from trade where id = ${post.tradeId} and count > 0)`,
  liveCount: sql<number | null>`(select count from trade where id = ${post.tradeId})::float8`,
};
type PostRow = Awaited<ReturnType<typeof selectPosts>>[number];
const selectPosts = (q: Q) => q.select(postCols).from(post).leftJoin(building, eq(building.id, post.marketId));

async function decorate(q: Q, viewerId: string, rows: PostRow[]) {
  const ids = [...new Set(rows.map((r) => r.authorId))];
  const [authors, stats, following] = await Promise.all([
    ids.length ? q.select({ id: player.id, nickname: player.nickname, avatar: player.avatar, createdAt: player.createdAt }).from(player).where(inArray(player.id, ids)) : [],
    sellerStats(q, ids),
    ids.length ? q.select({ id: follow.shopId }).from(follow).where(and(eq(follow.followerId, viewerId), inArray(follow.shopId, ids))) : [],
  ]);
  const byId = new Map(authors.map((a) => [a.id, a]));
  const followed = new Set(following.map((f) => f.id));
  return (r: PostRow, slot: "promoted" | "newShop" | "organic" = "organic") => {
    const a = byId.get(r.authorId);
    const s = stats.get(r.authorId) ?? { sales: 0, sold: 0, rating: null, ratings: 0 };
    return {
      id: r.id,
      template: r.template,
      name: r.name,
      price: r.price,
      count: Number(r.count),
      tradeId: r.tradeId,
      marketId: r.marketId,
      market: r.market,
      city: cityName(r.cityId),
      createdAt: r.createdAt,
      onSale: r.livePrice != null && r.livePrice > 0,
      livePrice: r.livePrice,
      liveCount: r.liveCount ?? 0,
      slot,
      promoted: slot === "promoted",
      author: { id: r.authorId, nickname: a?.nickname ?? "", avatar: a?.avatar ?? "", createdAt: a?.createdAt, following: followed.has(r.authorId), ...s },
    };
  };
}

/**
 * The Bazaar feed: posts from shops you follow and from your city, newest
 * first, with promoted posts pinned in a few slots and every 4th slot given to
 * a new or small shop so new sellers get seen too.
 */
export async function feed(q: Q, playerId: string) {
  const { cityId, country } = await viewerPlace(q, playerId);
  const now = new Date();
  const followedSql = sql`(select shop_id from follow where follower_id = ${playerId})`;
  const notMine = ne(post.authorId, playerId);

  const promoted = await selectPosts(q)
    .where(
      and(
        notMine,
        gt(post.promoUntil, now),
        or(
          cityId != null ? and(eq(post.promoAudience, "city"), eq(post.cityId, cityId)) : undefined,
          country != null ? and(eq(post.promoAudience, "country"), eq(post.country, country)) : undefined,
          and(eq(post.promoAudience, "followers"), sql`${post.authorId} in ${followedSql}`),
        ),
      ),
    )
    // Rotate between promoted posts so each one gets its turn on top.
    .orderBy(sql`random()`)
    .limit(PROMO.slots.length);
  const taken = promoted.map((p) => p.id);
  const skip = taken.length ? notInArray(post.id, taken) : undefined;

  const recent = new Date(Date.now() - 3 * 86400_000);
  const organic = await selectPosts(q)
    .where(
      and(
        notMine,
        skip,
        gte(post.createdAt, recent),
        or(sql`${post.authorId} in ${followedSql}`, cityId != null ? eq(post.cityId, cityId) : undefined),
      ),
    )
    .orderBy(desc(post.createdAt))
    .limit(40);
  const organicIds = organic.map((p) => p.id);

  // New or small shops nearby (same country), given every 4th slot.
  const newSince = new Date(Date.now() - PROMO.newShopDays * 86400_000);
  const small = sql`(select count(*) from ${marketOrder} o where o.seller_id = ${post.authorId}) < ${PROMO.newShopSales}`;
  const young = sql`(select created_at from player where id = ${post.authorId}) > ${newSince}`;
  const fresh = await selectPosts(q)
    .where(
      and(
        notMine,
        skip,
        organicIds.length ? notInArray(post.id, organicIds) : undefined,
        gte(post.createdAt, recent),
        country != null ? eq(post.country, country) : undefined,
        or(small, young),
      ),
    )
    .orderBy(desc(post.createdAt))
    .limit(10);
  const show = await decorate(q, playerId, [...promoted, ...organic, ...fresh]);
  const items = mixFeed(promoted, fresh, organic).map((x) => show(x.post, x.slot));
  return { city: cityName(cityId), items };
}

/** Your posts, and how many you can still make today. */
export async function myPosts(q: Q, playerId: string) {
  const rows = await selectPosts(q).where(eq(post.authorId, playerId)).orderBy(desc(post.createdAt)).limit(20);
  const show = await decorate(q, playerId, rows);
  const left = Math.max(0, FREE_POSTS_PER_DAY - (await postsToday(q, playerId)));
  return {
    left,
    perDay: FREE_POSTS_PER_DAY,
    posts: rows.map((r) => ({ ...show(r), promoAudience: r.promoAudience, promoUntil: r.promoUntil })),
  };
}

