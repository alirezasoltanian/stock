import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { member, organization, user } from "@/db/schema";
import { createTestDb } from "@/test/db";

import {
  createLinkCode,
  getLinkByBaleUser,
  getLinkForMember,
  redeemLinkCode,
  unlinkBale,
} from "./link";

let ctx: Awaited<ReturnType<typeof createTestDb>>;
const ws = () => ({ db: ctx.db, organizationId: "org", userId: "u1" });

beforeAll(async () => {
  ctx = await createTestDb();
  await ctx.db.insert(organization).values({ id: "org", name: "o", slug: "o", createdAt: new Date() });
  await ctx.db.insert(user).values({ id: "u1", name: "u", email: "u@example.test", emailVerified: false, createdAt: new Date(), updatedAt: new Date() });
  await ctx.db.insert(member).values({ id: "m1", organizationId: "org", userId: "u1", role: "owner", createdAt: new Date() });
}, 60_000);
afterAll(() => ctx.close());

describe("Bale one-time code linking", () => {
  it("binds a Bale user with a one-time code, rejects reuse, and resolves workspace role", async () => {
    const now = new Date("2026-12-01T10:00:00Z");
    const { code } = await createLinkCode(ws(), now);
    expect(code).toMatch(/^[A-Z2-9]{8}$/);

    const linked = await redeemLinkCode(
      ctx.db,
      { code: code.toLowerCase(), baleUserId: "9001", baleChatId: "9001", baleUsername: "investor" },
      new Date("2026-12-01T10:05:00Z"),
    );
    expect(linked).toMatchObject({ organizationId: "org", userId: "u1", baleUserId: "9001", baleUsername: "investor" });

    // Code cannot be reused
    await expect(
      redeemLinkCode(ctx.db, { code, baleUserId: "9999", baleChatId: "9999" }, new Date("2026-12-01T10:06:00Z")),
    ).rejects.toThrow(/نامعتبر|منقضی/);

    const resolved = await getLinkByBaleUser(ctx.db, "9001");
    expect(resolved).toMatchObject({ organizationId: "org", userId: "u1", role: "owner" });
    expect((await getLinkForMember(ws()))?.baleUserId).toBe("9001");

    await unlinkBale(ws());
    expect(await getLinkByBaleUser(ctx.db, "9001")).toBeNull();
  });

  it("rejects an expired linking code", async () => {
    const issued = new Date("2026-12-01T10:00:00Z");
    const { code } = await createLinkCode(ws(), issued);
    await expect(
      redeemLinkCode(ctx.db, { code, baleUserId: "9002", baleChatId: "9002" }, new Date("2026-12-01T10:15:00Z")),
    ).rejects.toThrow(/نامعتبر|منقضی/);
  });
});
