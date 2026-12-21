CREATE TABLE "channel_citation" (
	"message_id" text NOT NULL,
	"item_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "channel_item" ADD COLUMN "post_url" text;--> statement-breakpoint
ALTER TABLE "channel_item" ADD COLUMN "inbox_url" text;--> statement-breakpoint
ALTER TABLE "channel_citation" ADD CONSTRAINT "channel_citation_message_id_chat_message_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."chat_message"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_citation" ADD CONSTRAINT "channel_citation_item_id_channel_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."channel_item"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "channel_citation_message_item" ON "channel_citation" USING btree ("message_id","item_id");--> statement-breakpoint
CREATE INDEX "channel_citation_item" ON "channel_citation" USING btree ("item_id");