DROP INDEX "entity_static_cell_idx";--> statement-breakpoint
ALTER TABLE "building" ADD COLUMN "reserve" bigint;--> statement-breakpoint
CREATE UNIQUE INDEX "entity_static_cell_idx" ON "entity" USING btree ("cell") WHERE kind in ('business', 'upgrader', 'cave', 'storage', 'satellite', 'market', 'gas_station', 'factory', 'workshop');--> statement-breakpoint
-- Factories become upgraders at the same level, keeping their stock. They start with no
-- recipe (the owner picks what to make), and the daily fee is gone with its jobs.
UPDATE "entity" SET "kind" = 'upgrader' WHERE "kind" = 'factory';--> statement-breakpoint
UPDATE "building" SET "resource" = NULL, "enabled" = true, "ticked_at" = now() WHERE "id" IN (SELECT "id" FROM "entity" WHERE "kind" = 'upgrader');--> statement-breakpoint
DELETE FROM "job" WHERE "kind" = 'factoryFee';
