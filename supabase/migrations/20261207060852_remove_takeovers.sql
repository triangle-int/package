-- Takeovers (offices, teams, fights) were removed from the game on 2026-12-07.
-- Refund each office's build cost ($25,000) to its owner and take offices, teams
-- on the road and their pending jobs off the map. The takeover tables and columns
-- stay until a later migration, so the server still running during the deploy
-- keeps working.
UPDATE "player" SET "money" = "money" + 25000
WHERE "id" IN (SELECT "owner_id" FROM "entity" WHERE "kind" = 'workshop' AND "owner_id" IS NOT NULL);
--> statement-breakpoint
DELETE FROM "job" WHERE "kind" IN ('craftDone', 'squadArrive');
--> statement-breakpoint
DELETE FROM "entity" WHERE "kind" IN ('workshop', 'squad');
