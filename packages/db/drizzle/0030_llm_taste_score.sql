CREATE TABLE "event_llm_scores" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "event_llm_scores_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"profile_id" integer NOT NULL,
	"event_id" bigint NOT NULL,
	"prompt_version" text NOT NULL,
	"model" text NOT NULL,
	"score" smallint NOT NULL,
	"verdict" text NOT NULL,
	"empty" boolean NOT NULL,
	"confidence" real,
	"reason" text NOT NULL,
	"input_tokens" integer,
	"output_tokens" integer,
	"cost_usd" double precision,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_llm_scores_once_uq" UNIQUE("profile_id","event_id","prompt_version"),
	CONSTRAINT "event_llm_scores_score_ck" CHECK ("event_llm_scores"."score" between 1 and 5),
	CONSTRAINT "event_llm_scores_verdict_ck" CHECK ("event_llm_scores"."verdict" in ('thich', 'trung_tinh', 'khong'))
);
--> statement-breakpoint
ALTER TABLE "candidate_pool" ADD COLUMN "l" double precision;--> statement-breakpoint
ALTER TABLE "feed_items" ADD COLUMN "l" double precision;--> statement-breakpoint
ALTER TABLE "profile" ADD COLUMN "taste_text" text;--> statement-breakpoint
ALTER TABLE "event_llm_scores" ADD CONSTRAINT "event_llm_scores_profile_id_profile_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."profile"("id") ON DELETE no action ON UPDATE no action;