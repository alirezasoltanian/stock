"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CopyIcon, PlusIcon, SparklesIcon, Trash2Icon, UploadIcon } from "lucide-react";
import { toast } from "@/components/ui/toast";

import {
  deleteSkillAction,
  importSkillAction,
  installSkillPresetsAction,
  toggleSkillAction,
  upsertSkillAction,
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
import { exportSkillMarkdown, type SkillContextMode } from "@/lib/skills/format";
import type { SkillRecord } from "@/lib/skills/service";

const contextOptions = [
  { value: "inline", label: "inline (درون گفتگوی فعلی)" },
  { value: "fork", label: "fork (اجرای مستقل با ابزارهای مجاز)" },
];

const modelOptions = [
  { value: "", label: "پیش‌فرض (مدل agent)" },
  { value: "agent", label: "agent (استدلال اصلی)" },
  { value: "light", label: "light (سبک و سریع)" },
  { value: "vision", label: "vision (مولتی‌مودال)" },
];

async function copyExport(skill: SkillRecord) {
  try {
    await navigator.clipboard.writeText(exportSkillMarkdown(skill));
    toast.success(`متن SKILL.md اسکیل ${skill.name} کپی شد.`);
  } catch {
    toast.error("کپی انجام نشد.");
  }
}

export function SkillsPanel({ skills, editable }: { skills: SkillRecord[]; editable: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [newOpen, setNewOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [allowedTools, setAllowedTools] = useState("portfolio_overview, codal_search");
  const [contextMode, setContextMode] = useState<SkillContextMode>("inline");
  const [modelRole, setModelRole] = useState<"" | "agent" | "vision" | "light">("");
  const [body, setBody] = useState("");
  const [markdown, setMarkdown] = useState("");

  const openEdit = (skill: SkillRecord) => {
    setName(skill.name);
    setDescription(skill.description);
    setAllowedTools(skill.allowedTools.join(", "));
    setContextMode(skill.contextMode);
    setModelRole(skill.modelRole ?? "");
    setBody(skill.body);
    setNewOpen(true);
  };

  const saveSkill = () =>
    startTransition(async () => {
      const result = await upsertSkillAction({ name, description, allowedTools, contextMode, modelRole, body });
      if (!result.ok) return void toast.error(result.error);
      toast.success("اسکیل ذخیره شد.");
      setNewOpen(false);
      router.refresh();
    });

  const doImport = () =>
    startTransition(async () => {
      const result = await importSkillAction({ markdown });
      if (!result.ok) return void toast.error(result.error);
      toast.success("فایل SKILL.md با موفقیت ایمپورت شد.");
      setImportOpen(false);
      setMarkdown("");
      router.refresh();
    });

  const installPresets = () =>
    startTransition(async () => {
      const result = await installSkillPresetsAction();
      if (!result.ok) return void toast.error(result.error);
      toast.success(result.count ? `${result.count.toLocaleString("fa-IR")} اسکیل آماده نصب شد.` : "همهٔ اسکیل‌های آماده از قبل نصب شده‌اند.");
      router.refresh();
    });

  return (
    <div className="grid gap-4">
      {editable && (
        <div className="flex flex-wrap gap-2">
          <Dialog open={newOpen} onOpenChange={setNewOpen}>
            <DialogTrigger
              render={
                <Button
                  size="sm"
                  onClick={() => {
                    setName("");
                    setDescription("");
                    setAllowedTools("portfolio_overview, codal_search");
                    setContextMode("inline");
                    setModelRole("");
                    setBody("");
                  }}
                />
              }
            >
              <PlusIcon /> اسکیل جدید
            </DialogTrigger>
            <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
              <DialogHeader>
                <DialogTitle>ساخت یا ویرایش اسکیل</DialogTitle>
                <DialogDescription>فرمت سازگار با Agent Skills (`SKILL.md`) و بدون کد اجرایی روی سرور.</DialogDescription>
              </DialogHeader>
              <FieldGroup className="grid gap-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field>
                    <FieldLabel htmlFor="skill-name">نام اسکیل (انگلیسی)</FieldLabel>
                    <Input id="skill-name" dir="ltr" className="text-left" value={name} onChange={(e) => setName(e.target.value)} placeholder="codal-check" />
                  </Field>
                  <Field>
                    <FieldLabel>حالت اجرا</FieldLabel>
                    <OptionSelect aria-label="حالت اجرا" value={contextMode} onValueChange={(v) => setContextMode(v as SkillContextMode)} options={contextOptions} />
                  </Field>
                </div>
                <Field>
                  <FieldLabel htmlFor="skill-desc">توضیح کوتاه (شرط فعال‌سازی)</FieldLabel>
                  <Input id="skill-desc" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="چه زمانی دستیار باید این اسکیل را بارگذاری کند؟" />
                </Field>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field>
                    <FieldLabel htmlFor="skill-tools">ابزارهای مجاز (جداشده با ویرگول)</FieldLabel>
                    <Input id="skill-tools" dir="ltr" className="text-left" value={allowedTools} onChange={(e) => setAllowedTools(e.target.value)} />
                  </Field>
                  <Field>
                    <FieldLabel>نقش مدل</FieldLabel>
                    <OptionSelect aria-label="نقش مدل" value={modelRole} onValueChange={(v) => setModelRole(v as typeof modelRole)} options={modelOptions} />
                  </Field>
                </div>
                <Field>
                  <FieldLabel htmlFor="skill-body">دستورالعمل (Markdown)</FieldLabel>
                  <Textarea id="skill-body" rows={6} value={body} onChange={(e) => setBody(e.target.value)} />
                </Field>
              </FieldGroup>
              <DialogFooter>
                <Button disabled={pending || !name || !description || !body} onClick={saveSkill}>
                  ذخیرهٔ اسکیل
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          <Dialog open={importOpen} onOpenChange={setImportOpen}>
            <DialogTrigger render={<Button size="sm" variant="outline" />}>
              <UploadIcon /> ایمپورت SKILL.md
            </DialogTrigger>
            <DialogContent className="sm:max-w-xl">
              <DialogHeader>
                <DialogTitle>ایمپورت فایل استاندارد SKILL.md</DialogTitle>
                <DialogDescription>متن کامل فایل را همراه با بلوک frontmatter بین --- اینجا قرار دهید.</DialogDescription>
              </DialogHeader>
              <Field>
                <FieldLabel htmlFor="skill-md">محتوای SKILL.md</FieldLabel>
                <Textarea
                  id="skill-md"
                  rows={10}
                  dir="ltr"
                  className="font-mono text-left text-xs"
                  value={markdown}
                  onChange={(e) => setMarkdown(e.target.value)}
                  placeholder={"---\nname: my-skill\ndescription: توضیح اسکیل\nallowed-tools: codal_search\n---\n\nدستورالعمل..."}
                />
                <FieldDescription>اگر اسکیلی با همین نام وجود داشته باشد، نسخهٔ جدیدش ذخیره می‌شود.</FieldDescription>
              </Field>
              <DialogFooter>
                <Button disabled={pending || markdown.trim().length < 10} onClick={doImport}>
                  ایمپورت
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          <Button size="sm" variant="outline" disabled={pending} onClick={installPresets}>
            <SparklesIcon /> افزودن اسکیل‌های استاندارد (شامل اسکیل‌ساز)
          </Button>
        </div>
      )}

      {skills.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          هنوز اسکیلی ثبت نشده است. با دکمهٔ «افزودن اسکیل‌های استاندارد» می‌توانید «اسکیل‌ساز»، «بررسی ماهانهٔ کدال» و «چکاپ هفتگی پورتفولیو» را نصب کنید.
        </p>
      ) : (
        <div className="grid divide-y rounded-lg border">
          {skills.map((skill) => (
            <div key={skill.id} className={`flex flex-wrap items-start justify-between gap-3 p-3 ${skill.enabled ? "" : "opacity-55"}`}>
              <div className="flex items-start gap-3">
                <Checkbox
                  aria-label={`فعال بودن اسکیل ${skill.name}`}
                  checked={skill.enabled}
                  disabled={!editable || pending}
                  onCheckedChange={(checked) =>
                    startTransition(async () => {
                      const res = await toggleSkillAction({ id: skill.id, enabled: checked === true });
                      if (!res.ok) toast.error(res.error);
                      router.refresh();
                    })
                  }
                />
                <div className="grid gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-semibold" dir="ltr">
                      {skill.name}
                    </span>
                    <Badge variant="outline" dir="ltr">
                      v{skill.version}
                    </Badge>
                    <Badge variant={skill.contextMode === "fork" ? "secondary" : "outline"}>{skill.contextMode}</Badge>
                  </div>
                  <p className="text-sm text-muted-foreground">{skill.description}</p>
                  {skill.allowedTools.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {skill.allowedTools.map((tool) => (
                        <Badge key={tool} variant="outline" dir="ltr" className="font-mono text-[11px]">
                          {tool}
                        </Badge>
                      ))}
                    </div>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap gap-1">
                <Button type="button" size="sm" variant="ghost" onClick={() => void copyExport(skill)}>
                  <CopyIcon /> اکسپورت
                </Button>
                {editable && (
                  <>
                    <Button type="button" size="sm" variant="outline" onClick={() => openEdit(skill)}>
                      ویرایش
                    </Button>
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label={`حذف اسکیل ${skill.name}`}
                      disabled={pending}
                      onClick={() =>
                        startTransition(async () => {
                          const res = await deleteSkillAction({ id: skill.id });
                          if (!res.ok) toast.error(res.error);
                          router.refresh();
                        })
                      }
                    >
                      <Trash2Icon />
                    </Button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
