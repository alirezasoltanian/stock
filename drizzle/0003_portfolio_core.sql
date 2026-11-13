CREATE TYPE "public"."instrument_kind" AS ENUM('stock', 'right', 'etf_equity', 'etf_mixed', 'etf_fixed_income', 'etf_commodity', 'option', 'bond', 'other');--> statement-breakpoint
CREATE TYPE "public"."ledger_kind" AS ENUM('opening_position', 'opening_cash', 'buy', 'sell', 'deposit', 'withdrawal', 'dividend', 'bonus_issue', 'reversal');--> statement-breakpoint
CREATE TYPE "public"."ledger_source" AS ENUM('manual', 'screenshot', 'proposal', 'system');--> statement-breakpoint
CREATE TYPE "public"."market" AS ENUM('tse', 'ifb');--> statement-breakpoint
CREATE TYPE "public"."trade_side" AS ENUM('buy', 'sell');--> statement-breakpoint
CREATE TABLE "broker" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "brokerage_account" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"holder_id" uuid NOT NULL,
	"broker_id" uuid NOT NULL,
	"label" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fee_rate" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"market" "market" NOT NULL,
	"kind" "instrument_kind" NOT NULL,
	"side" "trade_side" NOT NULL,
	"component" text NOT NULL,
	"rate" numeric(12, 8) NOT NULL,
	"cap_rial" bigint,
	"effective_from" date NOT NULL,
	"note" text
);
--> statement-breakpoint
CREATE TABLE "fx_daily" (
	"pair" text NOT NULL,
	"rate_date" date NOT NULL,
	"rate_rial" bigint NOT NULL,
	"source" text NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fx_daily_pair_rate_date_pk" PRIMARY KEY("pair","rate_date")
);
--> statement-breakpoint
CREATE TABLE "holder" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"member_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "index_daily" (
	"index_code" text NOT NULL,
	"trade_date" date NOT NULL,
	"value" numeric(20, 2) NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "index_daily_index_code_trade_date_pk" PRIMARY KEY("index_code","trade_date")
);
--> statement-breakpoint
CREATE TABLE "instrument" (
	"ins_code" text PRIMARY KEY NOT NULL,
	"symbol" text NOT NULL,
	"name" text NOT NULL,
	"isin" text,
	"market" "market" NOT NULL,
	"kind" "instrument_kind" NOT NULL,
	"board_code" text,
	"sector_name" text,
	"underlying_ins_code" text,
	"strike_rial" bigint,
	"expires_on" date,
	"contract_size" integer,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ledger_entry" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"account_id" uuid NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "ledger_entry_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"kind" "ledger_kind" NOT NULL,
	"occurred_on" date NOT NULL,
	"ins_code" text,
	"quantity" bigint,
	"price_rial" bigint,
	"amount_rial" bigint,
	"fee_rial" bigint DEFAULT 0 NOT NULL,
	"tax_rial" bigint DEFAULT 0 NOT NULL,
	"reverses_entry_id" uuid,
	"strategy_tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"note" text,
	"source" "ledger_source" DEFAULT 'manual' NOT NULL,
	"created_by" text,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_quantity_positive" CHECK ("ledger_entry"."quantity" is null or "ledger_entry"."quantity" > 0),
	CONSTRAINT "ledger_amounts_non_negative" CHECK (coalesce("ledger_entry"."price_rial", 0) >= 0 and coalesce("ledger_entry"."amount_rial", 0) >= 0 and "ledger_entry"."fee_rial" >= 0 and "ledger_entry"."tax_rial" >= 0),
	CONSTRAINT "ledger_reversal_target" CHECK (("ledger_entry"."kind" = 'reversal') = ("ledger_entry"."reverses_entry_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "portfolio" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "portfolio_account" (
	"portfolio_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	CONSTRAINT "portfolio_account_portfolio_id_account_id_pk" PRIMARY KEY("portfolio_id","account_id")
);
--> statement-breakpoint
CREATE TABLE "price_daily" (
	"ins_code" text NOT NULL,
	"trade_date" date NOT NULL,
	"close_rial" bigint NOT NULL,
	"last_rial" bigint NOT NULL,
	"yesterday_rial" bigint NOT NULL,
	"verified" integer DEFAULT 1 NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "price_daily_ins_code_trade_date_pk" PRIMARY KEY("ins_code","trade_date")
);
--> statement-breakpoint
ALTER TABLE "broker" ADD CONSTRAINT "broker_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brokerage_account" ADD CONSTRAINT "brokerage_account_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brokerage_account" ADD CONSTRAINT "brokerage_account_holder_id_holder_id_fk" FOREIGN KEY ("holder_id") REFERENCES "public"."holder"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brokerage_account" ADD CONSTRAINT "brokerage_account_broker_id_broker_id_fk" FOREIGN KEY ("broker_id") REFERENCES "public"."broker"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "holder" ADD CONSTRAINT "holder_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "holder" ADD CONSTRAINT "holder_member_user_id_user_id_fk" FOREIGN KEY ("member_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entry" ADD CONSTRAINT "ledger_entry_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entry" ADD CONSTRAINT "ledger_entry_account_id_brokerage_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."brokerage_account"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entry" ADD CONSTRAINT "ledger_entry_ins_code_instrument_ins_code_fk" FOREIGN KEY ("ins_code") REFERENCES "public"."instrument"("ins_code") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entry" ADD CONSTRAINT "ledger_entry_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portfolio" ADD CONSTRAINT "portfolio_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portfolio_account" ADD CONSTRAINT "portfolio_account_portfolio_id_portfolio_id_fk" FOREIGN KEY ("portfolio_id") REFERENCES "public"."portfolio"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portfolio_account" ADD CONSTRAINT "portfolio_account_account_id_brokerage_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."brokerage_account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_daily" ADD CONSTRAINT "price_daily_ins_code_instrument_ins_code_fk" FOREIGN KEY ("ins_code") REFERENCES "public"."instrument"("ins_code") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "broker_org_name_unique" ON "broker" USING btree ("organization_id","name");--> statement-breakpoint
CREATE INDEX "account_org_idx" ON "brokerage_account" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "account_holder_broker_unique" ON "brokerage_account" USING btree ("holder_id","broker_id");--> statement-breakpoint
CREATE UNIQUE INDEX "fee_rate_unique" ON "fee_rate" USING btree ("market","kind","side","component","effective_from");--> statement-breakpoint
CREATE INDEX "holder_org_idx" ON "holder" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "instrument_symbol_idx" ON "instrument" USING btree ("symbol");--> statement-breakpoint
CREATE INDEX "ledger_account_idx" ON "ledger_entry" USING btree ("account_id","occurred_on","seq");--> statement-breakpoint
CREATE INDEX "ledger_org_idx" ON "ledger_entry" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_reversal_unique" ON "ledger_entry" USING btree ("reverses_entry_id");--> statement-breakpoint
CREATE UNIQUE INDEX "portfolio_org_name_unique" ON "portfolio" USING btree ("organization_id","name");--> statement-breakpoint
CREATE FUNCTION "ledger_entry_block_changes"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'ledger_entry is append-only; record a reversal instead (ADR 0001)';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "ledger_entry_append_only" BEFORE UPDATE OR DELETE ON "ledger_entry"
  FOR EACH ROW EXECUTE FUNCTION "ledger_entry_block_changes"();
