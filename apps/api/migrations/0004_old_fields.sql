ALTER TABLE "documents" DROP CONSTRAINT "document_owner";--> statement-breakpoint
ALTER TABLE "attendance" ADD COLUMN "arrived_at" text;--> statement-breakpoint
ALTER TABLE "branches" ADD COLUMN "manager_name" text;--> statement-breakpoint
ALTER TABLE "centres" ADD COLUMN "backup_officer_id" integer;--> statement-breakpoint
ALTER TABLE "centres" ADD COLUMN "description" text;--> statement-breakpoint
ALTER TABLE "centres" ADD COLUMN "meeting_minutes" integer DEFAULT 60 NOT NULL;--> statement-breakpoint
ALTER TABLE "centres" ADD COLUMN "suspended" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "city" text;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "district" text;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "meeting_id" integer;--> statement-breakpoint
ALTER TABLE "group_members" ADD COLUMN "joined_on" date;--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN "description" text;--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN "meeting_day" "weekday";--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN "meeting_time" text;--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN "venue" text;--> statement-breakpoint
ALTER TABLE "loans" ADD COLUMN "standard_rate_bps" integer;--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "officer_id" integer;--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "venue" text;--> statement-breakpoint
ALTER TABLE "centres" ADD CONSTRAINT "centres_backup_officer_id_users_id_fk" FOREIGN KEY ("backup_officer_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_meeting_id_meetings_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."meetings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_officer_id_users_id_fk" FOREIGN KEY ("officer_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "documents_meeting_idx" ON "documents" USING btree ("meeting_id");--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "document_owner" CHECK (num_nonnulls("documents"."client_id", "documents"."loan_id", "documents"."meeting_id") = 1);