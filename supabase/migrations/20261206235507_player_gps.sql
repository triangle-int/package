ALTER TABLE "entity" ADD COLUMN "gps" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Nobody knows yet which spots came from GPS, so treat every current spot as real until the player's next in-game arrival.
UPDATE "entity" SET "gps" = true WHERE "kind" = 'player';
