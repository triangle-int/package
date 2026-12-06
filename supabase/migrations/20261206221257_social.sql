CREATE TABLE "post" (
	"id" serial PRIMARY KEY NOT NULL,
	"author_id" uuid NOT NULL,
	"trade_id" integer,
	"template" text NOT NULL,
	"name" text NOT NULL,
	"price" integer NOT NULL,
	"count" bigint NOT NULL,
	"market_id" bigint,
	"city_id" integer,
	"country" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"promo_audience" text,
	"promo_until" timestamp with time zone,
	"promo_cost" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "post" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "post" ADD CONSTRAINT "post_author_id_player_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "post" ADD CONSTRAINT "post_trade_id_trade_id_fk" FOREIGN KEY ("trade_id") REFERENCES "public"."trade"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "post" ADD CONSTRAINT "post_market_id_entity_id_fk" FOREIGN KEY ("market_id") REFERENCES "public"."entity"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "post_author_idx" ON "post" USING btree ("author_id","created_at");--> statement-breakpoint
CREATE INDEX "post_city_idx" ON "post" USING btree ("city_id","created_at");--> statement-breakpoint
CREATE INDEX "post_country_idx" ON "post" USING btree ("country","created_at");--> statement-breakpoint
CREATE INDEX "post_promo_idx" ON "post" USING btree ("promo_until");