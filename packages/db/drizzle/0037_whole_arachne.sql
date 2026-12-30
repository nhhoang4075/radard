ALTER TABLE "llm_calls" ADD COLUMN "profile_id" integer;--> statement-breakpoint
ALTER TABLE "llm_calls" ADD CONSTRAINT "llm_calls_profile_id_profile_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."profile"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "llm_calls_profile_idx" ON "llm_calls" USING btree ("profile_id","at");