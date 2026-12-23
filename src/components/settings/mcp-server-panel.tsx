"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckIcon, CopyIcon, KeyRoundIcon, PlusIcon, ShieldAlertIcon, Trash2Icon } from "lucide-react";

import {
  createMcpTokenAction,
  deleteMcpTokenAction,
  updateMcpTokenAction,
} from "@/app/(app)/settings-actions";
import { OptionSelect } from "@/components/option-select";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import type { McpAccessScope, McpAccessTokenView } from "@/lib/mcp-server/tokens";

const scopeOptions = [
  { value: "propose", label: "خواندن کامل + ساخت پیشنهاد/ژورنال/حافظه" },
  { value: "read", label: "فقط‌خواندنی (پرتفوی، دفتر کل، کدال، کانال‌ها)" },
];

async function copyText(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`${label} کپی شد.`);
  } catch {
    toast.error("کپی انجام نشد.");
  }
}

export function McpServerPanel({
  endpointUrl,
  tokens,
  editable,
}: {
  endpointUrl: string;
  tokens: McpAccessTokenView[];
  editable: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);

  const [name, setName] = useState("ChatGPT Desktop");
  const [scope, setScope] = useState<McpAccessScope>("propose");
  const [includeConnectors, setIncludeConnectors] = useState(true);
  const [revealedToken, setRevealedToken] = useState<{ name: string; token: string } | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const copyEndpoint = async () => {
    await copyText(endpointUrl, "آدرس سرور MCP");
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 1800);
  };

  const createToken = () =>
    startTransition(async () => {
      const res = await createMcpTokenAction({ name, scope, includeConnectors });
      if (!res.ok) return void toast.error(res.error);
      setRevealedToken({ name: res.record.name, token: res.token });
      setOpen(false);
      toast.success("توکن MCP ساخته شد. همین الان کپی و ذخیره کنید.");
      router.refresh();
    });

  return (
    <div className="grid gap-4">
      <div className="grid gap-3 rounded-lg border bg-muted/30 p-3 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="grid gap-1">
            <span className="text-xs font-medium text-muted-foreground">آدرس Endpoint (Streamable HTTP)</span>
            <code className="text-xs font-mono" dir="ltr">
              {endpointUrl}
            </code>
          </div>
          <Button type="button" size="sm" variant="outline" onClick={copyEndpoint}>
            {copiedUrl ? <CheckIcon /> : <CopyIcon />} کپی آدرس
          </Button>
        </div>

        <div className="grid gap-1 border-t pt-2 text-xs text-muted-foreground">
          <p className="font-medium text-foreground">راهنمای اتصال در ChatGPT Desktop (بخش Plugins ← Add MCP server):</p>
          <p>
            ۱. گزینهٔ <strong className="text-foreground" dir="ltr">Type: Streamable HTTP</strong> را انتخاب و آدرس بالا را در فیلد{" "}
            <strong className="text-foreground" dir="ltr">URL</strong> بگذارید.
          </p>
          <p>
            ۲. در بخش <strong className="text-foreground" dir="ltr">Headers</strong> کلید{" "}
            <code className="rounded bg-muted px-1" dir="ltr">Authorization</code> و مقدار{" "}
            <code className="rounded bg-muted px-1" dir="ltr">Bearer stk_mcp_...</code> را وارد کنید (یا توکن را در متغیر محیطی{" "}
            <code className="rounded bg-muted px-1" dir="ltr">MCP_BEARER_TOKEN</code> بگذارید).
          </p>
          <p>
            ۳. هیچ نوشتن مستقیمی در دفتر کل انجام نمی‌شود؛ حتی با دسترسی «ساخت پیشنهاد»، معاملات فقط به‌صورت پیشنهاد برای تأیید شما در سایت ثبت می‌شوند.
          </p>
        </div>
      </div>

      {revealedToken && (
        <Alert>
          <ShieldAlertIcon className="size-4" />
          <AlertTitle>توکن جدید «{revealedToken.name}» — فقط همین یک‌بار نمایش داده می‌شود</AlertTitle>
          <AlertDescription className="grid gap-2 pt-1">
            <p className="text-xs">
              این توکن به‌صورت هش‌شده ذخیره شده است و پس از بستن این پیام دیگر قابل مشاهده نیست.
            </p>
            <div className="flex flex-wrap items-center gap-2 rounded-md border bg-background p-2">
              <code className="flex-1 break-all font-mono text-xs" dir="ltr">
                {revealedToken.token}
              </code>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => copyText(revealedToken.token, "توکن خام")}
              >
                <CopyIcon /> کپی توکن
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => copyText(`Bearer ${revealedToken.token}`, "مقدار هدر Authorization")}
              >
                <CopyIcon /> کپی با Bearer
              </Button>
            </div>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="justify-self-start"
              onClick={() => setRevealedToken(null)}
            >
              ذخیره کردم، ببند
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {editable && (
        <div className="flex flex-wrap items-center gap-2">
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger
              render={
                <Button
                  size="sm"
                  onClick={() => {
                    setName("ChatGPT Desktop");
                    setScope("propose");
                    setIncludeConnectors(true);
                  }}
                />
              }
            >
              <PlusIcon /> ساخت توکن دسترسی MCP
            </DialogTrigger>
            <DialogContent className="sm:max-w-lg">
              <DialogHeader>
                <DialogTitle>ساخت توکن دسترسی برای کلاینت MCP</DialogTitle>
                <DialogDescription>
                  با این توکن، ChatGPT Desktop، Codex یا Cursor می‌توانند به ابزارهای این فضای کاری دسترسی داشته باشند.
                </DialogDescription>
              </DialogHeader>
              <FieldGroup className="grid gap-4">
                <Field>
                  <FieldLabel htmlFor="mcp-token-name">نام دستگاه یا کلاینت</FieldLabel>
                  <Input
                    id="mcp-token-name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="مثلاً ChatGPT Desktop"
                  />
                </Field>
                <Field>
                  <FieldLabel>سطح دسترسی ابزارها</FieldLabel>
                  <OptionSelect
                    aria-label="سطح دسترسی توکن MCP"
                    value={scope}
                    onValueChange={(v) => setScope(v as McpAccessScope)}
                    options={scopeOptions}
                  />
                  <FieldDescription>
                    در حالت «ساخت پیشنهاد»، دستیار علاوه بر تحلیل و خواندن داده‌ها می‌تواند پیشنهاد معامله/نقد/انتقال و یادداشت ژورنال بسازد.
                  </FieldDescription>
                </Field>
                <label htmlFor="mcp-include-connectors" className="flex items-start gap-2 rounded-md border p-3 text-sm">
                  <Checkbox
                    id="mcp-include-connectors"
                    aria-label="ارائه ابزارهای کانکتورهای MCP بیرونی"
                    checked={includeConnectors}
                    onCheckedChange={(checked) => setIncludeConnectors(checked === true)}
                  />
                  <div className="grid gap-0.5">
                    <span className="font-medium">شامل ابزارهای کانکتورهای MCP بیرونی (کدال / بورس ایران)</span>
                    <span className="text-xs text-muted-foreground">
                      ابزارهای کانکتورهای فعالی که در پایین ثبت کرده‌اید هم از همین آدرس در اختیار ChatGPT قرار می‌گیرند.
                    </span>
                  </div>
                </label>
              </FieldGroup>
              <DialogFooter>
                <Button disabled={pending || name.trim().length < 2} onClick={createToken}>
                  تولید توکن
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      )}

      {tokens.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          هنوز توکنی برای اتصال ChatGPT یا سایر کلاینت‌های MCP ساخته نشده است.
        </p>
      ) : (
        <div className="grid gap-2">
          {tokens.map((tok) => (
            <div
              key={tok.id}
              className={`flex flex-wrap items-start justify-between gap-3 rounded-lg border p-3 ${tok.enabled ? "" : "opacity-60"}`}
            >
              <div className="flex items-start gap-3">
                <Checkbox
                  aria-label={`فعال بودن توکن ${tok.name}`}
                  checked={tok.enabled}
                  disabled={!editable || pending}
                  onCheckedChange={(checked) =>
                    startTransition(async () => {
                      const res = await updateMcpTokenAction({ id: tok.id, enabled: checked === true });
                      if (!res.ok) toast.error(res.error);
                      router.refresh();
                    })
                  }
                />
                <div className="grid gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <KeyRoundIcon className="size-3.5 text-muted-foreground" />
                    <span className="font-medium">{tok.name}</span>
                    <Badge variant="outline" dir="ltr" className="font-mono text-xs">
                      {tok.tokenPrefix}…
                    </Badge>
                    <Badge variant={tok.scope === "propose" ? "secondary" : "outline"}>
                      {tok.scope === "propose" ? "خواندن + پیشنهاد" : "فقط‌خواندنی"}
                    </Badge>
                    {tok.includeConnectors && <Badge variant="outline">+ کانکتورها</Badge>}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    ساخته‌شده: {new Date(tok.createdAt).toLocaleDateString("fa-IR")}
                    {tok.lastUsedAt
                      ? ` • آخرین استفاده: ${new Date(tok.lastUsedAt).toLocaleString("fa-IR")}`
                      : " • هنوز استفاده نشده"}
                  </p>
                </div>
              </div>

              {editable && (
                <div className="flex flex-wrap items-center gap-2">
                  <OptionSelect
                    aria-label={`تغییر سطح دسترسی ${tok.name}`}
                    value={tok.scope}
                    onValueChange={(next) =>
                      startTransition(async () => {
                        const res = await updateMcpTokenAction({ id: tok.id, scope: next as McpAccessScope });
                        if (!res.ok) toast.error(res.error);
                        router.refresh();
                      })
                    }
                    options={[
                      { value: "propose", label: "خواندن + پیشنهاد" },
                      { value: "read", label: "فقط‌خواندنی" },
                    ]}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={pending}
                    onClick={() =>
                      startTransition(async () => {
                        const res = await updateMcpTokenAction({
                          id: tok.id,
                          includeConnectors: !tok.includeConnectors,
                        });
                        if (!res.ok) toast.error(res.error);
                        router.refresh();
                      })
                    }
                  >
                    {tok.includeConnectors ? "حذف کانکتورها" : "افزودن کانکتورها"}
                  </Button>
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`لغو و حذف توکن ${tok.name}`}
                    disabled={pending}
                    onClick={() =>
                      startTransition(async () => {
                        const res = await deleteMcpTokenAction({ id: tok.id });
                        if (!res.ok) toast.error(res.error);
                        else toast.success("توکن لغو و حذف شد.");
                        router.refresh();
                      })
                    }
                  >
                    <Trash2Icon />
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
