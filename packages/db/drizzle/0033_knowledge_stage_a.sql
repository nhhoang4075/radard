CREATE TABLE "entities" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "entities_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"type" text NOT NULL,
	"canonical_name" text NOT NULL,
	"merged_into" bigint,
	"embedding" halfvec(1024),
	"embedding_model" text,
	"status" text DEFAULT 'temp' NOT NULL,
	CONSTRAINT "entities_type_ck" CHECK ("entities"."type" in ('organization', 'person', 'model', 'product', 'library', 'technique', 'dataset', 'benchmark')),
	CONSTRAINT "entities_status_ck" CHECK ("entities"."status" in ('temp', 'official'))
);
--> statement-breakpoint
CREATE TABLE "entity_aliases" (
	"entity_id" bigint NOT NULL,
	"alias" text NOT NULL,
	"lang" text DEFAULT 'en' NOT NULL,
	"source" text NOT NULL,
	CONSTRAINT "entity_aliases_entity_id_alias_pk" PRIMARY KEY("entity_id","alias")
);
--> statement-breakpoint
CREATE TABLE "entity_merges" (
	"from_id" bigint NOT NULL,
	"into_id" bigint NOT NULL,
	"reason" text NOT NULL,
	"by" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "knowledge_extractions" (
	"event_id" bigint PRIMARY KEY NOT NULL,
	"model" text NOT NULL,
	"n_mentions" integer NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mentions" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "mentions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"document_id" bigint NOT NULL,
	"entity_id" bigint NOT NULL,
	"event_id" bigint NOT NULL,
	"role" text NOT NULL,
	"stance" text,
	"span" text NOT NULL,
	"confidence" real NOT NULL,
	CONSTRAINT "mentions_doc_entity_uq" UNIQUE("document_id","entity_id"),
	CONSTRAINT "mentions_role_ck" CHECK ("mentions"."role" in ('official', 'technical', 'press', 'community', 'aggregator')),
	CONSTRAINT "mentions_stance_ck" CHECK ("mentions"."stance" is null or ("mentions"."role" in ('community', 'press') and "mentions"."stance" in ('supportive', 'neutral', 'skeptical')))
);
--> statement-breakpoint
ALTER TABLE "entities" ADD CONSTRAINT "entities_merged_into_entities_id_fk" FOREIGN KEY ("merged_into") REFERENCES "public"."entities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_aliases" ADD CONSTRAINT "entity_aliases_entity_id_entities_id_fk" FOREIGN KEY ("entity_id") REFERENCES "public"."entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_merges" ADD CONSTRAINT "entity_merges_from_id_entities_id_fk" FOREIGN KEY ("from_id") REFERENCES "public"."entities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_merges" ADD CONSTRAINT "entity_merges_into_id_entities_id_fk" FOREIGN KEY ("into_id") REFERENCES "public"."entities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mentions" ADD CONSTRAINT "mentions_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mentions" ADD CONSTRAINT "mentions_entity_id_entities_id_fk" FOREIGN KEY ("entity_id") REFERENCES "public"."entities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "entities_merged_idx" ON "entities" USING btree ("merged_into");--> statement-breakpoint
CREATE INDEX "entities_embedding_hnsw" ON "entities" USING hnsw ("embedding" halfvec_cosine_ops);--> statement-breakpoint
CREATE INDEX "entity_aliases_alias_idx" ON "entity_aliases" USING btree ("alias");--> statement-breakpoint
CREATE INDEX "entity_aliases_alias_trgm" ON "entity_aliases" USING gin ("alias" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "mentions_entity_idx" ON "mentions" USING btree ("entity_id");--> statement-breakpoint
CREATE INDEX "mentions_event_idx" ON "mentions" USING btree ("event_id");