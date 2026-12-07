-- Takeovers were removed on 2026-12-07 (PR 115); nothing reads these tables any more.
DROP TABLE "craft" CASCADE;--> statement-breakpoint
DROP TABLE "fight" CASCADE;--> statement-breakpoint
DROP TABLE "fighter" CASCADE;--> statement-breakpoint
DROP TABLE "squad" CASCADE;
-- The unused columns building.control, control_at, safe_until and player.attacked_at
-- are gone from schema.ts (and this snapshot) but stay in the database until the next
-- migration: the server running during this deploy still selects every column.
