import { and, eq, inArray, isNotNull, lt, lte, ne, notExists, or, sql } from "drizzle-orm";
import { branchAction, channelCitation, channelItem as item } from "@/db/schema";
import type { Db } from "@/db/types";
import { fileStorage } from "@/lib/storage";

const day = 86_400_000;
export const retentionDays = { image: 10, audio: 5, video: 2, document: 20, text: 60, summary: 120 };

export async function expireChannelContent(db: Db, now = new Date(), remove = (key: string) => fileStorage().remove(key)) {
  const cutoff = (days: number) => new Date(now.getTime() - days * day);
  // Keep the row for deduplication and scorecards. Citations and branch actions protect evidence.
  const unreferenced = and(
    notExists(db.select({ id: channelCitation.itemId }).from(channelCitation).where(eq(channelCitation.itemId, item.id))),
    notExists(db.select({ id: branchAction.id }).from(branchAction).where(eq(branchAction.channelItemId, item.id))),
  );
  await db.update(item).set({ rawText: "" }).where(and(
    lt(item.createdAt, cutoff(retentionDays.text)), ne(item.rawText, ""), unreferenced,
  ));
  await db.update(item).set({ summary: "" }).where(and(
    lt(item.createdAt, cutoff(retentionDays.summary)), ne(item.summary, ""), unreferenced,
    or(inArray(item.kind, ["news", "noise", "analysis"]), ne(item.outcomeStatus, "open")),
  ));

  const minMediaDays = Math.min(retentionDays.image, retentionDays.audio, retentionDays.video, retentionDays.document);
  const age = sql<number>`case split_part(lower(${item.mediaType}), '/', 1)
    when 'image' then ${retentionDays.image}::int when 'audio' then ${retentionDays.audio}::int
    when 'video' then ${retentionDays.video}::int else ${retentionDays.document}::int end`;
  const files = await db
    .select({ id: item.id, org: item.organizationId, key: item.mediaFileKey })
    .from(item)
    .where(
      and(
        isNotNull(item.mediaFileKey),
        lte(item.createdAt, cutoff(minMediaDays)),
        sql`${item.createdAt} + (${age}) * interval '1 day' <= ${now.toISOString()}::timestamptz`,
      ),
    )
    .limit(500);
  const failures: unknown[] = [];
  for (const { id, org, key } of files) {
    if (!key?.startsWith(org + "/")) continue;
    try {
      // Channel uploads have unique object keys. Never delete an object still shared by another post.
      const [shared] = await db.select({ id: item.id }).from(item)
        .where(and(eq(item.mediaFileKey, key), ne(item.id, id))).limit(1);
      if (!shared) await remove(key);
      await db.update(item).set({ mediaFileKey: null }).where(and(eq(item.id, id), eq(item.mediaFileKey, key)));
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length) throw new AggregateError(failures, "Channel file cleanup failed");
}
