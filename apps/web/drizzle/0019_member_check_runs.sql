ALTER TABLE "check_run" ADD COLUMN "sandbox_reason" text;--> statement-breakpoint
ALTER TABLE "check_run" ADD COLUMN "bypass_withheld" text[] DEFAULT '{}' NOT NULL;