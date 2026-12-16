"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { LockIcon, PlugIcon, PlusIcon, RefreshCwIcon, Trash2Icon } from "lucide-react";
import { toast } from "@/components/ui/toast";

import {
  createConnectorAction,
  deleteConnectorAction,
  testConnectorAction,
  toggleConnectorAction,
  updateConnectorPolicyAction,
} from "@/app/(app)/settings-actions";
import { OptionSelect } from "@/components/option-select";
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
import { Textarea } from "@/components/ui/textarea";
import {
  MCP_CONNECTOR_PRESETS,
  type ConnectorPreset,
  type ConnectorView,
  type McpToolPolicyKind,
  type McpTransportKind,
} from "@/lib/connectors/service";

const transportOptions = [
  { value: "http", label: "Streamable HTTP (پیشنهادی)" },
  { value: "sse", label: "SSE (Server-Sent Events)" },
];

const policyOptions = [
  { value: "allow", label: "همهٔ ابزارها مجاز (قابل محدود کردن تک‌تک)" },
  { value: "disabled", label: "پیش‌فرض غیرفعال (تأیید تک‌تک ابزارها)" },
];

export function ConnectorsPanel({ connectors, editable }: { connectors: ConnectorView[]; editable: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);

  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [transport, setTransport] = useState<McpTransportKind>("http");
  const [url, setUrl] = useState("");
  const [headersText, setHeadersText] = useState("");
  const [defaultPolicy, setDefaultPolicy] = useState<McpToolPolicyKind>("allow");

  const openPreset = (preset: ConnectorPreset) => {
    setName(preset.name);
    setSlug(preset.slug);
    setTransport(preset.transport);
    setUrl(preset.url);
    setHeadersText("");
    setDefaultPolicy("allow");
    setOpen(true);
  };

  const create = () =>
    startTransition(async () => {
      const res = await createConnectorAction({ name, slug, transport, url, headersText, defaultPolicy });
      if (!res.ok) return void toast.error(res.error);
      toast.success("کانکتور MCP ثبت شد. روی «تست اتصال و کشف ابزارها» بزنید.");
      setOpen(false);
      router.refresh();
    });

  return (
    <div className="grid gap-4">
      {editable && (
        <div className="grid gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Dialog open={open} onOpenChange={setOpen}>
              <DialogTrigger
                render={
                  <Button
                    size="sm"
                    onClick={() => {
                      setName("");
                      setSlug("");
                      setTransport("http");
                      setUrl("");
                      setHeadersText("");
                      setDefaultPolicy("allow");
                    }}
                  />
                }
              >
                <PlusIcon /> کانکتور MCP جدید
              </DialogTrigger>
              <DialogContent className="sm:max-w-lg">
                <DialogHeader>
                  <DialogTitle>اتصال سرور MCP بیرونی</DialogTitle>
                  <DialogDescription>
                    کلیدها و هدرهای احراز هویت با AES-256-GCM در دیتابیس رمزنگاری می‌شوند و هرگز به مرورگر فرستاده نمی‌شوند.
                  </DialogDescription>
                </DialogHeader>
                <FieldGroup className="grid gap-4">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field>
                      <FieldLabel htmlFor="conn-name">نام نمایشی</FieldLabel>
                      <Input id="conn-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="بورس ایران" />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="conn-slug">شناسه (انگلیسی)</FieldLabel>
                      <Input id="conn-slug" dir="ltr" className="text-left" value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="iran_bourse" />
                    </Field>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field>
                      <FieldLabel>پروتکل</FieldLabel>
                      <OptionSelect aria-label="پروتکل MCP" value={transport} onValueChange={(v) => setTransport(v as McpTransportKind)} options={transportOptions} />
                    </Field>
                    <Field>
                      <FieldLabel>سیاست پیش‌فرض ابزارها</FieldLabel>
                      <OptionSelect aria-label="سیاست پیش‌فرض" value={defaultPolicy} onValueChange={(v) => setDefaultPolicy(v as McpToolPolicyKind)} options={policyOptions} />
                    </Field>
                  </div>
                  <Field>
                    <FieldLabel htmlFor="conn-url">آدرس Endpoint سرور MCP</FieldLabel>
                    <Input id="conn-url" dir="ltr" className="text-left" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="http://iran-bourse-mcp:8000/mcp" />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="conn-headers">هدرهای احراز هویت (اختیاری — هر خط Key: Value)</FieldLabel>
                    <Textarea
                      id="conn-headers"
                      rows={3}
                      dir="ltr"
                      className="font-mono text-left text-xs"
                      value={headersText}
                      onChange={(e) => setHeadersText(e.target.value)}
                      placeholder="Authorization: Bearer your-token"
                    />
                    <FieldDescription>با کلید `ENCRYPTION_KEY` رمزنگاری و ذخیره می‌شود.</FieldDescription>
                  </Field>
                </FieldGroup>
                <DialogFooter>
                  <Button disabled={pending || !name || !slug || !url} onClick={create}>
                    ثبت کانکتور
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </div>

          <div className="grid gap-2 sm:grid-cols-3">
            {MCP_CONNECTOR_PRESETS.map((preset) => (
              <div key={preset.slug} className="grid gap-2 rounded-lg border p-3 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">{preset.name}</span>
                  <PlugIcon className="size-4 text-muted-foreground" />
                </div>
                <p className="text-xs text-muted-foreground">{preset.description}</p>
                <Button type="button" size="sm" variant="outline" className="justify-self-start" onClick={() => openPreset(preset)}>
                  افزودن از الگو
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}

      {connectors.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          هنوز سرور MCP بیرونی ثبت نشده است. ابزار داخلی `codal_search` بدون نیاز به سرور بیرونی فعال است و برای ابزارهای پیشرفته‌تر می‌توانید یکی از الگوهای بالا را وصل کنید.
        </p>
      ) : (
        <div className="grid gap-3">
          {connectors.map((connector) => (
            <div key={connector.id} className={`grid gap-3 rounded-lg border p-3 ${connector.enabled ? "" : "opacity-60"}`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <Checkbox
                    aria-label={`فعال بودن کانکتور ${connector.name}`}
                    checked={connector.enabled}
                    disabled={!editable || pending}
                    onCheckedChange={(checked) =>
                      startTransition(async () => {
                        const res = await toggleConnectorAction({ id: connector.id, enabled: checked === true });
                        if (!res.ok) toast.error(res.error);
                        router.refresh();
                      })
                    }
                  />
                  <div className="grid gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{connector.name}</span>
                      <Badge variant="outline" dir="ltr">
                        {connector.transport}
                      </Badge>
                      {connector.hasHeaders && (
                        <Badge variant="secondary" className="gap-1">
                          <LockIcon className="size-3" /> رمزنگاری‌شده
                        </Badge>
                      )}
                    </div>
                    <code className="text-xs text-muted-foreground" dir="ltr">
                      {connector.url}
                    </code>
                    {connector.lastError && <p className="text-xs text-destructive">آخرین خطا: {connector.lastError}</p>}
                  </div>
                </div>

                {editable && (
                  <div className="flex flex-wrap gap-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={pending}
                      onClick={() =>
                        startTransition(async () => {
                          const res = await testConnectorAction({ id: connector.id });
                          if (!res.ok) return void toast.error(res.error);
                          toast.success(`${(res.count ?? 0).toLocaleString("fa-IR")} ابزار کشف شد.`);
                          router.refresh();
                        })
                      }
                    >
                      <RefreshCwIcon /> تست اتصال و کشف ابزارها
                    </Button>
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label={`حذف کانکتور ${connector.name}`}
                      disabled={pending}
                      onClick={() =>
                        startTransition(async () => {
                          const res = await deleteConnectorAction({ id: connector.id });
                          if (!res.ok) toast.error(res.error);
                          router.refresh();
                        })
                      }
                    >
                      <Trash2Icon />
                    </Button>
                  </div>
                )}
              </div>

              {connector.discoveredTools.length > 0 && (
                <div className="grid gap-1.5 border-t pt-2">
                  <p className="text-xs font-medium text-muted-foreground">
                    سیاست ابزارهای کشف‌شده ({connector.discoveredTools.length.toLocaleString("fa-IR")} ابزار — همه با `tool_search` بارگذاری می‌شوند):
                  </p>
                  <div className="grid gap-1 sm:grid-cols-2">
                    {connector.discoveredTools.map((tool) => {
                      const effective = connector.toolPolicies[tool.name] ?? connector.defaultPolicy;
                      const allowed = effective === "allow";
                      return (
                        <label key={tool.name} className="flex items-start gap-2 rounded-md border px-2.5 py-1.5 text-xs">
                          <Checkbox
                            aria-label={`اجازه ابزار ${tool.name}`}
                            checked={allowed}
                            disabled={!editable || pending}
                            onCheckedChange={(checked) =>
                              startTransition(async () => {
                                const res = await updateConnectorPolicyAction({
                                  id: connector.id,
                                  toolName: tool.name,
                                  policy: checked === true ? "allow" : "disabled",
                                });
                                if (!res.ok) toast.error(res.error);
                                router.refresh();
                              })
                            }
                          />
                          <div className="grid gap-0.5">
                            <span className="font-mono font-medium" dir="ltr">
                              {tool.name}
                            </span>
                            {tool.description && <span className="line-clamp-2 text-muted-foreground">{tool.description}</span>}
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
