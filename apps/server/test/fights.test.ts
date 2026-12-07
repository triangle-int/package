import { describe, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";
import {
  cardOf,
  config,
  craftable,
  fight,
  fighterByName,
  guardSlots,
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
    const r = fight([card("intern")], [card("intern")]);
    expect(r.winner).toBe("defender");
    expect(r.rounds[0].side).toBe("defender");
    expect(r.attacker).toHaveLength(0);
    expect(r.defender).toHaveLength(1);
  });

  test("a bigger line beats a smaller one, and the inputs are not changed", () => {
    const a = [card("accountant"), card("accountant"), card("accountant")];
    const d = [card("security")];
    const r = fight(a, d);
    expect(r.winner).toBe("attacker");
    expect(a[0].hp).toBe(fighterByName.get("accountant")!.health);
  });

  test("taunt draws the hit even from the back of the line", () => {
    const front = card("intern");
    const tank = card("security");
    const r = fight([card("accountant")], [front, tank]);
    const firstHit = r.rounds.find((x) => x.side === "attacker")!.actions.find((a) => a.type === "attack")!;
    expect(firstHit).toMatchObject({ to: tank.id });
  });

  test("last word puts a spawned card at the front", () => {
    const goon = card("clerk");
    const r = fight([card("ceo")], [goon]);
    const spawn = r.rounds.flatMap((x) => x.actions).find((a) => a.type === "spawn");
    expect(spawn).toMatchObject({ side: "defender", card: { name: "paperwork" } });
    expect(r.winner).toBe("attacker");
  });

  test("thorns hurt the hitter, the vest blocks one hit, rampage grows", () => {
    const capo = card("lawyer");
    const r = fight([card("accountant")], [capo]);
    expect(r.rounds.flatMap((x) => x.actions).some((a) => a.type === "thorns" && a.from === capo.id)).toBe(true);

    const don = card("auditor");
    const r2 = fight([card("ceo")], [don]);
    expect(r2.rounds.flatMap((x) => x.actions).some((a) => a.type === "blocked" && a.to === don.id)).toBe(true);

    const b = card("workaholic");
    const r3 = fight([b], [card("inspector")]);
    const last = r3.rounds.at(-1)!;
    const left = [...last.attacker, ...last.defender].find((c) => c.id === b.id);
    if (left) expect(left.attack).toBeGreaterThan(fighterByName.get("workaholic")!.attack);
  });

  test("sniper shoots the back of the line, pierce carries on", () => {
    const back = card("intern");
    // The thug's taunt soaks the defender's first hit, so the hitman gets to shoot.
    const r = fight([card("headhunter"), card("security")], [card("accountant"), back]);
    const hit = r.rounds.find((x) => x.side === "attacker")!.actions.find((a) => a.type === "attack")!;
    expect(hit).toMatchObject({ to: back.id });

    const a = card("pr");
    const p1 = card("intern");
    const p2 = card("intern");
    const r2 = fight([a, card("security")], [p1, p2]);
    // The crossbow's 6 kills the 1 HP front card and 5 carries on to the next.
    const turn = r2.rounds.find((x) => x.side === "attacker" && x.actions.some((y) => y.type === "attack" && y.from === a.id))!;
    expect(turn.actions.filter((y) => y.type === "died")).toHaveLength(2);
  });

  test("two cards that can't hurt each other end at the round limit, held by the defender", () => {
    const r = fight([card("paperwork")], [card("paperwork")]);
    expect(r.winner).toBe("defender");
    expect(r.rounds.length).toBe(1000);
  });

  test("every craftable fighter has a two-resource recipe of its tier", () => {
    for (const f of craftable) {
      expect(f.recipe).toHaveLength(2);
      for (const r of f.recipe) expect(config.items.find((i) => i.name === r.resource)?.level).toBe(f.tier);
    }
  });

  test("rules: guard slots and staff", () => {
    expect([1, 4, 5, 10, 25, 100].map(guardSlots)).toEqual([1, 1, 2, 3, 5, 5]);
    expect(staffDef(8).attack).toBe(3);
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
  // Level 9 ("Lvl 10"): the Office is open.
  await db.update(player).set({ money: 10_000_000n, level: 9 }).where(eq(player.id, id));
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

    const thug = fighterByName.get("security")!;
    expect(await code(inTx((tx) => craftFighter(tx, id, w.id, "security")))).toBe("notEnoughResources");
    for (const r of thug.recipe) await inTx((tx) => addToBuilding(tx, w.id, r.resource, r.count * 2));
    const c1 = await inTx((tx) => craftFighter(tx, id, w.id, "security"));
    const c2 = await inTx((tx) => craftFighter(tx, id, w.id, "security"));
    expect(c2.doneAt.getTime() - c1.doneAt.getTime()).toBe(thug.craftMinutes * 60_000);
    expect(await code(inTx((tx) => craftFighter(tx, id, w.id, "accountant")))).toBe("workshopLevelTooLow");
    expect(await code(inTx((tx) => craftFighter(tx, id, w.id, "spy")))).toBe("invalid_fighter");

    const view = await getWorkshop(db, id, w.id);
    expect(view.queue).toHaveLength(2);
    await fastForward();
    const home = await fightsHome(db, id);
    expect(home.fighters.map((f) => f.name)).toEqual(["security", "security"]);

    const up = await inTx((tx, fx) => upgradeWorkshop(tx, fx, id, w.id));
    expect(up.level).toBe(2);
    const [p] = await db.select().from(player).where(eq(player.id, id));
    expect(p.money).toBeLessThan(10_000_000n - BigInt(WORKSHOP_COST));
  });
});

