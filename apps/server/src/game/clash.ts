import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { CLASH, RAID, UNITS, UNIT_TYPES, itemByName, distance, groupAttack, healStep, inContact, takeHits, type Coords, type Stack } from "@package/game";
import type { Tx } from "../db";
import { crew, entity, player, raid, unit } from "../db/schema";
import { notify, toAreas, toUser } from "./events";
import { addToBuilding } from "./inventory";
import { credit } from "./player";
import { crewCols, crewNow, endCrew, fallbackPost, publicCrew, toStack } from "./pvp";
import { refresh } from "./sync";
import type { Effects } from "./tx";

/**
 * Fights in the open (rules in packages/game/src/raid.ts, CLASH). On the server
 * tick, every CLASH.roundMs each group of units hits its nearest hostile group
 * in reach: groups standing in the open, groups on the move, and the units
 * stationed at buildings. Each unit has its own health; the dead are gone.
 * Units at buildings heal a little every minute.
 */

type Group = {
  key: string;
  ownerId: string;
  at: Coords;
  post: boolean;
  /** The crew entity, for groups in the open or on the move. */
  crew?: Parameters<typeof publicCrew>[0] & { raidId: number | null; defenderId: string | null; carried: { goods: { name: string; count: number }[]; cash: number } | null };
  buildingId?: number;
};

/** Cells of about 450 m, so a group only checks its own and the 8 around it. */
const BUCKET = 0.004;
const bucket = (p: Coords) => [Math.floor(p.lat / BUCKET), Math.floor(p.lng / (BUCKET * 1.8))] as const;

/** Which group each group hits this round: its nearest hostile in reach. */
export function pickTargets(groups: Group[]) {
  const grid = new Map<string, Group[]>();
  for (const g of groups) {
    const [y, x] = bucket(g.at);
    const k = `${y}:${x}`;
    (grid.get(k) ?? grid.set(k, []).get(k)!).push(g);
  }
  const targets = new Map<string, Group>();
  for (const g of groups) {
    const [y, x] = bucket(g.at);
    let best: Group | null = null;
    let bestM = Infinity;
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++)
        for (const o of grid.get(`${y + dy}:${x + dx}`) ?? []) {
          if (o.ownerId === g.ownerId) continue;
          const m = distance(g.at, o.at);
          // Once either side reaches the other, both fight.
          if (!inContact(g.post, o.post, m)) continue;
          if (m < bestM) [best, bestM] = [o, m];
        }
    if (best) targets.set(g.key, best);
  }
  return targets;
}

/** Pairs of players already told they're fighting, and when. */
const alerted = new Map<string, number>();
let roundClock = 0;
let healClock = 0;

/** Runs on every tick: a round of blows every CLASH.roundMs, healing every minute. */
export async function advanceClashes(tx: Tx, fx: Effects, dtMs: number, now = Date.now()) {
  roundClock += dtMs;
  healClock += dtMs;
  let fought = new Set<number>();
  if (roundClock >= CLASH.roundMs) {
    roundClock %= CLASH.roundMs;
    fought = await clashRound(tx, fx, now);
  }
  if (healClock >= 60_000) {
    healClock %= 60_000;
    await healPosts(tx, fought);
  }
}

/** Every group with units: the crews where they are now, and the buildings with units stationed. */
async function loadGroups(tx: Tx, now: number) {
  const crews = await tx
    .select({ ...crewCols, raidId: crew.raidId, defenderId: crew.defenderId, carried: crew.loot })
    .from(entity)
    .innerJoin(crew, eq(crew.id, entity.id))
    .where(and(eq(entity.kind, "crew"), sql`exists (select 1 from ${unit} where ${unit.crewId} = ${entity.id})`));
  const posts = await tx
    .selectDistinct({ buildingId: unit.buildingId, ownerId: unit.ownerId, lat: entity.lat, lng: entity.lng })
    .from(unit)
    .innerJoin(entity, eq(entity.id, unit.buildingId))
    .where(isNotNull(unit.buildingId));
  const groups: Group[] = [];
  for (const c of crews) if (c.ownerId) groups.push({ key: `c${c.id}`, ownerId: c.ownerId, at: crewNow(c, now), post: false, crew: c });
  for (const p of posts) groups.push({ key: `b${p.buildingId}`, ownerId: p.ownerId, at: { lat: p.lat, lng: p.lng }, post: true, buildingId: p.buildingId! });
  return groups;
}

const placeOf = (g: Group) => (g.post ? eq(unit.buildingId, g.buildingId!) : eq(unit.crewId, g.crew!.id));

