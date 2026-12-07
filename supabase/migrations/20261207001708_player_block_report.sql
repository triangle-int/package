CREATE TABLE "player_block" (
	"blocker_id" uuid NOT NULL,
	"blocked_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "player_block_blocker_id_blocked_id_pk" PRIMARY KEY("blocker_id","blocked_id")
);
--> statement-breakpoint
ALTER TABLE "player_block" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "player_report" (
	"id" serial PRIMARY KEY NOT NULL,
	"reporter_id" uuid NOT NULL,
	"target_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"said" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "player_report" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "player_block" ADD CONSTRAINT "player_block_blocker_id_player_id_fk" FOREIGN KEY ("blocker_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_block" ADD CONSTRAINT "player_block_blocked_id_player_id_fk" FOREIGN KEY ("blocked_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_report" ADD CONSTRAINT "player_report_reporter_id_player_id_fk" FOREIGN KEY ("reporter_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_report" ADD CONSTRAINT "player_report_target_id_player_id_fk" FOREIGN KEY ("target_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "player_report_target_idx" ON "player_report" USING btree ("target_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "player_report_once_idx" ON "player_report" USING btree ("reporter_id","target_id");