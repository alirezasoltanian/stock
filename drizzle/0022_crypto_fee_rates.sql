-- Default spot trading fee for Iranian rial crypto markets (Nobitex base tier: 0.25% each side, no sales tax).
INSERT INTO "fee_rate" ("market", "kind", "side", "component", "rate", "cap_rial", "effective_from", "note") VALUES
('crypto', 'crypto', 'buy', 'total', 0.0025, NULL, '2020-01-01', 'Default Iranian rial crypto exchange spot fee (Nobitex base taker tier)'),
('crypto', 'crypto', 'sell', 'total', 0.0025, NULL, '2020-01-01', 'Default Iranian rial crypto exchange spot fee (Nobitex base taker tier)')
ON CONFLICT DO NOTHING;
