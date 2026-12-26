CREATE TABLE support_watch (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id text NOT NULL,
 member_id text NOT NULL REFERENCES member(id) ON DELETE CASCADE,
 ins_code text NOT NULL REFERENCES instrument(ins_code), rule jsonb NOT NULL,
 start date NOT NULL, latest jsonb, issue text, checked_at timestamptz
);
--> statement-breakpoint
CREATE UNIQUE INDEX support_watch_owner_symbol ON support_watch(member_id,ins_code);
--> statement-breakpoint
CREATE TABLE support_event (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), watch_id uuid NOT NULL REFERENCES support_watch(id) ON DELETE CASCADE,
 day date NOT NULL, message text NOT NULL, due timestamptz DEFAULT now(), attempts integer NOT NULL DEFAULT 0, sent timestamptz
);
--> statement-breakpoint
CREATE UNIQUE INDEX support_event_once ON support_event(watch_id,day);
--> statement-breakpoint
CREATE INDEX support_event_due ON support_event(due);
