import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { TradeScreenshotDialog } from "@/components/import/import-card";
import { TradeProposalReview } from "@/components/import/trade-proposal-review";
import { NewDecisionDialog, ReviewDecisionDialog } from "@/components/journal/journal-dialogs";
import { RulesPanel } from "@/components/journal/rules-panel";
import { OptionSelect } from "@/components/option-select";
import { InstrumentPicker } from "@/components/portfolio/instrument-picker";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/app/(app)/import-actions", () => ({
  startImportAction: vi.fn(),
  editTradeImportAction: vi.fn(),
  decideProposalAction: vi.fn(),
}));
vi.mock("@/app/(app)/journal-actions", () => ({
  createJournalEntryAction: vi.fn(),
  reviewJournalEntryAction: vi.fn(),
  createPersonalRuleAction: vi.fn(),
  installRulePresetsAction: vi.fn(),
  togglePersonalRuleAction: vi.fn(),
  deletePersonalRuleAction: vi.fn(),
}));

describe("shared UI SDK controls", () => {
  it("renders native form controls and keeps file inputs available", () => {
    const markup = renderToStaticMarkup(
      <form>
        <Input aria-label="فایل" name="portfolio" type="file" accept=".xlsx" />
        <Checkbox aria-label="تأیید" checked />
        <Button type="submit">ثبت</Button>
      </form>,
    );

    expect(markup).toContain('type="file"');
    expect(markup).toContain('accept=".xlsx"');
    expect(markup).toContain('aria-checked="true"');
    expect(markup).toContain('type="submit"');
  });

  it("exposes the selected account label and an accessible symbol search in RTL", () => {
    const markup = renderToStaticMarkup(
      <div dir="rtl">
        <OptionSelect aria-label="حساب" value="mofid" options={[{ value: "mofid", label: "مفید" }]} onValueChange={vi.fn()} />
        <InstrumentPicker value={{ insCode: "1", symbol: "فولاد", name: "فولاد مبارکه" }} onChange={vi.fn()} />
      </div>,
    );

    expect(markup).toContain("مفید");
    expect(markup).toContain('aria-label="حساب"');
    expect(markup).toContain('aria-label="نماد"');
    expect(markup).toContain('value="فولاد — فولاد مبارکه"');
  });

  it("renders trade proposal review and trade screenshot trigger with accessible Persian labels", () => {
    const markup = renderToStaticMarkup(
      <div dir="rtl">
        <TradeScreenshotDialog accountId="00000000-0000-0000-0000-000000000001" />
        <TradeProposalReview
          proposalId="00000000-0000-0000-0000-000000000002"
          editable
          trades={[
            {
              symbol: "فولاد",
              status: "resolved",
              insCode: "46348559193224090",
              name: "فولاد مبارکه",
              candidates: [],
              side: "buy",
              date: "1405/08/22",
              quantity: "500",
              priceRial: "5200",
              strategyTags: "نوسان‌گیری",
              checkWarning: null,
              excluded: false,
            },
          ]}
        />
      </div>,
    );

    expect(markup).toContain("معامله از تصویر");
    expect(markup).toContain('aria-label="ثبت فولاد"');
    expect(markup).toContain('aria-label="قیمت ریالی فولاد"');
    expect(markup).toContain("تأیید و ثبت معامله‌ها");
  });

  it("renders journal dialogs and personal rules controls with accessible Persian labels", () => {
    const markup = renderToStaticMarkup(
      <div dir="rtl">
        <NewDecisionDialog today="1405/08/22" />
        <ReviewDecisionDialog entryId="00000000-0000-0000-0000-000000000003" symbol="فولاد" />
        <RulesPanel
          editable
          rules={[
            {
              id: "r1",
              kind: "max_position_weight_pct",
              title: "سقف ۲۰٪ برای هر نماد",
              description: "کنترل تمرکز",
              severity: "hard",
              params: { maxPercent: 20 },
              active: true,
            },
          ]}
        />
      </div>,
    );

    expect(markup).toContain("تصمیم جدید");
    expect(markup).toContain("بازبینی پس از نتیجه");
    expect(markup).toContain("افزودن قواعد استاندارد پیشنهادی");
    expect(markup).toContain('aria-label="فعال بودن سقف ۲۰٪ برای هر نماد"');
  });
});
