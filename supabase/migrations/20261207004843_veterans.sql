CREATE TABLE "veteran" (
	"nickname" text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
ALTER TABLE "veteran" ENABLE ROW LEVEL SECURITY;