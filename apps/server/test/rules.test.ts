import { describe, expect, test } from "bun:test";
import { businessBuildCost, businessMoneyPerMinute, areaOf, cellOf, cellsInRadius, cellOutlines, cellsAlong, wallDetourM, areasForView, inPlayArea, isArea, MOSCOW, parsePlayAreas, truckFlies, truckRoute } from "@package/game";

test("a city-sized view maps to a few dozen live-update areas", () => {
  const view = { minLat: 42.82, minLng: 74.52, maxLat: 42.92, maxLng: 74.66 };
  const areas = areasForView(view);
  expect(areas.length).toBeGreaterThan(5);
  expect(areas.length).toBeLessThan(150);
  expect(areas).toContain(areaOf({ lat: 42.87, lng: 74.6 }));
  expect(areas.every(isArea)).toBe(true);
  expect(areasForView({ minLat: 30, minLng: 60, maxLat: 50, maxLng: 90 })).toEqual([]);
  // The whole world (zoomed all the way out) answers at once instead of listing millions of cells.
  const t = performance.now();
  expect(areasForView({ minLat: -85, minLng: -540, maxLat: 85, maxLng: 540 })).toEqual([]);
  expect(performance.now() - t).toBeLessThan(50);
  expect(isArea("not-a-cell")).toBe(false);
});

test("truck route matches the original formula", () => {
  // 1 km by truck (type 1): 1000/25 s, ceil(1000*0.25) per truck, 150 units -> 2 trucks.
  expect(truckRoute(1000, 1, 150, new Set())).toEqual({ distance: 1000, duration: 40, costPerTruck: 250, trucks: 2, cost: 500, stations: 0 });
  // Gas stations on the way: +5% speed each, stacking; the price stays.
  expect(truckRoute(1000, 1, 150, new Set(), 1000, 4)).toMatchObject({ duration: 40 / 1.2, cost: 500, stations: 4 });
});

test("new players start inside the city they picked", async () => {
  const { city, cityAt, cityRadiusM, distance, findCities, spawnPoint } = await import("@package/game");
  const rows = (await import("@package/game/cities.json")).default as import("@package/game").CityRow[];
  const moscow = findCities(rows, "mosc")[0]!;
  expect(moscow.name).toBe("Moscow");
  for (let i = 0; i < 200; i++) {
    const at = spawnPoint(moscow, moscow.population);
    expect(distance(moscow, at)).toBeLessThanOrEqual(cityRadiusM(moscow.population) * 0.3 + 1);
    // Inside some city's area (big cities list their districts too), so flights work from day one.
    expect(cityAt(rows, at)).not.toBeNull();
  }
  // Edge of the disc, due east.
  const edge = spawnPoint(moscow, moscow.population, () => 0.9999999);
  expect(Math.round(distance(moscow, edge) / 100)).toBe(Math.round((cityRadiusM(moscow.population) * 0.3) / 100));
  // With no search, the guessed country comes first, then the rest of the world.
  const list = findCities(rows, "", { country: "KG", limit: 5 });
  expect(list[0]!.country).toBe("KG");
  expect(list.some((c) => c.country !== "KG")).toBe(true);
  expect(findCities(rows, "", { skip: 0 })[0]!.id).toBe(1);
  expect(city(rows, -1)).toBeNull();
});

test("airports: where you are, nearest, search", async () => {
  const { airportAt, findAirports, nearestAirports, planeQuote, AIRPORT } = await import("@package/game");
  const rows = (await import("@package/game/airports.json")).default as import("@package/game").AirportRow[];
  const bishkek = { lat: 42.8746, lng: 74.5698 };
  expect(airportAt(rows, bishkek)).toBeNull();
  const [nearest] = nearestAirports(rows, bishkek, 1);
  expect(nearest!.id).toBe("FRU");
  expect(airportAt(rows, { lat: 43.07, lng: 74.48 })!.id).toBe("FRU");
  expect(nearest!.metres).toBeGreaterThan(AIRPORT.radiusM);
  expect(findAirports(rows, "ala")[0]!.id).toBe("ALA");
  expect(findAirports(rows, "moscow").map((a) => a.id)).toContain("SVO");
  expect(findAirports(rows, "", { country: "KG", limit: 2 }).map((a) => a.country)).toEqual(["KG", "KG"]);
  expect(findAirports(rows, "fru", { skip: "FRU" }).some((a) => a.id === "FRU")).toBe(false);
  const q = planeQuote(nearest!, findAirports(rows, "ALA")[0]!);
  expect(q.boardingSeconds).toBeGreaterThan(0);
  expect(q.seconds).toBeGreaterThan(q.boardingSeconds);
});

