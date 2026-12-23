ALTER TABLE "bale_inbox_channel" DROP CONSTRAINT "bale_inbox_channel_bale_chat_id_unique";--> statement-breakpoint
ALTER TABLE "bale_inbox_channel" ADD COLUMN "platform" text DEFAULT 'bale' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "bale_inbox_channel_platform_chat_uidx" ON "bale_inbox_channel" USING btree ("platform","bale_chat_id");