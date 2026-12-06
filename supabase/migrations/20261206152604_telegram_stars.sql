CREATE TABLE "star_purchase" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"player_id" uuid NOT NULL,
	"pack" text NOT NULL,
	"stars" integer NOT NULL,
	"gems" integer NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"telegram_user_id" bigint,
	"charge_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"paid_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "star_purchase" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "star_purchase" ADD CONSTRAINT "star_purchase_player_id_player_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "star_purchase_charge_idx" ON "star_purchase" USING btree ("charge_id");--> statement-breakpoint
CREATE INDEX "star_purchase_player_idx" ON "star_purchase" USING btree ("player_id");