/** One round: everyone in reach of a hostile hits it, all at once. Returns the buildings that fought. */
export async function clashRound(tx: Tx, fx: Effects, now = Date.now()) {
  const groups = await loadGroups(tx, now);
  const targets = pickTargets(groups);
  const fought = new Set<number>();
  if (!targets.size) return fought;
  const byKey = new Map(groups.map((g) => [g.key, g]));
  const involved = new Set<string>();
  for (const [k, t] of targets) involved.add(k).add(t.key);

  // Everyone's units as they stand before the round (locked), so the blows land at once.
  const rows = await tx
    .select({ id: unit.id, type: unit.type, hp: unit.hp, buildingId: unit.buildingId, crewId: unit.crewId })
    .from(unit)
    .where(
      inArray(
        unit.ownerId,
        [...new Set([...involved].map((k) => byKey.get(k)!.ownerId))],
      ),
    )
    .for("update");
  const unitsOf = new Map<string, typeof rows>();
  for (const r of rows) {
    const k = r.buildingId != null ? `b${r.buildingId}` : `c${r.crewId}`;
    if (!involved.has(k)) continue;
    (unitsOf.get(k) ?? unitsOf.set(k, []).get(k)!).push(r);
  }

  const damage = new Map<string, number>();
  /** Who hit each group how hard, for the loot of a crew that falls. */
  const blows = new Map<string, Map<string, number>>();
  const hits: { from: Coords; to: Coords }[] = [];
  for (const [k, t] of targets) {
    const g = byKey.get(k)!;
    const blow = groupAttack((unitsOf.get(k) ?? []).map((u) => u.type), g.post);
    if (blow <= 0) continue;
    damage.set(t.key, (damage.get(t.key) ?? 0) + blow);
    const by = blows.get(t.key) ?? blows.set(t.key, new Map()).get(t.key)!;
    by.set(g.ownerId, (by.get(g.ownerId) ?? 0) + blow);
    hits.push({ from: g.at, to: t.at });
  }

  const dead: number[] = [];
  const hurt: { id: number; hp: number }[] = [];
  for (const [k, d] of damage) {
    const r = takeHits(unitsOf.get(k) ?? [], d);
    dead.push(...r.dead);
    hurt.push(...r.hurt);
  }
  if (dead.length) await tx.delete(unit).where(inArray(unit.id, dead));
  if (hurt.length)
    await tx.execute(
      sql`update unit set hp = v.hp from (values ${sql.join(
        hurt.map((h) => sql`(${h.id}::bigint, ${h.hp}::int)`),
        sql`, `,
      )}) as v(id, hp) where unit.id = v.id`,
    );

  // What's left of everyone who fought, for the map.
  const left = await tx
    .select({ buildingId: unit.buildingId, crewId: unit.crewId, type: unit.type, count: sql<number>`count(*)::int`.mapWith(Number), hp: sql<number>`sum(${unit.hp})::int`.mapWith(Number) })
    .from(unit)
    .where(
      inArray(
        unit.ownerId,
        [...new Set([...involved].map((k) => byKey.get(k)!.ownerId))],
      ),
    )
    .groupBy(unit.buildingId, unit.crewId, unit.type);
  const groupsLeft = new Map<string, { units: Stack; hp: number }>();
  for (const r of left) {
    const k = r.buildingId != null ? `b${r.buildingId}` : `c${r.crewId}`;
    if (!involved.has(k)) continue;
    const g = groupsLeft.get(k) ?? { units: {}, hp: 0 };
    Object.assign(g.units, toStack([r]));
    g.hp += r.hp;
    groupsLeft.set(k, g);
  }

  const posts: { buildingId: number; ownerId: string; lat: number; lng: number; units: Stack; hp: number }[] = [];
  const owners = new Set<string>();
  for (const k of involved) {
    const g = byKey.get(k)!;
    owners.add(g.ownerId);
    const after = groupsLeft.get(k) ?? { units: {}, hp: 0 };
    if (g.post) {
      fought.add(g.buildingId!);
      posts.push({ buildingId: g.buildingId!, ownerId: g.ownerId, lat: g.at.lat, lng: g.at.lng, ...after });
      continue;
    }
    const c = g.crew!;
    if (UNIT_TYPES.every((t) => !after.units[t])) {
      // Wiped out.
      if (c.raidId) {
        const raidId = c.raidId;
        await tx.update(raid).set({ status: "lost" }).where(eq(raid.id, raidId));
        const summary = { raidId, targetId: c.targetId, outcome: "lost" };
        fx.push(() => toUser(g.ownerId, "raidDone", { ...summary, side: "attacker" }));
        if (c.defenderId) {
          const d = c.defenderId;
          fx.push(() => toUser(d, "raidDone", { ...summary, side: "defender" }));
          fx.push(() => refresh(d));
        }
      }
      if (c.carried && (c.carried.cash > 0 || c.carried.goods.length)) {
        const [killer] = [...(blows.get(k) ?? [])].sort((x, y) => y[1] - x[1])[0] ?? [];
        if (killer) await dropLoot(tx, fx, killer, c.carried);
      }
      await endCrew(tx, fx, c);
      continue;
    }
    const shown = { ...publicCrew({ ...c, units: after.units, loot: !!c.carried }), hp: after.hp };
    fx.push(() => toAreas([g.at], "crewChanged", shown));
  }
  fx.push(() => toAreas(hits.flatMap((h) => [h.from, h.to]), "unitsHit", { hits, posts, dead: dead.length }));
  for (const o of owners) fx.push(() => refresh(o));

  await alertNewFights(tx, fx, [...targets].map(([k, t]) => [byKey.get(k)!, t] as const), now);
  return fought;
}

