/**
 * One-off: brings every player into the play area. Players outside it move to
 * a random spot near the centre of the first area (any trip or taxi order is
 * cancelled), and their buildings outside it are removed. Markets stay.
 *
 * Reads the area from the PostHog flag like the server does (POSTHOG_KEY);
 * refuses to run if the flag is off, so it can't wipe anything by mistake.
 *
 *   bun apps/server/scripts/move-into-area.ts           # dry run: shows what would change
 *   bun apps/server/scripts/move-into-area.ts --apply   # does it
 */
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { inPlayArea } from "@package/game";
import { db } from "../src/db";
import { entity, player } from "../src/db/schema";
import { playAreas } from "../src/game/area";
import { noRoute, pointAt } from "../src/game/entities";

const apply = process.argv.includes("--apply");
const areas = await playAreas();
if (!areas.length) {
  console.error("The play-area flag is off (or POSTHOG_KEY isn't set): the whole world is open, nothing to do.");
  process.exit(1);
}
console.log(`Play area: ${areas.map((a) => `${a.name} (${a.radiusM / 1000} km)`).join(", ")}${apply ? "" : " [dry run]"}`);

const home = areas[0];
/** A random spot within 20% of the area's radius from its centre. */
function spawn() {
  const r = home.radiusM * 0.2 * Math.sqrt(Math.random());
  const a = Math.random() * Math.PI * 2;
  return { lat: home.lat + (r * Math.sin(a)) / 111_320, lng: home.lng + (r * Math.cos(a)) / (111_320 * Math.cos((home.lat * Math.PI) / 180)) };
}

const BUILDINGS = ["business", "storage", "factory", "satellite"] as const;

await db.transaction(async (tx) => {
  const owned = await tx
    .select({ id: entity.id, kind: entity.kind, lat: entity.lat, lng: entity.lng, ownerId: entity.ownerId, nickname: player.nickname })
    .from(entity)
    .innerJoin(player, eq(player.id, entity.ownerId))
    .where(and(isNotNull(entity.ownerId), inArray(entity.kind, ["player", ...BUILDINGS])));
  const outside = owned.filter((e) => !inPlayArea(areas, e));

  for (const e of outside.filter((e) => e.kind !== "player")) {
    console.log(`remove ${e.kind} #${e.id} of ${e.nickname} at ${e.lat.toFixed(4)}, ${e.lng.toFixed(4)}`);
    if (!apply) continue;
    await tx.execute(sql`delete from job where key = ${`factory:${e.id}`}`);
    // Trucks heading there, schedules and stock go with it (foreign keys cascade).
    await tx.delete(entity).where(eq(entity.id, e.id));
  }

  for (const e of outside.filter((e) => e.kind === "player")) {
    const to = spawn();
    console.log(`move ${e.nickname} from ${e.lat.toFixed(4)}, ${e.lng.toFixed(4)} to ${to.lat.toFixed(4)}, ${to.lng.toFixed(4)}`);
    if (!apply) continue;
    // Cancel a trip or taxi order: its jobs and the taxi itself.
    await tx.execute(sql`delete from job where key in (${`travel:${e.id}`}, ${`taxi:${e.ownerId}`})`);
    await tx.delete(entity).where(and(eq(entity.kind, "taxi"), eq(entity.ownerId, e.ownerId!)));
    await tx
      .update(entity)
      .set({ ...pointAt(to), ...noRoute, updatedAt: new Date() })
      .where(eq(entity.id, e.id));
  }
  console.log(outside.length ? (apply ? "Done." : "Dry run: run again with --apply to do it.") : "Everyone is already inside.");
});
process.exit(0);
