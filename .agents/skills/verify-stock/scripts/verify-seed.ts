// Deterministic offline baseline seeder for isolated verify-stock runs.
// Refuses to run against any database not on 127.0.0.1.
import { eq } from "drizzle-orm";

import { db } from "@/db";
import { instrument, member, priceDaily, user } from "@/db/schema";
import { isoToJalali, tehranDate } from "@/lib/dates";
import {
  createAccount,
  createBroker,
  createHolder,
  createPortfolio,
  recordOpeningBalance,
  recordTrade,
} from "@/lib/portfolio/service";

function arg(flag: string, fallback?: string): string {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && process.argv[idx + 1]) return process.argv[idx + 1];
  if (fallback !== undefined) return fallback;
  throw new Error(`Missing required argument: ${flag}`);
}

async function main() {
  const dbUrl = process.env.DATABASE_URL ?? "";
  if (!/^postgres:\/\/postgres:postgres@127\.0\.0\.1:\d+\/postgres$/.test(dbUrl)) {
    throw new Error(`verify-seed refuses to run against non-local DB: ${dbUrl}`);
  }

  const appUrl = arg("--app-url");
  const username = arg("--username", "verifyuser");
  const email = arg("--email", "verifyuser@example.com");
  const password = arg("--password", "VerifyPass123!");

  // 1. Create the baseline user through the real Better Auth sign-up endpoint
  // so password hashing, session tables, and workspace provisioning match production.
  const signUpRes = await fetch(`${appUrl}/api/auth/sign-up/email`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: appUrl,
    },
    body: JSON.stringify({
      username,
      email,
      password,
      name: username,
    }),
  });
  if (!signUpRes.ok) {
    const body = await signUpRes.text();
    throw new Error(`Sign-up seed failed (${signUpRes.status}): ${body}`);
  }

  // Trigger workspace bootstrap by hitting /dashboard once with the returned session cookie.
  const setCookies = signUpRes.headers.getSetCookie();
  const cookieHeader = setCookies.map((c) => c.split(";")[0]).join("; ");
  const bootRes = await fetch(`${appUrl}/dashboard`, {
    headers: { cookie: cookieHeader },
    redirect: "manual",
  });
  if (bootRes.status >= 400) {
    throw new Error(`Workspace bootstrap failed (${bootRes.status})`);
  }

  const [u] = await db.select().from(user).where(eq(user.username, username));
  if (!u) throw new Error(`Seeded user ${username} not found in DB`);
  const [m] = await db.select().from(member).where(eq(member.userId, u.id));
  if (!m) throw new Error(`Seeded workspace membership for ${username} not found in DB`);
  const ctx = { db, organizationId: m.organizationId, userId: u.id };

  // 2. Seed deterministic offline instruments + daily prices so valuation works without network.
  const today = tehranDate();
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

  const foladCode = "46348559193224090";
  const toskaCode = "35425587644337450";

  await db
    .insert(instrument)
    .values([
      {
        insCode: foladCode,
        symbol: "فولاد",
        name: "فولاد مبارکه اصفهان",
        isin: "IRO1FOLD0001",
        market: "tse",
        kind: "stock",
        boardCode: "N1",
        sectorName: "فلزات اساسی",
      },
      {
        insCode: toskaCode,
        symbol: "توسکا",
        name: "صندوق درآمد ثابت توسکا",
        isin: "IRT1TOSK0001",
        market: "ifb",
        kind: "etf_fixed_income",
        boardCode: "Z1",
        sectorName: "صندوق سرمایه‌گذاری قابل معامله",
      },
    ])
    .onConflictDoNothing();

  await db
    .insert(priceDaily)
    .values([
      { insCode: foladCode, tradeDate: yesterday, closeRial: 4_800n, lastRial: 4_850n, yesterdayRial: 4_750n, verified: 1 },
      { insCode: foladCode, tradeDate: today, closeRial: 5_000n, lastRial: 5_050n, yesterdayRial: 4_800n, verified: 1 },
      { insCode: toskaCode, tradeDate: yesterday, closeRial: 24_200n, lastRial: 24_250n, yesterdayRial: 24_100n, verified: 1 },
      { insCode: toskaCode, tradeDate: today, closeRial: 24_500n, lastRial: 24_500n, yesterdayRial: 24_200n, verified: 1 },
    ])
    .onConflictDoNothing();

  // 3. Seed holders, brokers, accounts, ledger entries, and portfolios.
  const me = await createHolder(ctx, "خودم");
  const mofidBroker = await createBroker(ctx, "مفید");
  const agahBroker = await createBroker(ctx, "آگاه");

  const mofid = await createAccount(ctx, { holderId: me.id, brokerId: mofidBroker.id, label: "حساب اصلی" });
  const agah = await createAccount(ctx, { holderId: me.id, brokerId: agahBroker.id });

  await recordOpeningBalance(ctx, {
    accountId: mofid.id,
    date: yesterday,
    cashRial: 50_000_000n,
    positions: [{ insCode: foladCode, quantity: 10_000n, avgPriceRial: 4_200n }],
  });
  await recordOpeningBalance(ctx, {
    accountId: agah.id,
    date: yesterday,
    cashRial: 0n,
    positions: [
      { insCode: foladCode, quantity: 5_000n, avgPriceRial: 5_100n },
      { insCode: toskaCode, quantity: 2_000n, avgPriceRial: 24_000n },
    ],
  });
  await recordTrade(ctx, {
    accountId: mofid.id,
    side: "sell",
    insCode: foladCode,
    date: today,
    quantity: 1_000n,
    priceRial: 4_950n,
    strategyTags: ["نوسان‌گیری"],
  });

  const allPortfolio = await createPortfolio(ctx, { name: "همه‌ی دارایی‌های من", accountIds: [mofid.id, agah.id] });
  const mofidPortfolio = await createPortfolio(ctx, { name: "فقط مفید", accountIds: [mofid.id] });

  console.log(
    JSON.stringify({
      ok: true,
      username,
      organizationId: ctx.organizationId,
      jalaliDate: isoToJalali(today),
      accounts: { mofid: mofid.id, agah: agah.id },
      portfolios: { all: allPortfolio.id, mofid: mofidPortfolio.id },
    }),
  );
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error("[verify-seed] FATAL:", error);
    process.exit(1);
  },
);
