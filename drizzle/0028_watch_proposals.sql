ALTER TABLE support_watch ADD COLUMN control_version integer NOT NULL DEFAULT 1;
--> statement-breakpoint
CREATE TABLE watch_proposal (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id text NOT NULL,
 member_id text NOT NULL REFERENCES member(id) ON DELETE CASCADE,
 payload jsonb NOT NULL, summary text NOT NULL, status text NOT NULL DEFAULT 'pending',
 created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL,
 decided_at timestamptz, applied_watch uuid REFERENCES support_watch(id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX watch_pending ON watch_proposal(member_id,status,expires_at);
--> statement-breakpoint
CREATE TABLE watch_journal (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), watch_id uuid NOT NULL REFERENCES support_watch(id) ON DELETE CASCADE,
 revision integer NOT NULL, author text NOT NULL, body text NOT NULL, evidence text NOT NULL,
 event_id uuid REFERENCES support_event(id) ON DELETE CASCADE, created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(watch_id,revision), UNIQUE(event_id)
);
--> statement-breakpoint
INSERT INTO watch_journal(watch_id,revision,author,body,evidence,created_at)
 SELECT id,1,'member',rule->>'thesis',change_note,created_at FROM support_watch;
--> statement-breakpoint
ALTER TABLE support_event ADD COLUMN analysis_due timestamptz, ADD COLUMN analysis_attempts integer NOT NULL DEFAULT 0, ADD COLUMN analysis_token uuid;
--> statement-breakpoint
CREATE INDEX watch_analysis_due ON support_event(analysis_due);
--> statement-breakpoint
ALTER TABLE market_bar_sync ADD COLUMN evaluation_pending boolean NOT NULL DEFAULT false;
