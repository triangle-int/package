import { and, asc, count, desc, eq, gt, inArray, or, sql } from "drizzle-orm";
import {
  CRAFT_QUEUE,
  FIGHT_COOLDOWN_MS,
  MAX_CONTROL,
  NEGLECT_MS,
  NEW_PLAYER_SHIELD_MS,
  SAME_OWNER_PER_DAY,
  SHIELD_BUSINESSES,
  SQUADS_PER_DAY,
  SQUAD_SIZE,
  TROPHIES,
  TROPHY_CHANCE,
  WORKSHOP_MAX_LEVEL,
  businessTotalExp,
  cardOf,
  controlNow,
  craftable,
  distance,
  fight,
  fighterByName,
  guardSlots,
  squadSeconds,
  staffDef,
  workshopUpgradeCost,
  type Card,
} from "@package/game";
import type { Q, Tx } from "../db";
import { building, craft, entity, fightLog, fighter, player, squad } from "../db/schema";
import { fail } from "../http";
import { getBuilding, lockBuilding, pointAt, publicOwner, routeInBox, routeTo, selectBuildings, type Bounds, type Building } from "./entities";
import { notify, toAreas, toUser } from "./events";
import { buildingStock, takeFromBuilding } from "./inventory";
import { onJob, schedule } from "./jobs";
import { charge, getPlayer, giveExperience, lockPlayer, type Player } from "./player";
import { roadRoute } from "./router";
import { refresh } from "./sync";
import type { Effects } from "./tx";

/**
 * Takeovers. Workshops turn factory resources into fighters; owners station
 * fighters as guards in their businesses; a squad of up to 5 drives the roads
 * to a rival's business and fights its guards on arrival (fight() in
 * @package/game). Dead fighters are gone for good. A won fight takes one of
 * the business's 3 control points; at 0 the business changes hands.
 */

const DAY_MS = 24 * 3600_000;
const craftKey = (id: number) => `craft:${id}`;
const squadKey = (id: number) => `squad:${id}`;

// ---- Workshop ---------------------------------------------------------------------

export async function getWorkshop(q: Q, playerId: string, id: number) {
  const w = await getBuilding(q, id);
  if (!w || w.kind !== "workshop" || w.ownerId !== playerId) fail("workshopNotFound", 404);
  const [stock, queue] = await Promise.all([
    buildingStock(q, [w!.id]),
    q.select().from(craft).where(eq(craft.workshopId, w!.id)).orderBy(asc(craft.doneAt)),
  ]);
  return { workshop: w!, stock, queue, upgradeCost: w!.level < WORKSHOP_MAX_LEVEL ? workshopUpgradeCost(w!.level) : null };
}

export async function upgradeWorkshop(tx: Tx, fx: Effects, playerId: string, id: number) {
  const p = await lockPlayer(tx, playerId);
  const w = await lockBuilding(tx, id, p.id, "workshop");
  if (w.level >= WORKSHOP_MAX_LEVEL) fail("maxLevelReached");
  await charge(tx, p, workshopUpgradeCost(w.level));
  await tx.update(entity).set({ level: w.level + 1 }).where(eq(entity.id, w.id));
  fx.push(() => toAreas([w], "buildingsChanged", { ids: [w.id] }));
  return { ...w, level: w.level + 1 };
}

/** Queues a fighter: takes its recipe from the workshop's stock now; it's done after the ones before it. */
export async function craftFighter(tx: Tx, playerId: string, id: number, name: string) {
  const p = await lockPlayer(tx, playerId);
  const w = await lockBuilding(tx, id, p.id, "workshop");
  const def = fighterByName.get(name);
  if (!def || def.kind !== "crafted") fail("invalid_fighter", 400);
  if (def!.tier > w.level) fail("workshopLevelTooLow");
  const queue = await tx.select().from(craft).where(eq(craft.workshopId, w.id)).orderBy(desc(craft.doneAt));
  if (queue.length >= CRAFT_QUEUE) fail("craftQueueFull");
  for (const r of def!.recipe) await takeFromBuilding(tx, w.id, r.resource, r.count);
  const start = Math.max(Date.now(), queue[0]?.doneAt.getTime() ?? 0);
  const doneAt = new Date(start + def!.craftMinutes * 60_000);
  const [c] = await tx.insert(craft).values({ workshopId: w.id, ownerId: p.id, name, doneAt }).returning();
  await schedule(tx, "craftDone", craftKey(c.id), doneAt, { craftId: c.id });
  return c;
}

