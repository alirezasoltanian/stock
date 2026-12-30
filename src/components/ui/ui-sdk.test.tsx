import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import { Table, TableBody, TableCell, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { BaleLinkCard } from "@/components/assistant/bale-link-card";
import { MemoryPanel } from "@/components/assistant/memory-panel";
import { ContextCursorBar, ForkBranchDialog, InboxBindBar, SignalActionControls } from "@/components/channels/channels-controls";
import { ConnectorsPanel } from "@/components/settings/connectors-panel";
import { SkillsPanel } from "@/components/settings/skills-panel";
import { CashProposalReview } from "@/components/import/cash-proposal-review";
import { TradeScreenshotDialog } from "@/components/import/import-card";
import { TradeProposalReview } from "@/components/import/trade-proposal-review";
import { NewDecisionDialog, ReviewDecisionDialog } from "@/components/journal/journal-dialogs";
import { RulesPanel } from "@/components/journal/rules-panel";
import { OptionSelect } from "@/components/option-select";
import { NewAccountDialog } from "@/components/portfolio/account-dialogs";
import { InstrumentPicker } from "@/components/portfolio/instrument-picker";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/app/(app)/import-actions", () => ({
  startImportAction: vi.fn(),
  editCashMoveAction: vi.fn(),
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
vi.mock("@/app/(app)/assistant/actions", () => ({
  addMemoryAction: vi.fn(),
  decideMemoryAction: vi.fn(),
  deleteMemoryAction: vi.fn(),
  generateBaleLinkCodeAction: vi.fn(),
  unlinkBaleAction: vi.fn(),
}));
vi.mock("@/app/(app)/settings-actions", () => ({
  upsertSkillAction: vi.fn(),
  importSkillAction: vi.fn(),
  installSkillPresetsAction: vi.fn(),
  toggleSkillAction: vi.fn(),
  deleteSkillAction: vi.fn(),
  createConnectorAction: vi.fn(),
  testConnectorAction: vi.fn(),
  toggleConnectorAction: vi.fn(),
  updateConnectorPolicyAction: vi.fn(),
  deleteConnectorAction: vi.fn(),
}));
vi.mock("@/app/(app)/channels-actions", () => ({
  generateInboxBindCodeAction: vi.fn(),
  unlinkInboxChannelAction: vi.fn(),
  updateContextCursorAction: vi.fn(),
  pasteChannelSignalAction: vi.fn(),
  forkBranchAction: vi.fn(),
  deleteBranchAction: vi.fn(),
  applySignalToBranchAction: vi.fn(),
  mergeSignalToMainAction: vi.fn(),
}));
vi.mock("@/app/(app)/portfolio-actions", () => ({
  createAccountAction: vi.fn(),
  createHolderAction: vi.fn(),
  createPortfolioAction: vi.fn(),
  setPortfolioAccountsAction: vi.fn(),
}));
vi.mock("@/app/(app)/capital-actions", () => ({
  createCapitalSourceAction: vi.fn(),
  recordBrokerTransferAction: vi.fn(),
  recordSourceReallocationAction: vi.fn(),
  setEntryAllocationsAction: vi.fn(),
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
              note: "خرید نمونه",
              checkWarning: null,
              excluded: false,
            },
          ]}
        />
        <CashProposalReview
          proposalId="00000000-0000-0000-0000-000000000003"
          editable
          moves={[
            {
              kind: "deposit",
              date: "1405/09/25",
              amountRial: "1020000000",
              strategyTags: "رهن-مغازه",
              note: "پول رهن مغازه",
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
    expect(markup).toContain('aria-label="مبلغ ریالی ردیف 1"');
    expect(markup).toContain("تأیید و ثبت در دفتر کل");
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

  it("renders memory panel with pending suggestions and active memories", () => {
    const markup = renderToStaticMarkup(
      <div dir="rtl">
        <MemoryPanel
          editable
          pending={[
            {
              id: "m1",
              category: "preference",
              source: "suggested",
              content: "فقط سهام با نقدشوندگی بالا",
              reason: "در گفتگو اشاره شد",
            },
          ]}
          active={[
            {
              id: "m2",
              category: "strategy",
              source: "explicit",
              content: "ورود پله‌ای در ۳ مرحله",
              reason: null,
            },
          ]}
        />
      </div>,
    );

    expect(markup).toContain("در انتظار تأیید شما");
    expect(markup).toContain("فقط سهام با نقدشوندگی بالا");
    expect(markup).toContain("ورود پله‌ای در ۳ مرحله");
    expect(markup).toContain("افزودن نکته به حافظه");
  });

  it("keeps top-layer popovers inside Field excluded from full-width child stretching", () => {
    const markup = renderToStaticMarkup(
      <div dir="rtl">
        <Field>
          <FieldLabel>افق زمانی</FieldLabel>
          <OptionSelect
            aria-label="افق زمانی"
            value="swing"
            options={[{ value: "swing", label: "میان‌مدت (چند هفته)" }]}
            onValueChange={vi.fn()}
          />
        </Field>
        <Field orientation="responsive">
          <FieldLabel>نماد</FieldLabel>
          <InstrumentPicker value={null} onChange={vi.fn()} />
        </Field>
      </div>,
    );

    expect(markup).toContain(":not([popover])");
    expect(markup).not.toContain("*:w-full");
  });

  it("resets inherited whitespace-nowrap on top-layer popups rendered inside TableCell", () => {
    const markup = renderToStaticMarkup(
      <div dir="rtl">
        <Table>
          <TableBody>
            <TableRow>
              <TableCell>
                <Tooltip>
                  <TooltipTrigger aria-label="هشدار قیمت">!</TooltipTrigger>
                  <TooltipContent id="test-tooltip">قیمت دیروز TSETMC با پایانی ثبت‌شده‌ی ما نمی‌خواند.</TooltipContent>
                </Tooltip>
                <Popover defaultOpen>
                  <PopoverTrigger>جزئیات</PopoverTrigger>
                  <PopoverContent id="test-popover">متن بلند پاپ‌اور</PopoverContent>
                </Popover>
                <Dialog defaultOpen>
                  <DialogTrigger>ویرایش</DialogTrigger>
                  <DialogContent id="test-dialog">متن دیالوگ</DialogContent>
                </Dialog>
                <Sheet defaultOpen>
                  <SheetTrigger>کشو</SheetTrigger>
                  <SheetContent id="test-sheet">متن کشو</SheetContent>
                </Sheet>
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </div>,
    );

    for (const id of ["test-tooltip", "test-popover", "test-dialog", "test-sheet"]) {
      const match = markup.match(new RegExp(`<[^>]*id="${id}"[^>]*>`));
      expect(match?.[0]).toBeTruthy();
      expect(match?.[0]).toContain("whitespace-normal");
      expect(match?.[0]).toContain("text-start");
    }
  });

  it("allows opening NewAccountDialog directly even before any holder exists", () => {
    const markup = renderToStaticMarkup(
      <div dir="rtl">
        <NewAccountDialog holders={[]} brokers={[]} triggerLabel="ثبت حساب" redirectToAccount />
      </div>,
    );

    expect(markup).toContain("ثبت حساب");
    expect(markup).not.toMatch(/\sdisabled(?:=|>|\s)/);
    expect(markup).not.toContain('aria-disabled="true"');
  });

  it("renders Bale linking card states cleanly in RTL", () => {
    const unlinked = renderToStaticMarkup(
      <div dir="rtl">
        <BaleLinkCard linked={null} />
      </div>,
    );
    expect(unlinked).toContain("ساخت کد اتصال یک‌بارمصرف");

    const linked = renderToStaticMarkup(
      <div dir="rtl">
        <BaleLinkCard linked={{ baleUserId: "777", baleUsername: "investor" }} />
      </div>,
    );
    expect(linked).toContain("متصل");
    expect(linked).toContain("@investor");
    expect(linked).toContain("قطع اتصال");
  });

  it("renders settings SkillsPanel and ConnectorsPanel with presets and per-tool policies", () => {
    const markup = renderToStaticMarkup(
      <div dir="rtl">
        <SkillsPanel
          editable
          skills={[
            {
              id: "s1",
              name: "skill-creator",
              description: "اسکیل‌ساز",
              body: "body",
              version: 1,
              disableModelInvocation: false,
              userInvocable: true,
              allowedTools: ["codal_search"],
              modelRole: "agent",
              argumentHint: null,
              contextMode: "inline",
              enabled: true,
              updatedAt: new Date(),
            },
          ]}
        />
        <ConnectorsPanel
          editable
          connectors={[
            {
              id: "c1",
              name: "بورس ایران",
              slug: "iran_bourse",
              transport: "http",
              url: "http://iran-bourse-mcp:8000/mcp",
              hasHeaders: true,
              enabled: true,
              defaultPolicy: "allow",
              discoveredTools: [{ name: "get_codal", description: "گزارش کدال" }],
              toolPolicies: {},
              lastCheckedAt: null,
              lastError: null,
            },
          ]}
        />
      </div>,
    );

    expect(markup).toContain("skill-creator");
    expect(markup).toContain("ایمپورت SKILL.md");
    expect(markup).toContain("iran-bourse-mcp");
    expect(markup).toContain("mcpfarsi.ir");
    expect(markup).toContain("رمزنگاری‌شده");
    expect(markup).toContain('aria-label="اجازه ابزار get_codal"');
  });

  it("renders Phase 5 inbox bind bar, context cursor controls, fork dialog, and signal merge buttons in RTL", () => {
    const markup = renderToStaticMarkup(
      <div dir="rtl">
        <InboxBindBar editable channels={[]} />
        <ContextCursorBar mode="today" windowDays={1} focusFilter={null} />
        <ForkBranchDialog />
        <SignalActionControls
          itemId="i1"
          symbol="فولاد"
          side="buy"
          entryPriceRial="5000"
          branches={[{ id: "b1", name: "branch-b" }]}
          accounts={[{ id: "a1", label: "خودم · مفید" }]}
        />
      </div>,
    );

    expect(markup).toContain("ساخت کد اتصال اینباکس (تلگرام / بله)");
    expect(markup).toContain("خط برش الان (/cut)");
    expect(markup).toContain("ساخت شاخهٔ جدید");
    expect(markup).toContain("تأیید و ادغام در main");
  });
});
