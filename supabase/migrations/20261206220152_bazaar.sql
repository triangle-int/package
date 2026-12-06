CREATE TABLE "follow" (
	"follower_id" uuid NOT NULL,
	"shop_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "follow_follower_id_shop_id_pk" PRIMARY KEY("follower_id","shop_id")
);
--> statement-breakpoint
ALTER TABLE "follow" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "market_order" (
	"id" serial PRIMARY KEY NOT NULL,
	"buyer_id" uuid NOT NULL,
	"seller_id" uuid,
	"name" text NOT NULL,
	"count" bigint NOT NULL,
	"price" integer NOT NULL,
	"from_market_id" bigint,
	"to_market_id" bigint,
	"mode" text NOT NULL,
	"legs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"arrives_at" timestamp with time zone NOT NULL,
	"arrived" boolean DEFAULT false NOT NULL,
	"rating" integer
);
--> statement-breakpoint
ALTER TABLE "market_order" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP INDEX "trade_owner_name_idx";--> statement-breakpoint
ALTER TABLE "building" ADD COLUMN "name" text;--> statement-breakpoint
ALTER TABLE "building" ADD COLUMN "city_id" integer;--> statement-breakpoint
ALTER TABLE "trade" ADD COLUMN "market_id" bigint;--> statement-breakpoint
ALTER TABLE "trade" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "follow" ADD CONSTRAINT "follow_follower_id_player_id_fk" FOREIGN KEY ("follower_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "follow" ADD CONSTRAINT "follow_shop_id_player_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_order" ADD CONSTRAINT "market_order_buyer_id_player_id_fk" FOREIGN KEY ("buyer_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_order" ADD CONSTRAINT "market_order_seller_id_player_id_fk" FOREIGN KEY ("seller_id") REFERENCES "public"."player"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_order" ADD CONSTRAINT "market_order_from_market_id_entity_id_fk" FOREIGN KEY ("from_market_id") REFERENCES "public"."entity"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "market_order" ADD CONSTRAINT "market_order_to_market_id_entity_id_fk" FOREIGN KEY ("to_market_id") REFERENCES "public"."entity"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "follow_shop_idx" ON "follow" USING btree ("shop_id");--> statement-breakpoint
CREATE INDEX "market_order_buyer_idx" ON "market_order" USING btree ("buyer_id","created_at");--> statement-breakpoint
CREATE INDEX "market_order_seller_idx" ON "market_order" USING btree ("seller_id","created_at");--> statement-breakpoint
CREATE INDEX "market_order_name_idx" ON "market_order" USING btree ("name","created_at");--> statement-breakpoint
ALTER TABLE "trade" ADD CONSTRAINT "trade_market_id_entity_id_fk" FOREIGN KEY ("market_id") REFERENCES "public"."entity"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "trade_market_idx" ON "trade" USING btree ("market_id");--> statement-breakpoint
ALTER TABLE "trade" ADD CONSTRAINT "trade_owner_market_name_key" UNIQUE NULLS NOT DISTINCT("owner_id","market_id","name");