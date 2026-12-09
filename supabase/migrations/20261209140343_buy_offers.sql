CREATE TABLE "bid" (
	"id" serial PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"market_id" bigint NOT NULL,
	"name" text NOT NULL,
	"count" bigint NOT NULL,
	"total" bigint NOT NULL,
	"price" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bid" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bid" ADD CONSTRAINT "bid_owner_id_player_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bid" ADD CONSTRAINT "bid_market_id_entity_id_fk" FOREIGN KEY ("market_id") REFERENCES "public"."entity"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bid_name_idx" ON "bid" USING btree ("name","price");--> statement-breakpoint
CREATE INDEX "bid_owner_idx" ON "bid" USING btree ("owner_id");