// Fills the throwaway dev database (pnpm dev:db) with two accounts and a portfolio, using live TSETMC data.
// Refuses to run against anything but the local dev database.
import { eq } from "drizzle-orm";

import { db } from "@/db";
import { member, user } from "@/db/schema";
import { isoToJalali, tehranDate } from "@/lib/dates";
import { ensureInstrument } from "@/lib/market/service";
import { liveSources } from "@/lib/market/sources";
import {
  createAccount,
  createBroker,
  createHolder,
  createPortfolio,
  recordOpeningBalance,
  recordTrade,
} from "@/lib/portfolio/service";

async function main() {
  if (!process.env.DATABASE_URL?.includes("127.0.0.1:5433")) throw new Error("dev-seed only runs against the local dev database");
  const [u] = await db.select().from(user).where(eq(user.username, "devtester"));
  const [m] = await db.select().from(member).where(eq(member.userId, u.id));
  const ctx = { db, organizationId: m.organizationId, userId: u.id };

  const folad = (await liveSources.tsetmc.search("فولاد"))[0];
  const fixed = (await liveSources.tsetmc.search("توسکا"))[0];
  for (const item of [folad, fixed]) await ensureInstrument(db, liveSources, item.insCode);

  const me = await createHolder(ctx, "خودم");
  const mofid = await createAccount(ctx, { holderId: me.id, brokerId: (await createBroker(ctx, "مفید")).id });
  const agah = await createAccount(ctx, { holderId: me.id, brokerId: (await createBroker(ctx, "آگاه")).id });
  const today = tehranDate();
  await recordOpeningBalance(ctx, {
    accountId: mofid.id,
    date: today,
    cashRial: 50_000_000n,
    positions: [{ insCode: folad.insCode, quantity: 10_000n, avgPriceRial: 4_200n }],
  });
  await recordOpeningBalance(ctx, {
    accountId: agah.id,
    date: today,
    cashRial: 0n,
    positions: [
      { insCode: folad.insCode, quantity: 5_000n, avgPriceRial: 5_100n },
      { insCode: fixed.insCode, quantity: 2_000n, avgPriceRial: 24_000n },
    ],
  });
  await recordTrade(ctx, { accountId: mofid.id, side: "sell", insCode: folad.insCode, date: today, quantity: 1_000n, priceRial: 4_950n, strategyTags: ["نوسان‌گیری"] });
  await createPortfolio(ctx, { name: "همه‌ی دارایی‌های من", accountIds: [mofid.id, agah.id] });
  await createPortfolio(ctx, { name: "فقط مفید", accountIds: [mofid.id] });
  console.log(`seeded workspace ${ctx.organizationId} on ${isoToJalali(today)}; mofid account ${mofid.id}`);
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
