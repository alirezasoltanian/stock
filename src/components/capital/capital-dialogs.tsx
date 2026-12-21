"use client";

import { useState } from "react";
import { ArchiveIcon, ArchiveRestoreIcon, PencilIcon, PlusIcon, Undo2Icon } from "lucide-react";

import {
  createCapitalSourceAction,
  createFundPoolAction,
  recordFundUnitEventAction,
  reverseFundUnitEventAction,
  updateCapitalSourceAction,
} from "@/app/(app)/capital-actions";
import { OptionSelect } from "@/components/option-select";
import { useAction } from "@/components/portfolio/use-action";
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
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { CapitalSourceKind } from "@/lib/capital/service";
import { formatRial } from "@/lib/format";

const numberInput = { inputMode: "numeric" as const, dir: "ltr" as const, className: "text-left tabular-nums" };

const kindOptions: { value: CapitalSourceKind; label: string }[] = [
  { value: "personal", label: "شخصی (حقوق، پس‌انداز)" },
  { value: "goal", label: "هدف مشخص (اجاره، رهن، خرید)" },
  { value: "family", label: "خانواده و امانی (خاله، دایی، …)" },
  { value: "other", label: "سایر" },
];

export function NewCapitalSourceDialog({
  label = "منبع سرمایه جدید",
  variant = "default",
}: {
  label?: string;
  variant?: "default" | "outline";
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<CapitalSourceKind>("personal");
  const [note, setNote] = useState("");
  const { pending, execute } = useAction();

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant={variant} />}>
        <PlusIcon /> {label}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>منبع سرمایه جدید</DialogTitle>
          <DialogDescription>
            این منبع ماندگار است و هر بار می‌توانید واریزها، خریدها و فروش‌های جدید را به همین منبع وصل کنید تا رشد و مانده‌اش جداگانه ردیابی شود.
          </DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="source-name">نام منبع</FieldLabel>
            <Input id="source-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="مثلاً اجاره مغازه، حقوق، خاله زهرا" />
          </Field>
          <Field>
            <FieldLabel htmlFor="source-kind">دسته</FieldLabel>
            <OptionSelect id="source-kind" value={kind} onValueChange={(v) => setKind(v as CapitalSourceKind)} options={kindOptions} />
          </Field>
          <Field>
            <FieldLabel htmlFor="source-note">یادداشت (اختیاری)</FieldLabel>
            <Textarea id="source-note" value={note} onChange={(e) => setNote(e.target.value)} rows={2} />
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button
            disabled={pending || !name.trim()}
            onClick={() =>
              execute(
                () => createCapitalSourceAction({ name, kind, note: note || undefined }),
                {
                  success: "منبع سرمایه ساخته شد.",
                  onDone: () => {
                    setName("");
                    setNote("");
                    setOpen(false);
                  },
                },
              )
            }
          >
            ساخت منبع
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function EditCapitalSourceDialog({
  source,
}: {
  source: { id: string; name: string; kind: CapitalSourceKind; note: string | null; archived: boolean };
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(source.name);
  const [kind, setKind] = useState<CapitalSourceKind>(source.kind);
  const [note, setNote] = useState(source.note ?? "");
  const { pending, execute } = useAction();

  const handleOpenChange = (next: boolean) => {
    if (next) {
      setName(source.name);
      setKind(source.kind);
      setNote(source.note ?? "");
    }
    setOpen(next);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`ویرایش ${source.name}`} title="ویرایش یا بایگانی" />}>
        <PencilIcon />
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>ویرایش منبع سرمایه</DialogTitle>
          <DialogDescription>تغییر نام، دسته، یادداشت یا بایگانی کردن این منبع (بایگانی سابقه و گزارش‌ها را پاک نمی‌کند).</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor={`edit-src-name-${source.id}`}>نام منبع</FieldLabel>
            <Input id={`edit-src-name-${source.id}`} value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field>
            <FieldLabel htmlFor={`edit-src-kind-${source.id}`}>دسته</FieldLabel>
            <OptionSelect id={`edit-src-kind-${source.id}`} value={kind} onValueChange={(v) => setKind(v as CapitalSourceKind)} options={kindOptions} />
          </Field>
          <Field>
            <FieldLabel htmlFor={`edit-src-note-${source.id}`}>یادداشت</FieldLabel>
            <Textarea id={`edit-src-note-${source.id}`} value={note} onChange={(e) => setNote(e.target.value)} rows={2} />
          </Field>
        </FieldGroup>
        <DialogFooter className="flex-wrap justify-between gap-2 sm:justify-between">
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() =>
              execute(
                () => updateCapitalSourceAction({ id: source.id, archived: !source.archived }),
                {
                  success: source.archived ? "منبع از بایگانی خارج شد." : "منبع بایگانی شد.",
                  onDone: () => setOpen(false),
                },
              )
            }
          >
            {source.archived ? (
              <>
                <ArchiveRestoreIcon /> بازگردانی از بایگانی
              </>
            ) : (
              <>
                <ArchiveIcon /> بایگانی منبع
              </>
            )}
          </Button>
          <Button
            type="button"
            disabled={pending || !name.trim()}
            onClick={() =>
              execute(
                () => updateCapitalSourceAction({ id: source.id, name, kind, note: note || null }),
                {
                  success: "تغییرات منبع ذخیره شد.",
                  onDone: () => setOpen(false),
                },
              )
            }
          >
            ذخیره تغییرات
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function NewFundPoolDialog({
  accounts,
  portfolios,
}: {
  accounts: { id: string; title: string }[];
  portfolios: { id: string; name: string }[];
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [scopeType, setScopeType] = useState<"account" | "portfolio">(accounts.length > 0 ? "account" : "portfolio");
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? "");
  const [portfolioId, setPortfolioId] = useState(portfolios[0]?.id ?? "");
  const [initialNav, setInitialNav] = useState("10000");
  const [note, setNote] = useState("");
  const { pending, execute } = useAction();

  const canSubmit =
    Boolean(name.trim()) &&
    ((scopeType === "account" && Boolean(accountId)) || (scopeType === "portfolio" && Boolean(portfolioId)));

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" />}>
        <PlusIcon /> صندوق واحدی جدید (NAV)
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>ساخت صندوق واحدی (NAV)</DialogTitle>
          <DialogDescription>
            مناسب وقتی است که پول چند نفر (مثلاً خانواده) را یکجا در یک حساب یا پورتفولیو مدیریت می‌کنید و می‌خواهید هر واریز در هر تاریخی با قیمت واحد روز ثبت شود.
          </DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="fund-name">نام صندوق</FieldLabel>
            <Input id="fund-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="مثلاً سبد مشترک خانواده" />
          </Field>
          <ToggleGroup
            aria-label="محدودهٔ صندوق"
            value={[scopeType]}
            onValueChange={(v) => v[0] && setScopeType(v[0] as "account" | "portfolio")}
            variant="outline"
          >
            <ToggleGroupItem value="account" disabled={accounts.length === 0}>
              روی یک حساب
            </ToggleGroupItem>
            <ToggleGroupItem value="portfolio" disabled={portfolios.length === 0}>
              روی یک پورتفولیو
            </ToggleGroupItem>
          </ToggleGroup>
          {scopeType === "account" ? (
            <Field>
              <FieldLabel htmlFor="fund-account">حساب کارگزاری</FieldLabel>
              <OptionSelect
                id="fund-account"
                value={accountId}
                onValueChange={setAccountId}
                options={accounts.map((a) => ({ value: a.id, label: a.title }))}
              />
            </Field>
          ) : (
            <Field>
              <FieldLabel htmlFor="fund-portfolio">پورتفولیو</FieldLabel>
              <OptionSelect
                id="fund-portfolio"
                value={portfolioId}
                onValueChange={setPortfolioId}
                options={portfolios.map((p) => ({ value: p.id, label: p.name }))}
              />
            </Field>
          )}
          <Field>
            <FieldLabel htmlFor="fund-nav">قیمت واحد اولیه (ریال)</FieldLabel>
            <Input id="fund-nav" value={initialNav} onChange={(e) => setInitialNav(e.target.value)} {...numberInput} />
            <FieldDescription>پیش‌فرض ۱۰٬۰۰۰ ریال (۱٬۰۰۰ تومان) مثل صندوق‌های بورسی است.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="fund-note">یادداشت (اختیاری)</FieldLabel>
            <Textarea id="fund-note" value={note} onChange={(e) => setNote(e.target.value)} rows={2} />
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button
            disabled={pending || !canSubmit}
            onClick={() =>
              execute(
                () =>
                  createFundPoolAction({
                    name,
                    scopeType,
                    accountId: scopeType === "account" ? accountId : undefined,
                    portfolioId: scopeType === "portfolio" ? portfolioId : undefined,
                    initialUnitPriceRial: initialNav,
                    note: note || undefined,
                  }),
                {
                  success: "صندوق واحدی ساخته شد.",
                  onDone: () => {
                    setName("");
                    setNote("");
                    setOpen(false);
                  },
                },
              )
            }
          >
            ساخت صندوق
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function FundUnitEventDialog({
  fundPoolId,
  poolName,
  liveNavRial,
  sources,
  poolAccounts,
  today,
}: {
  fundPoolId: string;
  poolName: string;
  liveNavRial: string;
  sources: { id: string; name: string }[];
  poolAccounts: { id: string; title: string }[];
  today: string;
}) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<"subscription" | "redemption">("subscription");
  const [sourceId, setSourceId] = useState(sources[0]?.id ?? "");
  const [date, setDate] = useState(today);
  const [amount, setAmount] = useState("");
  const [customNav, setCustomNav] = useState("");
  const [syncLedger, setSyncLedger] = useState(poolAccounts.length === 1);
  const [ledgerAccountId, setLedgerAccountId] = useState(poolAccounts[0]?.id ?? "");
  const [note, setNote] = useState("");
  const { pending, execute } = useAction();

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm" />} disabled={sources.length === 0}>
        <PlusIcon /> صدور / ابطال واحد
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>ثبت ورود یا خروج سرمایه در {poolName}</DialogTitle>
          <DialogDescription>
            قیمت واحد فعلی (NAV): {formatRial(BigInt(liveNavRial))} ریال. واحدها به‌صورت دقیق تا ۶ رقم اعشار محاسبه می‌شوند.
          </DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <ToggleGroup
            aria-label="نوع عملیات صندوق"
            value={[kind]}
            onValueChange={(v) => v[0] && setKind(v[0] as "subscription" | "redemption")}
            variant="outline"
          >
            <ToggleGroupItem value="subscription">صدور واحد (ورود پول)</ToggleGroupItem>
            <ToggleGroupItem value="redemption">ابطال واحد (برداشت)</ToggleGroupItem>
          </ToggleGroup>
          <Field>
            <FieldLabel htmlFor={`fund-src-${fundPoolId}`}>منبع / سرمایه‌گذار</FieldLabel>
            <OptionSelect
              id={`fund-src-${fundPoolId}`}
              value={sourceId}
              onValueChange={setSourceId}
              options={sources.map((s) => ({ value: s.id, label: s.name }))}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor={`fund-date-${fundPoolId}`}>تاریخ</FieldLabel>
              <Input id={`fund-date-${fundPoolId}`} value={date} onChange={(e) => setDate(e.target.value)} {...numberInput} />
            </Field>
            <Field>
              <FieldLabel htmlFor={`fund-amt-${fundPoolId}`}>مبلغ (ریال)</FieldLabel>
              <Input id={`fund-amt-${fundPoolId}`} value={amount} onChange={(e) => setAmount(e.target.value)} {...numberInput} />
            </Field>
          </div>
          <Field>
            <FieldLabel htmlFor={`fund-nav-override-${fundPoolId}`}>قیمت واحد (NAV ریال — اختیاری)</FieldLabel>
            <Input
              id={`fund-nav-override-${fundPoolId}`}
              value={customNav}
              onChange={(e) => setCustomNav(e.target.value)}
              placeholder={`خالی = NAV فعلی (${liveNavRial})`}
              {...numberInput}
            />
          </Field>
          {poolAccounts.length > 0 && (
            <div className="grid gap-2">
              <div className="flex items-center gap-2 text-sm">
                <Checkbox id={`fund-sync-${fundPoolId}`} checked={syncLedger} onCheckedChange={(checked) => setSyncLedger(checked === true)} />
                <label htmlFor={`fund-sync-${fundPoolId}`}>ثبت هم‌زمان واریز/برداشت نقد در دفتر کل کارگزاری</label>
              </div>
              {syncLedger && poolAccounts.length > 1 && (
                <OptionSelect
                  aria-label="حساب کارگزاری برای ثبت نقد"
                  value={ledgerAccountId}
                  onValueChange={setLedgerAccountId}
                  options={poolAccounts.map((a) => ({ value: a.id, label: a.title }))}
                />
              )}
            </div>
          )}
          <Field>
            <FieldLabel htmlFor={`fund-ev-note-${fundPoolId}`}>یادداشت</FieldLabel>
            <Input id={`fund-ev-note-${fundPoolId}`} value={note} onChange={(e) => setNote(e.target.value)} placeholder="مثلاً واریز مرحله دوم خاله زهرا" />
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button
            disabled={pending || !sourceId || !amount}
            onClick={() =>
              execute(
                () =>
                  recordFundUnitEventAction({
                    fundPoolId,
                    capitalSourceId: sourceId,
                    kind,
                    date,
                    amountRial: amount,
                    navPerUnitRial: customNav || undefined,
                    syncBrokerLedger: syncLedger,
                    accountIdForLedger: syncLedger ? ledgerAccountId : undefined,
                    note: note || undefined,
                  }),
                {
                  success: kind === "subscription" ? "صدور واحد ثبت شد." : "ابطال واحد ثبت شد.",
                  onDone: () => {
                    setAmount("");
                    setCustomNav("");
                    setNote("");
                    setOpen(false);
                  },
                },
              )
            }
          >
            ثبت
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ReverseFundEventButton({ eventId, description }: { eventId: string; description: string }) {
  const [open, setOpen] = useState(false);
  const { pending, execute } = useAction();

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="ghost" size="icon-sm" aria-label="برگرداندن رویداد صندوق" />}>
        <Undo2Icon />
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>برگرداندن این رویداد صندوق؟</DialogTitle>
          <DialogDescription>{description}. رویداد پاک نمی‌شود و با برگشت خنثی می‌شود.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            variant="destructive"
            disabled={pending}
            onClick={() => execute(() => reverseFundUnitEventAction({ eventId }), { success: "برگشت ثبت شد.", onDone: () => setOpen(false) })}
          >
            برگرداندن
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
