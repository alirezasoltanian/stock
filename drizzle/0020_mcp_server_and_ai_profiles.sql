CREATE TYPE "public"."mcp_access_scope" AS ENUM('read', 'propose');--> statement-breakpoint
CREATE TABLE "ai_provider_profile" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"use_server_gateway" boolean DEFAULT false NOT NULL,
	"base_url" text,
	"encrypted_api_key" text,
	"agent_model" text NOT NULL,
	"vision_model" text,
	"light_model" text,
	"is_active" boolean DEFAULT false NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mcp_access_token" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"token_prefix" text NOT NULL,
	"token_hash" text NOT NULL,
	"scope" "mcp_access_scope" DEFAULT 'propose' NOT NULL,
	"include_connectors" boolean DEFAULT true NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"last_used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_provider_profile" ADD CONSTRAINT "ai_provider_profile_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_provider_profile" ADD CONSTRAINT "ai_provider_profile_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_access_token" ADD CONSTRAINT "mcp_access_token_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_access_token" ADD CONSTRAINT "mcp_access_token_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_provider_profile_org_active_idx" ON "ai_provider_profile" USING btree ("organization_id","is_active");--> statement-breakpoint
CREATE UNIQUE INDEX "mcp_access_token_hash_uidx" ON "mcp_access_token" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "mcp_access_token_org_enabled_idx" ON "mcp_access_token" USING btree ("organization_id","enabled");