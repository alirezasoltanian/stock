"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CopyIcon, KeyRoundIcon, UnlinkIcon } from "lucide-react";
import { toast } from "@/components/ui/toast";

import { generateBaleLinkCodeAction, unlinkBaleAction } from "@/app/(app)/assistant/actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export function BaleLinkCard({
  linked,
}: {
  linked: { baleUserId: string; baleUsername: string | null } | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [code, setCode] = useState<string | null>(null);

  const issueCode = () =>
    startTransition(async () => {
      const result = await generateBaleLinkCodeAction();
      if (!result.ok) return void toast.error(result.error);
      setCode(result.code);
      toast.success("کد اتصال یک‌بارمصرف ساخته شد (۱۰ دقیقه اعتبار).");
    });

  const unlink = () =>
    startTransition(async () => {
      const result = await unlinkBaleAction();
      if (!result.ok) return void toast.error(result.error);
      setCode(null);
      toast.success("اتصال حساب بله قطع شد.");
      router.refresh();
    });

  const copyCommand = async () => {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(`/start ${code}`);
      toast.success("دستور اتصال کپی شد.");
    } catch {
      toast.error("کپی انجام نشد.");
    }
  };

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm">
          <Badge variant={linked ? "secondary" : "outline"}>{linked ? "متصل" : "متصل نیست"}</Badge>
          {linked && (
            <span className="text-muted-foreground" dir="ltr">
              {linked.baleUsername ? `@${linked.baleUsername}` : `#${linked.baleUserId}`}
            </span>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" disabled={pending} onClick={issueCode}>
            <KeyRoundIcon /> {linked ? "ساخت کد اتصال جدید" : "ساخت کد اتصال یک‌بارمصرف"}
          </Button>
          {linked && (
            <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={unlink}>
              <UnlinkIcon /> قطع اتصال
            </Button>
          )}
        </div>
      </div>

      {code && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/40 p-3 text-sm">
          <div>
            <p className="text-xs text-muted-foreground">این دستور را تا ۱۰ دقیقهٔ آینده در بله به بات بفرستید:</p>
            <code className="font-mono text-base font-semibold" dir="ltr">
              /start {code}
            </code>
          </div>
          <Button type="button" size="sm" variant="outline" onClick={() => void copyCommand()}>
            <CopyIcon /> کپی دستور
          </Button>
        </div>
      )}
    </div>
  );
}
