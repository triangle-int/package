CREATE TABLE "craft" (
	"id" serial PRIMARY KEY NOT NULL,
	"workshop_id" bigint NOT NULL,
	"owner_id" uuid NOT NULL,
	"name" text NOT NULL,
	"done_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "craft" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "fight" (
	"id" serial PRIMARY KEY NOT NULL,
	"attacker_id" uuid,
	"defender_id" uuid,
	"building_id" bigint,
	"winner" text NOT NULL,
	"control" integer NOT NULL,
	"takeover" boolean DEFAULT false NOT NULL,
	"trophy" text,
	"log" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "fight" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "fighter" (
	"id" serial PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"name" text NOT NULL,
	"building_id" bigint,
	"squad_id" bigint,
	"slot" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "fighter" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "squad" (
	"id" bigint PRIMARY KEY NOT NULL,
	"from_id" bigint,
	"target_id" bigint,
	"defender_id" uuid
);
--> statement-breakpoint
ALTER TABLE "squad" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP INDEX "entity_static_cell_idx";--> statement-breakpoint
ALTER TABLE "building" ADD COLUMN "control" integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "building" ADD COLUMN "control_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "building" ADD COLUMN "safe_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "player" ADD COLUMN "attacked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "craft" ADD CONSTRAINT "craft_workshop_id_entity_id_fk" FOREIGN KEY ("workshop_id") REFERENCES "public"."entity"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "craft" ADD CONSTRAINT "craft_owner_id_player_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fight" ADD CONSTRAINT "fight_attacker_id_player_id_fk" FOREIGN KEY ("attacker_id") REFERENCES "public"."player"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fight" ADD CONSTRAINT "fight_defender_id_player_id_fk" FOREIGN KEY ("defender_id") REFERENCES "public"."player"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fight" ADD CONSTRAINT "fight_building_id_entity_id_fk" FOREIGN KEY ("building_id") REFERENCES "public"."entity"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fighter" ADD CONSTRAINT "fighter_owner_id_player_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fighter" ADD CONSTRAINT "fighter_building_id_entity_id_fk" FOREIGN KEY ("building_id") REFERENCES "public"."entity"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fighter" ADD CONSTRAINT "fighter_squad_id_entity_id_fk" FOREIGN KEY ("squad_id") REFERENCES "public"."entity"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "squad" ADD CONSTRAINT "squad_id_entity_id_fk" FOREIGN KEY ("id") REFERENCES "public"."entity"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "squad" ADD CONSTRAINT "squad_from_id_entity_id_fk" FOREIGN KEY ("from_id") REFERENCES "public"."entity"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "squad" ADD CONSTRAINT "squad_target_id_entity_id_fk" FOREIGN KEY ("target_id") REFERENCES "public"."entity"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "squad" ADD CONSTRAINT "squad_defender_id_player_id_fk" FOREIGN KEY ("defender_id") REFERENCES "public"."player"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "craft_workshop_idx" ON "craft" USING btree ("workshop_id");--> statement-breakpoint
CREATE INDEX "fight_attacker_idx" ON "fight" USING btree ("attacker_id","created_at");--> statement-breakpoint
CREATE INDEX "fight_defender_idx" ON "fight" USING btree ("defender_id","created_at");--> statement-breakpoint
CREATE INDEX "fighter_owner_idx" ON "fighter" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "fighter_building_idx" ON "fighter" USING btree ("building_id");--> statement-breakpoint
CREATE INDEX "fighter_squad_idx" ON "fighter" USING btree ("squad_id");--> statement-breakpoint
CREATE UNIQUE INDEX "entity_static_cell_idx" ON "entity" USING btree ("cell") WHERE kind in ('business', 'factory', 'storage', 'satellite', 'market', 'workshop');