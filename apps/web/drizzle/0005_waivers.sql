CREATE TABLE "waiver" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"asset_id" text,
	"item" text NOT NULL,
	"reason" text NOT NULL,
	"until" text,
	"created_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "check_run" ADD COLUMN "assets" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "waiver" ADD CONSTRAINT "waiver_business_id_business_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."business"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waiver" ADD CONSTRAINT "waiver_asset_id_asset_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."asset"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waiver" ADD CONSTRAINT "waiver_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "waiver_business_idx" ON "waiver" USING btree ("business_id");