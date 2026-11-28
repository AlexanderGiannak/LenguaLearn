CREATE TYPE "public"."passage_kind" AS ENUM('sentence', 'passage');--> statement-breakpoint
CREATE TYPE "public"."untaught_kind" AS ENUM('function', 'name', 'number');--> statement-breakpoint
CREATE TABLE "passage" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "passage_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"key" text NOT NULL,
	"kind" "passage_kind" NOT NULL,
	"level" integer NOT NULL,
	"text" text NOT NULL,
	"translation" text NOT NULL,
	"question" text,
	"options" text[],
	"answer" integer,
	"source" "content_source" NOT NULL,
	"check_notes" jsonb,
	"status" "content_status" DEFAULT 'draft' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "passage_key_unique" UNIQUE("key"),
	CONSTRAINT "passage_level_positive" CHECK ("passage"."level" >= 1),
	CONSTRAINT "passage_question" CHECK (("passage"."kind" = 'passage') = ("passage"."question" IS NOT NULL AND "passage"."options" IS NOT NULL AND "passage"."answer" IS NOT NULL)),
	CONSTRAINT "passage_options" CHECK ("passage"."options" IS NULL OR (cardinality("passage"."options") = 4 AND "passage"."answer" BETWEEN 0 AND 3))
);
--> statement-breakpoint
CREATE TABLE "passage_word" (
	"passage_id" integer NOT NULL,
	"position" integer NOT NULL,
	"start_offset" integer NOT NULL,
	"end_offset" integer NOT NULL,
	"sense_id" integer,
	"untaught" "untaught_kind",
	CONSTRAINT "passage_word_passage_id_position_pk" PRIMARY KEY("passage_id","position"),
	CONSTRAINT "passage_word_tag" CHECK (("passage_word"."sense_id" IS NULL) <> ("passage_word"."untaught" IS NULL)),
	CONSTRAINT "passage_word_offsets" CHECK ("passage_word"."start_offset" >= 0 AND "passage_word"."end_offset" > "passage_word"."start_offset")
);
--> statement-breakpoint
ALTER TABLE "review_log" DROP CONSTRAINT "review_log_one_target";--> statement-breakpoint
ALTER TABLE "review_log" ADD COLUMN "passage_id" integer;--> statement-breakpoint
ALTER TABLE "passage_word" ADD CONSTRAINT "passage_word_passage_id_passage_id_fk" FOREIGN KEY ("passage_id") REFERENCES "public"."passage"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "passage_word" ADD CONSTRAINT "passage_word_sense_id_sense_id_fk" FOREIGN KEY ("sense_id") REFERENCES "public"."sense"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "passage_level_idx" ON "passage" USING btree ("level");--> statement-breakpoint
CREATE INDEX "passage_word_sense_idx" ON "passage_word" USING btree ("sense_id");--> statement-breakpoint
ALTER TABLE "review_log" ADD CONSTRAINT "review_log_passage_id_passage_id_fk" FOREIGN KEY ("passage_id") REFERENCES "public"."passage"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "review_log_passage_idx" ON "review_log" USING btree ("passage_id","at");--> statement-breakpoint
ALTER TABLE "review_log" ADD CONSTRAINT "review_log_one_target" CHECK (num_nonnulls("review_log"."sense_id", "review_log"."pseudoword_id", "review_log"."passage_id") = 1);