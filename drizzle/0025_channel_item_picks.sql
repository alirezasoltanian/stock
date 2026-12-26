CREATE TABLE "channel_item_pick" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"item_id" uuid NOT NULL,
	"symbol" text NOT NULL,
	"ins_code" text,
	"stance" text DEFAULT 'bullish' NOT NULL,
	"baseline_price_rial" bigint,
	"origin" text DEFAULT 'auto' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "channel_item_pick_stance_valid" CHECK ("channel_item_pick"."stance" in ('bullish', 'bearish')),
	CONSTRAINT "channel_item_pick_origin_valid" CHECK ("channel_item_pick"."origin" in ('auto', 'manual')),
	CONSTRAINT "channel_item_pick_baseline_positive" CHECK ("channel_item_pick"."baseline_price_rial" is null or "channel_item_pick"."baseline_price_rial" > 0)
);
--> statement-breakpoint
ALTER TABLE "channel_item_pick" ADD CONSTRAINT "channel_item_pick_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_item_pick" ADD CONSTRAINT "channel_item_pick_item_id_channel_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."channel_item"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_item_pick" ADD CONSTRAINT "channel_item_pick_ins_code_instrument_ins_code_fk" FOREIGN KEY ("ins_code") REFERENCES "public"."instrument"("ins_code") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "channel_item_pick_item_symbol_uidx" ON "channel_item_pick" USING btree ("item_id","symbol");--> statement-breakpoint
CREATE INDEX "channel_item_pick_org_item_idx" ON "channel_item_pick" USING btree ("organization_id","item_id");--> statement-breakpoint
CREATE INDEX "channel_item_pick_ins_code_idx" ON "channel_item_pick" USING btree ("ins_code");
