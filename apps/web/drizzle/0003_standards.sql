CREATE TABLE "asset_standard" (
	"asset_id" text NOT NULL,
	"key" text NOT NULL,
	"on" boolean NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "asset_standard_asset_id_key_pk" PRIMARY KEY("asset_id","key")
);
--> statement-breakpoint
CREATE TABLE "pack_source" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"repo" text NOT NULL,
	"sha" text NOT NULL,
	"ref" text,
	"private" boolean NOT NULL,
	"trusted" boolean DEFAULT false NOT NULL,
	"packs" jsonb NOT NULL,
	"read_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "asset" ADD COLUMN "parent_id" text;--> statement-breakpoint
ALTER TABLE "asset_standard" ADD CONSTRAINT "asset_standard_asset_id_asset_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."asset"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pack_source" ADD CONSTRAINT "pack_source_business_id_business_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."business"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "pack_source_business_repo_idx" ON "pack_source" USING btree ("business_id","repo");--> statement-breakpoint
ALTER TABLE "asset" ADD CONSTRAINT "asset_parent_id_asset_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."asset"("id") ON DELETE cascade ON UPDATE no action;