import { and, desc, eq, gt, gte, inArray, isNotNull, isNull, lt, lte, sql } from "drizzle-orm";
import { CONTRACT, draftContract, itemByName, MARKET_REACH_M, seasonEnd, unlocked } from "@package/game";
import type { Q, Tx } from "../db";
import { building, contract, entity, job, player, truck } from "../db/schema";
import { fail } from "../http";
import { playAreas } from "./area";
import { notify, toPlayers } from "./events";
import { onJob } from "./jobs";
import { credit, giveExperience, lockPlayer } from "./player";
import { addWin } from "./season";
import type { Effects } from "./tx";

// City orders: every hour the city asks for goods at a few markets in the play
// area. Players race trucks there; the first truck to arrive with enough of the
// goods before the order closes wins the reward, experience and season points.
// Late or short trucks just leave their goods in the market, as a normal delivery.

const ROUND_KEY = "contracts:round";
const KEEP_MS = 7 * 24 * 3600_000;

const pt = (lat: number, lng: number) =>
  sql`extensions.st_setsrid(extensions.st_makepoint(${lng}, ${lat}), 4326)::extensions.geography`;

/** Posts a round of orders at random markets in the play area that don't have one open. */
export async function postRound(tx: Tx, fx: Effects, now = new Date(), random = Math.random) {
  const areas = await playAreas();
  // No play area (the whole world): markets near players instead.
  const inArea = areas.length
    ? sql.join(
        areas.map((a) => sql`extensions.st_dwithin(${entity.geog}, ${pt(a.lat, a.lng)}, ${a.radiusM})`),
        sql` or `,
      )
    : sql`exists (select 1 from entity p where p.kind = 'player' and extensions.st_dwithin(p.geog, ${entity.geog}, ${MARKET_REACH_M}))`;
  const markets = await tx
    .select({ id: entity.id })
    .from(entity)
    .innerJoin(building, eq(building.id, entity.id))
    .where(
      and(
        eq(entity.kind, "market"),
        isNotNull(building.name),
        sql`(${inArea})`,
        sql`not exists (select 1 from contract c where c.market_id = ${entity.id} and c.winner_id is null and c.ends_at > ${now})`,
      ),
    )
    .orderBy(sql`random()`)
    .limit(CONTRACT.perRound);
  const endsAt = new Date(now.getTime() + CONTRACT.openMs);
  const posted = markets.length
    ? await tx
        .insert(contract)
        .values(
          markets.map((m) => {
            const d = draftContract(random);
            return { marketId: m.id, ...d, reward: BigInt(d.reward), postedAt: now, endsAt };
          }),
        )
        .returning({ id: contract.id })
    : [];
  await tx.delete(contract).where(lt(contract.endsAt, new Date(now.getTime() - KEEP_MS)));
  if (posted.length) fx.push(() => toPlayers("contractsChanged", { posted: posted.length }));
  return posted.map((p) => p.id);
}

onJob("contractRound", async (tx, fx) => {
  await postRound(tx, fx);
  return new Date(Date.now() + CONTRACT.everyMs);
});

/** Makes sure the hourly round job exists (posts the first round right away). */
export async function ensureContractJob(tx: Tx) {
  await tx
    .insert(job)
    .values({ kind: "contractRound", key: ROUND_KEY, runAt: new Date() })
    .onConflictDoNothing({ target: job.key });
}

const contractCols = {
  id: contract.id,
  marketId: contract.marketId,
  resource: contract.resource,
  count: contract.count,
  reward: contract.reward,
  points: contract.points,
  exp: contract.exp,
  postedAt: contract.postedAt,
  endsAt: contract.endsAt,
  winnerId: contract.winnerId,
  wonAt: contract.wonAt,
  market: building.name,
  lat: entity.lat,
  lng: entity.lng,
};
const selectContracts = (q: Q) =>
  q.select(contractCols).from(contract).innerJoin(entity, eq(entity.id, contract.marketId)).innerJoin(building, eq(building.id, contract.marketId));

/** Open orders with who's racing for them, and the latest winners. */
export async function contracts(q: Q, playerId: string) {
  const now = new Date();
  const [open, won] = await Promise.all([
    selectContracts(q).where(and(isNull(contract.winnerId), gt(contract.endsAt, now))).orderBy(contract.endsAt),
    q
      .select({ ...contractCols, nickname: player.nickname, avatar: player.avatar })
      .from(contract)
      .innerJoin(entity, eq(entity.id, contract.marketId))
      .innerJoin(building, eq(building.id, contract.marketId))
      .innerJoin(player, eq(player.id, contract.winnerId))
      .orderBy(desc(contract.wonAt))
      .limit(10),
  ]);
  const racing = open.length
    ? await q
        .select({ contractId: truck.contractId, ownerId: entity.ownerId, arrivesAt: entity.arrivesAt })
        .from(truck)
        .innerJoin(entity, eq(entity.id, truck.id))
        .where(inArray(truck.contractId, open.map((c) => c.id)))
    : [];
  return {
    open: open.map((c) => {
      const trucks = racing.filter((r) => r.contractId === c.id);
      const mine = trucks.filter((r) => r.ownerId === playerId).map((r) => r.arrivesAt!.getTime());
      return {
        ...c,
        racers: new Set(trucks.map((r) => r.ownerId)).size,
        myEta: mine.length ? new Date(Math.min(...mine)) : null,
      };
    }),
    won: won.map((c) => ({ ...c, mine: c.winnerId === playerId })),
    seasonEndsAt: new Date(seasonEnd(now.getTime())),
  };
}

