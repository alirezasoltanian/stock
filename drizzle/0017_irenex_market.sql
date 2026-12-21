ALTER TABLE "fee_rate" DROP CONSTRAINT "fee_rate_market_valid";--> statement-breakpoint
ALTER TABLE "instrument" DROP CONSTRAINT "instrument_market_valid";--> statement-breakpoint
ALTER TABLE "fee_rate" ADD CONSTRAINT "fee_rate_market_valid" CHECK ("fee_rate"."market" in ('tse', 'ifb', 'ime', 'irenex'));--> statement-breakpoint
ALTER TABLE "instrument" ADD CONSTRAINT "instrument_market_valid" CHECK ("instrument"."market" in ('tse', 'ifb', 'ime', 'irenex'));--> statement-breakpoint
-- Energy commodity ETFs (e.g. سینرژی) trade on the Iran Energy Exchange (IRENEX) at 0.12% each side.
INSERT INTO "fee_rate" ("market", "kind", "side", "component", "rate", "cap_rial", "effective_from", "note") VALUES
('irenex', 'etf_commodity', 'buy', 'total', 0.0012, NULL, '2020-04-08', 'Commodity/energy ETF on IRENEX; rate from broker sources, start date unverified'),
('irenex', 'etf_commodity', 'sell', 'total', 0.0012, NULL, '2020-04-08', 'Commodity/energy ETF on IRENEX; rate from broker sources, start date unverified')
ON CONFLICT DO NOTHING;