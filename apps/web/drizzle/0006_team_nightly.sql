CREATE TABLE "invite" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"github_id" bigint NOT NULL,
	"github_login" text NOT NULL,
	"role" text DEFAULT 'member' NOT NULL,
	"invited_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"accepted_at" timestamp
);
--> statement-breakpoint
ALTER TABLE "asset" ADD COLUMN "owner_id" text;--> statement-breakpoint
ALTER TABLE "business" ADD COLUMN "nightly" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "check_run" ADD COLUMN "trigger" text DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE "membership" ADD COLUMN "source" text DEFAULT 'github' NOT NULL;--> statement-breakpoint
ALTER TABLE "invite" ADD CONSTRAINT "invite_business_id_business_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."business"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invite" ADD CONSTRAINT "invite_invited_by_user_id_fk" FOREIGN KEY ("invited_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "invite_business_github_idx" ON "invite" USING btree ("business_id","github_id");--> statement-breakpoint
CREATE INDEX "invite_github_idx" ON "invite" USING btree ("github_id");--> statement-breakpoint
ALTER TABLE "asset" ADD CONSTRAINT "asset_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;