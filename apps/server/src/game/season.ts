import { and, asc, desc, eq, gt, sql } from "drizzle-orm";
import { BOARDS, prizeFor, previousSeasonId, SEASON_PRIZES, seasonEnd, seasonId, type Board } from "@package/game";
import type { Q, Tx } from "../db";
import { job, player, seasonPrize, seasonScore } from "../db/schema";
import { notify, toPlayers } from "./events";
import { onJob } from "./jobs";

// Weekly seasons: scores per player per week, leaderboards, and gems for the
// top 10 of each board when the week ends (Monday 00:00 Moscow time).

const scoreCol = (board: Board) =>
  board === "orders" ? seasonScore.points : board === "raids" ? seasonScore.raided : board === "defense" ? seasonScore.held : seasonScore.growth;

async function bump(tx: Tx, playerId: string, set: { points?: number; wins?: number; growth?: number; raided?: number; held?: number }) {
  const season = seasonId(Date.now());
  const points = set.points ?? 0;
  const wins = set.wins ?? 0;
  const growth = BigInt(set.growth ?? 0);
  const raided = BigInt(set.raided ?? 0);
  const held = set.held ?? 0;
  await tx
    .insert(seasonScore)
    .values({ season, playerId, points, wins, growth, raided, held })
    .onConflictDoUpdate({
      target: [seasonScore.season, seasonScore.playerId],
      set: {
        points: sql`${seasonScore.points} + ${points}`,
        wins: sql`${seasonScore.wins} + ${wins}`,
        growth: sql`${seasonScore.growth} + ${growth}`,
        raided: sql`${seasonScore.raided} + ${raided}`,
        held: sql`${seasonScore.held} + ${held}`,
        updatedAt: new Date(),
      },
    });
}

/** Experience earned counts on the Growth board (losses, from demolishing, don't). */
export const addGrowth = (tx: Tx, playerId: string, exp: number) => (exp > 0 ? bump(tx, playerId, { growth: exp }) : undefined);
/** A city order won. */
export const addWin = (tx: Tx, playerId: string, points: number) => bump(tx, playerId, { points, wins: 1 });
/** Dollars stolen in a raid (the Raids board). */
export const addRaided = (tx: Tx, playerId: string, dollars: number) => bump(tx, playerId, { raided: Math.floor(dollars) });
/** A raid held off (the Defense board). */
export const addHeld = (tx: Tx, playerId: string) => bump(tx, playerId, { held: 1 });

/** Top of a board, best first. Ties go to whoever got there first. */
async function top(q: Q, season: string, board: Board, limit: number) {
  const score = scoreCol(board);
  const rows = await q
    .select({
      id: player.id,
      nickname: player.nickname,
      avatar: player.avatar,
      level: player.level,
      score,
      wins: seasonScore.wins,
    })
    .from(seasonScore)
    .innerJoin(player, eq(player.id, seasonScore.playerId))
    .where(and(eq(seasonScore.season, season), gt(score, sql`0`)))
    .orderBy(desc(score), asc(seasonScore.updatedAt))
    .limit(limit);
  return rows.map((r, i) => ({ ...r, score: Number(r.score), place: i + 1 }));
}

/** A board for the current season, with your own place and last season's winners. */
export async function leaderboard(q: Q, playerId: string, board: Board) {
  const now = Date.now();
  const season = seasonId(now);
  const score = scoreCol(board);
  const [rows, [mine], last] = await Promise.all([
    top(q, season, board, 50),
    q
      .select({ score, updatedAt: seasonScore.updatedAt, wins: seasonScore.wins })
      .from(seasonScore)
      .where(and(eq(seasonScore.season, season), eq(seasonScore.playerId, playerId))),
    q
      .select({ place: seasonPrize.place, score: seasonPrize.score, gems: seasonPrize.gems, nickname: player.nickname, avatar: player.avatar, id: player.id })
      .from(seasonPrize)
      .innerJoin(player, eq(player.id, seasonPrize.playerId))
      .where(and(eq(seasonPrize.season, previousSeasonId(now)), eq(seasonPrize.board, board)))
      .orderBy(asc(seasonPrize.place))
      .limit(3),
  ]);
  let me: { place: number; score: number; wins: number } | null = null;
  if (mine && Number(mine.score) > 0) {
    const [{ n }] = await q
      .select({ n: sql<number>`count(*)::int` })
      .from(seasonScore)
      .where(
        and(
          eq(seasonScore.season, season),
          sql`(${score} > ${mine.score} or (${score} = ${mine.score} and ${seasonScore.updatedAt} < ${mine.updatedAt}))`,
        ),
      );
    me = { place: n + 1, score: Number(mine.score), wins: mine.wins };
  }
  return { season, endsAt: new Date(seasonEnd(now)), board, rows, me, prizes: SEASON_PRIZES, last };
}

/** Pays out a finished season. Safe to run twice: places already paid are skipped. */
export async function closeSeason(tx: Tx, season: string) {
  const paid: { board: Board; place: number; playerId: string; gems: number }[] = [];
  for (const b of BOARDS) {
    const rows = await top(tx, season, b.id, SEASON_PRIZES.length);
    for (const r of rows) {
      const gems = prizeFor(r.place);
      const [won] = await tx
        .insert(seasonPrize)
        .values({ season, board: b.id, place: r.place, playerId: r.id, score: r.score, gems })
        .onConflictDoNothing()
        .returning({ place: seasonPrize.place });
      if (!won) continue;
      await tx.update(player).set({ gems: sql`${player.gems} + ${BigInt(gems)}` }).where(eq(player.id, r.id));
      paid.push({ board: b.id, place: r.place, playerId: r.id, gems });
    }
  }
  return paid;
}

/** Runs at the end of each season, then waits for the next one. */
onJob("seasonClose", async (tx, fx, _payload, row) => {
  const season = seasonId(row.runAt.getTime() - 1);
  const paid = await closeSeason(tx, season);
  for (const p of paid) {
    const b = BOARDS.find((x) => x.id === p.board)!;
    fx.push(() => notify(p.playerId, `🏆 Place ${p.place} this week`, `${b.emoji} ${b.title}: you won ${p.gems} 💎`));
  }
  fx.push(() => toPlayers("seasonEnded", { season }));
  return new Date(seasonEnd(Date.now()));
});

/** Makes sure the season job exists (never moves one that's already due). */
export async function ensureSeasonJob(tx: Tx) {
  await tx
    .insert(job)
    .values({ kind: "seasonClose", key: "season:close", runAt: new Date(seasonEnd(Date.now())) })
    .onConflictDoNothing({ target: job.key });
}
