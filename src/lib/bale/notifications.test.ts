import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { instrument, member, organization, user } from "@/db/schema";
import { createJournalEntry } from "@/lib/journal/service";
import { parseCodalLetters, type CodalLetter } from "@/lib/market/codal";
import { createAccount, createBroker, createHolder, recordOpeningBalance } from "@/lib/portfolio/service";
import { createTestDb } from "@/test/db";

import type { BaleClient } from "./client";
import { createLinkCode, redeemLinkCode } from "./link";
import { checkCodalAlerts, sendDueJournalReminders } from "./notifications";

const FOLAD = "46348559193224090";
let ctx: Awaited<ReturnType<typeof createTestDb>>;
const ws = () => ({ db: ctx.db, organizationId: "org", userId: "u1" });

function makeMockBale() {
  const sent: { chatId: string; text: string }[] = [];
  const client = {
    sendMessage: async ({ chatId, text }: { chatId: string; text: string }) => {
      sent.push({ chatId, text });
      return { message_id: sent.length };
    },
  } as unknown as BaleClient;
  return { client, sent };
}

beforeAll(async () => {
  ctx = await createTestDb();
  await ctx.db.insert(organization).values({ id: "org", name: "o", slug: "o", createdAt: new Date() });
  await ctx.db.insert(user).values({ id: "u1", name: "u", email: "u@example.test", emailVerified: false, createdAt: new Date(), updatedAt: new Date() });
  await ctx.db.insert(member).values({ id: "m1", organizationId: "org", userId: "u1", role: "owner", createdAt: new Date() });
  await ctx.db.insert(instrument).values({ insCode: FOLAD, symbol: "فولاد", name: "فولاد مبارکه", market: "tse", kind: "stock" });
  const holder = await createHolder(ws(), "خودم");
  const broker = await createBroker(ws(), "مفید");
  const account = await createAccount(ws(), { holderId: holder.id, brokerId: broker.id });
  await recordOpeningBalance(ws(), {
    accountId: account.id,
    date: "2026-11-10",
    cashRial: 0n,
    positions: [{ insCode: FOLAD, quantity: 1000n, avgPriceRial: 5000n }],
  });
  const { code } = await createLinkCode(ws());
  await redeemLinkCode(ctx.db, { code, baleUserId: "555", baleChatId: "555" });
}, 60_000);
afterAll(() => ctx.close());

describe("Codal disclosure parser", () => {
  it("parses search.codal.ir Letters JSON, normalizes symbols, and builds full URLs", () => {
    const raw = JSON.stringify({
      Total: 2,
      Letters: [
        {
          TracingNo: 99887766,
          Symbol: "فولاد",
          CompanyName: "فولاد مبارکه اصفهان",
          Title: "گزارش فعالیت ماهانه دوره ۱ ماهه",
          PublishDateTime: "1405/08/22 10:15:00",
          Url: "/Reports/Decision.aspx?LetterSerial=abc",
        },
        {
          TracingNo: 11223344,
          Symbol: "كگل",
          CompanyName: "گل گهر",
          Title: "آگهی دعوت به مجمع",
          PublishDateTime: "1405/08/22 09:00:00",
          Url: "https://codal.ir/Reports/Decision.aspx?LetterSerial=xyz",
        },
      ],
    });
    const parsed = parseCodalLetters(raw);
    expect(parsed).toEqual([
      {
        tracingNo: "99887766",
        symbol: "فولاد",
        companyName: "فولاد مبارکه اصفهان",
        title: "گزارش فعالیت ماهانه دوره ۱ ماهه",
        publishDateTime: "1405/08/22 10:15:00",
        url: "https://codal.ir/Reports/Decision.aspx?LetterSerial=abc",
      },
      {
        tracingNo: "11223344",
        symbol: "کگل",
        companyName: "گل گهر",
        title: "آگهی دعوت به مجمع",
        publishDateTime: "1405/08/22 09:00:00",
        url: "https://codal.ir/Reports/Decision.aspx?LetterSerial=xyz",
      },
    ]);
  });
});

describe("Bale alerts and journal reminders", () => {
  it("sends due journal review reminders to linked Bale users at most once per day", async () => {
    await createJournalEntry(ws(), {
      insCode: FOLAD,
      symbol: "فولاد",
      action: "buy",
      decidedOn: "2026-11-10",
      thesis: "انتظار رشد فروش ماهانه",
      reviewOn: "2026-11-13",
    });

    const bale = makeMockBale();
    const day = new Date("2026-11-13T07:00:00Z");
    const first = await sendDueJournalReminders(ctx.db, bale.client, { now: day, appBaseUrl: "https://stock.solop.ir" });
    expect(first).toBe(1);
    expect(bale.sent[0]?.text).toContain("فولاد");
    expect(bale.sent[0]?.text).toContain("https://stock.solop.ir/journal");

    // Second run on the same day does not duplicate
    const second = await sendDueJournalReminders(ctx.db, bale.client, { now: day });
    expect(second).toBe(0);
    expect(bale.sent).toHaveLength(1);
  });

  it("alerts new Codal disclosures for held portfolio symbols without duplicating or spamming old letters", async () => {
    const bale = makeMockBale();
    const today = new Date("2026-11-13T08:00:00Z"); // 1405/08/22 in Jalali
    const letters: CodalLetter[] = [
      {
        tracingNo: "1001",
        symbol: "فولاد",
        companyName: "فولاد مبارکه",
        title: "گزارش ماهانه جدید امروز",
        publishDateTime: "1405/08/22 10:00:00",
        url: "https://codal.ir/Reports/1001",
      },
      {
        tracingNo: "1000",
        symbol: "فولاد",
        companyName: "فولاد مبارکه",
        title: "گزارش قدیمی ماه قبل",
        publishDateTime: "1405/07/01 10:00:00",
        url: "https://codal.ir/Reports/1000",
      },
    ];

    const first = await checkCodalAlerts(ctx.db, bale.client, async () => letters, today);
    expect(first).toBe(1);
    expect(bale.sent).toHaveLength(1);
    expect(bale.sent[0]?.text).toContain("گزارش ماهانه جدید امروز");
    expect(bale.sent[0]?.text).not.toContain("قدیمی");

    // Repeating with the same letters sends 0 new alerts
    const second = await checkCodalAlerts(ctx.db, bale.client, async () => letters, today);
    expect(second).toBe(0);
  });
});
