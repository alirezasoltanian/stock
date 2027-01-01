-- Guard nullable columns in CHECK constraints (Rule #3)
ALTER TABLE "source_reallocation" DROP CONSTRAINT IF EXISTS "reallocation_payload";
--> statement-breakpoint
ALTER TABLE "source_reallocation" ADD CONSTRAINT "reallocation_payload" CHECK (
  "reverses_id" IS NOT NULL
  OR ("ins_code" IS NOT NULL AND "quantity" IS NOT NULL AND "quantity" > 0 AND "amount_rial" IS NULL)
  OR ("ins_code" IS NULL AND "quantity" IS NULL AND "amount_rial" IS NOT NULL AND "amount_rial" > 0)
) NOT VALID;
--> statement-breakpoint
ALTER TABLE "source_reallocation" VALIDATE CONSTRAINT "reallocation_payload";
--> statement-breakpoint
ALTER TABLE "fund_unit_event" DROP CONSTRAINT IF EXISTS "fund_unit_event_positive";
--> statement-breakpoint
ALTER TABLE "fund_unit_event" ADD CONSTRAINT "fund_unit_event_positive" CHECK (
  "kind" = 'reversal'
  OR ("amount_rial" IS NOT NULL AND "amount_rial" > 0 AND "nav_per_unit_rial" IS NOT NULL AND "nav_per_unit_rial" > 0 AND "units" IS NOT NULL AND "units" > 0)
) NOT VALID;
--> statement-breakpoint
ALTER TABLE "fund_unit_event" VALIDATE CONSTRAINT "fund_unit_event_positive";
--> statement-breakpoint

-- Enforce at most one active AI provider profile per workspace (Rules #1, #23)
WITH ranked AS (
  SELECT "id",
         row_number() OVER (PARTITION BY "organization_id" ORDER BY "updated_at" DESC, "created_at" DESC, "id" DESC) AS rn
  FROM "ai_provider_profile"
  WHERE "is_active" = true
)
UPDATE "ai_provider_profile"
SET "is_active" = false
WHERE "id" IN (SELECT "id" FROM ranked WHERE rn > 1);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ai_provider_profile_one_active_uidx"
  ON "ai_provider_profile" ("organization_id")
  WHERE "is_active" = true;
--> statement-breakpoint

-- Prevent cascading deletion of fund NAV ledger history (Rule #5)
ALTER TABLE "fund_unit_event" DROP CONSTRAINT IF EXISTS "fund_unit_event_fund_pool_id_fund_pool_id_fk";
--> statement-breakpoint
ALTER TABLE "fund_unit_event" ADD CONSTRAINT "fund_unit_event_fund_pool_id_fund_pool_id_fk"
  FOREIGN KEY ("fund_pool_id") REFERENCES "public"."fund_pool"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
--> statement-breakpoint

-- Hot query & foreign-key indexes (Rule #32)
CREATE INDEX IF NOT EXISTS "branch_action_org_occurred_idx" ON "branch_action" ("organization_id", "occurred_on");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "branch_action_channel_item_idx" ON "branch_action" ("channel_item_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ledger_entry_ins_code_idx" ON "ledger_entry" ("ins_code");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ledger_entry_created_by_idx" ON "ledger_entry" ("created_by");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "proposal_pending_expires_idx" ON "proposal" ("expires_at") WHERE "status" = 'pending';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "watch_proposal_pending_expires_idx" ON "watch_proposal" ("expires_at") WHERE "status" = 'pending';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "channel_item_open_ins_code_idx" ON "channel_item" ("primary_ins_code") WHERE "outcome_status" = 'open';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "channel_item_media_created_idx" ON "channel_item" ("created_at") WHERE "media_file_key" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "conversation_user_idx" ON "conversation" ("user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bale_link_user_idx" ON "bale_link" ("user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bale_link_active_conv_idx" ON "bale_link" ("active_conversation_id");
