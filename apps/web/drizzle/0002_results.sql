CREATE TABLE "adoption" (
	"business_id" text NOT NULL,
	"pack" text NOT NULL,
	"version" integer,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "adoption_business_id_pack_pk" PRIMARY KEY("business_id","pack")
);
--> statement-breakpoint
CREATE TABLE "cell" (
	"asset_id" text NOT NULL,
	"item" text NOT NULL,
	"state" text NOT NULL,
	"result_id" bigint NOT NULL,
	"failing_since" timestamp,
	"checked_at" timestamp NOT NULL,
	CONSTRAINT "cell_asset_id_item_pk" PRIMARY KEY("asset_id","item")
);
--> statement-breakpoint
CREATE TABLE "check_run" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"executor" text NOT NULL,
	"target" text DEFAULT 'prod' NOT NULL,
	"state" text NOT NULL,
	"items" text[] DEFAULT '{}' NOT NULL,
	"started_by" text,
	"error" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"started_at" timestamp,
	"finished_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "result" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"check_run_id" text NOT NULL,
	"asset_id" text NOT NULL,
	"item" text NOT NULL,
	"item_version" integer NOT NULL,
	"state" text NOT NULL,
	"evidence" text NOT NULL,
	"checked_at" timestamp NOT NULL,
	"ms" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "adoption" ADD CONSTRAINT "adoption_business_id_business_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."business"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cell" ADD CONSTRAINT "cell_asset_id_asset_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."asset"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cell" ADD CONSTRAINT "cell_result_id_result_id_fk" FOREIGN KEY ("result_id") REFERENCES "public"."result"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "check_run" ADD CONSTRAINT "check_run_business_id_business_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."business"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "check_run" ADD CONSTRAINT "check_run_started_by_user_id_fk" FOREIGN KEY ("started_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "result" ADD CONSTRAINT "result_check_run_id_check_run_id_fk" FOREIGN KEY ("check_run_id") REFERENCES "public"."check_run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "result" ADD CONSTRAINT "result_asset_id_asset_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."asset"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "check_run_business_idx" ON "check_run" USING btree ("business_id","created_at");--> statement-breakpoint
CREATE INDEX "result_cell_idx" ON "result" USING btree ("asset_id","item","checked_at");