onJob("craftDone", async (tx, fx, { craftId }) => {
  const [c] = await tx.delete(craft).where(eq(craft.id, craftId)).returning();
  if (!c) return;
  await tx.insert(fighter).values({ ownerId: c.ownerId, name: c.name });
  const def = fighterByName.get(c.name);
  fx.push(() => refresh(c.ownerId));
  fx.push(() => toUser(c.ownerId, "fighterReady", { name: c.name }));
  fx.push(() => notify(c.ownerId, `${def?.emoji ?? ""} ${def?.title ?? c.name} is ready`, "Your workshop finished a fighter"));
});

// ---- Fighters and guards ------------------------------------------------------------

export async function myFighters(q: Q, playerId: string) {
  return q
    .select({ id: fighter.id, name: fighter.name, buildingId: fighter.buildingId, squadId: fighter.squadId, slot: fighter.slot })
    .from(fighter)
    .where(eq(fighter.ownerId, playerId))
    .orderBy(asc(fighter.id));
}

/** Sets a business's guard line (front first). Fighters taken off guard go back to the roster. */
export async function setGuards(tx: Tx, fx: Effects, playerId: string, id: number, ids: number[]) {
  const p = await lockPlayer(tx, playerId);
  const b = await lockBuilding(tx, id, p.id, "business");
  if (new Set(ids).size !== ids.length) fail("invalid_fighters", 400);
  if (ids.length > guardSlots(b.level)) fail("tooManyGuards");
  const rows = ids.length
    ? await tx.select().from(fighter).where(and(inArray(fighter.id, ids), eq(fighter.ownerId, p.id))).for("update")
    : [];
  if (rows.length !== ids.length) fail("fighterNotFound", 404);
  for (const f of rows) if (f.squadId != null || (f.buildingId != null && f.buildingId !== b.id)) fail("fighterBusy");
  await tx.update(fighter).set({ buildingId: null, slot: null }).where(eq(fighter.buildingId, b.id));
  for (const [slot, fid] of ids.entries()) await tx.update(fighter).set({ buildingId: b.id, slot }).where(eq(fighter.id, fid));
  fx.push(() => toAreas([b], "buildingsChanged", { ids: [b.id] }));
  return defense(tx, b.id);
}

type GuardRow = { id: number; name: string; slot: number | null };
const guardRows = (q: Q, buildingId: number) =>
  q
    .select({ id: fighter.id, name: fighter.name, slot: fighter.slot })
    .from(fighter)
    .where(eq(fighter.buildingId, buildingId))
    .orderBy(asc(fighter.slot), asc(fighter.id));

/** The defending line: guards in order, then staff in the empty slots (unless the business was neglected). */
function defendingLine(b: Building, guards: GuardRow[], now: number): Card[] {
  const line: Card[] = [];
  for (const g of guards) {
    const def = fighterByName.get(g.name);
    if (def) line.push(cardOf(def, g.id));
  }
  if (!neglected(b, now)) {
    const staff = staffDef(b.level);
    for (let i = line.length; i < guardSlots(b.level); i++) line.push(cardOf(staff, -(i + 1)));
  }
  return line;
}
const neglected = (b: Building, now: number) => now - b.tickedAt.getTime() > NEGLECT_MS;

/** Whether a player is still under the new-player shield. */
async function shielded(q: Q, p: Pick<Player, "id" | "createdAt" | "attackedAt">, now: number) {
  if (p.attackedAt || now - p.createdAt.getTime() > NEW_PLAYER_SHIELD_MS) return false;
  const [r] = await q.select({ n: count() }).from(entity).where(and(eq(entity.ownerId, p.id), eq(entity.kind, "business")));
  return r.n < SHIELD_BUSINESSES;
}

