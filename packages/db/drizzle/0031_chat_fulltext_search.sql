ALTER TABLE "doc_text" ADD COLUMN "tsv" tsvector GENERATED ALWAYS AS (to_tsvector('english', left("text", 200000))) STORED;--> statement-breakpoint
CREATE INDEX "documents_title_fts_gin" ON "documents" USING gin (to_tsvector('english', coalesce("title", '')));--> statement-breakpoint
CREATE INDEX "doc_text_tsv_gin" ON "doc_text" USING gin ("tsv");--> statement-breakpoint
CREATE INDEX "events_title_fts_gin" ON "events" USING gin (to_tsvector('english', "title"));