CREATE TABLE "fix_event" (
	"run_id" text NOT NULL,
	"seq" integer NOT NULL,
	"kind" text NOT NULL,
	"line" text NOT NULL,
	"at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "fix_event_run_id_seq_pk" PRIMARY KEY("run_id","seq")
);
--> statement-breakpoint
CREATE TABLE "fix_question" (
	"run_id" text NOT NULL,
	"request_id" text NOT NULL,
	"tool" text NOT NULL,
	"input" jsonb NOT NULL,
	"asked_at" timestamp DEFAULT now() NOT NULL,
	"answer" text,
	"message" text,
	"answered_by" text,
	"answered_at" timestamp,
	"sent_at" timestamp,
	CONSTRAINT "fix_question_run_id_request_id_pk" PRIMARY KEY("run_id","request_id")
);
--> statement-breakpoint
CREATE TABLE "fix_run" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"asset_id" text NOT NULL,
	"items" text[] NOT NULL,
	"machine_id" text,
	"worker_id" text NOT NULL,
	"preset" jsonb NOT NULL,
	"started_by" text,
	"state" text DEFAULT 'queued' NOT NULL,
	"stop_requested" boolean DEFAULT false NOT NULL,
	"record" jsonb,
	"error" text,
	"events" integer DEFAULT 0 NOT NULL,
	"claimed_at" timestamp,
	"last_report_at" timestamp,
	"finished_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "worker" ADD COLUMN "max_cost_usd" integer DEFAULT 10 NOT NULL;--> statement-breakpoint
ALTER TABLE "fix_event" ADD CONSTRAINT "fix_event_run_id_fix_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."fix_run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fix_question" ADD CONSTRAINT "fix_question_run_id_fix_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."fix_run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fix_question" ADD CONSTRAINT "fix_question_answered_by_user_id_fk" FOREIGN KEY ("answered_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fix_run" ADD CONSTRAINT "fix_run_business_id_business_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."business"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fix_run" ADD CONSTRAINT "fix_run_asset_id_asset_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."asset"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fix_run" ADD CONSTRAINT "fix_run_machine_id_machine_id_fk" FOREIGN KEY ("machine_id") REFERENCES "public"."machine"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fix_run" ADD CONSTRAINT "fix_run_started_by_user_id_fk" FOREIGN KEY ("started_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "fix_run_business_idx" ON "fix_run" USING btree ("business_id","created_at");--> statement-breakpoint
CREATE INDEX "fix_run_machine_idx" ON "fix_run" USING btree ("machine_id","state");