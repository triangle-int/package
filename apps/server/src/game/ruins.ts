import { and, asc, between, eq, isNull, sql } from "drizzle-orm";
import { ruinCellOf, ruinSalvage, type Coords } from "@package/game";
import type { Q, Tx } from "../db";
import { entity, founder, ruin, veteran } from "../db/schema";
import { bigToH3, h3ToBig, type Bounds } from "./entities";
import { credit } from "./player";

// The resolution-10 children of a ruin's resolution-9 cell (where buildings
// sit) are the cell with resolution 10 and the next digit 0 to 6; the lower
// digits stay 7. So they are one contiguous range of the cell index.
const RES_BITS = sql.raw(`(15::bigint << 52)`);
const DIGIT10_BITS = sql.raw(`(7::bigint << 15)`);
const firstChild = sql`((${ruin.cell} & ~(${RES_BITS} | ${DIGIT10_BITS})) | (10::bigint << 52))`;
const lastChild = sql`(${firstChild} | (6::bigint << 15))`;

/**
 * Ruins not rebuilt yet in a map view. A ruin with a business already in its
 * cell is left out too: that business went up before ruins existed (or by
 * some other path), so it never claimed the ruin, and the marker would sit on
 * top of it.
 */
export async function ruinsInView(q: Q, b: Bounds) {
  const rows = await q
    .select({ id: ruin.id, cell: ruin.cell, lat: ruin.lat, lng: ruin.lng, businesses: ruin.businesses, bestLevel: ruin.bestLevel })
    .from(ruin)
    .where(
      and(
        between(ruin.lat, b.minLat, b.maxLat),
        between(ruin.lng, b.minLng, b.maxLng),
        isNull(ruin.rebuiltBy),
        sql`not exists (select 1 from ${entity} where ${entity.kind} = 'business' and ${entity.cell} between ${firstChild} and ${lastChild})`,
      ),
    )
    .limit(500);
  return rows.map((r) => ({ ...r, cell: bigToH3(r.cell), salvage: ruinSalvage(r.businesses) }));
}

/**
 * A business went up at `at`: if it stands in a ruin nobody has rebuilt yet,
 * this player rebuilds it and gets the salvage. Returns the money paid, or 0.
 * The update claims the ruin atomically, so two builders can't both get it.
 */
export async function rebuildRuin(tx: Tx, playerId: string, at: Coords) {
  const [r] = await tx
    .update(ruin)
    .set({ rebuiltBy: playerId, rebuiltAt: sql`now()` })
    .where(and(eq(ruin.cell, h3ToBig(ruinCellOf(at))), isNull(ruin.rebuiltBy)))
    .returning({ businesses: ruin.businesses });
  if (!r) return 0;
  const salvage = ruinSalvage(r.businesses);
  await credit(tx, playerId, salvage);
  return salvage;
}

/** The founders wall: the original game's top players, minus anyone hidden. */
export async function founders(q: Q) {
  return q
    .select({ rank: founder.rank, nickname: founder.nickname, avatar: founder.avatar, businesses: founder.businesses, bestLevel: founder.bestLevel, trades: founder.trades })
    .from(founder)
    .where(eq(founder.hidden, false))
    .orderBy(asc(founder.rank))
    .limit(100);
}

/** Everyone who played the original game: nicknames only, A to Z. */
export async function veterans(q: Q) {
  const rows = await q.select({ nickname: veteran.nickname }).from(veteran).orderBy(sql`lower(${veteran.nickname})`).limit(5000);
  return rows.map((r) => r.nickname);
}
