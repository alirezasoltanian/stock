CREATE TYPE "public"."decision_action" AS ENUM('buy', 'sell', 'hold', 'pass');--> statement-breakpoint
CREATE TYPE "public"."decision_horizon" AS ENUM('scalp', 'swing', 'position', 'long_term');--> statement-breakpoint
CREATE TYPE "public"."emotional_state" AS ENUM('calm', 'fomo', 'anxious', 'revenge', 'overconfident', 'bored');--> statement-breakpoint
CREATE TYPE "public"."personal_rule_kind" AS ENUM('max_position_weight_pct', 'max_sector_weight_pct', 'min_cash_reserve_pct', 'min_risk_reward', 'max_trade_risk_pct', 'require_stop_loss', 'max_trades_per_day', 'checklist');--> statement-breakpoint
CREATE TYPE "public"."quality_rating" AS ENUM('good', 'bad');--> statement-breakpoint
CREATE TYPE "public"."rule_adherence" AS ENUM('followed', 'partial', 'broken');--> statement-breakpoint
CREATE TYPE "public"."rule_severity" AS ENUM('warn', 'hard');--> statement-breakpoint
CREATE TABLE "decision_journal" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"account_id" uuid,
	"ins_code" text,
	"symbol" text NOT NULL,
	"ledger_entry_id" uuid,
	"proposal_id" uuid,
	"action" "decision_action" NOT NULL,
	"decided_on" date NOT NULL,
	"horizon" "decision_horizon" DEFAULT 'swing' NOT NULL,
	"thesis" text NOT NULL,
	"invalidation" text,
	"pre_mortem" text,
	"entry_price_rial" bigint,
	"stop_loss_rial" bigint,
	"target_price_rial" bigint,
	"quantity" bigint,
	"confidence" integer DEFAULT 3 NOT NULL,
	"emotional_state" "emotional_state" DEFAULT 'calm' NOT NULL,
	"biases" text[] DEFAULT '{}'::text[] NOT NULL,
	"strategy_tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"rule_checks_snapshot" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"review_on" date,
	"reviewed_at" timestamp with time zone,
	"exit_price_rial" bigint,
	"process_quality" "quality_rating",
	"outcome_quality" "quality_rating",
	"rule_adherence" "rule_adherence",
	"lesson" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "decision_confidence_range" CHECK ("decision_journal"."confidence" between 1 and 5),
	CONSTRAINT "decision_prices_positive" CHECK (("decision_journal"."entry_price_rial" is null or "decision_journal"."entry_price_rial" > 0) and ("decision_journal"."stop_loss_rial" is null or "decision_journal"."stop_loss_rial" > 0) and ("decision_journal"."target_price_rial" is null or "decision_journal"."target_price_rial" > 0)),
	CONSTRAINT "decision_quantity_positive" CHECK ("decision_journal"."quantity" is null or "decision_journal"."quantity" > 0),
	CONSTRAINT "decision_review_consistent" CHECK (("decision_journal"."reviewed_at" is null) = ("decision_journal"."process_quality" is null and "decision_journal"."outcome_quality" is null))
);
--> statement-breakpoint
CREATE TABLE "personal_rule" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"kind" "personal_rule_kind" NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"severity" "rule_severity" DEFAULT 'warn' NOT NULL,
	"params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "decision_journal" ADD CONSTRAINT "decision_journal_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decision_journal" ADD CONSTRAINT "decision_journal_account_id_brokerage_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."brokerage_account"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decision_journal" ADD CONSTRAINT "decision_journal_ins_code_instrument_ins_code_fk" FOREIGN KEY ("ins_code") REFERENCES "public"."instrument"("ins_code") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decision_journal" ADD CONSTRAINT "decision_journal_ledger_entry_id_ledger_entry_id_fk" FOREIGN KEY ("ledger_entry_id") REFERENCES "public"."ledger_entry"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decision_journal" ADD CONSTRAINT "decision_journal_proposal_id_proposal_id_fk" FOREIGN KEY ("proposal_id") REFERENCES "public"."proposal"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decision_journal" ADD CONSTRAINT "decision_journal_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "personal_rule" ADD CONSTRAINT "personal_rule_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "personal_rule" ADD CONSTRAINT "personal_rule_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "decision_journal_org_date_idx" ON "decision_journal" USING btree ("organization_id","decided_on");--> statement-breakpoint
CREATE INDEX "decision_journal_org_review_idx" ON "decision_journal" USING btree ("organization_id","review_on");--> statement-breakpoint
CREATE INDEX "personal_rule_org_active_idx" ON "personal_rule" USING btree ("organization_id","active");