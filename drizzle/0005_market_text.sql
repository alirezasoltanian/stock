ALTER TABLE "fee_rate" ALTER COLUMN "market" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "instrument" ALTER COLUMN "market" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "fee_rate" ADD CONSTRAINT "fee_rate_market_valid" CHECK ("fee_rate"."market" in ('tse', 'ifb', 'ime'));--> statement-breakpoint
ALTER TABLE "instrument" ADD CONSTRAINT "instrument_market_valid" CHECK ("instrument"."market" in ('tse', 'ifb', 'ime'));--> statement-breakpoint
DROP TYPE "public"."market";--> statement-breakpoint
-- Gold and commodity ETFs trade on the commodity exchange (IME) at 0.12% each side.
INSERT INTO "fee_rate" ("market", "kind", "side", "component", "rate", "cap_rial", "effective_from", "note") VALUES
('ime', 'etf_commodity', 'buy', 'total', 0.0012, NULL, '2025-11-07', 'Commodity/gold ETF on IME; rate from broker sources, start date unverified'),
('ime', 'etf_commodity', 'sell', 'total', 0.0012, NULL, '2025-11-07', 'Commodity/gold ETF on IME; rate from broker sources, start date unverified');
