"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { FileSpreadsheetIcon, ImageIcon, LoaderIcon } from "lucide-react";
import { toast } from "@/components/ui/toast";

import { startImportAction } from "@/app/(app)/import-actions";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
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
        <FieldLabel htmlFor="import-file">خروجی اکسل پرتفوی (مفید یا آگاه) یا اسکرین‌شات صفحه‌ی پرتفوی</FieldLabel>
        <Input
          ref={input}
          id="import-file"
          type="file"
          accept=".xlsx,image/png,image/jpeg,image/webp"
          onChange={(event) => setFile(event.target.files?.[0] ?? null)}
        />
        <FieldDescription>
          اکسل دقیق‌ترین راه است (ایزی‌تریدر مفید: پرتفوی ← بیشتر ← خروجی اکسل؛ آگاه: سبد سهام ← خروجی اکسل). اسکرین‌شات را هوش مصنوعی می‌خواند و قبل از ثبت همه‌چیز را به شما نشان می‌دهد.
        </FieldDescription>
      </Field>
      <Button className="justify-self-start" disabled={!file || pending} onClick={submit}>
        {pending ? <LoaderIcon className="animate-spin" /> : isImage ? <ImageIcon /> : <FileSpreadsheetIcon />}
        {pending ? (isImage ? "در حال خواندن تصویر… (تا یک دقیقه)" : "در حال خواندن فایل…") : "خواندن و ساختن پیشنهاد"}
      </Button>
    </div>
  );
}

/** Upload a broker trade/orders screenshot for an account that already has an opening balance. */
export function TradeScreenshotDialog({ accountId }: { accountId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [pending, startTransition] = useTransition();

  const submit = () =>
    startTransition(async () => {
      if (!file) return;
      const form = new FormData();
      form.set("accountId", accountId);
      form.set("file", file);
      const result = await startImportAction(form);
      if (result.ok) {
        setOpen(false);
        setFile(null);
        router.push(`/proposals/${result.proposalId}`);
      } else {
        toast.error(result.error);
      }
    });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" />}>
        <ImageIcon /> معامله از تصویر
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>ایمپورت معامله از اسکرین‌شات</DialogTitle>
          <DialogDescription>تصویر صفحهٔ معاملات یا سفارش‌های انجام‌شدهٔ کارگزاری را بفرستید تا پیش‌نویس پیشنهاد ساخته شود.</DialogDescription>
        </DialogHeader>
        <Field>
          <FieldLabel htmlFor="trade-screenshot-file">اسکرین‌شات معامله (png، jpg، webp)</FieldLabel>
          <Input
            id="trade-screenshot-file"
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
          />
          <FieldDescription>هیچ معامله‌ای بدون بازبینی و تأیید شما در دفتر کل ثبت نمی‌شود.</FieldDescription>
        </Field>
        <DialogFooter>
          <Button disabled={!file || pending} onClick={submit}>
            {pending ? <LoaderIcon className="animate-spin" /> : <ImageIcon />}
            {pending ? "در حال خواندن تصویر…" : "خواندن و ساختن پیشنهاد"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
