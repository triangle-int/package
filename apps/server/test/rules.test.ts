import { expect, test } from "bun:test";
import {
  areaOf,
  areasForView,
  businessMoneyPerMinute,
  businessUpgradeCost,
  factoryPerMinute,
  factoryUpgradeCost,
  hubPrice,
  inPlayArea,
  isArea,
  MOSCOW,
  nextStreak,
  streakBonus,
  parsePlayAreas,
  soloBuyPrice,
  soloSellPrice,
  truckRoute,
} from "@package/game";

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

test("truck route: original speeds, courier prices", () => {
  // 1 km by truck (type 1): 1000/25 s, ceil(1000*0.035) per truck, 150 units -> 2 trucks.
  expect(truckRoute(1000, 1, 150, new Set())).toEqual({ distance: 1000, duration: 40, costPerTruck: 35, trucks: 2, cost: 70 });
});

test("courier economy: a hub run pays, and beats a level 1 business by far", () => {
  // A level 1 factory runs an hour of goods 10 km to a hub in vans: the cargo is worth far more than the trip.
  const hour = Math.floor(factoryPerMinute(1, new Set()) * 60);
  const trip = truckRoute(10_000, 0, hour, new Set());
  const sale = hour * hubPrice(1);
  expect(sale).toBeGreaterThan(trip.cost * 3);
  // The active loop out-earns a level 1 business, which is where the money goes.
  expect(sale - trip.cost).toBeGreaterThan(businessMoneyPerMinute(1) * 60 * 5);
  // Higher-level goods pay more; the state sells for more than hubs pay.
  expect(hubPrice(2)).toBeGreaterThan(hubPrice(1));
  expect(soloBuyPrice(1, 1)).toBeGreaterThan(soloSellPrice(1, 1));
  // Upgrades cost money, growing with level.
  expect(businessUpgradeCost(2)).toBeGreaterThan(businessUpgradeCost(1));
  expect(factoryUpgradeCost(4)).toBeGreaterThan(factoryUpgradeCost(1)); // the step up to level 2 goods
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

test("delivery streak: quick sales build it, a long gap resets it, the bonus caps at +25%", () => {
  const now = 1_000_000_000;
  expect(nextStreak(0, null, now)).toBe(1);
  expect(nextStreak(3, now - 10 * 60_000, now)).toBe(4);
  expect(nextStreak(3, now - 20 * 60_000, now)).toBe(1);
  expect(streakBonus(1)).toBe(0);
  expect(streakBonus(2)).toBeCloseTo(0.05);
  expect(streakBonus(40)).toBeCloseTo(0.25);
});
