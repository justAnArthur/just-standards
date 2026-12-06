CREATE TABLE "approval" (
	"id" text PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL,
	"repo" text NOT NULL,
	"pr" integer NOT NULL,
	"head_sha" text NOT NULL,
	"method" text NOT NULL,
	"approved_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"used_at" timestamp,
	"result" text,
	"merged_sha" text
);
--> statement-breakpoint
ALTER TABLE "approval" ADD CONSTRAINT "approval_run_id_fix_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."fix_run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval" ADD CONSTRAINT "approval_approved_by_user_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "approval_run_head_idx" ON "approval" USING btree ("run_id","head_sha");