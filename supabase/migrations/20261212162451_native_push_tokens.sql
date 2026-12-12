CREATE TABLE "native_push_token" (
	"token" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"platform" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "native_push_token" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "native_push_token" ADD CONSTRAINT "native_push_token_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "native_push_user_idx" ON "native_push_token" USING btree ("user_id");