/** What an attacker sees of a business: its line, control and whether it can be attacked now. */
export async function defense(q: Q, id: number, viewerId?: string) {
  const b = await getBuilding(q, id);
  if (!b || b.kind !== "business") fail("businessNotFound", 404);
  const now = Date.now();
  const guards = await guardRows(q, b!.id);
  const owner = b!.ownerId ? await getPlayer(q, b!.ownerId) : null;
  const incoming = await q
    .select({ id: squad.id, arrivesAt: entity.arrivesAt, ownerId: entity.ownerId })
    .from(squad)
    .innerJoin(entity, eq(entity.id, squad.id))
    .where(eq(squad.targetId, b!.id));
  return {
    id: b!.id,
    level: b!.level,
    slots: guardSlots(b!.level),
    line: defendingLine(b!, guards, now),
    guards: guards.map((g) => g.id),
    neglected: neglected(b!, now),
    control: controlNow(b!.control, b!.controlAt.getTime(), now),
    safeUntil: b!.safeUntil && b!.safeUntil.getTime() > now ? b!.safeUntil : null,
    shielded: owner ? await shielded(q, owner, now) : false,
    incoming: incoming.map((s) => ({ id: s.id, arrivesAt: s.arrivesAt, mine: s.ownerId === viewerId })),
  };
}

// ---- Squads -------------------------------------------------------------------------

export type SquadOrder = { fromId: number; targetId: number; fighters: number[] };

/** Sends fighters from one of your workshops or businesses to attack a rival's business. */
export async function sendSquad(tx: Tx, fx: Effects, playerId: string, o: SquadOrder) {
  const p = await lockPlayer(tx, playerId);
  const now = Date.now();
  if (o.fighters.length < 1 || o.fighters.length > SQUAD_SIZE || new Set(o.fighters).size !== o.fighters.length)
    fail("invalid_fighters", 400);
  const from = await getBuilding(tx, o.fromId);
  if (!from || from.ownerId !== p.id || (from.kind !== "workshop" && from.kind !== "business")) fail("invalidSquadStart");
  const [target] = (await selectBuildings(tx).where(eq(entity.id, o.targetId)).for("update", { of: building })) as Building[];
  if (!target || target.kind !== "business" || !target.ownerId) fail("businessNotFound", 404);
  if (target.ownerId === p.id) fail("ownBusiness");
  if (target.safeUntil && target.safeUntil.getTime() > now) fail("businessResting");
  const owner = await getPlayer(tx, target.ownerId!);
  if (owner && (await shielded(tx, owner, now))) fail("playerShielded");

  // Limits: squads a day, and hits on the same owner a day (fights plus squads still on the road).
  const since = new Date(now - DAY_MS);
  const [[fights], [onRoad]] = await Promise.all([
    tx
      .select({ all: count(), same: sql<number>`count(*) filter (where ${fightLog.defenderId} = ${target.ownerId})`.mapWith(Number) })
      .from(fightLog)
      .where(and(eq(fightLog.attackerId, p.id), gt(fightLog.createdAt, since))),
    tx
      .select({ all: count(), same: sql<number>`count(*) filter (where ${squad.defenderId} = ${target.ownerId})`.mapWith(Number), here: sql<number>`count(*) filter (where ${squad.targetId} = ${target.id})`.mapWith(Number) })
      .from(squad)
      .innerJoin(entity, eq(entity.id, squad.id))
      .where(eq(entity.ownerId, p.id)),
  ]);
  if (onRoad.here > 0) fail("squadAlreadyGoing");
  if (fights.all + onRoad.all >= SQUADS_PER_DAY) fail("tooManySquadsToday");
  if (fights.same + onRoad.same >= SAME_OWNER_PER_DAY) fail("tooManyAttacksOnPlayer");

  const rows = await tx.select().from(fighter).where(and(inArray(fighter.id, o.fighters), eq(fighter.ownerId, p.id))).for("update");
  if (rows.length !== o.fighters.length) fail("fighterNotFound", 404);
  if (rows.some((f) => f.squadId != null || f.buildingId != null)) fail("fighterBusy");

  const road = await roadRoute(from!, target);
  const seconds = squadSeconds(road?.metres ?? distance(from!, target));
  const departsAt = new Date(now);
  const arrivesAt = new Date(now + seconds * 1000);
  const [e] = await tx
    .insert(entity)
    .values({ kind: "squad", ownerId: p.id, ...pointAt(from!), ...routeTo(from!, target, road), departsAt, arrivesAt })
    .returning({ id: entity.id });
  await tx.insert(squad).values({ id: e.id, fromId: from!.id, targetId: target.id, defenderId: target.ownerId });
  for (const [slot, fid] of o.fighters.entries()) await tx.update(fighter).set({ squadId: e.id, slot }).where(eq(fighter.id, fid));
  if (!p.attackedAt) await tx.update(player).set({ attackedAt: departsAt }).where(eq(player.id, p.id));
  await schedule(tx, "squadArrive", squadKey(e.id), arrivesAt, { squadId: e.id });

  const shown = publicSquad({
    id: e.id,
    ownerId: p.id,
    targetId: target.id,
    lat: from!.lat,
    lng: from!.lng,
    toLat: target.lat,
    toLng: target.lng,
    route: road?.route ?? null,
    departsAt,
    arrivesAt,
    fighters: rows.map((f) => f.name),
  });
  const minutes = Math.max(1, Math.round(seconds / 60));
  fx.push(() => toAreas([from!, target], "squadCreated", shown));
  fx.push(() => notify(target.ownerId!, "🚨 A squad is coming", `${p.nickname} sent ${rows.length} fighters to your business. They arrive in ${minutes} min.`));
  fx.push(() => refresh(target.ownerId!));
  return { squad: shown, seconds };
}

