CREATE TABLE "founder" (
	"id" serial PRIMARY KEY NOT NULL,
	"rank" integer NOT NULL,
	"nickname" text NOT NULL,
	"avatar" text,
	"businesses" integer NOT NULL,
	"best_level" integer NOT NULL,
	"trades" integer DEFAULT 0 NOT NULL,
	"hidden" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "founder" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ruin" (
	"id" serial PRIMARY KEY NOT NULL,
	"cell" bigint NOT NULL,
	"lat" double precision NOT NULL,
	"lng" double precision NOT NULL,
	"businesses" integer NOT NULL,
	"best_level" integer NOT NULL,
	"rebuilt_by" uuid,
	"rebuilt_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "ruin" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ruin" ADD CONSTRAINT "ruin_rebuilt_by_player_id_fk" FOREIGN KEY ("rebuilt_by") REFERENCES "public"."player"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ruin_cell_idx" ON "ruin" USING btree ("cell");--> statement-breakpoint
CREATE INDEX "ruin_lat_lng_idx" ON "ruin" USING btree ("lat","lng");