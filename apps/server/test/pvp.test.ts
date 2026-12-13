import { describe, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";
import { BOOSTER, CLASH, healStep, inContact, takeHits, cellCenter, unitCap, cellOf, cellsInRadius, config, RAID, UNITS, WALLS, craftSeconds, type Coords } from "@package/game";
import { makeUser } from "./db";
import { db } from "../src/db";
import { booster, building, crew, entity, gameClock, inventoryItem, job, player, raid, seasonScore, unit } from "../src/db/schema";
import { tick, TICK_MS } from "../src/game/ticker";
import { GameError } from "../src/http";
import { createAccount, me, setLocation } from "../src/game/account";
import { buildBusiness, buildStorage, buildingsInView, removeBuilding } from "../src/game/buildings";
import { addToBuilding } from "../src/game/inventory";
import { drain } from "../src/game/jobs";
import { inTx } from "../src/game/tx";
import { forcePvpForTest } from "../src/game/pvpflag";
import {
  addUnits,
  advanceCrafts,
  army,
  buildWall,
  buildWorkbench,
  compound,
  craftUnits,
  crewsInView,
  defenseOf,
  getRaid,
  getWorkbench,
  moveOrder,
  postsInView,
  recallCrew,
  repairWall,
  runUpkeep,
  sendCrew,
  stackAt,
  upgradeWall,
  upgradeWorkbench,
} from "../src/game/pvp";
import { getBuilding } from "../src/game/entities";
import { clashRound, healPosts } from "../src/game/clash";
import { leaderboard } from "../src/game/season";

// Almaty: away from the other test files' players and buildings.
const HOME = { lat: 43.238, lng: 76.945 };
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
const go = (id: string, at: Coords) => inTx((tx) => setLocation(tx, id, at));
let n = 0;
/** A player who joined long enough ago to be raided. */
async function veteran(at = HOME) {
  const id = await makeUser();
  await inTx((tx) => createAccount(tx, id, `pvp${++n}`, config.avatars[0], at));
  await db.update(player).set({ createdAt: new Date(Date.now() - 10 * 86400_000), money: 1_000_000n }).where(eq(player.id, id));
  return id;
}
const storageAt = async (id: string, at: Coords) => {
  await go(id, at);
  return inTx((tx, fx) => buildStorage(tx, fx, id, at));
};
const workbenchAt = async (id: string, at: Coords) => {
  await go(id, at);
  return inTx((tx, fx) => buildWorkbench(tx, fx, id, at));
};
/** Fight rounds until the units at a building are gone (or 20 rounds). */
const fightOut = async (buildingId: number) => {
  for (let i = 0; i < 20 && Object.keys(await stackAt(db, { buildingId })).length; i++) await inTx((tx, fx) => clashRound(tx, fx));
};
/** Runs a job now. */
const runJob = async (key: string) => {
  await db.update(job).set({ runAt: new Date(0) }).where(eq(job.key, key));
  await drain();
};
const stockOf = async (id: number, name: string) =>
  Number((await db.select().from(inventoryItem).where(and(eq(inventoryItem.entityId, id), eq(inventoryItem.name, name))))[0]?.count ?? 0n);
/** A ring of walls around `centre`'s cell (the 6 cells next to it at distance 2 make a closed ring at k=2). */
async function ringAround(ownerId: string, centre: Coords, level = 1, skip = 0) {
  const c = cellOf(centre);
  const inner = new Set(cellsInRadius(c, 1));
  const cells = cellsInRadius(c, 2).filter((x) => !inner.has(x));
  const ids: number[] = [];
  for (const [i, cell] of cells.entries()) {
    if (i < skip) continue;
    const at = cellCenter(cell);
    const [e] = await db
      .insert(entity)
      .values({ kind: "wall", ownerId, lat: at.lat, lng: at.lng, cell: BigInt(`0x${cell}`), area: 0n, level })
      .returning({ id: entity.id });
    await db.insert(building).values({ id: e.id, hp: WALLS[level - 1].hp });
    ids.push(e.id);
  }
  return ids;
}

describe("pvp", () => {
  test("workbench: one each, crafts units from goods trucked to it, levels unlock units", async () => {
    const a = await veteran();
    const w = await workbenchAt(a, near(0.001));
    expect(await code(workbenchAt(a, near(0.003)))).toBe("tooManyWorkbenches");
    expect(await code(inTx((tx) => craftUnits(tx, a, w.id, "raider", 2)))).toBe("notEnoughResources");
    await addToBuilding(db, w.id, "wheat", 60);
    await addToBuilding(db, w.id, "gloves", 40);
    const c = await inTx((tx) => craftUnits(tx, a, w.id, "raider", 2));
    const unitMs = craftSeconds("raider") * 1000;
    expect(c.doneAt.getTime() - c.startsAt.getTime()).toBe(unitMs * 2);
    expect(await stockOf(w.id, "wheat")).toBe(0);
    expect(await code(inTx((tx) => craftUnits(tx, a, w.id, "breacher", 1)))).toBe("workbenchLevelTooLow");
    // The tick makes them one at a time: the first lands as soon as its time is worked off.
    await inTx((tx, fx) => advanceCrafts(tx, fx, unitMs - 1));
    expect(await stackAt(db, { buildingId: w.id })).toEqual({});
    await inTx((tx, fx) => advanceCrafts(tx, fx, 1));
    expect(await stackAt(db, { buildingId: w.id })).toEqual({ raider: 1 });
    const left = (await getWorkbench(db, a, w.id)) as { queue: { count: number }[] };
    expect(left.queue.map((q) => q.count)).toEqual([1]);
    await inTx((tx, fx) => advanceCrafts(tx, fx, unitMs));
    expect(await stackAt(db, { buildingId: w.id })).toEqual({ raider: 2 });
    expect(((await getWorkbench(db, a, w.id)) as { queue: unknown[] }).queue).toEqual([]);
    await inTx((tx, fx) => upgradeWorkbench(tx, fx, a, w.id));
    expect((await getWorkbench(db, a, w.id)).level).toBe(2);
    // Someone else's workbench shows whose it is, not what's in it.
    const seen = await getWorkbench(db, await veteran(), w.id);
    expect(seen.mine).toBe(false);
    expect("stock" in seen).toBe(false);
    expect(await code(inTx((tx, fx) => upgradeWorkbench(tx, fx, a, w.id)))).toBe("maxLevelReached");
    // Units stationed: it can't be removed.
    expect(await code(inTx((tx, fx) => removeBuilding(tx, fx, a, w.id)))).toBe("unitsStationed");
  });

  test("players without the flag can't build or be raided", async () => {
    const a = await veteran(near(0.05));
    forcePvpForTest(a, false);
    expect(await code(workbenchAt(a, near(0.05)))).toBe("pvpOff");
    expect((await me(db, a))?.pvp).toBe(false);
    forcePvpForTest(a, null);
    expect((await me(db, a))?.pvp).toBe(true);
  });

  test("walls: near your buildings only, cost Boats goods, upgrade and repair; a full ring shuts buildings in", async () => {
    const a = await veteran(near(0.1));
    const s = await storageAt(a, near(0.1));
    await addToBuilding(db, s.id, "ring_buoy", 10_000);
    await addToBuilding(db, s.id, "rowboat", 1_000);
    // Too far from any of your buildings.
    await go(a, near(0.104));
    expect(await code(inTx((tx, fx) => buildWall(tx, fx, a, near(0.104))))).toBe("wallTooFarFromBuildings");
    const cell = cellOf(s);
    const spot = cellCenter(cellsInRadius(cell, 2).find((c) => !cellsInRadius(cell, 1).includes(c))!);
    await go(a, spot);
    const w = await inTx((tx, fx) => buildWall(tx, fx, a, spot));
    expect(w.hp).toBe(WALLS[0].hp);
    expect(await stockOf(s.id, "ring_buoy")).toBe(10_000 - WALLS[0].cost.count);
    const up = await inTx((tx, fx) => upgradeWall(tx, fx, a, w.id));
    expect(up.hp).toBe(WALLS[1].hp);
    await db.update(building).set({ hp: 450 }).where(eq(building.id, w.id));
    expect(await code(inTx((tx, fx) => upgradeWall(tx, fx, a, w.id)))).toBe("repairFirst");
    const fixed = await inTx((tx, fx) => repairWall(tx, fx, a, w.id));
    expect(fixed.cost).toEqual({ name: "rowboat", count: 50 });
    expect(fixed.hp).toBe(WALLS[1].hp);
    // One wall isn't a ring; the full ring is.
    const st = (await getBuilding(db, s.id))!;
    expect((await compound(db, st)).enclosed).toBe(false);
    await ringAround(a, s, 1, 1);
    const c = await compound(db, st);
    expect(c.enclosed).toBe(true);
    expect(c.ring.length).toBe(12);
    expect(c.weakest?.hp).toBe(WALLS[0].hp);
    // A breached segment (0 HP) is a gap.
    await db.update(building).set({ hp: 0 }).where(eq(building.id, c.weakest!.id));
    expect((await compound(db, st)).enclosed).toBe(false);
  });

  test("a raid: alarm at launch, 10 minutes' warning, fight, breach, loot, shield, boards, the way home", async () => {
    const atk = await veteran(near(0.2));
    const def = await veteran(near(0.2, 0.02));
    const w = await workbenchAt(atk, near(0.2));
    await addUnits(db, atk, { buildingId: w.id }, { raider: 10, breacher: 4 });
    const s = await storageAt(def, near(0.2, 0.02));
    await addToBuilding(db, s.id, "sailboat", 1_500);
    await addToBuilding(db, s.id, "wheat", 400);
    await addUnits(db, def, { buildingId: s.id }, { guard: 4 });
    await ringAround(def, s, 1);

    // Guards can't raid; a crew of raiders and breachers can.
    expect(await code(inTx((tx, fx) => sendCrew(tx, fx, atk, { fromId: w.id, targetId: s.id, units: { guard: 1 }, mission: "attack" })))).toBe("guardsDontRaid");
    const before = Date.now();
    const sent = await inTx((tx, fx) => sendCrew(tx, fx, atk, { fromId: w.id, targetId: s.id, units: { raider: 10, breacher: 4 }, mission: "attack" }));
    expect(new Date(sent.crew.arrivesAt).getTime() - before).toBeGreaterThanOrEqual(RAID.warningMs - 1000);
    expect(new Date(sent.crew.startedAt).getTime() - before).toBeGreaterThanOrEqual(RAID.gearUpMs - 1000);
    expect(await stackAt(db, { buildingId: w.id })).toEqual({});
    // One crew out at a time.
    expect(await code(inTx((tx, fx) => sendCrew(tx, fx, atk, { fromId: w.id, targetId: s.id, units: { raider: 1 }, mission: "attack" })))).toBe("crewAlreadyOut");

    // The defender sees it coming, not what's in it; rivals on the map see the head count only.
    const seen = await defenseOf(db, def, s.id);
    expect(seen.incoming.length).toBe(1);
    expect(seen.enclosed).toBe(true);
    const box = { minLat: HOME.lat + 0.19, minLng: HOME.lng - 0.01, maxLat: HOME.lat + 0.21, maxLng: HOME.lng + 0.03 };
    const onMap = (await crewsInView(db, def, box)).find((c) => c.id === sent.crew.id)!;
    expect(onMap.size).toBe(14);
    expect(onMap.units).toEqual({ raider: 10, breacher: 4 });

    // At the gate the guards still stand: the crew waits there and fights them in the open.
    await runJob(`crew:${sent.crew.id}`);
    expect((await db.select().from(raid).where(eq(raid.id, sent.raidId!)))[0].status).toBe("coming");
    expect((await db.select().from(entity).where(eq(entity.id, sent.crew.id)))[0].arrivesAt!.getTime()).toBeLessThanOrEqual(Date.now());
    await fightOut(s.id);
    await runJob(`crew:${sent.crew.id}`);
    const [r] = await db.select().from(raid).where(eq(raid.id, sent.raidId!));
    expect(r.status).toBe("won");
    const result = r.result as any;
    // 8 raiders left after the fight at the gate, 4 breachers break a level 1 wall.
    expect(result.fight.attackers).toEqual({ raider: 8, breacher: 4 });
    expect(result.wall.breached).toBe(true);
    // 30% of what's above the 500 stash, up to 8 x 20 carry; wheat under the stash is safe.
    expect(result.taken).toEqual([{ name: "sailboat", count: 160 }]);
    expect(result.home).toEqual([{ name: "sailboat", count: 112 }]);
    expect(await stockOf(s.id, "sailboat")).toBe(1_340);
    expect(await stockOf(s.id, "wheat")).toBe(400);
    expect(await stackAt(db, { buildingId: s.id })).toEqual({});
    const sb = (await getBuilding(db, s.id))!;
    expect(sb.shieldUntil!.getTime()).toBeGreaterThan(Date.now() + RAID.shieldMs - 60_000);

    // Driving home with the loot; breachers were used up.
    const [c] = await db.select().from(crew).where(eq(crew.id, sent.crew.id));
    expect(c.phase).toBe("returning");
    expect(await stackAt(db, { crewId: c.id })).toEqual({ raider: 8 });
    await runJob(`crewHome:${sent.crew.id}`);
    expect(await stackAt(db, { buildingId: w.id })).toEqual({ raider: 8 });
    expect(await stockOf(w.id, "sailboat")).toBe(112);
    expect((await db.select().from(entity).where(eq(entity.id, sent.crew.id))).length).toBe(0);

    // Shielded now; the Raids board counts what was stolen.
    expect(await code(inTx((tx, fx) => sendCrew(tx, fx, atk, { fromId: w.id, targetId: s.id, units: { raider: 8 }, mission: "attack" })))).toBe("buildingShielded");
    const board = await leaderboard(db, atk, "raids");
    expect(board.me?.score).toBeGreaterThan(0);
    const replay = await getRaid(db, def, sent.raidId!);
    expect(replay.attacker?.id).toBe(atk);
    expect(await code(getRaid(db, await veteran(near(0.3)), sent.raidId!))).toBe("raidNotFound");
    const history = await army(db, atk);
    expect(history.raids[0].side).toBe("attacker");
    expect(history.raidsLeft).toBe(RAID.perDay - 1);
  });

  test("a wall that holds and defenders who win count on the Defense board", async () => {
    const atk = await veteran(near(0.4));
    const def = await veteran(near(0.4, 0.02));
    const w = await workbenchAt(atk, near(0.4));
    await addUnits(db, atk, { buildingId: w.id }, { raider: 10, breacher: 4 });
    const s = await storageAt(def, near(0.4, 0.02));
    await addUnits(db, def, { buildingId: s.id }, { guard: 4 });
    await ringAround(def, s, 2);
    const sent = await inTx((tx, fx) => sendCrew(tx, fx, atk, { fromId: w.id, targetId: s.id, units: { raider: 10, breacher: 4 }, mission: "attack" }));
    await runJob(`crew:${sent.crew.id}`);
    await fightOut(s.id);
    await runJob(`crew:${sent.crew.id}`);
    const [r] = await db.select().from(raid).where(eq(raid.id, sent.raidId!));
    expect(r.status).toBe("held");
    expect((r.result as any).wall).toMatchObject({ before: 900, after: 300, breached: false });
    const [score] = await db.select().from(seasonScore).where(eq(seasonScore.playerId, def));
    expect(score.held).toBe(1);
  });

  test("a business outside any ring: half its uncollected cash, 70% of it reaches home", async () => {
    const atk = await veteran(near(0.5));
    const def = await veteran(near(0.5, 0.02));
    const w = await workbenchAt(atk, near(0.5));
    await addUnits(db, atk, { buildingId: w.id }, { raider: 3 });
    await go(def, near(0.5, 0.02));
    const b = await inTx((tx, fx) => buildBusiness(tx, fx, def, near(0.5, 0.02)));
    await db.update(building).set({ tickedAt: new Date(Date.now() - 600 * 60_000) }).where(eq(building.id, b.id));
    const sent = await inTx((tx, fx) => sendCrew(tx, fx, atk, { fromId: w.id, targetId: b.id, units: { raider: 3 }, mission: "attack" }));
    const moneyBefore = (await db.select().from(player).where(eq(player.id, atk)))[0].money;
    await runJob(`crew:${sent.crew.id}`);
    const [r] = await db.select().from(raid).where(eq(raid.id, sent.raidId!));
    expect(r.status).toBe("won");
    const cash = (r.result as any).cash;
    expect(cash.taken).toBeGreaterThan(0);
    expect(cash.home).toBe(Math.floor(cash.taken * 0.7));
    // The business keeps half of what it had banked, still uncollected.
    const after = (await getBuilding(db, b.id))!;
    expect(Math.round((Date.now() - after.tickedAt.getTime()) / 60_000)).toBe(300);
    await runJob(`crewHome:${sent.crew.id}`);
    const moneyAfter = (await db.select().from(player).where(eq(player.id, atk)))[0].money;
    expect(Number(moneyAfter - moneyBefore)).toBe(cash.home);
  });

  test("units at your buildings nearby help defend, walls or not", async () => {
    const def = await veteran(near(0.93));
    const s = await storageAt(def, near(0.93));
    // About 220 m away: within RAID.guardRadiusM. About 1.1 km: too far to help.
    const close = await workbenchAt(def, near(0.932));
    await go(def, near(0.94));
    const far = await inTx((tx, fx) => buildBusiness(tx, fx, def, near(0.94)));
    await addUnits(db, def, { buildingId: close.id }, { guard: 5 });
    await addUnits(db, def, { buildingId: far.id }, { guard: 7 });
    const c = await compound(db, (await getBuilding(db, s.id))!);
    expect(c.enclosed).toBe(false);
    expect(c.garrison).toEqual({ guard: 5 });
    expect((await defenseOf(db, def, s.id)).defenders).toBe(5);
  });

  test("protection, range and limits", async () => {
    const atk = await veteran(near(0.6));
    const w = await workbenchAt(atk, near(0.6));
    await addUnits(db, atk, { buildingId: w.id }, { raider: 50 });
    // A new player is protected...
    const fresh = await makeUser();
    await inTx((tx) => createAccount(tx, fresh, `pvp${++n}`, config.avatars[0], near(0.6, 0.01)));
    await db.update(player).set({ money: 100_000n }).where(eq(player.id, fresh));
    const fs = await storageAt(fresh, near(0.6, 0.01));
    expect(await code(inTx((tx, fx) => sendCrew(tx, fx, atk, { fromId: w.id, targetId: fs.id, units: { raider: 1 }, mission: "attack" })))).toBe("newPlayerProtected");
    // ...until they raid someone themselves.
    await db.update(player).set({ pvpSince: new Date() }).where(eq(player.id, fresh));
    // Players without the flag can't be raided.
    forcePvpForTest(fresh, false);
    expect(await code(inTx((tx, fx) => sendCrew(tx, fx, atk, { fromId: w.id, targetId: fs.id, units: { raider: 1 }, mission: "attack" })))).toBe("playerHasNoPvp");
    forcePvpForTest(fresh, null);
    // Too far.
    const far = await veteran(near(0.7));
    const farS = await storageAt(far, near(0.7));
    expect(await code(inTx((tx, fx) => sendCrew(tx, fx, atk, { fromId: w.id, targetId: farS.id, units: { raider: 1 }, mission: "attack" })))).toBe("tooFarToRaid");
    // Two raids a day on the same player (recalled ones count), then they're off limits.
    for (let i = 0; i < RAID.samePlayerPerDay; i++) {
      const sent = await inTx((tx, fx) => sendCrew(tx, fx, atk, { fromId: w.id, targetId: fs.id, units: { raider: 1 }, mission: "attack" }));
      const back = await inTx((tx, fx) => recallCrew(tx, fx, atk, sent.crew.id));
      expect(back.home).toBe(true);
    }
    expect(await stackAt(db, { buildingId: w.id })).toEqual({ raider: 50 });
    expect(await code(inTx((tx, fx) => sendCrew(tx, fx, atk, { fromId: w.id, targetId: fs.id, units: { raider: 1 }, mission: "attack" })))).toBe("tooManyRaidsOnPlayer");
    const statuses = await db.select({ s: raid.status }).from(raid).where(eq(raid.attackerId, atk));
    expect(statuses.every((r) => r.s === "recalled")).toBe(true);
  });

  test("recall on the road turns the crew around; move stations units at another building", async () => {
    const atk = await veteran(near(0.8));
    const def = await veteran(near(0.8, 0.02));
    const w = await workbenchAt(atk, near(0.8));
    const own = await storageAt(atk, near(0.8, 0.005));
    await addUnits(db, atk, { buildingId: w.id }, { raider: 5, guard: 3 });
    const moved = await inTx((tx, fx) => sendCrew(tx, fx, atk, { fromId: w.id, targetId: own.id, units: { guard: 3 }, mission: "move" }));
    await runJob(`crew:${moved.crew.id}`);
    expect(await stackAt(db, { buildingId: own.id })).toEqual({ guard: 3 });
    expect((await defenseOf(db, atk, own.id)).here).toEqual({ guard: 3 });

    const s = await storageAt(def, near(0.8, 0.02));
    const sent = await inTx((tx, fx) => sendCrew(tx, fx, atk, { fromId: w.id, targetId: s.id, units: { raider: 5 }, mission: "attack" }));
    // Past gearing up: it's on the road.
    await db.update(entity).set({ departsAt: new Date(Date.now() - 60_000) }).where(eq(entity.id, sent.crew.id));
    const back = await inTx((tx, fx) => recallCrew(tx, fx, atk, sent.crew.id));
    expect(back.home).toBe(false);
    const [c] = await db.select().from(crew).where(eq(crew.id, sent.crew.id));
    expect(c.phase).toBe("returning");
    expect(await code(inTx((tx, fx) => recallCrew(tx, fx, atk, sent.crew.id)))).toBe("crewAlreadyReturning");
    expect((await db.select().from(job).where(eq(job.key, `crew:${sent.crew.id}`))).length).toBe(0);
    await runJob(`crewHome:${sent.crew.id}`);
    expect(await stackAt(db, { buildingId: w.id })).toEqual({ raider: 5 });
  });

  test("free units: each one its own row, walk to a spot and stand there, merge, walk on, keep their HP, cap", async () => {
    const a = await veteran(near(0.85));
    const w = await workbenchAt(a, near(0.85));
    const own = await storageAt(a, near(0.85, 0.004));
    await addUnits(db, a, { buildingId: w.id }, { raider: 6, guard: 2 });
    expect((await db.select().from(unit).where(eq(unit.buildingId, w.id))).length).toBe(8);
    // Everyone sees units standing at buildings.
    const box = { minLat: HOME.lat + 0.84, minLng: HOME.lng - 0.01, maxLat: HOME.lat + 0.86, maxLng: HOME.lng + 0.01 };
    expect((await postsInView(db, box)).find((p) => p.buildingId === w.id)?.units).toEqual({ raider: 6, guard: 2 });

    // Walk 4 raiders to a spot: a group stands there in the open.
    const spot = near(0.852, 0.002);
    const one = await inTx((tx, fx) => moveOrder(tx, fx, a, { from: { buildingId: w.id }, units: { raider: 4 }, to: spot }));
    // A wounded one keeps its wounds on the way.
    const [hurt] = await db.select().from(unit).where(eq(unit.crewId, one.crew.id)).limit(1);
    await db.update(unit).set({ hp: 7 }).where(eq(unit.id, hurt.id));
    await runJob(`crew:${one.crew.id}`);
    const [g] = await db.select().from(crew).where(eq(crew.id, one.crew.id));
    expect(g.phase).toBe("idle");
    const idle = (await crewsInView(db, await veteran(near(0.9)), box)).find((c) => c.id === one.crew.id)!;
    expect(idle.phase).toBe("idle");
    expect(idle.units).toEqual({ raider: 4 });

    // A second group sent next to it joins it.
    const two = await inTx((tx, fx) => moveOrder(tx, fx, a, { from: { buildingId: w.id }, units: { raider: 2 }, to: near(0.8521, 0.002) }));
    await runJob(`crew:${two.crew.id}`);
    expect(await stackAt(db, { crewId: one.crew.id })).toEqual({ raider: 6 });
    expect((await db.select().from(crew).where(eq(crew.id, two.crew.id))).length).toBe(0);

    // Part of the group walks to the storage; the rest stays.
    const three = await inTx((tx, fx) => moveOrder(tx, fx, a, { from: { crewId: one.crew.id }, units: { raider: 6 }, to: { buildingId: own.id } }));
    expect(three.crew.id).toBe(one.crew.id);
    await runJob(`crew:${three.crew.id}`);
    expect(await stackAt(db, { buildingId: own.id })).toEqual({ raider: 6 });
    expect((await db.select().from(unit).where(eq(unit.id, hurt.id)))[0].hp).toBe(7);
    expect(await code(inTx((tx, fx) => moveOrder(tx, fx, a, { from: { buildingId: own.id }, units: { raider: 1 }, to: near(0.95) })))).toBe("tooFarToMove");

    // The cap counts units made and in the making.
    await addUnits(db, a, { buildingId: w.id }, { guard: unitCap(1) - 8 });
    await addToBuilding(db, w.id, "wheat", 60);
    await addToBuilding(db, w.id, "gloves", 40);
    expect(await code(inTx((tx) => craftUnits(tx, a, w.id, "raider", 1)))).toBe("tooManyUnits");
  });

  test("units fight what they meet: a group in the open walks into a building's guards", async () => {
    const a = await veteran(near(1.2));
    const w = await workbenchAt(a, near(1.2));
    await addUnits(db, a, { buildingId: w.id }, { guard: 5 });
    const b = await veteran(near(1.23));
    const wb = await workbenchAt(b, near(1.23));
    await addUnits(db, b, { buildingId: wb.id }, { raider: 4 });
    // Two buildings 3 km apart don't fight; b's raiders walk up to 100 m from a's workbench.
    expect((await inTx((tx, fx) => clashRound(tx, fx))).has(w.id)).toBe(false);
    const g = await inTx((tx, fx) => moveOrder(tx, fx, b, { from: { buildingId: wb.id }, units: { raider: 4 }, to: near(1.2009) }));
    await runJob(`crew:${g.crew.id}`);

    // One round: 5 guards at home hit for 5 x 8 x 1.5 = 60 (two raiders dead), 4 raiders hit for 40 (one guard dead).
    const fought = await inTx((tx, fx) => clashRound(tx, fx));
    expect(fought.has(w.id)).toBe(true);
    expect(await stackAt(db, { crewId: g.crew.id })).toEqual({ raider: 2 });
    expect(await stackAt(db, { buildingId: w.id })).toEqual({ guard: 4 });
    // Next rounds: 4 guards hit for 48 (one raider dead, the other at 12), then finish it;
    // the raiders' 20 and 10 land on the same guard, the most hurt.
    await inTx((tx, fx) => clashRound(tx, fx));
    expect(await stackAt(db, { crewId: g.crew.id })).toEqual({ raider: 1 });
    await inTx((tx, fx) => clashRound(tx, fx));
    expect(await stackAt(db, { crewId: g.crew.id })).toEqual({});
    expect((await db.select().from(entity).where(eq(entity.id, g.crew.id))).length).toBe(0);
    const guards = await db.select().from(unit).where(eq(unit.buildingId, w.id));
    expect(guards.map((u) => u.hp).sort((x, y) => x - y)).toEqual([10, 40, 40, 40]);

    // Units at buildings heal a little every minute, not while their building fights.
    await inTx((tx) => healPosts(tx, new Set([w.id])));
    expect(Math.min(...(await db.select().from(unit).where(eq(unit.buildingId, w.id))).map((u) => u.hp))).toBe(10);
    await inTx((tx) => healPosts(tx));
    expect(Math.min(...(await db.select().from(unit).where(eq(unit.buildingId, w.id))).map((u) => u.hp))).toBe(10 + healStep("guard"));
  });

  test("a crew at the gate gives up after a while; a crew carrying loot that falls leaves half to its killer", async () => {
    const atk = await veteran(near(1.5));
    const def = await veteran(near(1.5, 0.02));
    const w = await workbenchAt(atk, near(1.5));
    await addUnits(db, atk, { buildingId: w.id }, { raider: 1 });
    const s = await storageAt(def, near(1.5, 0.02));
    await addUnits(db, def, { buildingId: s.id }, { guard: 10 });
    const sent = await inTx((tx, fx) => sendCrew(tx, fx, atk, { fromId: w.id, targetId: s.id, units: { raider: 1 }, mission: "attack" }));
    await runJob(`crew:${sent.crew.id}`);
    expect((await db.select().from(crew).where(eq(crew.id, sent.crew.id)))[0].phase).toBe("outbound");
    // Past the siege time with the guards still up: the crew turns for home.
    const [j] = await db.select().from(job).where(eq(job.key, `crew:${sent.crew.id}`));
    await db.update(job).set({ payload: { crewId: sent.crew.id, since: Date.now() - RAID.siegeMs - 1000 } }).where(eq(job.id, j.id));
    await runJob(`crew:${sent.crew.id}`);
    expect((await db.select().from(raid).where(eq(raid.id, sent.raidId!)))[0].status).toBe("retreat");
    expect((await db.select().from(crew).where(eq(crew.id, sent.crew.id)))[0].phase).toBe("returning");

    // A crew on its way home with loot walks past the guards and falls: their owner takes half.
    await addUnits(db, atk, { buildingId: w.id }, { raider: 1 });
    const m = await inTx((tx, fx) => moveOrder(tx, fx, atk, { from: { buildingId: w.id }, units: { raider: 1 }, to: near(1.5, 0.0195) }));
    await runJob(`crew:${m.crew.id}`);
    await db.update(crew).set({ loot: { goods: [{ name: "sailboat", count: 100 }], cash: 1_000 } }).where(eq(crew.id, m.crew.id));
    const money = async () => Number((await db.select().from(player).where(eq(player.id, def)))[0].money);
    const before = await money();
    // (The guards finish off the retreating crew at the gate first, then this one.)
    for (let i = 0; i < 5 && (await db.select().from(entity).where(eq(entity.id, m.crew.id))).length; i++) await inTx((tx, fx) => clashRound(tx, fx));
    expect((await db.select().from(entity).where(eq(entity.id, m.crew.id))).length).toBe(0);
    expect((await money()) - before).toBe(500);
    expect(await stockOf(s.id, "sailboat")).toBe(50);
  });

  test("fight rules: who's in reach, who takes the hits", () => {
    expect(inContact(true, true, 10)).toBe(false);
    expect(inContact(true, false, RAID.guardRadiusM)).toBe(true);
    expect(inContact(false, false, RAID.openRangeM + 1)).toBe(false);
    expect(CLASH.roundMs).toBeGreaterThan(0);
    // Front line first (the breacher waits behind), the most hurt first, leftovers carry on.
    const r = takeHits(
      [
        { id: 1, type: "breacher", hp: 5 },
        { id: 2, type: "raider", hp: 30 },
        { id: 3, type: "raider", hp: 12 },
      ],
      20,
    );
    expect(r).toEqual({ dead: [3], hurt: [{ id: 2, hp: 22 }] });
  });

  test("upkeep eats wheat; without it units desert", async () => {
    const a = await veteran(near(0.9));
    const s = await storageAt(a, near(0.9));
    await addUnits(db, a, { buildingId: s.id }, { guard: 10 });
    await addToBuilding(db, s.id, "wheat", 25);
    await inTx((tx, fx) => runUpkeep(tx, fx));
    expect(await stockOf(s.id, "wheat")).toBe(5);
    await inTx((tx, fx) => runUpkeep(tx, fx));
    expect(await stockOf(s.id, "wheat")).toBe(0);
    expect(await stackAt(db, { buildingId: s.id })).toEqual({ guard: 9 });
  });

  test("walls show on the map with their hit points", async () => {
    const a = await veteran(near(1.0));
    const s = await storageAt(a, near(1.0));
    await ringAround(a, s, 1);
    const box = { minLat: HOME.lat + 0.99, minLng: HOME.lng - 0.01, maxLat: HOME.lat + 1.01, maxLng: HOME.lng + 0.01 };
    const walls = (await buildingsInView(db, box)).filter((b) => b.kind === "wall");
    expect(walls.length).toBe(12);
    expect(walls[0].hp).toBe(WALLS[0].hp);
    expect(UNITS.guard.raids).toBe(false);
  });

  test("the factory booster speeds up the workbench queue, batches already queued too", async () => {
    const a = await veteran(near(0.2));
    const w = await workbenchAt(a, near(0.201));
    await addToBuilding(db, w.id, "wheat", 90);
    await addToBuilding(db, w.id, "gloves", 60);
    await inTx((tx) => craftUnits(tx, a, w.id, "raider", 3));
    await db.insert(booster).values({ playerId: a, type: BOOSTER.factoryProduction, endsAt: new Date(Date.now() + 3600_000) });
    const unitMs = craftSeconds("raider") * 1000;
    // Two units' work at x5 speed.
    await inTx((tx, fx) => advanceCrafts(tx, fx, Math.ceil((2 * unitMs) / config.boosterFactoryFactor)));
    expect(await stackAt(db, { buildingId: w.id })).toEqual({ raider: 2 });
    const wb = (await getWorkbench(db, a, w.id)) as { craftSpeed: number };
    expect(wb.craftSpeed).toBe(config.boosterFactoryFactor);
  });

  test("time stops while the server is down: a long gap between ticks moves every timer back", async () => {
    const a = await veteran(near(0.3));
    const t0 = Date.now();
    const endsAt = new Date(t0 + 3600_000);
    await db.insert(booster).values({ playerId: a, type: BOOSTER.businessIncome, endsAt });
    const [e] = await db.select().from(entity).where(eq(entity.ownerId, a)).limit(1);
    const departsAt = new Date(t0 - 10_000);
    const arrivesAt = new Date(t0 + 50_000);
    await db.update(entity).set({ departsAt, arrivesAt }).where(eq(entity.id, e.id));
    await db.insert(gameClock).values({ id: 1, beatAt: new Date(t0) }).onConflictDoUpdate({ target: gameClock.id, set: { beatAt: new Date(t0) } });
    // A normal tick: nothing moves.
    expect(await tick(new Date(t0 + TICK_MS))).toBe(TICK_MS);
    // Down for 2 minutes.
    const away = 120_000;
    expect(await tick(new Date(t0 + TICK_MS + away))).toBe(TICK_MS);
    const [b] = await db.select().from(booster).where(and(eq(booster.playerId, a), eq(booster.type, BOOSTER.businessIncome)));
    expect(b.endsAt.getTime()).toBe(endsAt.getTime() + away - TICK_MS);
    const [moved] = await db.select().from(entity).where(eq(entity.id, e.id));
    expect(moved.arrivesAt!.getTime() - moved.departsAt!.getTime()).toBe(60_000);
    expect(moved.arrivesAt!.getTime()).toBe(arrivesAt.getTime() + away - TICK_MS);
    // Put the clock back so later ticks see no outage.
    await db.update(gameClock).set({ beatAt: new Date() });
  });
});
