ALTER TABLE "membership" ADD COLUMN "default_worker" text;--> statement-breakpoint
ALTER TABLE "pairing" ADD COLUMN "ip_hash" text;--> statement-breakpoint
ALTER TABLE "business" DROP COLUMN "default_worker";