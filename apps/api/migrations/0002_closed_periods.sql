CREATE TABLE "books" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"closed_through" date,
	CONSTRAINT "books_single_row" CHECK ("books"."id" = 1)
);
--> statement-breakpoint
INSERT INTO "books" ("id") VALUES (1);
