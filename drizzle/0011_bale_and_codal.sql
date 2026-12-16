CREATE TABLE "bale_link" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"user_id" text NOT NULL,
	"bale_user_id" text NOT NULL,
	"bale_chat_id" text NOT NULL,
	"bale_username" text,
	"active_conversation_id" uuid,
	"linked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bale_link_bale_user_id_unique" UNIQUE("bale_user_id")
);
--> statement-breakpoint
CREATE TABLE "bale_link_code" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"user_id" text NOT NULL,
	"code" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bale_link_code_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "bale_reminder_sent" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"decision_id" uuid NOT NULL,
	"reminded_on" date NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "codal_alert" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" text NOT NULL,
	"symbol" text NOT NULL,
	"tracing_no" text NOT NULL,
	"title" text NOT NULL,
	"publish_date_time" text NOT NULL,
	"url" text NOT NULL,
	"notified_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bale_link" ADD CONSTRAINT "bale_link_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bale_link" ADD CONSTRAINT "bale_link_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bale_link" ADD CONSTRAINT "bale_link_active_conversation_id_conversation_id_fk" FOREIGN KEY ("active_conversation_id") REFERENCES "public"."conversation"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bale_link_code" ADD CONSTRAINT "bale_link_code_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bale_link_code" ADD CONSTRAINT "bale_link_code_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bale_reminder_sent" ADD CONSTRAINT "bale_reminder_sent_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bale_reminder_sent" ADD CONSTRAINT "bale_reminder_sent_decision_id_decision_journal_id_fk" FOREIGN KEY ("decision_id") REFERENCES "public"."decision_journal"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "codal_alert" ADD CONSTRAINT "codal_alert_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bale_link_org_user_uidx" ON "bale_link" USING btree ("organization_id","user_id");--> statement-breakpoint
CREATE INDEX "bale_link_org_idx" ON "bale_link" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "bale_link_code_user_idx" ON "bale_link_code" USING btree ("organization_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bale_reminder_decision_date_uidx" ON "bale_reminder_sent" USING btree ("decision_id","reminded_on");--> statement-breakpoint
CREATE UNIQUE INDEX "codal_alert_org_tracing_uidx" ON "codal_alert" USING btree ("organization_id","tracing_no");