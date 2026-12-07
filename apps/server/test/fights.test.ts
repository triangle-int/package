import { describe, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";
import {
  cardOf,
  config,
  controlNow,
  craftable,
  CONTROL_REFILL_MS,
  fight,
  fighterByName,
  guardSlots,
  MAX_CONTROL,
  staffDef,
  WORKSHOP_COST,
  type Card,
} from "@package/game";
import { makeUser } from "./db";
import { db } from "../src/db";
import { building, entity, fightLog, fighter, job, player } from "../src/db/schema";
import { GameError } from "../src/http";
import { createAccount, setLocation } from "../src/game/account";
import { buildBusiness, buildWorkshop } from "../src/game/buildings";
import { addToBuilding } from "../src/game/inventory";
import { drain } from "../src/game/jobs";
import { craftFighter, defense, fightsHome, getFight, getWorkshop, sendSquad, setGuards, squadsInView, upgradeWorkshop } from "../src/game/fights";
import { inTx } from "../src/game/tx";

// ---- The fight itself (pure) ----------------------------------------------------------

let nextId = 1;
const card = (name: string): Card => cardOf(fighterByName.get(name)!, nextId++);

describe("fight", () => {
  test("the defender strikes first and the side with cards left wins", () => {
    // Two 3/1 pickpockets: whoever hits first wins, and that's the defender.
    const r = fight([card("pickpocket")], [card("pickpocket")]);
    expect(r.winner).toBe("defender");
    expect(r.rounds[0].side).toBe("defender");
    expect(r.attacker).toHaveLength(0);
    expect(r.defender).toHaveLength(1);
  });

  test("a bigger line beats a smaller one, and the inputs are not changed", () => {
    const a = [card("enforcer"), card("enforcer"), card("enforcer")];
    const d = [card("thug")];
    const r = fight(a, d);
    expect(r.winner).toBe("attacker");
    expect(a[0].hp).toBe(fighterByName.get("enforcer")!.health);
  });

  test("taunt draws the hit even from the back of the line", () => {
    const front = card("pickpocket");
    const tank = card("thug");
    const r = fight([card("enforcer")], [front, tank]);
    const firstHit = r.rounds.find((x) => x.side === "attacker")!.actions.find((a) => a.type === "attack")!;
    expect(firstHit).toMatchObject({ to: tank.id });
  });

  test("last word puts a spawned card at the front", () => {
    const goon = card("goon");
    const r = fight([card("godfather")], [goon]);
    const spawn = r.rounds.flatMap((x) => x.actions).find((a) => a.type === "spawn");
    expect(spawn).toMatchObject({ side: "defender", card: { name: "brick" } });
    expect(r.winner).toBe("attacker");
  });

  test("thorns hurt the hitter, the vest blocks one hit, rampage grows", () => {
    const capo = card("capo");
    const r = fight([card("enforcer")], [capo]);
    expect(r.rounds.flatMap((x) => x.actions).some((a) => a.type === "thorns" && a.from === capo.id)).toBe(true);

    const don = card("don");
    const r2 = fight([card("godfather")], [don]);
    expect(r2.rounds.flatMap((x) => x.actions).some((a) => a.type === "blocked" && a.to === don.id)).toBe(true);

    const b = card("berserker");
    const r3 = fight([b], [card("warlord")]);
    const last = r3.rounds.at(-1)!;
    const left = [...last.attacker, ...last.defender].find((c) => c.id === b.id);
    if (left) expect(left.attack).toBeGreaterThan(fighterByName.get("berserker")!.attack);
  });

  test("sniper shoots the back of the line, pierce carries on", () => {
    const back = card("pickpocket");
    // The thug's taunt soaks the defender's first hit, so the hitman gets to shoot.
    const r = fight([card("hitman"), card("thug")], [card("enforcer"), back]);
    const hit = r.rounds.find((x) => x.side === "attacker")!.actions.find((a) => a.type === "attack")!;
    expect(hit).toMatchObject({ to: back.id });

    const a = card("archer");
    const p1 = card("pickpocket");
    const p2 = card("pickpocket");
    const r2 = fight([a, card("thug")], [p1, p2]);
    // The crossbow's 6 kills the 1 HP front card and 5 carries on to the next.
    const turn = r2.rounds.find((x) => x.side === "attacker" && x.actions.some((y) => y.type === "attack" && y.from === a.id))!;
    expect(turn.actions.filter((y) => y.type === "died")).toHaveLength(2);
  });

  test("two cards that can't hurt each other end at the round limit, held by the defender", () => {
    const r = fight([card("brick")], [card("brick")]);
    expect(r.winner).toBe("defender");
    expect(r.rounds.length).toBe(1000);
  });

  test("every craftable fighter has a two-resource recipe of its tier", () => {
    for (const f of craftable) {
      expect(f.recipe).toHaveLength(2);
      for (const r of f.recipe) expect(config.items.find((i) => i.name === r.resource)?.level).toBe(f.tier);
    }
  });

  test("rules: guard slots, staff and control refill", () => {
    expect([1, 4, 5, 10, 25, 100].map(guardSlots)).toEqual([1, 1, 2, 3, 5, 5]);
    expect(staffDef(8).attack).toBe(3);
    expect(controlNow(1, 0, CONTROL_REFILL_MS * 1.5)).toBe(2);
    expect(controlNow(0, 0, CONTROL_REFILL_MS * 10)).toBe(MAX_CONTROL);
  });
});

// ---- Server ----------------------------------------------------------------------------------

const HOME = { lat: 42.8746, lng: 74.5698 };
// Away from the cells game.test.ts builds on (same database).
const near = (dLat: number, dLng = 0.37) => ({ lat: HOME.lat + dLat, lng: HOME.lng + dLng });
const code = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (e instanceof GameError) return e.code;
    throw e;
  }
  return null;
};
const go = (id: string, at: { lat: number; lng: number }) => inTx((tx) => setLocation(tx, id, at));
let n = 0;
async function newPlayer(veteran = true) {
  const id = await makeUser();
  await inTx((tx) => createAccount(tx, id, `fighter${++n}`, config.avatars[0], HOME));
  await db.update(player).set({ money: 10_000_000n }).where(eq(player.id, id));
  // Old enough to be past the new-player shield.
  if (veteran) await db.update(player).set({ createdAt: new Date(Date.now() - 100 * 3600_000) }).where(eq(player.id, id));
  return id;
}
const build = async (id: string, at: { lat: number; lng: number }, kind: "business" | "workshop") => {
  await go(id, at);
  return inTx((tx, fx) => (kind === "business" ? buildBusiness(tx, fx, id, at) : buildWorkshop(tx, fx, id, at)));
};
/** Gives a player fighters straight away (as if crafted). */
const give = async (id: string, names: string[]) =>
  (await db.insert(fighter).values(names.map((name) => ({ ownerId: id, name }))).returning()).map((f) => f.id);
