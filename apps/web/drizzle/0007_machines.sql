CREATE TABLE "machine" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"platform" text NOT NULL,
	"token_hash" text NOT NULL,
	"version" text,
	"profiles" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"checkouts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"last_seen_at" timestamp,
	"revoked_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pairing" (
	"id" text PRIMARY KEY NOT NULL,
	"device_code_hash" text NOT NULL,
	"user_code" text NOT NULL,
	"name" text NOT NULL,
	"platform" text NOT NULL,
	"ip_hash" text,
	"state" text DEFAULT 'pending' NOT NULL,
	"user_id" text,
	"machine_id" text,
	"expires_at" timestamp NOT NULL,
	"last_polled_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "worker" (
	"machine_id" text NOT NULL,
	"id" text NOT NULL,
	"label" text NOT NULL,
	"profile" text NOT NULL,
	"model" text NOT NULL,
	"effort" text DEFAULT 'medium' NOT NULL,
	"permission_mode" text DEFAULT 'acceptEdits' NOT NULL,
	"allow" text[] DEFAULT '{}' NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "worker_machine_id_id_pk" PRIMARY KEY("machine_id","id")
);
--> statement-breakpoint
ALTER TABLE "membership" ADD COLUMN "default_worker" text;--> statement-breakpoint
ALTER TABLE "machine" ADD CONSTRAINT "machine_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pairing" ADD CONSTRAINT "pairing_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pairing" ADD CONSTRAINT "pairing_machine_id_machine_id_fk" FOREIGN KEY ("machine_id") REFERENCES "public"."machine"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "worker" ADD CONSTRAINT "worker_machine_id_machine_id_fk" FOREIGN KEY ("machine_id") REFERENCES "public"."machine"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "machine_token_idx" ON "machine" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "machine_user_idx" ON "machine" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "pairing_device_idx" ON "pairing" USING btree ("device_code_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "pairing_user_code_idx" ON "pairing" USING btree ("user_code");