type SquadRow = {
  id: number;
  ownerId: string | null;
  targetId: number | null;
  lat: number;
  lng: number;
  toLat: number | null;
  toLng: number | null;
  route: string | null;
  departsAt: Date | null;
  arrivesAt: Date | null;
  fighters?: string[];
};
export const publicSquad = (s: SquadRow) => ({
  id: s.id,
  ownerId: s.ownerId,
  targetId: s.targetId,
  from: { lat: s.lat, lng: s.lng },
  to: { lat: s.toLat!, lng: s.toLng! },
  route: s.route,
  startedAt: s.departsAt!,
  arrivesAt: s.arrivesAt!,
  fighters: s.fighters ?? [],
});

const squadCols = {
  id: entity.id,
  ownerId: entity.ownerId,
  targetId: squad.targetId,
  lat: entity.lat,
  lng: entity.lng,
  toLat: entity.toLat,
  toLng: entity.toLng,
  route: entity.route,
  departsAt: entity.departsAt,
  arrivesAt: entity.arrivesAt,
};

/** Squads on the road whose route crosses the view. */
export async function squadsInView(q: Q, b: Bounds) {
  const rows = await q
    .select(squadCols)
    .from(entity)
    .innerJoin(squad, eq(squad.id, entity.id))
    .where(and(eq(entity.kind, "squad"), gt(entity.arrivesAt, new Date()), routeInBox(b)))
    .limit(500);
  const names = rows.length
    ? await q.select({ squadId: fighter.squadId, name: fighter.name }).from(fighter).where(inArray(fighter.squadId, rows.map((r) => r.id))).orderBy(asc(fighter.slot))
    : [];
  return rows.map((r) => publicSquad({ ...r, fighters: names.filter((n) => n.squadId === r.id).map((n) => n.name) }));
}

