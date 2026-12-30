CREATE TABLE "profile_quota" (
	"profile_id" integer NOT NULL,
	"day" date NOT NULL,
	"kind" text NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "profile_quota_profile_id_day_kind_pk" PRIMARY KEY("profile_id","day","kind"),
	CONSTRAINT "profile_quota_count_ck" CHECK ("profile_quota"."count" >= 0)
);
--> statement-breakpoint
ALTER TABLE "profile_quota" ADD CONSTRAINT "profile_quota_profile_id_profile_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."profile"("id") ON DELETE cascade ON UPDATE no action;