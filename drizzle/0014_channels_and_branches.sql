CREATE TYPE "public"."branch_allocation_mode" AS ENUM('percent_of_equity', 'fixed_amount', 'risk_based');--> statement-breakpoint
CREATE TYPE "public"."channel_context_mode" AS ENUM('today', 'since', 'window', 'all');--> statement-breakpoint
CREATE TYPE "public"."channel_item_kind" AS ENUM('signal_buy', 'signal_sell', 'analysis', 'news', 'noise');--> statement-breakpoint
CREATE TYPE "public"."signal_outcome_status" AS ENUM('open', 'hit_target', 'hit_stop', 'closed');--> statement-breakpoint
CREATE TABLE "bale_inbox_channel" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"bale_chat_id" text NOT NULL,
	"title" text NOT NULL,
	"username" text,
	"active" boolean DEFAULT true NOT NULL,
	"linked_by" text,
	"linked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bale_inbox_channel_bale_chat_id_unique" UNIQUE("bale_chat_id")
);
--> statement-breakpoint
CREATE TABLE "branch_action" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"branch_id" uuid NOT NULL,
	"channel_item_id" uuid,
	"merged_proposal_id" uuid,
	"side" text NOT NULL,
	"ins_code" text,
	"symbol" text NOT NULL,
	"occurred_on" date NOT NULL,
	"quantity" bigint NOT NULL,
	"price_rial" bigint NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "branch_action_positive" CHECK ("branch_action"."quantity" > 0 and "branch_action"."price_rial" > 0)
);
--> statement-breakpoint
CREATE TABLE "channel_context_cursor" (
	"organization_id" text PRIMARY KEY NOT NULL,
	"mode" "channel_context_mode" DEFAULT 'today' NOT NULL,
	"cut_at" timestamp with time zone,
	"window_days" integer DEFAULT 1 NOT NULL,
	"focus_filter" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "channel_item" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"source_id" uuid,
	"dedupe_key" text NOT NULL,
	"kind" "channel_item_kind" DEFAULT 'analysis' NOT NULL,
	"symbols" text[] DEFAULT '{}'::text[] NOT NULL,
	"primary_symbol" text,
	"primary_ins_code" text,
	"summary" text NOT NULL,
	"raw_text" text DEFAULT '' NOT NULL,
	"media_file_key" text,
	"media_type" text,
	"entry_price_rial" bigint,
	"target_price_rial" bigint,
	"stop_loss_rial" bigint,
	"outcome_status" "signal_outcome_status" DEFAULT 'open' NOT NULL,
	"outcome_price_rial" bigint,
	"outcome_date" date,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "portfolio_branch" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"source_id" uuid,
	"forked_on" date NOT NULL,
	"base_cash_rial" bigint DEFAULT 0 NOT NULL,
	"base_positions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"allocation_mode" "branch_allocation_mode" DEFAULT 'percent_of_equity' NOT NULL,
	"allocation_value" bigint DEFAULT 10 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "portfolio_branch_alloc_positive" CHECK ("portfolio_branch"."allocation_value" > 0)
);
--> statement-breakpoint
CREATE TABLE "signal_source" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"external_key" text NOT NULL,
	"name" text NOT NULL,
	"origin" text DEFAULT 'bale_channel' NOT NULL,
	"username" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bale_inbox_channel" ADD CONSTRAINT "bale_inbox_channel_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bale_inbox_channel" ADD CONSTRAINT "bale_inbox_channel_linked_by_user_id_fk" FOREIGN KEY ("linked_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branch_action" ADD CONSTRAINT "branch_action_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branch_action" ADD CONSTRAINT "branch_action_branch_id_portfolio_branch_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."portfolio_branch"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branch_action" ADD CONSTRAINT "branch_action_channel_item_id_channel_item_id_fk" FOREIGN KEY ("channel_item_id") REFERENCES "public"."channel_item"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branch_action" ADD CONSTRAINT "branch_action_merged_proposal_id_proposal_id_fk" FOREIGN KEY ("merged_proposal_id") REFERENCES "public"."proposal"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branch_action" ADD CONSTRAINT "branch_action_ins_code_instrument_ins_code_fk" FOREIGN KEY ("ins_code") REFERENCES "public"."instrument"("ins_code") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_context_cursor" ADD CONSTRAINT "channel_context_cursor_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_item" ADD CONSTRAINT "channel_item_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_item" ADD CONSTRAINT "channel_item_source_id_signal_source_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."signal_source"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_item" ADD CONSTRAINT "channel_item_primary_ins_code_instrument_ins_code_fk" FOREIGN KEY ("primary_ins_code") REFERENCES "public"."instrument"("ins_code") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portfolio_branch" ADD CONSTRAINT "portfolio_branch_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portfolio_branch" ADD CONSTRAINT "portfolio_branch_source_id_signal_source_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."signal_source"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portfolio_branch" ADD CONSTRAINT "portfolio_branch_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signal_source" ADD CONSTRAINT "signal_source_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bale_inbox_channel_org_idx" ON "bale_inbox_channel" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "branch_action_branch_idx" ON "branch_action" USING btree ("branch_id","occurred_on");--> statement-breakpoint
CREATE UNIQUE INDEX "channel_item_org_dedupe_uidx" ON "channel_item" USING btree ("organization_id","dedupe_key");--> statement-breakpoint
CREATE INDEX "channel_item_org_pub_idx" ON "channel_item" USING btree ("organization_id","published_at");--> statement-breakpoint
CREATE INDEX "channel_item_org_source_idx" ON "channel_item" USING btree ("organization_id","source_id");--> statement-breakpoint
CREATE UNIQUE INDEX "portfolio_branch_org_name_uidx" ON "portfolio_branch" USING btree ("organization_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "signal_source_org_key_uidx" ON "signal_source" USING btree ("organization_id","external_key");