/** Lets due jobs run now (squads arrive, crafts finish). */
const fastForward = async () => {
  await db.update(job).set({ runAt: new Date(Date.now() - 1000) });
  await drain();
};

describe("workshop", () => {
  test("builds once, crafts from its stock in a queue, and upgrades for higher tiers", async () => {
    const id = await newPlayer();
    const w = await build(id, near(0.02), "workshop");
    expect(w.kind).toBe("workshop");
    expect(await code(build(id, near(0.021), "workshop"))).toBe("tooManyWorkshops");

    const thug = fighterByName.get("thug")!;
    expect(await code(inTx((tx) => craftFighter(tx, id, w.id, "thug")))).toBe("notEnoughResources");
    for (const r of thug.recipe) await inTx((tx) => addToBuilding(tx, w.id, r.resource, r.count * 2));
    const c1 = await inTx((tx) => craftFighter(tx, id, w.id, "thug"));
    const c2 = await inTx((tx) => craftFighter(tx, id, w.id, "thug"));
    expect(c2.doneAt.getTime() - c1.doneAt.getTime()).toBe(thug.craftMinutes * 60_000);
    expect(await code(inTx((tx) => craftFighter(tx, id, w.id, "enforcer")))).toBe("workshopLevelTooLow");
    expect(await code(inTx((tx) => craftFighter(tx, id, w.id, "assassin")))).toBe("invalid_fighter");

    const view = await getWorkshop(db, id, w.id);
    expect(view.queue).toHaveLength(2);
    await fastForward();
    const home = await fightsHome(db, id);
    expect(home.fighters.map((f) => f.name)).toEqual(["thug", "thug"]);

    const up = await inTx((tx, fx) => upgradeWorkshop(tx, fx, id, w.id));
    expect(up.level).toBe(2);
    const [p] = await db.select().from(player).where(eq(player.id, id));
    expect(p.money).toBeLessThan(10_000_000n - BigInt(WORKSHOP_COST));
  });
});

