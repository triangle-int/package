CREATE TABLE "unit" (
	"id" serial PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"building_id" bigint,
	"crew_id" bigint,
	"type" text NOT NULL,
	"hp" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "unit" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "unit" ADD CONSTRAINT "unit_owner_id_player_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit" ADD CONSTRAINT "unit_building_id_entity_id_fk" FOREIGN KEY ("building_id") REFERENCES "public"."entity"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit" ADD CONSTRAINT "unit_crew_id_entity_id_fk" FOREIGN KEY ("crew_id") REFERENCES "public"."entity"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "unit_building_idx" ON "unit" USING btree ("building_id") WHERE building_id is not null;--> statement-breakpoint
CREATE INDEX "unit_crew_idx" ON "unit" USING btree ("crew_id") WHERE crew_id is not null;--> statement-breakpoint
CREATE INDEX "unit_owner_idx" ON "unit" USING btree ("owner_id");--> statement-breakpoint
-- Every stacked unit becomes its own unit at full health (raid.ts UNITS hp).
INSERT INTO "unit" ("owner_id", "building_id", "crew_id", "type", "hp")
SELECT s.owner_id, s.building_id, s.crew_id, s.type,
  CASE s.type WHEN 'raider' THEN 30 WHEN 'guard' THEN 40 WHEN 'breacher' THEN 20 WHEN 'biker' THEN 25 ELSE 1 END
FROM "unit_stack" s, generate_series(1, s.count) g
WHERE s.count > 0;
