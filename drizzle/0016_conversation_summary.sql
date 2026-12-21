ALTER TABLE "conversation" ADD COLUMN "summary" jsonb;--> statement-breakpoint
ALTER TABLE "conversation" ADD COLUMN "summary_attempt_at" timestamp with time zone;