CREATE TABLE "waitlist_entry" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"url" text,
	"site" text,
	"founding" boolean DEFAULT false NOT NULL,
	"consent_version" text NOT NULL,
	"consented_at" timestamp NOT NULL,
	"client" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "waitlist_entry_email_unique" UNIQUE("email")
);
