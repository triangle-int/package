CREATE TABLE "ban" (
	"player_id" uuid PRIMARY KEY NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ban" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "booster" (
	"id" serial PRIMARY KEY NOT NULL,
	"player_id" uuid NOT NULL,
	"type" text NOT NULL,
	"ends_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "booster" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "building" (
	"id" serial PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"cell" text NOT NULL,
	"lat" double precision NOT NULL,
	"lng" double precision NOT NULL,
	"owner_id" uuid,
	"level" integer DEFAULT 1 NOT NULL,
	"resource" text,
	"upgrade1" text,
	"upgrade2" text,
	"upgrade3" text,
	"enabled" boolean DEFAULT false NOT NULL,
	"commission" real,
	"ticked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"paid_at" timestamp with time zone DEFAULT now() NOT NULL,
	"turned_off_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "building" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "inventory_item" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"count" bigint NOT NULL,
	"building_id" integer,
	"player_id" uuid
);
--> statement-breakpoint
ALTER TABLE "inventory_item" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "job" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"key" text,
	"run_at" timestamp with time zone NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "job" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "player" (
	"id" uuid PRIMARY KEY NOT NULL,
	"nickname" text NOT NULL,
	"avatar" text NOT NULL,
	"lat" double precision NOT NULL,
	"lng" double precision NOT NULL,
	"location_at" timestamp with time zone DEFAULT now() NOT NULL,
	"money" bigint NOT NULL,
	"gems" bigint NOT NULL,
	"level" integer DEFAULT 0 NOT NULL,
	"experience" bigint DEFAULT 0 NOT NULL,
	"tutorial" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "player" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "trade" (
	"id" serial PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"name" text NOT NULL,
	"count" bigint NOT NULL,
	"price" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "trade" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "truck" (
	"id" serial PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"type" integer NOT NULL,
	"resource" text NOT NULL,
	"count" bigint NOT NULL,
	"from_id" integer,
	"to_id" integer NOT NULL,
	"from_lat" double precision NOT NULL,
	"from_lng" double precision NOT NULL,
	"to_lat" double precision NOT NULL,
	"to_lng" double precision NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"arrives_at" timestamp with time zone NOT NULL,
	"schedule_id" integer
);
--> statement-breakpoint
ALTER TABLE "truck" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "truck_schedule" (
	"id" serial PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"from_id" integer NOT NULL,
	"to_id" integer NOT NULL,
	"type" integer NOT NULL,
	"resource" text NOT NULL,
	"count" integer NOT NULL,
	"interval" integer NOT NULL,
	"next_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "truck_schedule" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ban" ADD CONSTRAINT "ban_player_id_player_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booster" ADD CONSTRAINT "booster_player_id_player_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "building" ADD CONSTRAINT "building_owner_id_player_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_item" ADD CONSTRAINT "inventory_item_building_id_building_id_fk" FOREIGN KEY ("building_id") REFERENCES "public"."building"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_item" ADD CONSTRAINT "inventory_item_player_id_player_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player" ADD CONSTRAINT "player_id_users_id_fk" FOREIGN KEY ("id") REFERENCES "auth"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade" ADD CONSTRAINT "trade_owner_id_player_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "truck" ADD CONSTRAINT "truck_owner_id_player_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "truck" ADD CONSTRAINT "truck_from_id_building_id_fk" FOREIGN KEY ("from_id") REFERENCES "public"."building"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "truck" ADD CONSTRAINT "truck_to_id_building_id_fk" FOREIGN KEY ("to_id") REFERENCES "public"."building"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "truck" ADD CONSTRAINT "truck_schedule_id_truck_schedule_id_fk" FOREIGN KEY ("schedule_id") REFERENCES "public"."truck_schedule"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "truck_schedule" ADD CONSTRAINT "truck_schedule_owner_id_player_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "truck_schedule" ADD CONSTRAINT "truck_schedule_from_id_building_id_fk" FOREIGN KEY ("from_id") REFERENCES "public"."building"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "truck_schedule" ADD CONSTRAINT "truck_schedule_to_id_building_id_fk" FOREIGN KEY ("to_id") REFERENCES "public"."building"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "booster_player_type_idx" ON "booster" USING btree ("player_id","type");--> statement-breakpoint
CREATE UNIQUE INDEX "building_cell_idx" ON "building" USING btree ("cell");--> statement-breakpoint
CREATE INDEX "building_location_idx" ON "building" USING btree ("lat","lng");--> statement-breakpoint
CREATE INDEX "building_owner_idx" ON "building" USING btree ("owner_id","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_building_idx" ON "inventory_item" USING btree ("building_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_player_idx" ON "inventory_item" USING btree ("player_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "job_key_idx" ON "job" USING btree ("key");--> statement-breakpoint
CREATE INDEX "job_run_at_idx" ON "job" USING btree ("run_at");--> statement-breakpoint
CREATE UNIQUE INDEX "player_nickname_idx" ON "player" USING btree (lower("nickname"));--> statement-breakpoint
CREATE INDEX "player_location_idx" ON "player" USING btree ("lat","lng");--> statement-breakpoint
CREATE UNIQUE INDEX "trade_owner_name_idx" ON "trade" USING btree ("owner_id","name");--> statement-breakpoint
CREATE INDEX "trade_name_idx" ON "trade" USING btree ("name","price");--> statement-breakpoint
CREATE INDEX "truck_owner_idx" ON "truck" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "truck_to_idx" ON "truck" USING btree ("to_id");--> statement-breakpoint
CREATE INDEX "truck_schedule_owner_idx" ON "truck_schedule" USING btree ("owner_id");