describe("squads and takeovers", () => {
  test("guards defend; staff fill empty slots; a won fight takes control; three take the business", async () => {
    const owner = await newPlayer();
    const raider = await newPlayer();
    const biz = await build(owner, near(0.03), "business");
    const base = await build(raider, near(0.031), "workshop");

    const d0 = await defense(db, biz.id);
    expect(d0.line).toHaveLength(1);
    expect(d0.line[0].name).toBe("staff");
    expect(d0.control).toBe(3);

    const [guard] = await give(owner, ["thug"]);
    await inTx((tx, fx) => setGuards(tx, fx, owner, biz.id, [guard]));
    expect((await defense(db, biz.id)).line.map((c) => c.name)).toEqual(["thug"]);
    expect(await code(inTx((tx, fx) => setGuards(tx, fx, owner, biz.id, [guard, guard])))).toBe("invalid_fighters");

    // Can't attack your own business, or with someone else's fighters.
    const strong = await give(raider, ["godfather", "godfather", "godfather"]);
    expect(await code(inTx((tx, fx) => sendSquad(tx, fx, owner, { fromId: biz.id, targetId: biz.id, fighters: [guard] })))).toBe("ownBusiness");
    expect(await code(inTx((tx, fx) => sendSquad(tx, fx, raider, { fromId: base.id, targetId: biz.id, fighters: [guard] })))).toBe("fighterNotFound");

    const sent = await inTx((tx, fx) => sendSquad(tx, fx, raider, { fromId: base.id, targetId: biz.id, fighters: strong }));
    expect(sent.squad.fighters).toEqual(["godfather", "godfather", "godfather"]);
    expect((await squadsInView(db, { minLat: HOME.lat, minLng: HOME.lng + 0.3, maxLat: HOME.lat + 0.1, maxLng: HOME.lng + 0.45 })).some((s) => s.id === sent.squad.id)).toBe(true);
    expect(await code(inTx((tx, fx) => sendSquad(tx, fx, raider, { fromId: base.id, targetId: biz.id, fighters: strong })))).toBe("squadAlreadyGoing");
    expect((await defense(db, biz.id, owner)).incoming).toHaveLength(1);

    await fastForward();
    const [f1] = await db.select().from(fightLog).where(eq(fightLog.buildingId, biz.id));
    expect(f1.winner).toBe("attacker");
    expect(f1.control).toBe(2);
    // The guard died for good; the raider's fighters came home.
    expect(await db.select().from(fighter).where(eq(fighter.id, guard))).toHaveLength(0);
    const home = await fightsHome(db, raider);
    expect(home.fighters.filter((f) => f.squadId == null && f.name === "godfather")).toHaveLength(3);
    expect(home.fights[0].id).toBe(f1.id);
    const replay = await getFight(db, owner, f1.id);
    expect((replay.log as { rounds: unknown[] }).rounds.length).toBeGreaterThan(0);
    expect(await code(getFight(db, await newPlayer(), f1.id))).toBe("fightNotFound");

    // Resting after a won fight.
    expect(await code(inTx((tx, fx) => sendSquad(tx, fx, raider, { fromId: base.id, targetId: biz.id, fighters: strong })))).toBe("businessResting");

    // Two more wins (skip the rest), and the business changes hands.
    for (const left of [1, 0]) {
      await db.update(building).set({ safeUntil: null, controlAt: new Date() }).where(eq(building.id, biz.id));
      await inTx((tx, fx) => sendSquad(tx, fx, raider, { fromId: base.id, targetId: biz.id, fighters: strong }));
      await fastForward();
      const [b] = await db.select().from(building).where(eq(building.id, biz.id));
      if (left > 0) expect(b.control).toBe(left);
    }
    const [taken] = await db.select().from(entity).where(eq(entity.id, biz.id));
    expect(taken.ownerId).toBe(raider);
    const fights = await db.select().from(fightLog).where(and(eq(fightLog.buildingId, biz.id), eq(fightLog.takeover, true)));
    expect(fights).toHaveLength(1);
    const after = await defense(db, biz.id);
    expect(after.control).toBe(1);
  });

  test("a squad that loses dies, and the business regains control", async () => {
    const owner = await newPlayer();
    const raider = await newPlayer();
    const biz = await build(owner, near(0.04), "business");
    const base = await build(raider, near(0.041), "workshop");
    await db.update(building).set({ control: 1, controlAt: new Date() }).where(eq(building.id, biz.id));
    const guards = await give(owner, ["godfather"]);
    await inTx((tx, fx) => setGuards(tx, fx, owner, biz.id, guards));
    const weak = await give(raider, ["pickpocket"]);
    await inTx((tx, fx) => sendSquad(tx, fx, raider, { fromId: base.id, targetId: biz.id, fighters: weak }));
    await fastForward();
    expect(await db.select().from(fighter).where(eq(fighter.id, weak[0]))).toHaveLength(0);
    expect((await defense(db, biz.id)).control).toBe(2);
  });

  test("new players are shielded until they attack; neglected businesses lose their staff", async () => {
    const fresh = await newPlayer(false);
    const raider = await newPlayer();
    const biz = await build(fresh, near(0.05), "business");
    const base = await build(raider, near(0.055), "workshop");
    const squadIds = await give(raider, ["thug"]);
    expect(await code(inTx((tx, fx) => sendSquad(tx, fx, raider, { fromId: base.id, targetId: biz.id, fighters: squadIds })))).toBe("playerShielded");
    expect((await defense(db, biz.id)).shielded).toBe(true);

    // Attacking someone drops your own shield.
    const otherBiz = await build(raider, near(0.06), "business");
    const theirs = await give(fresh, ["thug"]);
    const freshBase = await build(fresh, near(0.065), "workshop");
    await inTx((tx, fx) => sendSquad(tx, fx, fresh, { fromId: freshBase.id, targetId: otherBiz.id, fighters: theirs }));
    expect((await defense(db, biz.id)).shielded).toBe(false);

    await db.update(building).set({ tickedAt: new Date(Date.now() - 49 * 3600_000) }).where(eq(building.id, biz.id));
    const d = await defense(db, biz.id);
    expect(d.neglected).toBe(true);
    expect(d.line).toHaveLength(0);
  });
});
