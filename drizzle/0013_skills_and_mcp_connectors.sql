CREATE TYPE "public"."mcp_tool_policy" AS ENUM('allow', 'disabled');--> statement-breakpoint
CREATE TYPE "public"."mcp_transport" AS ENUM('http', 'sse');--> statement-breakpoint
CREATE TYPE "public"."skill_context_mode" AS ENUM('inline', 'fork');--> statement-breakpoint
CREATE TABLE "agent_skill" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"description" text NOT NULL,
	"body" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"disable_model_invocation" boolean DEFAULT false NOT NULL,
	"user_invocable" boolean DEFAULT true NOT NULL,
	"allowed_tools" text[] DEFAULT '{}'::text[] NOT NULL,
	"model_role" text,
	"argument_hint" text,
	"context_mode" "skill_context_mode" DEFAULT 'inline' NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mcp_connector" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"transport" "mcp_transport" DEFAULT 'http' NOT NULL,
	"url" text NOT NULL,
	"encrypted_headers" text,
	"enabled" boolean DEFAULT true NOT NULL,
	"default_policy" "mcp_tool_policy" DEFAULT 'allow' NOT NULL,
	"discovered_tools" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"tool_policies" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_checked_at" timestamp with time zone,
	"last_error" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agent_skill" ADD CONSTRAINT "agent_skill_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_skill" ADD CONSTRAINT "agent_skill_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_connector" ADD CONSTRAINT "mcp_connector_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_connector" ADD CONSTRAINT "mcp_connector_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "agent_skill_org_name_uidx" ON "agent_skill" USING btree ("organization_id","name");--> statement-breakpoint
CREATE INDEX "agent_skill_org_enabled_idx" ON "agent_skill" USING btree ("organization_id","enabled");--> statement-breakpoint
CREATE UNIQUE INDEX "mcp_connector_org_slug_uidx" ON "mcp_connector" USING btree ("organization_id","slug");--> statement-breakpoint
CREATE INDEX "mcp_connector_org_enabled_idx" ON "mcp_connector" USING btree ("organization_id","enabled");