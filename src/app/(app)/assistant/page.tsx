import type { Metadata } from "next";
import Link from "next/link";
import { MessageSquarePlusIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { workspaceCtx } from "@/lib/auth/workspace-ctx";
import { listConversations } from "@/lib/chat/conversations";
import { tehranDate } from "@/lib/dates";
import { formatJalali } from "@/lib/format";

import { newConversationAction } from "./actions";

export const metadata: Metadata = { title: "دستیار" };

export default async function AssistantPage() {
  const { ctx, user } = await workspaceCtx({ portfolio: ["read"] });
  const conversations = await listConversations({ ...ctx, userId: user.id });

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">دستیار</h1>
          <p className="text-sm text-muted-foreground">هر گفتگو کانتکست خودش را دارد؛ برای موضوع تازه، گفتگوی تازه بسازید.</p>
        </div>
        <form action={newConversationAction}>
          <Button type="submit">
            <MessageSquarePlusIcon /> گفتگوی تازه
          </Button>
        </form>
      </div>
      {conversations.length > 0 && (
        <Card>
          <CardContent className="grid divide-y">
            {conversations.map((item) => (
              <Link key={item.id} href={`/assistant/${item.id}`} className="flex items-center justify-between gap-3 py-3 hover:text-foreground">
                <span className="truncate">{item.title ?? "گفتگوی بی‌نام"}</span>
                <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
                  {item.originChannel === "bale" && <Badge variant="outline">بله</Badge>}
                  {formatJalali(tehranDate(item.updatedAt))}
                </span>
              </Link>
            ))}
          </CardContent>
        </Card>
      )}
    </>
  );
}
