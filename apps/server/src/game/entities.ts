import { and, count, eq, getTableColumns, sql, type SQL } from "drizzle-orm";
import { areaOf, cellCenter, cellOf, GAS_REACH_M, type Coords } from "@package/game";
import type { Road } from "./router";
import type { Q, Tx } from "../db";
import { building, entity, player, type EntityKind } from "../db/schema";
import { fail } from "../http";

/**
 * The map is one table, `entity` (see schema.ts). This module holds the shared
 * pieces: H3 ids as bigints, PostGIS predicates, and the building view.
 *
 * Positions written here are durable snapshots. Things that move continuously
 * (NPCs later) should keep their hot position in memory and persist it every
 * few seconds; trucks need no writes in between since clients interpolate them.
 */

export const h3ToBig = (cell: string) => BigInt(`0x${cell}`);
export const bigToH3 = (n: bigint) => n.toString(16);

/** Snaps a point to its H3 cell centre and returns the entity location columns. */
export function placeAt(c: Coords) {
  const cell = cellOf(c);
  const centre = cellCenter(cell);
  return { lat: centre.lat, lng: centre.lng, cell: h3ToBig(cell), area: h3ToBig(areaOf(centre)) };
}
/** Location columns for an exact point (players, trucks). */
export function pointAt(c: Coords) {
  const cell = cellOf(c);
  return { lat: c.lat, lng: c.lng, cell: h3ToBig(cell), area: h3ToBig(areaOf(c)) };
}

/**
 * Columns that send a mover from `from` to `to`: along the road when there is
 * one, else straight. Pass `null` for both to clear them on arrival.
 */
export function routeTo(from: Coords, to: Coords, road: Road | null) {
  return {
    toLat: to.lat,
    toLng: to.lng,
    route: road?.route ?? null,
    path: lineOf(from, to, road) as unknown as string,
  };
}

/** The line a mover follows, as a PostGIS geography: the road, or the straight line without one. */
export function lineOf(from: Coords, to: Coords, road: Road | null) {
  const pts = road?.path ?? [
    [from.lng, from.lat],
    [to.lng, to.lat],
  ];
  const wkt = `LINESTRING(${pts.map(([x, y]) => `${x} ${y}`).join(",")})`;
  return sql`extensions.st_geogfromtext(${`SRID=4326;${wkt}`})`;
}

/** Gas stations (anyone's) within reach of the line a truck will drive; each one speeds it up. */
export async function stationsAlong(q: Q, from: Coords, to: Coords, road: Road | null) {
  const [r] = await q
    .select({ n: count() })
    .from(entity)
    .where(and(eq(entity.kind, "gas_station"), sql`extensions.st_dwithin(${entity.geog}, ${lineOf(from, to, road)}, ${GAS_REACH_M})`));
  return r.n;
}
export const noRoute = { toLat: null, toLng: null, route: null, path: null, departsAt: null, arrivesAt: null };

const pt = (c: Coords) =>
  sql`extensions.st_setsrid(extensions.st_makepoint(${c.lng}, ${c.lat}), 4326)::extensions.geography`;

/** Entity within `metres` of a point (GiST index on geog). */
export const near = (c: Coords, metres: number, col: SQL | typeof entity.geog = entity.geog) =>
  sql`extensions.st_dwithin(${col}, ${pt(c)}, ${metres})`;

export type Bounds = { minLat: number; minLng: number; maxLat: number; maxLng: number };
const envelope = (b: Bounds) =>
  sql`extensions.st_makeenvelope(${b.minLng}, ${b.minLat}, ${b.maxLng}, ${b.maxLat}, 4326)::extensions.geography`;
/** Entity whose position falls in the box (GiST index on geog). */
export const inBox = (b: Bounds) => sql`${entity.geog} operator(extensions.&&) ${envelope(b)}`;
/** Mover whose route crosses the box (GiST index on path). */
export const routeInBox = (b: Bounds) => sql`${entity.path} operator(extensions.&&) ${envelope(b)}`;

// Entity columns for reads: no generated geography (clients don't need WKB), and
// H3 ids as hex strings (they don't fit in a JSON number).
const { geog: _g, path: _p, cell: _c, area: _a, ...plainCols } = getTableColumns(entity);
export const entityCols = {
  ...plainCols,
  cell: sql<string>`to_hex(${entity.cell})`.as("cell"),
  area: sql<string>`to_hex(${entity.area})`.as("area"),
};
type EntityRow = Omit<typeof entity.$inferSelect, "geog" | "path" | "cell" | "area"> & { cell: string; area: string };

/** A building: its entity row plus its building details. */
export const buildingCols = { ...entityCols, ...getTableColumns(building), id: entity.id };
export type Building = EntityRow & typeof building.$inferSelect;
export type BuildingKind = Exclude<EntityKind, "truck" | "player" | "taxi" | "squad">;

export const selectBuildings = (q: Q) => q.select(buildingCols).from(entity).innerJoin(building, eq(building.id, entity.id));

export async function getBuilding(q: Q, id: number) {
  const [b] = await selectBuildings(q).where(eq(entity.id, id));
  return (b as Building | undefined) ?? null;
}

/** Loads and row-locks a building the player owns. */
export async function lockBuilding(tx: Tx, id: number, ownerId: string, kind?: BuildingKind): Promise<Building> {
  const [b] = await selectBuildings(tx)
    .where(and(eq(entity.id, id), eq(entity.ownerId, ownerId), kind ? eq(entity.kind, kind) : undefined))
    .for("update");
  if (!b) fail(kind ? `${kind}NotFound` : "buildingNotFound", 404);
  return b as Building;
}

/** Where a player is: their `player` entity. */
export async function playerPosition(q: Q, playerId: string) {
  const [e] = await q
    .select({
      id: entity.id,
      lat: entity.lat,
      lng: entity.lng,
      toLat: entity.toLat,
      toLng: entity.toLng,
      route: entity.route,
      departsAt: entity.departsAt,
      arrivesAt: entity.arrivesAt,
      updatedAt: entity.updatedAt,
    })
    .from(entity)
    .where(and(eq(entity.ownerId, playerId), eq(entity.kind, "player")));
  return e ?? null;
}

export const publicOwner = { id: player.id, nickname: player.nickname, avatar: player.avatar };
