CREATE TYPE "public"."memory_category" AS ENUM('strategy', 'risk', 'preference', 'fact', 'watchlist');--> statement-breakpoint
CREATE TYPE "public"."memory_source" AS ENUM('explicit', 'suggested', 'manual');--> statement-breakpoint
CREATE TYPE "public"."memory_status" AS ENUM('active', 'pending', 'dismissed');--> statement-breakpoint
CREATE TABLE "agent_memory" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"category" "memory_category" DEFAULT 'preference' NOT NULL,
	"status" "memory_status" DEFAULT 'pending' NOT NULL,
	"source" "memory_source" DEFAULT 'manual' NOT NULL,
	"content" text NOT NULL,
	"reason" text,
	"created_by" text,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agent_memory" ADD CONSTRAINT "agent_memory_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_memory" ADD CONSTRAINT "agent_memory_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_memory" ADD CONSTRAINT "agent_memory_decided_by_user_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_memory_org_status_idx" ON "agent_memory" USING btree ("organization_id","status","updated_at");