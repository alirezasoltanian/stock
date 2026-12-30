DROP INDEX support_watch_owner_symbol;
--> statement-breakpoint
ALTER TABLE support_watch ADD COLUMN lifecycle text NOT NULL DEFAULT 'active' CHECK (lifecycle IN ('active','paused','archived','expired')),
 ADD COLUMN family uuid NOT NULL DEFAULT gen_random_uuid(),
 ADD COLUMN revision integer NOT NULL DEFAULT 1,
 ADD COLUMN change_note text NOT NULL DEFAULT 'ثبت اولیه',
 ADD COLUMN valid_until date,
 ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();
--> statement-breakpoint
CREATE UNIQUE INDEX scenario_revision ON support_watch(member_id,family,revision);
--> statement-breakpoint
CREATE INDEX scenario_scan ON support_watch(lifecycle,ins_code);