describe("squads and takeovers", () => {
  test("guards defend; staff fill empty slots; one won fight takes the business", async () => {
    const owner = await newPlayer();
    const raider = await newPlayer();
    const biz = await build(owner, near(0.03), "business");
    const base = await build(raider, near(0.031), "workshop");

    const d0 = await defense(db, biz.id);
    expect(d0.line).toHaveLength(1);
    expect(d0.line[0].name).toBe("staff");

    const [guard] = await give(owner, ["security"]);
    await inTx((tx, fx) => setGuards(tx, fx, owner, biz.id, [guard]));
    expect((await defense(db, biz.id)).line.map((c) => c.name)).toEqual(["security"]);
    expect(await code(inTx((tx, fx) => setGuards(tx, fx, owner, biz.id, [guard, guard])))).toBe("invalid_fighters");

    // Can't attack your own business, or with someone else's fighters.
    const strong = await give(raider, ["ceo", "ceo", "ceo"]);
    expect(await code(inTx((tx, fx) => sendSquad(tx, fx, owner, { fromId: biz.id, targetId: biz.id, fighters: [guard] })))).toBe("ownBusiness");
    expect(await code(inTx((tx, fx) => sendSquad(tx, fx, raider, { fromId: base.id, targetId: biz.id, fighters: [guard] })))).toBe("fighterNotFound");

    const sent = await inTx((tx, fx) => sendSquad(tx, fx, raider, { fromId: base.id, targetId: biz.id, fighters: strong }));
    expect(sent.squad.fighters).toEqual(["ceo", "ceo", "ceo"]);
    expect((await squadsInView(db, { minLat: HOME.lat, minLng: HOME.lng + 0.3, maxLat: HOME.lat + 0.1, maxLng: HOME.lng + 0.45 })).some((s) => s.id === sent.squad.id)).toBe(true);
    expect(await code(inTx((tx, fx) => sendSquad(tx, fx, raider, { fromId: base.id, targetId: biz.id, fighters: strong })))).toBe("squadAlreadyGoing");
    expect((await defense(db, biz.id, owner)).incoming).toHaveLength(1);

    await fastForward();
    const [f1] = await db.select().from(fightLog).where(eq(fightLog.buildingId, biz.id));
    expect(f1.winner).toBe("attacker");
    expect(f1.takeover).toBe(true);
    // The guard died for good; the raider's fighters came home; the business is theirs.
    expect(await db.select().from(fighter).where(eq(fighter.id, guard))).toHaveLength(0);
    const [taken] = await db.select().from(entity).where(eq(entity.id, biz.id));
    expect(taken.ownerId).toBe(raider);
    const home = await fightsHome(db, raider);
    expect(home.fighters.filter((f) => f.squadId == null && f.name === "ceo")).toHaveLength(3);
    expect(home.fights[0].id).toBe(f1.id);
    const replay = await getFight(db, owner, f1.id);
    expect((replay.log as { rounds: unknown[] }).rounds.length).toBeGreaterThan(0);
    expect(await code(getFight(db, await newPlayer(), f1.id))).toBe("fightNotFound");

    // The old owner can't strike straight back: the business rests after a fight.
    const back = await give(owner, ["ceo"]);
    const ownerBase = await build(owner, near(0.032), "workshop");
    expect(await code(inTx((tx, fx) => sendSquad(tx, fx, owner, { fromId: ownerBase.id, targetId: biz.id, fighters: back })))).toBe("businessResting");
  });

  test("a squad that loses dies, and the business stays", async () => {
    const owner = await newPlayer();
    const raider = await newPlayer();
    const biz = await build(owner, near(0.04), "business");
    const base = await build(raider, near(0.041), "workshop");
    const guards = await give(owner, ["ceo"]);
    await inTx((tx, fx) => setGuards(tx, fx, owner, biz.id, guards));
    const weak = await give(raider, ["intern"]);
    await inTx((tx, fx) => sendSquad(tx, fx, raider, { fromId: base.id, targetId: biz.id, fighters: weak }));
    await fastForward();
    expect(await db.select().from(fighter).where(eq(fighter.id, weak[0]))).toHaveLength(0);
    const [kept] = await db.select().from(entity).where(eq(entity.id, biz.id));
    expect(kept.ownerId).toBe(owner);
    const [lost] = await db.select().from(fightLog).where(eq(fightLog.buildingId, biz.id));
    expect(lost.takeover).toBe(false);
  });

  test("new players are shielded until they attack; neglected businesses lose their staff", async () => {
    const fresh = await newPlayer(false);
    const raider = await newPlayer();
    const biz = await build(fresh, near(0.05), "business");
    const base = await build(raider, near(0.055), "workshop");
    const squadIds = await give(raider, ["security"]);
    expect(await code(inTx((tx, fx) => sendSquad(tx, fx, raider, { fromId: base.id, targetId: biz.id, fighters: squadIds })))).toBe("playerShielded");
    expect((await defense(db, biz.id)).shielded).toBe(true);

    // Attacking someone drops your own shield.
    const otherBiz = await build(raider, near(0.06), "business");
    const theirs = await give(fresh, ["security"]);
    const freshBase = await build(fresh, near(0.065), "workshop");
    await inTx((tx, fx) => sendSquad(tx, fx, fresh, { fromId: freshBase.id, targetId: otherBiz.id, fighters: theirs }));
    expect((await defense(db, biz.id)).shielded).toBe(false);

    await db.update(building).set({ tickedAt: new Date(Date.now() - 49 * 3600_000) }).where(eq(building.id, biz.id));
    const d = await defense(db, biz.id);
    expect(d.neglected).toBe(true);
    expect(d.line).toHaveLength(0);
  });
});
