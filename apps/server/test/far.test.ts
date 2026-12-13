import { describe, expect, test } from "bun:test";
import { farCaves, farDots, splitCaves } from "../src/game/far";

const row = (lat: number, lng: number, owner: string | null = "x", market = false) => ({ lat, lng, owner, market });
const world = { minLat: -90, minLng: -180, maxLat: 90, maxLng: 180 };

describe("far view", () => {
  test("keeps far apart buildings as separate dots and merges close ones", () => {
    const rows = [row(55.75, 37.61), row(55.7501, 37.6101), row(42.87, 74.57)];
    const dots = farDots(rows, { ...world, zoom: 4 }, null);
    expect(dots.length).toBe(2);
    expect(dots.map((d) => d[2]).sort()).toEqual([1, 2]);
    // Up close the two Moscow ones are apart.
    expect(farDots(rows, { ...world, zoom: 20 }, null).length).toBe(3);
  });

  test("counts mine and markets, and only what's in view", () => {
    const rows = [row(55.75, 37.61, "me"), row(55.7501, 37.6101, null, true), row(42.87, 74.57, "me")];
    const dots = farDots(rows, { minLat: 50, minLng: 30, maxLat: 60, maxLng: 40, zoom: 5 }, "me");
    expect(dots).toHaveLength(1);
    expect(dots[0].slice(2)).toEqual([2, 1, 1]);
  });

  test("stays small however many buildings there are", () => {
    const rows = Array.from({ length: 60_000 }, (_, i) => row(-60 + (i % 300) * 0.4, -170 + Math.floor(i / 300) * 1.7));
    const dots = farDots(rows, { ...world, zoom: 6 }, null);
    expect(dots.length).toBeLessThanOrEqual(15_000);
    expect(dots.reduce((s, d) => s + d[2], 0)).toBe(60_000);
  });

  test("lists every cave apart from the dots, with its good and whose it is", () => {
    const at = (id: number, kind: string, owner: string | null, resource: string | null = null) => ({ id, lat: 55.75, lng: 37.61, owner, kind, resource });
    const [caves, rest] = splitCaves([at(1, "cave", null, "coal"), at(2, "cave", "me", "iron"), at(3, "cave", "you", "salt"), at(4, "business", "me")]);
    expect(rest.map((r) => r.id)).toEqual([4]);
    expect(farCaves(caves, { ...world, zoom: 3 }, "me")).toEqual([
      [1, 37.61, 55.75, "coal", 0],
      [2, 37.61, 55.75, "iron", 1],
      [3, 37.61, 55.75, "salt", 2],
    ]);
    expect(farCaves(caves, { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1, zoom: 3 }, "me")).toEqual([]);
  });
});
