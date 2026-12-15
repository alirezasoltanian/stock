"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { PlusIcon } from "lucide-react";

import {
  createAccountAction,
  createHolderAction,
  createPortfolioAction,
  setPortfolioAccountsAction,
} from "@/app/(app)/portfolio-actions";
import { useNewPortfolioController } from "@/components/assistant/app-actions";
import { OptionSelect } from "@/components/option-select";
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
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { newPortfolioTitle } from "@/lib/agent/app-actions";

import { useAction } from "./use-action";

const COMMON_BROKERS = ["مفید", "آگاه", "کاریزما", "فارابی", "سهم‌آشنا", "بانک ملت", "آبان", "ایساتیس پویا"];

export function NewHolderDialog() {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const { pending, execute } = useAction();

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" />}>
        <PlusIcon /> سهامدار
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>سهامدار جدید</DialogTitle>
          <DialogDescription>کسی که حساب کارگزاری به اسم اوست. لازم نیست عضو اپ باشد.</DialogDescription>
        </DialogHeader>
        <Field>
          <FieldLabel htmlFor="holder-name">نام</FieldLabel>
          <Input id="holder-name" value={name} onChange={(event) => setName(event.target.value)} placeholder="مثلاً خودم" />
        </Field>
        <DialogFooter>
          <Button
            disabled={pending || !name.trim()}
            onClick={() =>
              execute(() => createHolderAction({ name }), {
                success: "سهامدار ثبت شد.",
                onDone: () => {
                  setName("");
                  setOpen(false);
                },
              })
            }
          >
            ثبت
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function NewAccountDialog({
  holders,
  brokers,
  triggerLabel = "حساب کارگزاری",
  redirectToAccount = false,
}: {
  holders: { id: string; name: string }[];
  brokers: string[];
  triggerLabel?: string;
  redirectToAccount?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [holderId, setHolderId] = useState(holders[0]?.id ?? "");
  const [holderName, setHolderName] = useState("خودم");
  const [brokerName, setBrokerName] = useState("");
  const [label, setLabel] = useState("");
  const { pending, execute } = useAction();
  const suggestions = [...new Set([...brokers, ...COMMON_BROKERS])];
  const hasHolders = holders.length > 0;
  const effectiveHolderId = hasHolders ? (holders.some((h) => h.id === holderId) ? holderId : holders[0].id) : "";
  const canSubmit = !pending && brokerName.trim().length > 0 && (hasHolders ? Boolean(effectiveHolderId) : holderName.trim().length > 0);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button />}>
        <PlusIcon /> {triggerLabel}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>حساب کارگزاری جدید</DialogTitle>
          <DialogDescription>یک سهامدار نزد یک کارگزاری. موجودی سهم و نقد در حساب نگه داشته می‌شود.</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          {hasHolders ? (
            <Field>
              <FieldLabel htmlFor="account-holder">سهامدار</FieldLabel>
              <OptionSelect
                id="account-holder"
                value={effectiveHolderId}
                onValueChange={setHolderId}
                options={holders.map((holder) => ({ value: holder.id, label: holder.name }))}
              />
            </Field>
          ) : (
            <Field>
              <FieldLabel htmlFor="account-holder-name">نام سهامدار</FieldLabel>
              <Input
                id="account-holder-name"
                value={holderName}
                onChange={(event) => setHolderName(event.target.value)}
                placeholder="مثلاً خودم"
              />
            </Field>
          )}
          <Field>
            <FieldLabel htmlFor="account-broker">کارگزاری</FieldLabel>
            <Input
              id="account-broker"
              list="broker-names"
              value={brokerName}
              onChange={(event) => setBrokerName(event.target.value)}
              placeholder="مثلاً مفید یا آگاه"
            />
            <datalist id="broker-names">
              {suggestions.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </datalist>
          </Field>
          <Field>
            <FieldLabel htmlFor="account-label">توضیح (اختیاری)</FieldLabel>
            <Input id="account-label" value={label} onChange={(event) => setLabel(event.target.value)} placeholder="مثلاً حساب اصلی" />
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button
            disabled={!canSubmit}
            onClick={() =>
              execute(
                () =>
                  createAccountAction(
                    hasHolders ? { holderId: effectiveHolderId, brokerName, label } : { holderName, brokerName, label },
                  ),
                {
                  success: "حساب ثبت شد.",
                  onDone: (result) => {
                    setBrokerName("");
                    setLabel("");
                    setOpen(false);
                    if (redirectToAccount) router.push(`/accounts/${result.accountId}`);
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

type AccountOption = { id: string; title: string };

export function PortfolioDialog({
  accounts,
  portfolio,
}: {
  accounts: AccountOption[];
  /** Pass to edit an existing portfolio's accounts. */
  portfolio?: { id: string; name: string; accountIds: string[] };
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(portfolio?.name ?? "");
  const [selected, setSelected] = useState<string[]>(portfolio?.accountIds ?? []);
  const { pending, execute } = useAction();
  const createController = useNewPortfolioController();

  const toggle = (id: string, checked: boolean) =>
    setSelected((current) => (checked ? [...current, id] : current.filter((item) => item !== id)));

  return (
    <Dialog open={open} onOpenChange={setOpen} controller={portfolio ? undefined : createController}>
      <DialogTrigger render={<Button variant={portfolio ? "ghost" : "default"} size={portfolio ? "sm" : "default"} />}>
        {portfolio ? "ویرایش حساب‌ها" : (
          <>
            <PlusIcon /> پورتفولیو
          </>
        )}
      </DialogTrigger>
      <DialogContent
        initialFocus={portfolio ? undefined : "#portfolio-name"}
        data-new-portfolio-dialog={portfolio ? undefined : ""}
      >
        <DialogHeader>
          <DialogTitle>{portfolio ? `حساب‌های ${portfolio.name}` : newPortfolioTitle}</DialogTitle>
          <DialogDescription>حساب‌هایی که با هم دیده می‌شوند. یک حساب می‌تواند در چند پورتفولیو باشد.</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          {!portfolio && (
            <Field>
              <FieldLabel htmlFor="portfolio-name">نام</FieldLabel>
              <Input id="portfolio-name" value={name} onChange={(event) => setName(event.target.value)} placeholder="مثلاً همه‌ی دارایی‌های من" />
            </Field>
          )}
          <div className="grid gap-2">
            {accounts.map((account) => (
              <Field key={account.id} orientation="horizontal">
                <Checkbox
                  id={`pa-${account.id}`}
                  checked={selected.includes(account.id)}
                  onCheckedChange={(checked) => toggle(account.id, checked === true)}
                />
                <FieldLabel htmlFor={`pa-${account.id}`} className="font-normal">
                  {account.title}
                </FieldLabel>
              </Field>
            ))}
          </div>
        </FieldGroup>
        <DialogFooter>
          <Button
            disabled={pending || (!portfolio && !name.trim())}
            onClick={() =>
              execute(
                () =>
                  portfolio
                    ? setPortfolioAccountsAction({ portfolioId: portfolio.id, accountIds: selected })
                    : createPortfolioAction({ name, accountIds: selected }),
                {
                  success: portfolio ? "حساب‌های پورتفولیو به‌روز شد." : "پورتفولیو ساخته شد.",
                  onDone: () => setOpen(false),
                },
              )
            }
          >
            ذخیره
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
