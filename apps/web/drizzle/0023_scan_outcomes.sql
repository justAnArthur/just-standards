CREATE TABLE "scan_day" (
	"day" text PRIMARY KEY NOT NULL,
	"done" integer DEFAULT 0 NOT NULL,
	"failed" integer DEFAULT 0 NOT NULL,
	"invalid" integer DEFAULT 0 NOT NULL,
	"timed_out" integer DEFAULT 0 NOT NULL,
	"stopped" integer DEFAULT 0 NOT NULL,
	"lost" integer DEFAULT 0 NOT NULL,
	"unrecorded" integer DEFAULT 0 NOT NULL,
	"p50_ms" integer,
	"p95_ms" integer,
	"max_ms" integer,
	"updated_at" timestamp NOT NULL
);
--> statement-breakpoint
ALTER TABLE "anonymous_scan" ADD COLUMN "outcome" text;--> statement-breakpoint
ALTER TABLE "anonymous_scan" ADD COLUMN "exit_code" integer;--> statement-breakpoint
ALTER TABLE "scan_ai_day" ADD COLUMN "warned_near" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "scan_ai_day" ADD COLUMN "warned_reached" boolean DEFAULT false NOT NULL;