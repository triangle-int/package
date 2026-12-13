CREATE TABLE "crew" (
	"id" bigint PRIMARY KEY NOT NULL,
	"mission" text NOT NULL,
	"phase" text NOT NULL,
	"from_id" bigint,
	"target_id" bigint,
	"defender_id" uuid,
	"raid_id" integer,
	"loot" jsonb
);
--> statement-breakpoint
ALTER TABLE "crew" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "raid" (
	"id" serial PRIMARY KEY NOT NULL,
	"attacker_id" uuid NOT NULL,
	"defender_id" uuid NOT NULL,
	"target_id" bigint,
	"target_kind" text NOT NULL,
	"lat" double precision NOT NULL,
	"lng" double precision NOT NULL,
	"crew" jsonb NOT NULL,
	"status" text DEFAULT 'coming' NOT NULL,
	"result" jsonb,
	"launched_at" timestamp with time zone DEFAULT now() NOT NULL,
	"arrives_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "raid" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "unit_craft" (
	"id" serial PRIMARY KEY NOT NULL,
	"workbench_id" bigint NOT NULL,
	"owner_id" uuid NOT NULL,
	"type" text NOT NULL,
	"count" integer NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"done_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "unit_craft" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "unit_stack" (
	"id" serial PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"building_id" bigint,
	"crew_id" bigint,
	"type" text NOT NULL,
	"count" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "unit_stack" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP INDEX "entity_static_cell_idx";--> statement-breakpoint
ALTER TABLE "building" ADD COLUMN "hp" integer;--> statement-breakpoint
ALTER TABLE "building" ADD COLUMN "shield_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "player" ADD COLUMN "pvp_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "season_score" ADD COLUMN "raided" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "season_score" ADD COLUMN "held" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "crew" ADD CONSTRAINT "crew_id_entity_id_fk" FOREIGN KEY ("id") REFERENCES "public"."entity"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crew" ADD CONSTRAINT "crew_from_id_entity_id_fk" FOREIGN KEY ("from_id") REFERENCES "public"."entity"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crew" ADD CONSTRAINT "crew_target_id_entity_id_fk" FOREIGN KEY ("target_id") REFERENCES "public"."entity"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crew" ADD CONSTRAINT "crew_defender_id_player_id_fk" FOREIGN KEY ("defender_id") REFERENCES "public"."player"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "raid" ADD CONSTRAINT "raid_attacker_id_player_id_fk" FOREIGN KEY ("attacker_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "raid" ADD CONSTRAINT "raid_defender_id_player_id_fk" FOREIGN KEY ("defender_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "raid" ADD CONSTRAINT "raid_target_id_entity_id_fk" FOREIGN KEY ("target_id") REFERENCES "public"."entity"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_craft" ADD CONSTRAINT "unit_craft_workbench_id_entity_id_fk" FOREIGN KEY ("workbench_id") REFERENCES "public"."entity"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_craft" ADD CONSTRAINT "unit_craft_owner_id_player_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_stack" ADD CONSTRAINT "unit_stack_owner_id_player_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_stack" ADD CONSTRAINT "unit_stack_building_id_entity_id_fk" FOREIGN KEY ("building_id") REFERENCES "public"."entity"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_stack" ADD CONSTRAINT "unit_stack_crew_id_entity_id_fk" FOREIGN KEY ("crew_id") REFERENCES "public"."entity"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "crew_target_idx" ON "crew" USING btree ("target_id");--> statement-breakpoint
CREATE INDEX "crew_defender_idx" ON "crew" USING btree ("defender_id");--> statement-breakpoint
CREATE INDEX "raid_attacker_idx" ON "raid" USING btree ("attacker_id","launched_at");--> statement-breakpoint
CREATE INDEX "raid_defender_idx" ON "raid" USING btree ("defender_id","launched_at");--> statement-breakpoint
CREATE INDEX "unit_craft_workbench_idx" ON "unit_craft" USING btree ("workbench_id","done_at");--> statement-breakpoint
CREATE UNIQUE INDEX "unit_stack_building_idx" ON "unit_stack" USING btree ("building_id","type") WHERE building_id is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "unit_stack_crew_idx" ON "unit_stack" USING btree ("crew_id","type") WHERE crew_id is not null;--> statement-breakpoint
CREATE INDEX "unit_stack_owner_idx" ON "unit_stack" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "season_raided_idx" ON "season_score" USING btree ("season","raided");--> statement-breakpoint
CREATE INDEX "season_held_idx" ON "season_score" USING btree ("season","held");--> statement-breakpoint
CREATE UNIQUE INDEX "entity_static_cell_idx" ON "entity" USING btree ("cell") WHERE kind in ('business', 'upgrader', 'cave', 'storage', 'satellite', 'market', 'gas_station', 'workbench', 'wall', 'factory', 'workshop');