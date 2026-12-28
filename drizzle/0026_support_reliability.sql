ALTER TABLE support_watch ADD COLUMN succeeded_at timestamptz, ADD COLUMN suspended boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE support_event ADD COLUMN revision integer NOT NULL DEFAULT 1,
 ADD COLUMN replaces uuid, ADD COLUMN payload text, ADD COLUMN status text NOT NULL DEFAULT 'queued',
 ADD COLUMN attempt_id uuid, ADD COLUMN receipt text;
--> statement-breakpoint
UPDATE support_event SET payload=message, status=CASE WHEN sent IS NOT NULL THEN 'sent'
 WHEN attempts >= 5 THEN 'failed' WHEN due IS NULL THEN 'web' ELSE 'queued' END;
--> statement-breakpoint
DROP INDEX support_event_once;
--> statement-breakpoint
CREATE UNIQUE INDEX support_event_once ON support_event(watch_id,day,revision);
--> statement-breakpoint
CREATE TABLE support_run (
 code text PRIMARY KEY, slot timestamptz NOT NULL, attempts integer NOT NULL DEFAULT 0,
 retry_at timestamptz, completed timestamptz
);
