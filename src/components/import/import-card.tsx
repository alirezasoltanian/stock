"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { FileSpreadsheetIcon, ImageIcon, LoaderIcon } from "lucide-react";
import { toast } from "@/components/ui/toast";

import { startImportAction } from "@/app/(app)/import-actions";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

/** Upload a broker export or screenshot; the result opens as a proposal to review. */
export function ImportCard({ accountId }: { accountId: string }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [pending, startTransition] = useTransition();
  const isImage = file?.type.startsWith("image/") ?? false;

  const submit = () =>
    startTransition(async () => {
      if (!file) return;
      const form = new FormData();
      form.set("accountId", accountId);
      form.set("file", file);
      const result = await startImportAction(form);
      if (result.ok) router.push(`/proposals/${result.proposalId}`);
      else toast.error(result.error);
    });

  return (
    <div className="grid gap-4">
      <Field>
        <FieldLabel htmlFor="import-file">خروجی اکسل پرتفوی مفید یا اسکرین‌شات صفحه‌ی پرتفوی</FieldLabel>
        <Input
          ref={input}
          id="import-file"
          type="file"
          accept=".xlsx,image/png,image/jpeg,image/webp"
          onChange={(event) => setFile(event.target.files?.[0] ?? null)}
        />
        <FieldDescription>
          اکسل دقیق‌ترین راه است (در ایزی‌تریدر: پرتفوی ← بیشتر ← خروجی اکسل). اسکرین‌شات را هوش مصنوعی می‌خواند و قبل از ثبت همه‌چیز را
          به شما نشان می‌دهد.
        </FieldDescription>
      </Field>
      <Button className="justify-self-start" disabled={!file || pending} onClick={submit}>
        {pending ? <LoaderIcon className="animate-spin" /> : isImage ? <ImageIcon /> : <FileSpreadsheetIcon />}
        {pending ? (isImage ? "در حال خواندن تصویر… (تا یک دقیقه)" : "در حال خواندن فایل…") : "خواندن و ساختن پیشنهاد"}
      </Button>
    </div>
  );
}
