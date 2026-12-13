CREATE TABLE "game_clock" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"beat_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "game_clock" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "unit_craft" ADD COLUMN "left_ms" integer;--> statement-breakpoint
-- The server tick makes queued units now (one by one); the old one-job-per-batch timers go.
DELETE FROM "job" WHERE "kind" = 'unitCraft';
