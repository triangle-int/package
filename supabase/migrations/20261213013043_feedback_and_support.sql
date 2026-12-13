CREATE TABLE "idea" (
	"id" serial PRIMARY KEY NOT NULL,
	"author_id" uuid NOT NULL,
	"title" text NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"reply" text,
	"votes" integer DEFAULT 0 NOT NULL,
	"comments" integer DEFAULT 0 NOT NULL,
	"hidden" boolean DEFAULT false NOT NULL,
	"tg_message_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "idea" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "idea_comment" (
	"id" serial PRIMARY KEY NOT NULL,
	"idea_id" integer NOT NULL,
	"author_id" uuid,
	"text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "idea_comment" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "idea_vote" (
	"idea_id" integer NOT NULL,
	"player_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "idea_vote_idea_id_player_id_pk" PRIMARY KEY("idea_id","player_id")
);
--> statement-breakpoint
ALTER TABLE "idea_vote" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "support_message" (
	"id" serial PRIMARY KEY NOT NULL,
	"player_id" uuid NOT NULL,
	"staff" boolean DEFAULT false NOT NULL,
	"text" text NOT NULL,
	"context" jsonb,
	"tg_message_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"read_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "support_message" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "idea" ADD CONSTRAINT "idea_author_id_player_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idea_comment" ADD CONSTRAINT "idea_comment_idea_id_idea_id_fk" FOREIGN KEY ("idea_id") REFERENCES "public"."idea"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idea_comment" ADD CONSTRAINT "idea_comment_author_id_player_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idea_vote" ADD CONSTRAINT "idea_vote_idea_id_idea_id_fk" FOREIGN KEY ("idea_id") REFERENCES "public"."idea"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idea_vote" ADD CONSTRAINT "idea_vote_player_id_player_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_message" ADD CONSTRAINT "support_message_player_id_player_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."player"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idea_votes_idx" ON "idea" USING btree ("votes");--> statement-breakpoint
CREATE INDEX "idea_author_idx" ON "idea" USING btree ("author_id","created_at");--> statement-breakpoint
CREATE INDEX "idea_tg_idx" ON "idea" USING btree ("tg_message_id");--> statement-breakpoint
CREATE INDEX "idea_comment_idea_idx" ON "idea_comment" USING btree ("idea_id","created_at");--> statement-breakpoint
CREATE INDEX "idea_vote_player_idx" ON "idea_vote" USING btree ("player_id");--> statement-breakpoint
CREATE INDEX "support_player_idx" ON "support_message" USING btree ("player_id","created_at");--> statement-breakpoint
CREATE INDEX "support_tg_idx" ON "support_message" USING btree ("tg_message_id");