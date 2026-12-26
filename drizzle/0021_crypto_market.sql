ALTER TYPE "public"."instrument_kind" ADD VALUE IF NOT EXISTS 'crypto';--> statement-breakpoint
ALTER TABLE "fee_rate" DROP CONSTRAINT "fee_rate_market_valid";--> statement-breakpoint
ALTER TABLE "instrument" DROP CONSTRAINT "instrument_market_valid";--> statement-breakpoint
ALTER TABLE "fee_rate" ADD CONSTRAINT "fee_rate_market_valid" CHECK ("fee_rate"."market" in ('tse', 'ifb', 'ime', 'irenex', 'crypto'));--> statement-breakpoint
ALTER TABLE "instrument" ADD CONSTRAINT "instrument_market_valid" CHECK ("instrument"."market" in ('tse', 'ifb', 'ime', 'irenex', 'crypto'));