/** The killer of a crew carrying loot takes its share of it, to their workbench or a storage. */
async function dropLoot(tx: Tx, fx: Effects, killerId: string, loot: { goods: { name: string; count: number }[]; cash: number }) {
  const cash = Math.floor(loot.cash * RAID.killerLoot);
  const goods = loot.goods.map((g) => ({ name: g.name, count: Math.floor(g.count * RAID.killerLoot) })).filter((g) => g.count > 0);
  if (cash > 0) await credit(tx, killerId, cash);
  const store = goods.length ? await fallbackPost(tx, killerId) : null;
  if (store) for (const g of goods) await addToBuilding(tx, store.id, g.name, g.count);
  const got = [store ? goods.map((g) => `${g.count} ${itemByName.get(g.name)?.emoji ?? g.name}`).join(" ") : "", cash ? `$${cash}` : ""].filter(Boolean).join(" and ");
  if (got) fx.push(() => notify(killerId, "💰 Loot taken", `Your units wiped out a raid crew and took ${got}.`));
}

/** Tells both players when their units start fighting each other (once in a while per pair). */
async function alertNewFights(tx: Tx, fx: Effects, pairs: (readonly [Group, Group])[], now: number) {
  const fresh = new Map<string, [string, string, Coords]>();
  for (const [a, b] of pairs) {
    const [x, y] = [a.ownerId, b.ownerId].sort();
    const k = `${x}|${y}`;
    if (now - (alerted.get(k) ?? 0) < CLASH.alertEveryMs || fresh.has(k)) continue;
    fresh.set(k, [x, y, b.at]);
  }
  if (!fresh.size) return;
  const ids = [...new Set([...fresh.values()].flatMap(([x, y]) => [x, y]))];
  const names = new Map((await tx.select({ id: player.id, nickname: player.nickname }).from(player).where(inArray(player.id, ids))).map((p) => [p.id, p.nickname]));
  for (const [k, [x, y]] of fresh) {
    alerted.set(k, now);
    fx.push(() => notify(x, "⚔️ Your units are fighting", `They ran into ${names.get(y) ?? "a rival"}'s units.`));
    fx.push(() => notify(y, "⚔️ Your units are fighting", `They ran into ${names.get(x) ?? "a rival"}'s units.`));
  }
  // Forget pairs long done, so the map doesn't grow forever.
  if (alerted.size > 5_000) for (const [k, t] of alerted) if (now - t > CLASH.alertEveryMs) alerted.delete(k);
}

/** Units stationed at buildings heal a little, unless their building fought this round. */
export async function healPosts(tx: Tx, fought: Set<number> = new Set()) {
  const max = sql.join(UNIT_TYPES.map((t) => sql`when ${t} then ${UNITS[t].hp}`), sql` `);
  const step = sql.join(UNIT_TYPES.map((t) => sql`when ${t} then ${healStep(t)}`), sql` `);
  await tx.execute(sql`
    update unit set hp = least(case type ${max} else hp end, hp + case type ${step} else 0 end)
    where building_id is not null and hp < case type ${max} else hp end
    ${fought.size ? sql`and building_id not in (${sql.join([...fought].map((b) => sql`${b}`), sql`, `)})` : sql``}
  `);
}

export const resetClashClock = () => {
  roundClock = 0;
  healClock = 0;
  alerted.clear();
};