test("play area: inside, outside, and a broken flag payload falls back to Moscow", () => {
  
  expect(inPlayArea([], { lat: 42.87, lng: 74.57 })).toBe(true);
  expect(inPlayArea([MOSCOW], { lat: 55.9775, lng: 37.3867 })).toBe(true); // Sheremetyevo
  expect(inPlayArea([MOSCOW], { lat: 55.5533, lng: 38.15 })).toBe(true); // Zhukovsky
  expect(inPlayArea([MOSCOW], { lat: 59.93, lng: 30.33 })).toBe(false); // St Petersburg
  const spb = { name: "St Petersburg", lat: 59.93, lng: 30.33, radiusM: 30000 };
  expect(parsePlayAreas(JSON.stringify({ areas: [MOSCOW, spb] }))).toEqual([MOSCOW, spb]);
  expect(parsePlayAreas([spb])).toEqual([spb]);
  expect(parsePlayAreas("not json")).toEqual([MOSCOW]);
  expect(parsePlayAreas(null)).toEqual([MOSCOW]);
  expect(parsePlayAreas({ areas: [{ name: "x" }] })).toEqual([MOSCOW]);
});

test("chat filter stars out swearing but not ordinary words", async () => {
  const { censor, cleanChat, CHAT_MAX_LENGTH } = await import("@package/game");
  for (const bad of ["сука", "xуйня", "нахуй", "заебал", "пиздец", "бля", "fuck", "Shit"]) expect(censor(bad)).toBe("*".repeat(bad.length));
  for (const ok of ["привет", "оскорблять", "употреблять", "ребаланс", "страхуется", "учебник", "мудрый", "херсон", "Hello", "hi"]) expect(censor(ok)).toBe(ok);
  expect(censor("ты сука, привет")).toBe("ты ****, привет");
  expect(cleanChat("  a \n​ b  ")).toBe("a b");
  expect(cleanChat("x".repeat(500)).length).toBe(CHAT_MAX_LENGTH);
});

test("an order on its way loads, then drives, then flies", async () => {
  const { deliveryPosition, DELIVERY } = await import("@package/game");
  const a = { lat: 55, lng: 37 }, b = { lat: 55, lng: 38 }, c = { lat: 59, lng: 30 };
  const load = DELIVERY.loadMin * 60;
  const legs = [
    { kind: "truck" as const, from: a, to: b, seconds: load + 600 },
    { kind: "plane" as const, from: b, to: c, seconds: 3600 },
  ];
  expect(deliveryPosition(legs, 0, 1000)).toMatchObject({ lat: 55, lng: 37, leg: 0, loading: true });
  const mid = deliveryPosition(legs, 0, (load + 300) * 1000)!;
  expect(mid.loading).toBe(false);
  expect(mid.lng).toBeCloseTo(37.5);
  const fly = deliveryPosition(legs, 0, (load + 600 + 1800) * 1000)!;
  expect(fly).toMatchObject({ leg: 1, kind: "plane" });
  const end = deliveryPosition(legs, 0, 1e12)!;
  expect(end.lat).toBeCloseTo(59);
  expect(end.lng).toBeCloseTo(30);
  expect(deliveryPosition([], 0, 0)).toBeNull();
});

test("only planes fly straight over the city", () => {
  expect([0, 1, 2].map(truckFlies)).toEqual([false, false, true]);
});

describe("walls on the way", () => {
  test("a wall's weight grows with its hit points", () => {
    expect(wallDetourM([300])).toBe(1100);
    expect(wallDetourM([2500])).toBe(5500);
    expect(wallDetourM([300, 300])).toBe(2200);
  });
  test("every cell a long straight segment crosses is found", () => {
    const a = { lat: 55.75, lng: 37.6 };
    const b = { lat: 55.75, lng: 37.64 };
    const cells = cellsAlong([[a.lng, a.lat], [b.lng, b.lat]]);
    expect(cells[0]).toBe(cellOf(a));
    expect(cells[cells.length - 1]).toBe(cellOf(b));
    for (let i = 1; i < cells.length; i++) expect(cellsInRadius(cells[i - 1], 1)).toContain(cells[i]);
  });
  test("outlines of neighbouring cells merge into one shape", () => {
    const c = cellOf({ lat: 55.75, lng: 37.6 });
    expect(cellOutlines(cellsInRadius(c, 1)).length).toBe(1);
  });
});

test("each business costs 5% more than the last, up to a safe cap", () => {
  expect(businessBuildCost(0)).toBe(1000);
  expect(businessBuildCost(1)).toBe(1050);
  expect(businessBuildCost(50)).toBe(11467);
  expect(businessBuildCost(5000)).toBe(1e15);
});

test("business income rises at every level", () => {
  for (let l = 2; l <= 100; l++) expect(businessMoneyPerMinute(l)).toBeGreaterThan(businessMoneyPerMinute(l - 1));
});
