CREATE TYPE "public"."capital_source_kind" AS ENUM('personal', 'family', 'goal', 'other');--> statement-breakpoint
CREATE TYPE "public"."fund_unit_kind" AS ENUM('subscription', 'redemption', 'reversal');--> statement-breakpoint
ALTER TYPE "public"."ledger_kind" ADD VALUE 'transfer_out' BEFORE 'reversal';--> statement-breakpoint
ALTER TYPE "public"."ledger_kind" ADD VALUE 'transfer_in' BEFORE 'reversal';--> statement-breakpoint
ALTER TYPE "public"."proposal_kind" ADD VALUE 'transfer';--> statement-breakpoint
CREATE TABLE "capital_source" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"normalized_name" text NOT NULL,
	"kind" "capital_source_kind" DEFAULT 'personal' NOT NULL,
	"note" text,
	"archived" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fund_pool" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"account_id" uuid,
	"portfolio_id" uuid,
	"initial_unit_price_rial" bigint DEFAULT 10000 NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fund_pool_single_scope" CHECK (("fund_pool"."account_id" is not null) <> ("fund_pool"."portfolio_id" is not null)),
	CONSTRAINT "fund_pool_initial_nav_positive" CHECK ("fund_pool"."initial_unit_price_rial" > 0)
);
--> statement-breakpoint
CREATE TABLE "fund_unit_event" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"fund_pool_id" uuid NOT NULL,
	"capital_source_id" uuid NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "fund_unit_event_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"occurred_on" date NOT NULL,
	"kind" "fund_unit_kind" NOT NULL,
	"amount_rial" bigint,
	"nav_per_unit_rial" bigint,
	"units" numeric(24, 6),
	"ledger_entry_id" uuid,
	"reverses_event_id" uuid,
	"note" text,
	"created_by" text,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fund_unit_event_reversal_target" CHECK (("fund_unit_event"."kind" = 'reversal') = ("fund_unit_event"."reverses_event_id" is not null)),
	CONSTRAINT "fund_unit_event_positive" CHECK ("fund_unit_event"."kind" = 'reversal' or ("fund_unit_event"."amount_rial" > 0 and "fund_unit_event"."nav_per_unit_rial" > 0 and "fund_unit_event"."units" > 0))
);
--> statement-breakpoint
CREATE TABLE "ledger_entry_allocation" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"ledger_entry_id" uuid NOT NULL,
	"capital_source_id" uuid NOT NULL,
	"quantity" bigint,
	"amount_rial" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "allocation_quantity_positive" CHECK ("ledger_entry_allocation"."quantity" is null or "ledger_entry_allocation"."quantity" > 0),
	CONSTRAINT "allocation_amount_positive" CHECK ("ledger_entry_allocation"."amount_rial" is null or "ledger_entry_allocation"."amount_rial" > 0),
	CONSTRAINT "allocation_has_value" CHECK ("ledger_entry_allocation"."quantity" is not null or "ledger_entry_allocation"."amount_rial" is not null)
);
--> statement-breakpoint
CREATE TABLE "source_reallocation" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"account_id" uuid NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "source_reallocation_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"occurred_on" date NOT NULL,
	"from_source_id" uuid,
	"to_source_id" uuid,
	"ins_code" text,
	"quantity" bigint,
	"amount_rial" bigint,
	"reverses_id" uuid,
	"note" text,
	"created_by" text,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reallocation_distinct_sources" CHECK ("source_reallocation"."reverses_id" is not null or "source_reallocation"."from_source_id" is distinct from "source_reallocation"."to_source_id"),
	CONSTRAINT "reallocation_payload" CHECK ("source_reallocation"."reverses_id" is not null or (("source_reallocation"."ins_code" is not null and "source_reallocation"."quantity" > 0 and "source_reallocation"."amount_rial" is null) or ("source_reallocation"."ins_code" is null and "source_reallocation"."amount_rial" > 0 and "source_reallocation"."quantity" is null)))
);
--> statement-breakpoint
ALTER TABLE "ledger_entry" ADD COLUMN "transfer_group_id" uuid;--> statement-breakpoint
ALTER TABLE "capital_source" ADD CONSTRAINT "capital_source_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fund_pool" ADD CONSTRAINT "fund_pool_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fund_pool" ADD CONSTRAINT "fund_pool_account_id_brokerage_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."brokerage_account"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fund_pool" ADD CONSTRAINT "fund_pool_portfolio_id_portfolio_id_fk" FOREIGN KEY ("portfolio_id") REFERENCES "public"."portfolio"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fund_unit_event" ADD CONSTRAINT "fund_unit_event_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fund_unit_event" ADD CONSTRAINT "fund_unit_event_fund_pool_id_fund_pool_id_fk" FOREIGN KEY ("fund_pool_id") REFERENCES "public"."fund_pool"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fund_unit_event" ADD CONSTRAINT "fund_unit_event_capital_source_id_capital_source_id_fk" FOREIGN KEY ("capital_source_id") REFERENCES "public"."capital_source"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fund_unit_event" ADD CONSTRAINT "fund_unit_event_ledger_entry_id_ledger_entry_id_fk" FOREIGN KEY ("ledger_entry_id") REFERENCES "public"."ledger_entry"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fund_unit_event" ADD CONSTRAINT "fund_unit_event_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entry_allocation" ADD CONSTRAINT "ledger_entry_allocation_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entry_allocation" ADD CONSTRAINT "ledger_entry_allocation_ledger_entry_id_ledger_entry_id_fk" FOREIGN KEY ("ledger_entry_id") REFERENCES "public"."ledger_entry"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entry_allocation" ADD CONSTRAINT "ledger_entry_allocation_capital_source_id_capital_source_id_fk" FOREIGN KEY ("capital_source_id") REFERENCES "public"."capital_source"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_reallocation" ADD CONSTRAINT "source_reallocation_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_reallocation" ADD CONSTRAINT "source_reallocation_account_id_brokerage_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."brokerage_account"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_reallocation" ADD CONSTRAINT "source_reallocation_from_source_id_capital_source_id_fk" FOREIGN KEY ("from_source_id") REFERENCES "public"."capital_source"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_reallocation" ADD CONSTRAINT "source_reallocation_to_source_id_capital_source_id_fk" FOREIGN KEY ("to_source_id") REFERENCES "public"."capital_source"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_reallocation" ADD CONSTRAINT "source_reallocation_ins_code_instrument_ins_code_fk" FOREIGN KEY ("ins_code") REFERENCES "public"."instrument"("ins_code") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_reallocation" ADD CONSTRAINT "source_reallocation_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "capital_source_org_idx" ON "capital_source" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "capital_source_org_norm_unique" ON "capital_source" USING btree ("organization_id","normalized_name");--> statement-breakpoint
CREATE UNIQUE INDEX "fund_pool_org_name_unique" ON "fund_pool" USING btree ("organization_id","name");--> statement-breakpoint
CREATE INDEX "fund_pool_org_idx" ON "fund_pool" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "fund_unit_event_pool_idx" ON "fund_unit_event" USING btree ("fund_pool_id","occurred_on","seq");--> statement-breakpoint
CREATE INDEX "fund_unit_event_source_idx" ON "fund_unit_event" USING btree ("organization_id","capital_source_id");--> statement-breakpoint
CREATE UNIQUE INDEX "fund_unit_event_reversal_unique" ON "fund_unit_event" USING btree ("reverses_event_id");--> statement-breakpoint
CREATE UNIQUE INDEX "allocation_entry_source_unique" ON "ledger_entry_allocation" USING btree ("ledger_entry_id","capital_source_id");--> statement-breakpoint
CREATE INDEX "allocation_org_source_idx" ON "ledger_entry_allocation" USING btree ("organization_id","capital_source_id");--> statement-breakpoint
CREATE INDEX "reallocation_account_idx" ON "source_reallocation" USING btree ("account_id","occurred_on","seq");--> statement-breakpoint
CREATE INDEX "reallocation_org_idx" ON "source_reallocation" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "reallocation_reversal_unique" ON "source_reallocation" USING btree ("reverses_id");--> statement-breakpoint
CREATE INDEX "ledger_transfer_group_idx" ON "ledger_entry" USING btree ("transfer_group_id");