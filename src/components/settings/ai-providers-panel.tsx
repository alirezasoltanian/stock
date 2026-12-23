"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2Icon, CpuIcon, LockIcon, PlusIcon, RefreshCwIcon, Trash2Icon } from "lucide-react";

import {
  activateAiProviderAction,
  createAiProviderAction,
  deleteAiProviderAction,
  testAiProviderAction,
} from "@/app/(app)/settings-actions";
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
import {
  AI_PROVIDER_PRESETS,
  type AiProviderPreset,
  type AiProviderProfileView,
  type DefaultAiSummary,
} from "@/lib/ai/providers";

export function AiProvidersPanel({
  defaultAi,
  profiles,
  editable,
}: {
  defaultAi: DefaultAiSummary;
  profiles: AiProviderProfileView[];
  editable: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);

  const [name, setName] = useState("");
  const [useServerGateway, setUseServerGateway] = useState(true);
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [agentModel, setAgentModel] = useState("");
  const [visionModel, setVisionModel] = useState("");
  const [lightModel, setLightModel] = useState("");
  const [activate, setActivate] = useState(true);

  const hasActiveCustom = profiles.some((p) => p.isActive);

  const openPreset = (preset: AiProviderPreset) => {
    setName(preset.name);
    setUseServerGateway(preset.useServerGateway);
    setBaseUrl(preset.baseUrl);
    setApiKey("");
    setAgentModel(preset.agentModel);
    setVisionModel(preset.visionModel);
    setLightModel("");
    setActivate(true);
    setOpen(true);
  };

  const create = () =>
    startTransition(async () => {
      const res = await createAiProviderAction({
        name,
        useServerGateway,
        baseUrl: useServerGateway ? undefined : baseUrl,
        apiKey: useServerGateway ? undefined : apiKey,
        agentModel,
        visionModel: visionModel || undefined,
        lightModel: lightModel || undefined,
        activate,
      });
      if (!res.ok) return void toast.error(res.error);
      toast.success("پروفایل مدل ثبت شد.");
      setOpen(false);
      router.refresh();
    });

  return (
    <div className="grid gap-4">
      <div
        className={`flex flex-wrap items-start justify-between gap-3 rounded-lg border p-3 ${
          !hasActiveCustom ? "border-primary/40 bg-primary/5" : ""
        }`}
      >
        <div className="grid gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">گیت‌وی پیش‌فرض سرور</span>
            {!hasActiveCustom && (
              <Badge className="gap-1">
                <CheckCircle2Icon className="size-3" /> فعال در چت سایت
              </Badge>
            )}
          </div>
          <code className="text-xs text-muted-foreground" dir="ltr">
            {defaultAi.baseUrl}
          </code>
          <p className="text-xs text-muted-foreground">
            مدل دستیار: <code dir="ltr">{defaultAi.agentModel}</code> • تصویر: <code dir="ltr">{defaultAi.visionModel}</code>
          </p>
        </div>
        {editable && hasActiveCustom && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() =>
              startTransition(async () => {
                const res = await activateAiProviderAction({ id: null });
                if (!res.ok) return void toast.error(res.error);
                toast.success("چت سایت به گیت‌وی پیش‌فرض سرور برگشت.");
                router.refresh();
              })
            }
          >
            استفاده از پیش‌فرض
          </Button>
        )}
      </div>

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
                      setUseServerGateway(true);
                      setBaseUrl("");
                      setApiKey("");
                      setAgentModel("");
                      setVisionModel("");
                      setLightModel("");
                      setActivate(true);
                    }}
                  />
                }
              >
                <PlusIcon /> پروفایل مدل / ارائه‌دهنده جدید
              </DialogTrigger>
              <DialogContent className="sm:max-w-lg">
                <DialogHeader>
                  <DialogTitle>افزودن موتور چت و مدل دلخواه</DialogTitle>
                  <DialogDescription>
                    می‌توانید فقط نام مدل را روی گیت‌وی فعلی سرور عوض کنید یا یک ارائه‌دهندهٔ OpenAI-Compatible (مثل AvalAI یا OpenRouter) با کلید رمزنگاری‌شده اضافه کنید.
                  </DialogDescription>
                </DialogHeader>
                <FieldGroup className="grid gap-4">
                  <Field>
                    <FieldLabel htmlFor="ai-profile-name">نام پروفایل</FieldLabel>
                    <Input
                      id="ai-profile-name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="مثلاً گیت‌وی — GPT-5"
                    />
                  </Field>

                  <label htmlFor="ai-use-server-gateway" className="flex items-start gap-2 rounded-md border p-3 text-sm">
                    <Checkbox
                      id="ai-use-server-gateway"
                      aria-label="استفاده از گیت‌وی و کلید سرور"
                      checked={useServerGateway}
                      onCheckedChange={(checked) => setUseServerGateway(checked === true)}
                    />
                    <div className="grid gap-0.5">
                      <span className="font-medium">استفاده از گیت‌وی و کلید فعلی سرور</span>
                      <span className="text-xs text-muted-foreground">
                        از <code dir="ltr">{defaultAi.baseUrl}</code> استفاده می‌شود و فقط نام مدل‌ها جایگزین می‌شوند.
                      </span>
                    </div>
                  </label>

                  {!useServerGateway && (
                    <>
                      <Field>
                        <FieldLabel htmlFor="ai-base-url">آدرس Base URL (سازگار با OpenAI)</FieldLabel>
                        <Input
                          id="ai-base-url"
                          dir="ltr"
                          className="text-left"
                          value={baseUrl}
                          onChange={(e) => setBaseUrl(e.target.value)}
                          placeholder="https://openrouter.ai/api/v1"
                        />
                      </Field>
                      <Field>
                        <FieldLabel htmlFor="ai-api-key">کلید API</FieldLabel>
                        <Input
                          id="ai-api-key"
                          type="password"
                          dir="ltr"
                          className="text-left font-mono"
                          value={apiKey}
                          onChange={(e) => setApiKey(e.target.value)}
                          placeholder="sk-..."
                        />
                        <FieldDescription>با AES-256-GCM در دیتابیس رمزنگاری می‌شود و هرگز به مرورگر برنمی‌گردد.</FieldDescription>
                      </Field>
                    </>
                  )}

                  <Field>
                    <FieldLabel htmlFor="ai-agent-model">نام مدل اصلی چت (Agent)</FieldLabel>
                    <Input
                      id="ai-agent-model"
                      dir="ltr"
                      className="text-left font-mono"
                      value={agentModel}
                      onChange={(e) => setAgentModel(e.target.value)}
                      placeholder="avalai/gpt-5"
                    />
                  </Field>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field>
                      <FieldLabel htmlFor="ai-vision-model">مدل تحلیل تصویر (اختیاری)</FieldLabel>
                      <Input
                        id="ai-vision-model"
                        dir="ltr"
                        className="text-left font-mono"
                        value={visionModel}
                        onChange={(e) => setVisionModel(e.target.value)}
                        placeholder={useServerGateway ? defaultAi.visionModel : "هم‌نام مدل اصلی"}
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="ai-light-model">مدل سبک (اختیاری)</FieldLabel>
                      <Input
                        id="ai-light-model"
                        dir="ltr"
                        className="text-left font-mono"
                        value={lightModel}
                        onChange={(e) => setLightModel(e.target.value)}
                        placeholder={useServerGateway ? defaultAi.lightModel : "هم‌نام مدل اصلی"}
                      />
                    </Field>
                  </div>

                  <label htmlFor="ai-activate-now" className="flex items-center gap-2 text-sm">
                    <Checkbox
                      id="ai-activate-now"
                      aria-label="فعال‌سازی فوری"
                      checked={activate}
                      onCheckedChange={(checked) => setActivate(checked === true)}
                    />
                    <span>بلافاصله به‌عنوان موتور فعال چت سایت انتخاب شود</span>
                  </label>
                </FieldGroup>
                <DialogFooter>
                  <Button
                    disabled={
                      pending ||
                      name.trim().length < 2 ||
                      !agentModel.trim() ||
                      (!useServerGateway && (!baseUrl.trim() || !apiKey.trim()))
                    }
                    onClick={create}
                  >
                    ذخیره پروفایل
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </div>

          <div className="grid gap-2 sm:grid-cols-3">
            {AI_PROVIDER_PRESETS.map((preset) => (
              <div key={preset.id} className="grid gap-2 rounded-lg border p-3 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">{preset.name}</span>
                  <CpuIcon className="size-4 text-muted-foreground" />
                </div>
                <p className="text-xs text-muted-foreground">{preset.description}</p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="justify-self-start"
                  onClick={() => openPreset(preset)}
                >
                  افزودن از الگو
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}

      {profiles.length > 0 && (
        <div className="grid gap-2">
          {profiles.map((profile) => (
            <div
              key={profile.id}
              className={`flex flex-wrap items-start justify-between gap-3 rounded-lg border p-3 ${
                profile.isActive ? "border-primary/40 bg-primary/5" : ""
              }`}
            >
              <div className="grid gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{profile.name}</span>
                  {profile.isActive && (
                    <Badge className="gap-1">
                      <CheckCircle2Icon className="size-3" /> فعال در چت سایت
                    </Badge>
                  )}
                  <Badge variant="outline">
                    {profile.useServerGateway ? "گیت‌وی سرور" : "ارائه‌دهندهٔ شخصی"}
                  </Badge>
                  {profile.hasApiKey && (
                    <Badge variant="secondary" className="gap-1">
                      <LockIcon className="size-3" /> کلید رمزنگاری‌شده
                    </Badge>
                  )}
                </div>
                <code className="text-xs text-muted-foreground" dir="ltr">
                  {profile.useServerGateway ? defaultAi.baseUrl : profile.baseUrl}
                </code>
                <p className="text-xs text-muted-foreground">
                  مدل چت: <code dir="ltr">{profile.agentModel}</code>
                  {profile.visionModel ? (
                    <>
                      {" "}
                      • تصویر: <code dir="ltr">{profile.visionModel}</code>
                    </>
                  ) : null}
                </p>
              </div>

              {editable && (
                <div className="flex flex-wrap items-center gap-1">
                  {!profile.isActive && (
                    <Button
                      type="button"
                      size="sm"
                      disabled={pending}
                      onClick={() =>
                        startTransition(async () => {
                          const res = await activateAiProviderAction({ id: profile.id });
                          if (!res.ok) return void toast.error(res.error);
                          toast.success(`موتور چت به «${profile.name}» تغییر کرد.`);
                          router.refresh();
                        })
                      }
                    >
                      فعال‌سازی
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={pending}
                    onClick={() =>
                      startTransition(async () => {
                        const res = await testAiProviderAction({ id: profile.id });
                        if (!res.ok) return void toast.error(res.error);
                        toast.success(
                          res.count
                            ? `اتصال برقرار است (${res.count.toLocaleString("fa-IR")} مدل در دسترس).`
                            : "اتصال با ارائه‌دهنده برقرار است.",
                        );
                      })
                    }
                  >
                    <RefreshCwIcon /> تست اتصال
                  </Button>
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`حذف پروفایل ${profile.name}`}
                    disabled={pending}
                    onClick={() =>
                      startTransition(async () => {
                        const res = await deleteAiProviderAction({ id: profile.id });
                        if (!res.ok) toast.error(res.error);
                        else toast.success("پروفایل حذف شد.");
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
