import { expect, test } from "bun:test";
import { areaOf, areasForView, isArea, truckRoute } from "@package/game";

test("a city-sized view maps to a few dozen live-update areas", () => {
  const view = { minLat: 42.82, minLng: 74.52, maxLat: 42.92, maxLng: 74.66 };
  const areas = areasForView(view);
  expect(areas.length).toBeGreaterThan(5);
  expect(areas.length).toBeLessThan(150);
  expect(areas).toContain(areaOf({ lat: 42.87, lng: 74.6 }));
  expect(areas.every(isArea)).toBe(true);
  expect(areasForView({ minLat: 30, minLng: 60, maxLat: 50, maxLng: 90 })).toEqual([]);
  expect(isArea("not-a-cell")).toBe(false);
});

test("truck route matches the original formula", () => {
  // 1 km by truck (type 1): 1000/25 s, ceil(1000*0.25) per truck, 150 units -> 2 trucks.
  expect(truckRoute(1000, 1, 150, new Set())).toEqual({ distance: 1000, duration: 40, costPerTruck: 250, trucks: 2, cost: 500 });
});
