import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { brokerageAccount, broker, holder, ledgerEntry, organization } from "@/db/schema";
import { createTestDb } from "@/test/db";

let ctx: Awaited<ReturnType<typeof createTestDb>>;

beforeAll(async () => {
  ctx = await createTestDb();
}, 60_000);
afterAll(() => ctx.close());

describe("ledger table", () => {
  it("refuses to update or delete recorded entries (ADR 0001)", async () => {
    const { db } = ctx;
    await db.insert(organization).values({ id: "org", name: "o", slug: "o", createdAt: new Date() });
    const [h] = await db.insert(holder).values({ organizationId: "org", name: "me" }).returning();
    const [b] = await db.insert(broker).values({ organizationId: "org", name: "مفید" }).returning();
    const [a] = await db.insert(brokerageAccount).values({ organizationId: "org", holderId: h.id, brokerId: b.id }).returning();
    const [entry] = await db
      .insert(ledgerEntry)
      .values({ organizationId: "org", accountId: a.id, kind: "deposit", occurredOn: "2026-11-13", amountRial: 1000n })
      .returning();

    await expect(db.update(ledgerEntry).set({ amountRial: 1n }).where(eq(ledgerEntry.id, entry.id))).rejects.toMatchObject({ cause: { message: expect.stringMatching(/append-only/) } });
    await expect(db.delete(ledgerEntry).where(eq(ledgerEntry.id, entry.id))).rejects.toMatchObject({ cause: { message: expect.stringMatching(/append-only/) } });
    const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(ledgerEntry);
    expect(count).toBe(1);
  });

  it("requires a reversal to name the entry it reverses", async () => {
    const { db } = ctx;
    const [a] = await db.select().from(brokerageAccount).limit(1);
    await expect(
      db.insert(ledgerEntry).values({ organizationId: "org", accountId: a.id, kind: "reversal", occurredOn: "2026-11-13" }),
    ).rejects.toMatchObject({ cause: { message: expect.stringMatching(/ledger_reversal_target/) } });
  });
});
