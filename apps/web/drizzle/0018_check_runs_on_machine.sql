ALTER TABLE "check_run" ADD COLUMN "machine_id" text;--> statement-breakpoint
ALTER TABLE "check_run" ADD COLUMN "last_report_at" timestamp;--> statement-breakpoint
ALTER TABLE "check_run" ADD COLUMN "reported" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "machine" ADD COLUMN "capabilities" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "check_run" ADD CONSTRAINT "check_run_machine_id_machine_id_fk" FOREIGN KEY ("machine_id") REFERENCES "public"."machine"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "check_run_machine_idx" ON "check_run" USING btree ("machine_id","state");