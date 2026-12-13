CREATE TABLE "anonymous_scan" (
	"id" text PRIMARY KEY NOT NULL,
	"url" text NOT NULL,
	"host" text NOT NULL,
	"state" text NOT NULL,
	"landed" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"result" jsonb,
	"error" text,
	"ai_day" text NOT NULL,
	"ai_reserved" bigint DEFAULT 0 NOT NULL,
	"ai_spent" bigint DEFAULT 0 NOT NULL,
	"ai_settled" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"started_at" timestamp,
	"finished_at" timestamp,
	"expires_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "scan_ai_day" (
	"day" text PRIMARY KEY NOT NULL,
	"spent" bigint DEFAULT 0 NOT NULL,
	"reserved" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "scan_limit" (
	"kind" text NOT NULL,
	"key" text NOT NULL,
	"window_start" timestamp NOT NULL,
	"count" integer NOT NULL,
	CONSTRAINT "scan_limit_kind_key_window_start_pk" PRIMARY KEY("kind","key","window_start")
);
--> statement-breakpoint
CREATE INDEX "anonymous_scan_expires_idx" ON "anonymous_scan" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "anonymous_scan_state_idx" ON "anonymous_scan" USING btree ("state","created_at");--> statement-breakpoint
CREATE INDEX "scan_limit_window_idx" ON "scan_limit" USING btree ("window_start");