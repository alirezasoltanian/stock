import type { UIMessage } from "ai";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { organization, user } from "@/db/schema";
import { createTestDb } from "@/test/db";

import { createConversation, getConversation, listConversations, loadMessages, saveMessages } from "./conversations";

let ctx: Awaited<ReturnType<typeof createTestDb>>;
const me = () => ({ db: ctx.db, organizationId: "org", userId: "u1" });

const message = (id: string, role: UIMessage["role"], text: string): UIMessage => ({ id, role, parts: [{ type: "text", text }] });

beforeAll(async () => {
  ctx = await createTestDb();
  await ctx.db.insert(organization).values({ id: "org", name: "o", slug: "o", createdAt: new Date() });
  for (const id of ["u1", "u2"]) {
    await ctx.db.insert(user).values({ id, name: id, email: `${id}@example.test`, emailVerified: false, createdAt: new Date(), updatedAt: new Date() });
  }
}, 60_000);
afterAll(() => ctx.close());

describe("conversations", () => {
  it("saves messages and reads them back in order, updating a message that is saved again", async () => {
    const { id } = await createConversation(me(), "web");
    await saveMessages(me(), id, [message("m1", "user", "سلام"), message("m2", "assistant", "در حال فکر")]);
    await saveMessages(me(), id, [message("m1", "user", "سلام"), message("m2", "assistant", "سلام! چه کمکی؟")]);
    const messages = await loadMessages(me(), id);
    expect(messages.map((m) => [m.id, m.role, (m.parts[0] as { text: string }).text])).toEqual([
      ["m1", "user", "سلام"],
      ["m2", "assistant", "سلام! چه کمکی؟"],
    ]);
  });

  it("names a conversation from its first question", async () => {
    const { id } = await createConversation(me(), "web");
    await saveMessages(me(), id, [message("q1", "user", "پورتفوی من الان چقدر می‌ارزد و کدام سهم بیشترین سود را داشته؟")]);
    expect((await getConversation(me(), id)).title).toBe("پورتفوی من الان چقدر می‌ارزد و کدام سهم…");
  });

  it("keeps each member's conversations to themselves", async () => {
    const { id } = await createConversation(me(), "web");
    const other = { ...me(), userId: "u2" };
    await expect(getConversation(other, id)).rejects.toThrow(/not found/i);
    await expect(saveMessages(other, id, [message("x", "user", "hi")])).rejects.toThrow(/not found/i);
    expect((await listConversations(other)).map((c) => c.id)).not.toContain(id);
    expect((await listConversations(me())).map((c) => c.id)).toContain(id);
  });
});
