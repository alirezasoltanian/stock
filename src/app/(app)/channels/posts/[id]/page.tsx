import { and, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { z } from "zod";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { channelItem, signalSource } from "@/db/schema";
import { workspaceCtx } from "@/lib/auth/workspace-ctx";
import { ITEM_KIND_LABELS } from "@/lib/channels/engine";
import { telegramPostLink } from "@/lib/channels/post-links";
import { formatRial } from "@/lib/format";

export default async function ChannelPostPage({ params }: { params: Promise<{ id: string }> }) {
  const { ctx } = await workspaceCtx({ portfolio: ["read"] });
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const [record] = await ctx.db.select({ item: channelItem, source: signalSource }).from(channelItem)
    .leftJoin(signalSource, and(eq(signalSource.id, channelItem.sourceId), eq(signalSource.organizationId, ctx.organizationId)))
    .where(and(eq(channelItem.id, id), eq(channelItem.organizationId, ctx.organizationId)));
  if (!record) notFound();
  const { item, source } = record;
  const original = item.postUrl ?? (source && telegramPostLink(item.dedupeKey, source));
  const prices = [["ورود", item.entryPriceRial], ["هدف", item.targetPriceRial], ["حد ضرر", item.stopLossRial]] as const;
  return (
    <Card className="mx-auto max-w-2xl" dir="rtl">
      <CardHeader>
        <CardTitle>{source?.name ?? "پست کانال"} · {ITEM_KIND_LABELS[item.kind]}</CardTitle>
        <CardDescription>دریافت در {item.createdAt.toLocaleString("fa-IR", { timeZone: "Asia/Tehran" })} · {item.symbols.join("، ")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5 leading-8 wrap-anywhere">
        <div className="flex flex-wrap gap-4 text-sm text-primary underline underline-offset-4">
          {original && <a href={original} target="_blank" rel="noreferrer">پست اصلی ↗</a>}
          {item.inboxUrl && <a href={item.inboxUrl} target="_blank" rel="noreferrer">پیام ورودی در بله ↗</a>}
          {item.mediaFileKey && <a href={`/api/files/${item.mediaFileKey.split("/").map(encodeURIComponent).join("/")}?download=1`}>دریافت پیوست</a>}
        </div>
        {item.mediaType && !item.mediaFileKey && <p className="text-sm text-muted-foreground">مهلت نگهداری پیوست تمام شده است.</p>}
        <section><h2 className="font-semibold">خلاصهٔ استخراج‌شده</h2><p>{item.summary || "خلاصه منقضی شده است."}</p></section>
        <div className="flex flex-wrap gap-4">{prices.map(([label, price]) => price !== null && <span key={label}>{label} {formatRial(price)}</span>)}</div>
        {item.rawText && <section><h2 className="font-semibold">متن اصلی پست</h2><p dir="auto" className="whitespace-pre-wrap">{item.rawText}</p></section>}
      </CardContent>
    </Card>
  );
}
