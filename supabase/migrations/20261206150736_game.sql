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
	"id" bigint PRIMARY KEY NOT NULL,
	"resource" text,
	"upgrade1" text,
	"upgrade2" text,
	"upgrade3" text,
	"enabled" boolean DEFAULT false NOT NULL,
	"commission" real,
	"ticked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"paid_at" timestamp with time zone DEFAULT now() NOT NULL,
	"turned_off_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "building" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "entity" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"owner_id" uuid,
	"lat" double precision NOT NULL,
	"lng" double precision NOT NULL,
	"geog" extensions.geography(Point, 4326) GENERATED ALWAYS AS (extensions.st_setsrid(extensions.st_makepoint(lng, lat), 4326)::extensions.geography) STORED NOT NULL,
	"cell" bigint NOT NULL,
	"area" bigint NOT NULL,
	"level" integer DEFAULT 1 NOT NULL,
	"to_lat" double precision,
	"to_lng" double precision,
	"path" extensions.geography(LineString, 4326) GENERATED ALWAYS AS (case when to_lat is null then null else extensions.st_makeline(extensions.st_setsrid(extensions.st_makepoint(lng, lat), 4326), extensions.st_setsrid(extensions.st_makepoint(to_lng, to_lat), 4326))::extensions.geography end) STORED,
	"departs_at" timestamp with time zone,
	"arrives_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "entity" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "inventory_item" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"count" bigint NOT NULL,
	"entity_id" bigint,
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
	"id" bigint PRIMARY KEY NOT NULL,
	"type" integer NOT NULL,
	"resource" text NOT NULL,
	"count" bigint NOT NULL,
	"from_id" bigint,
	"to_id" bigint NOT NULL,
	"schedule_id" integer
);
--> statement-breakpoint
ALTER TABLE "truck" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "truck_schedule" (
	"id" serial PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"from_id" bigint NOT NULL,
	"to_id" bigint NOT NULL,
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
ALTER TABLE "building" ADD CONSTRAINT "building_id_entity_id_fk" FOREIGN KEY ("id") REFERENCES "public"."entity"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity" ADD CONSTRAINT "entity_owner_id_player_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_item" ADD CONSTRAINT "inventory_item_entity_id_entity_id_fk" FOREIGN KEY ("entity_id") REFERENCES "public"."entity"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_item" ADD CONSTRAINT "inventory_item_player_id_player_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player" ADD CONSTRAINT "player_id_users_id_fk" FOREIGN KEY ("id") REFERENCES "auth"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade" ADD CONSTRAINT "trade_owner_id_player_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "truck" ADD CONSTRAINT "truck_id_entity_id_fk" FOREIGN KEY ("id") REFERENCES "public"."entity"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "truck" ADD CONSTRAINT "truck_from_id_entity_id_fk" FOREIGN KEY ("from_id") REFERENCES "public"."entity"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "truck" ADD CONSTRAINT "truck_to_id_entity_id_fk" FOREIGN KEY ("to_id") REFERENCES "public"."entity"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "truck" ADD CONSTRAINT "truck_schedule_id_truck_schedule_id_fk" FOREIGN KEY ("schedule_id") REFERENCES "public"."truck_schedule"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "truck_schedule" ADD CONSTRAINT "truck_schedule_owner_id_player_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "truck_schedule" ADD CONSTRAINT "truck_schedule_from_id_entity_id_fk" FOREIGN KEY ("from_id") REFERENCES "public"."entity"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "truck_schedule" ADD CONSTRAINT "truck_schedule_to_id_entity_id_fk" FOREIGN KEY ("to_id") REFERENCES "public"."entity"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "booster_player_type_idx" ON "booster" USING btree ("player_id","type");--> statement-breakpoint
CREATE INDEX "entity_geog_idx" ON "entity" USING gist ("geog");--> statement-breakpoint
CREATE INDEX "entity_path_idx" ON "entity" USING gist ("path");--> statement-breakpoint
CREATE INDEX "entity_area_idx" ON "entity" USING btree ("area");--> statement-breakpoint
CREATE INDEX "entity_owner_idx" ON "entity" USING btree ("owner_id","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "entity_static_cell_idx" ON "entity" USING btree ("cell") WHERE kind in ('business', 'factory', 'storage', 'satellite', 'market');--> statement-breakpoint
CREATE UNIQUE INDEX "entity_player_idx" ON "entity" USING btree ("owner_id") WHERE kind = 'player';--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_entity_idx" ON "inventory_item" USING btree ("entity_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_player_idx" ON "inventory_item" USING btree ("player_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "job_key_idx" ON "job" USING btree ("key");--> statement-breakpoint
CREATE INDEX "job_run_at_idx" ON "job" USING btree ("run_at");--> statement-breakpoint
CREATE UNIQUE INDEX "player_nickname_idx" ON "player" USING btree (lower("nickname"));--> statement-breakpoint
CREATE UNIQUE INDEX "trade_owner_name_idx" ON "trade" USING btree ("owner_id","name");--> statement-breakpoint
CREATE INDEX "trade_name_idx" ON "trade" USING btree ("name","price");--> statement-breakpoint
CREATE INDEX "truck_to_idx" ON "truck" USING btree ("to_id");--> statement-breakpoint
CREATE INDEX "truck_schedule_idx" ON "truck" USING btree ("schedule_id");--> statement-breakpoint
CREATE INDEX "truck_schedule_owner_idx" ON "truck_schedule" USING btree ("owner_id");