/**
 * An open order this delivery fills (same market and goods, enough of them, there
 * before it closes), soonest to close first. Any truck that fits races for it, so
 * players don't have to start from the order to take part.
 */
export async function matchingContract(q: Q, marketId: number, resource: string, count: bigint | number, arrivesAt: Date) {
  const [c] = await q
    .select({ id: contract.id })
    .from(contract)
    .where(
      and(
        eq(contract.marketId, marketId),
        eq(contract.resource, resource),
        isNull(contract.winnerId),
        gte(contract.endsAt, arrivesAt),
        lte(contract.count, Number(count)),
      ),
    )
    .orderBy(contract.endsAt)
    .limit(1);
  return c?.id ?? null;
}

/** Checks a truck can race for an order before it leaves (so nobody pays for a race they can't win). */
export async function checkContract(q: Q, id: number, to: { id: number }, resource: string, count: number, arrivesAt: Date) {
  const [c] = await q.select().from(contract).where(eq(contract.id, id));
  if (!c) fail("contractNotFound", 404);
  if (c!.winnerId || c!.endsAt <= new Date()) fail("contractClosed");
  if (c!.marketId !== to.id) fail("contractWrongMarket");
  if (c!.resource !== resource) fail("contractWrongGoods");
  if (count < c!.count) fail("contractTooFew");
  if (arrivesAt > c!.endsAt) fail("contractTooLate");
}

/**
 * A racing truck reached a market. If it's the first one in with the goods before
 * the order closed, its owner wins. Returns how much of the cargo is left over
 * (it stays in the market as the owner's stock).
 */
export async function deliverContract(
  tx: Tx,
  fx: Effects,
  t: { id: number; contractId: number | null; ownerId: string | null; resource: string; count: bigint; arrivesAt: Date | null },
  marketId: number,
): Promise<bigint> {
  if (!t.ownerId) return t.count;
  // Only players who have city orders open race for one they didn't pick.
  const [owner] = t.ownerId ? await tx.select({ level: player.level }).from(player).where(eq(player.id, t.ownerId)) : [];
  const contractId =
    t.contractId ?? (owner && unlocked("orders", owner.level) ? await matchingContract(tx, marketId, t.resource, t.count, t.arrivesAt ?? new Date()) : null);
  if (!contractId) return t.count;
  const [c] = await tx.select().from(contract).where(eq(contract.id, contractId)).for("update");
  const ownerId = t.ownerId;
  if (!c) return t.count;
  const arrived = t.arrivesAt ?? new Date();
  const ok =
    !c.winnerId && arrived <= c.endsAt && c.marketId === marketId && c.resource === t.resource && t.count >= BigInt(c.count);
  const emoji = itemByName.get(c.resource)?.emoji ?? c.resource;
  if (!ok) {
    if (c.winnerId && c.winnerId !== ownerId) {
      const [w] = await tx.select({ nickname: player.nickname }).from(player).where(eq(player.id, c.winnerId));
      fx.push(() => notify(ownerId, "🏁 Too late", `${w?.nickname ?? "Someone"} got there first with ${c.count} ${emoji}. Your goods wait in the market.`));
    } else if (!c.winnerId) {
      fx.push(() => notify(ownerId, "🏁 Order closed", `The city order for ${c.count} ${emoji} closed before your truck arrived. Your goods wait in the market.`));
    }
    return t.count;
  }
  await tx.update(contract).set({ winnerId: ownerId, wonAt: arrived }).where(eq(contract.id, c.id));
  const p = await lockPlayer(tx, ownerId);
  await credit(tx, ownerId, c.reward);
  await giveExperience(tx, p, c.exp, fx);
  await addWin(tx, ownerId, c.points);
  fx.push(() => notify(ownerId, "🏁 You won the city order!", `${c.count} ${emoji} delivered first: +$${c.reward} and ${c.points} season points`));
  fx.push(() => toPlayers("contractWon", { id: c.id, winner: p.nickname, winnerId: ownerId, resource: c.resource, count: c.count }));
  return t.count - BigInt(c.count);
}
