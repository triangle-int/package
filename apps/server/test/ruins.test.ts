import { describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { businessBuildCost, cellCenter, cellOf, cellsInRadius, config, ruinCellOf, ruinSalvage } from "@package/game";
import { makeUser } from "./db";
import { db } from "../src/db";
import { founder, player, ruin, veteran } from "../src/db/schema";
import { createAccount, setLocation } from "../src/game/account";
import { buildBusiness } from "../src/game/buildings";
import { h3ToBig } from "../src/game/entities";
import { founders, ruinsInView, veterans } from "../src/game/ruins";
import { inTx } from "../src/game/tx";

const HOME = { lat: 42.8746, lng: 74.5698 }; // Bishkek, as in game.test.ts
const money = async (id: string) => (await db.select().from(player).where(eq(player.id, id)))[0].money;
let n = 0;
async function newPlayer(at = HOME) {
  const id = await makeUser();
  await inTx((tx) => createAccount(tx, id, `ruiner${++n}`, config.avatars[0], at));
  return id;
}

describe("ruins of 2021", () => {
  test("the first business in a ruin pays the salvage once, then the ruin is gone", async () => {
    const at = { lat: HOME.lat - 0.02, lng: HOME.lng + 0.02 };
    const cell = ruinCellOf(at);
    const centre = cellCenter(cell);
    await db.insert(ruin).values({ cell: h3ToBig(cell), lat: centre.lat, lng: centre.lng, businesses: 12, bestLevel: 80 });

    const box = { minLat: centre.lat - 0.01, maxLat: centre.lat + 0.01, minLng: centre.lng - 0.01, maxLng: centre.lng + 0.01 };
    const seen = await ruinsInView(db, box);
    expect(seen.map((r) => r.cell)).toContain(cell);
    expect(seen.find((r) => r.cell === cell)!.salvage).toBe(ruinSalvage(12));

    // Two different building cells inside the same ruin cell.
    const [a, b] = cellsInRadius(cellOf(centre), 1)
      .filter((c) => c !== cellOf(centre) && ruinCellOf(cellCenter(c)) === cell)
      .slice(0, 2)
      .map(cellCenter);
    const first = await newPlayer(a);
    const second = await newPlayer(b);
    await inTx((tx) => setLocation(tx, first, a));
    await inTx((tx) => setLocation(tx, second, b));

    const before = await money(first);
    const built = await inTx((tx, fx) => buildBusiness(tx, fx, first, a));
    expect((built as { salvage?: number }).salvage).toBe(ruinSalvage(12));
    expect(await money(first)).toBe(before - BigInt(businessBuildCost()) + BigInt(ruinSalvage(12)));

    const again = await inTx((tx, fx) => buildBusiness(tx, fx, second, b));
    expect((again as { salvage?: number }).salvage).toBeUndefined();
    expect((await ruinsInView(db, box)).map((r) => r.cell)).not.toContain(cell);
  });

  test("a ruin with a business already in its cell stays off the map", async () => {
    // The business goes up first, before the ruin exists, so it never claims it.
    const at = cellCenter(cellOf({ lat: HOME.lat + 0.03, lng: HOME.lng - 0.03 }));
    const builder = await newPlayer(at);
    await inTx((tx) => setLocation(tx, builder, at));
    await inTx((tx, fx) => buildBusiness(tx, fx, builder, at));

    const cell = ruinCellOf(at);
    const centre = cellCenter(cell);
    await db.insert(ruin).values({ cell: h3ToBig(cell), lat: centre.lat, lng: centre.lng, businesses: 3, bestLevel: 5 });
    const box = { minLat: centre.lat - 0.01, maxLat: centre.lat + 0.01, minLng: centre.lng - 0.01, maxLng: centre.lng + 0.01 };
    expect((await ruinsInView(db, box)).map((r) => r.cell)).not.toContain(cell);
  });

  test("salvage grows with the old businesses and is capped", () => {
    expect(ruinSalvage(2)).toBeLessThan(ruinSalvage(10));
    expect(ruinSalvage(1000)).toBe(ruinSalvage(30));
    expect(ruinSalvage(30)).toBe(2_000);
  });

  test("the founders wall lists by rank and leaves out hidden players", async () => {
    await db.insert(founder).values([
      { rank: 2, nickname: "Second", businesses: 10, bestLevel: 50 },
      { rank: 1, nickname: "First", businesses: 20, bestLevel: 100, avatar: config.avatars[3] },
      { rank: 3, nickname: "Hidden", businesses: 5, bestLevel: 10, hidden: true },
    ]);
    const wall = await founders(db);
    expect(wall.map((f) => f.nickname)).toEqual(["First", "Second"]);
  });

  test("the veterans wall lists every nickname A to Z", async () => {
    await db.insert(veteran).values([{ nickname: "zed" }, { nickname: "Alpha" }, { nickname: "beta" }]);
    expect(await veterans(db)).toEqual(["Alpha", "beta", "zed"]);
  });
});
