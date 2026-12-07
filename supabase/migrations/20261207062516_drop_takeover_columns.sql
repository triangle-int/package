-- Last step of removing takeovers (PRs 115, 117): these columns left schema.ts in 117,
-- and the server deployed from it no longer selects them.
ALTER TABLE "building" DROP COLUMN IF EXISTS "control";--> statement-breakpoint
ALTER TABLE "building" DROP COLUMN IF EXISTS "control_at";--> statement-breakpoint
ALTER TABLE "building" DROP COLUMN IF EXISTS "safe_until";--> statement-breakpoint
ALTER TABLE "player" DROP COLUMN IF EXISTS "attacked_at";
