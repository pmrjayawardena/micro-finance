ALTER TYPE "public"."frequency" ADD VALUE 'daily' BEFORE 'weekly';--> statement-breakpoint
ALTER TABLE "loans" ADD COLUMN "term_count" integer;--> statement-breakpoint
ALTER TABLE "loans" ADD COLUMN "rate_basis" text DEFAULT 'year' NOT NULL;--> statement-breakpoint
ALTER TABLE "loans" ADD COLUMN "daily_days" integer DEFAULT 6 NOT NULL;--> statement-breakpoint
ALTER TABLE "loan_products" ADD COLUMN "term_count" integer;--> statement-breakpoint
ALTER TABLE "loan_products" ADD COLUMN "rate_basis" text DEFAULT 'year' NOT NULL;--> statement-breakpoint
ALTER TABLE "loan_products" ADD COLUMN "daily_days" integer DEFAULT 6 NOT NULL;