onJob("squadArrive", async (tx, fx, { squadId }) => {
  const [s] = await tx.select({ ...squadCols, fromId: squad.fromId, defenderId: squad.defenderId }).from(entity).innerJoin(squad, eq(squad.id, entity.id)).where(eq(entity.id, squadId)).for("update");
  if (!s) return;
  const attackers = await tx.select().from(fighter).where(eq(fighter.squadId, s.id)).orderBy(asc(fighter.slot)).for("update");
  const done = async () => {
    await tx.update(fighter).set({ squadId: null, slot: null }).where(eq(fighter.squadId, s.id));
    await tx.delete(entity).where(eq(entity.id, s.id));
    fx.push(() => toAreas([s, { lat: s.toLat!, lng: s.toLng! }], "squadArrived", { id: s.id }));
  };
  const [target] = s.targetId
    ? ((await selectBuildings(tx).where(eq(entity.id, s.targetId)).for("update", { of: building })) as Building[])
    : [];
  // The business is gone, or already the attacker's (another squad took it): everyone goes home.
  if (!target || target.kind !== "business" || !target.ownerId || target.ownerId === s.ownerId || attackers.length === 0) {
    await done();
    fx.push(() => refresh(s.ownerId!));
    return;
  }
  const result = await resolveFight(tx, fx, s.ownerId!, target, attackers);
  await done();
  return void result;
});

/** Plays the fight at `target` and applies it: deaths, control, takeover, trophy, log. */
async function resolveFight(tx: Tx, fx: Effects, attackerId: string, target: Building, attackers: (typeof fighter.$inferSelect)[]) {
  const now = Date.now();
  const defenderId = target.ownerId!;
  const guards = await guardRows(tx, target.id);
  const aLine = attackers.map((f) => cardOf(fighterByName.get(f.name)!, f.id)).filter(Boolean);
  const dLine = defendingLine(target, guards, now);
  const result = fight(aLine, dLine);

  // Real fighters (positive ids) that are not in the final lines died.
  const alive = new Set([...result.attacker, ...result.defender].map((c) => c.id));
  const dead = [...aLine, ...dLine].filter((c) => c.id > 0 && !alive.has(c.id)).map((c) => c.id);
  if (dead.length) await tx.delete(fighter).where(inArray(fighter.id, dead));

  let control = controlNow(target.control, target.controlAt.getTime(), now);
  let takeover = false;
  let trophy: string | null = null;
  if (result.winner === "attacker") {
    control = Math.max(0, control - 1);
    if (Math.random() < TROPHY_CHANCE) {
      trophy = TROPHIES[Math.floor(Math.random() * TROPHIES.length)].name;
      await tx.insert(fighter).values({ ownerId: attackerId, name: trophy });
    }
    if (control === 0) {
      takeover = true;
      // The old owner's surviving guards go home; the business starts over for its new owner.
      await tx.update(fighter).set({ buildingId: null, slot: null }).where(eq(fighter.buildingId, target.id));
      await tx.update(entity).set({ ownerId: attackerId }).where(eq(entity.id, target.id));
      await tx.update(building).set({ tickedAt: new Date(now), control: 1, controlAt: new Date(now), safeUntil: new Date(now + FIGHT_COOLDOWN_MS) }).where(eq(building.id, target.id));
      const exp = businessTotalExp(target.level);
      const [winner, loser] = await Promise.all([lockPlayer(tx, attackerId), lockPlayer(tx, defenderId)]);
      await giveExperience(tx, winner, exp, fx);
      await giveExperience(tx, loser, -exp, fx);
    } else {
      await tx.update(building).set({ control, controlAt: new Date(now), safeUntil: new Date(now + FIGHT_COOLDOWN_MS) }).where(eq(building.id, target.id));
    }
  } else {
    control = Math.min(MAX_CONTROL, control + 1);
    await tx.update(building).set({ control, controlAt: new Date(now) }).where(eq(building.id, target.id));
  }

  const log = { attacker: aLine, defender: dLine, rounds: result.rounds, level: target.level, at: { lat: target.lat, lng: target.lng } };
  const [f] = await tx
    .insert(fightLog)
    .values({ attackerId, defenderId, buildingId: target.id, winner: result.winner, control: takeover ? 0 : control, takeover, trophy, log })
    .returning({ id: fightLog.id });

  const [a, d] = await Promise.all([getPlayer(tx, attackerId), getPlayer(tx, defenderId)]);
  const won = result.winner === "attacker";
  const summary = { id: f.id, buildingId: target.id, winner: result.winner, takeover, control, trophy };
  fx.push(() => toUser(attackerId, "fightDone", { ...summary, side: "attacker" }));
  fx.push(() => toUser(defenderId, "fightDone", { ...summary, side: "defender" }));
  fx.push(() =>
    notify(
      attackerId,
      takeover ? "🏴 Business taken" : won ? "⚔️ Fight won" : "💀 Fight lost",
      takeover ? `The business of ${d?.nickname ?? "a rival"} is yours now` : won ? `${control} control left on ${d?.nickname ?? "their"} business` : `${d?.nickname ?? "Their"} guards held`,
    ),
  );
  fx.push(() =>
    notify(
      defenderId,
      takeover ? "🏴 Business lost" : won ? "⚔️ Your business was hit" : "🛡️ Your guards held",
      takeover ? `${a?.nickname ?? "A rival"} took your business` : won ? `${a?.nickname ?? "A rival"} won. ${control} control left, collect and add guards` : `${a?.nickname ?? "A rival"} attacked and lost`,
    ),
  );
  fx.push(() => refresh(attackerId));
  fx.push(() => refresh(defenderId));
  fx.push(() => toAreas([target], "buildingsChanged", { ids: [target.id] }));
  return summary;
}

