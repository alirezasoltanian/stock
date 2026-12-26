CREATE TABLE market_bar (
 ins_code text NOT NULL REFERENCES instrument(ins_code), timeframe text NOT NULL DEFAULT '1D',
 day date NOT NULL, revision integer NOT NULL, fetched_at timestamptz NOT NULL,
 source text NOT NULL DEFAULT 'TSETMC', data jsonb NOT NULL,
 PRIMARY KEY (ins_code,timeframe,day,revision)
);
--> statement-breakpoint
CREATE TABLE market_bar_sync (
 ins_code text PRIMARY KEY REFERENCES instrument(ins_code), checked_at timestamptz NOT NULL,
 issue text, last_day date, complete boolean NOT NULL DEFAULT false
);
