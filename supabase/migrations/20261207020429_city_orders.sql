CREATE TABLE "contract" (
	"id" serial PRIMARY KEY NOT NULL,
	"market_id" bigint NOT NULL,
	"resource" text NOT NULL,
	"count" integer NOT NULL,
	"reward" bigint NOT NULL,
	"points" integer NOT NULL,
	"exp" integer NOT NULL,
	"posted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"winner_id" uuid,
	"won_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "contract" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "season_prize" (
	"season" text NOT NULL,
	"board" text NOT NULL,
	"place" integer NOT NULL,
	"player_id" uuid NOT NULL,
	"score" bigint NOT NULL,
	"gems" integer NOT NULL,
	CONSTRAINT "season_prize_season_board_place_pk" PRIMARY KEY("season","board","place")
);
--> statement-breakpoint
ALTER TABLE "season_prize" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "season_score" (
	"season" text NOT NULL,
	"player_id" uuid NOT NULL,
	"points" integer DEFAULT 0 NOT NULL,
	"wins" integer DEFAULT 0 NOT NULL,
	"growth" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "season_score_season_player_id_pk" PRIMARY KEY("season","player_id")
);
--> statement-breakpoint
ALTER TABLE "season_score" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "truck" ADD COLUMN "contract_id" integer;--> statement-breakpoint
ALTER TABLE "contract" ADD CONSTRAINT "contract_market_id_entity_id_fk" FOREIGN KEY ("market_id") REFERENCES "public"."entity"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract" ADD CONSTRAINT "contract_winner_id_player_id_fk" FOREIGN KEY ("winner_id") REFERENCES "public"."player"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "season_prize" ADD CONSTRAINT "season_prize_player_id_player_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "season_score" ADD CONSTRAINT "season_score_player_id_player_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "contract_ends_idx" ON "contract" USING btree ("ends_at");--> statement-breakpoint
CREATE INDEX "contract_winner_idx" ON "contract" USING btree ("winner_id");--> statement-breakpoint
CREATE INDEX "season_prize_player_idx" ON "season_prize" USING btree ("player_id");--> statement-breakpoint
CREATE INDEX "season_points_idx" ON "season_score" USING btree ("season","points");--> statement-breakpoint
CREATE INDEX "season_growth_idx" ON "season_score" USING btree ("season","growth");--> statement-breakpoint
ALTER TABLE "truck" ADD CONSTRAINT "truck_contract_id_contract_id_fk" FOREIGN KEY ("contract_id") REFERENCES "public"."contract"("id") ON DELETE set null ON UPDATE no action;