// ---- History -------------------------------------------------------------------------

export async function myFights(q: Q, playerId: string) {
  const rows = await q
    .select({
      id: fightLog.id,
      attackerId: fightLog.attackerId,
      defenderId: fightLog.defenderId,
      buildingId: fightLog.buildingId,
      winner: fightLog.winner,
      control: fightLog.control,
      takeover: fightLog.takeover,
      trophy: fightLog.trophy,
      createdAt: fightLog.createdAt,
    })
    .from(fightLog)
    .where(or(eq(fightLog.attackerId, playerId), eq(fightLog.defenderId, playerId)))
    .orderBy(desc(fightLog.createdAt))
    .limit(30);
  const ids = [...new Set(rows.flatMap((r) => [r.attackerId, r.defenderId]).filter((x): x is string => !!x))];
  const people = ids.length ? await q.select(publicOwner).from(player).where(inArray(player.id, ids)) : [];
  const who = (id: string | null) => people.find((p) => p.id === id) ?? null;
  return rows.map((r) => ({ ...r, attacker: who(r.attackerId), defender: who(r.defenderId) }));
}

/** One fight with its log, for the replay. Only the two sides can watch it. */
export async function getFight(q: Q, playerId: string, id: number) {
  const [f] = await q.select().from(fightLog).where(eq(fightLog.id, id));
  if (!f || (f.attackerId !== playerId && f.defenderId !== playerId)) fail("fightNotFound", 404);
  const ids = [f!.attackerId, f!.defenderId].filter((x): x is string => !!x);
  const people = await q.select(publicOwner).from(player).where(inArray(player.id, ids));
  return { ...f!, attacker: people.find((p) => p.id === f!.attackerId) ?? null, defender: people.find((p) => p.id === f!.defenderId) ?? null };
}

/** Everything the fights UI needs about the player in one call. */
export async function fightsHome(q: Q, playerId: string) {
  const [fighters, workshops, squads, fights] = await Promise.all([
    myFighters(q, playerId),
    selectBuildings(q).where(and(eq(entity.ownerId, playerId), eq(entity.kind, "workshop"))),
    q.select(squadCols).from(entity).innerJoin(squad, eq(squad.id, entity.id)).where(eq(entity.ownerId, playerId)),
    myFights(q, playerId),
  ]);
  return { fighters, workshops, squads: squads.map((s) => publicSquad(s)), fights, recipes: craftable };
}
