import { tool } from "ai";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { organization, user } from "@/db/schema";
import { createTestDb } from "@/test/db";

import { decryptJson, encryptJson } from "./crypto";
import {
  createConnector,
  discoverConnectorTools,
  listConnectors,
  loadWorkspaceMcpTools,
  updateConnectorPolicy,
  type McpClientFactory,
} from "./service";

const TEST_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

let ctx: Awaited<ReturnType<typeof createTestDb>>;
const ws = () => ({ db: ctx.db, organizationId: "org", userId: "u1" });

beforeAll(async () => {
  process.env.ENCRYPTION_KEY = TEST_KEY;
  ctx = await createTestDb();
  await ctx.db.insert(organization).values([
    { id: "org", name: "o", slug: "o", createdAt: new Date() },
    { id: "other", name: "x", slug: "x", createdAt: new Date() },
  ]);
  await ctx.db.insert(user).values({ id: "u1", name: "u", email: "u@example.test", emailVerified: false, createdAt: new Date(), updatedAt: new Date() });
}, 60_000);
afterAll(() => ctx.close());

describe("AES-256-GCM secret encryption", () => {
  it("encrypts headers with a fresh IV, round-trips cleanly, and rejects tampered ciphertext", () => {
    const a = encryptJson({ Authorization: "Bearer secret-token" }, TEST_KEY);
    const b = encryptJson({ Authorization: "Bearer secret-token" }, TEST_KEY);
    expect(a).not.toBe(b);
    expect(a).not.toContain("secret-token");
    expect(decryptJson<Record<string, string>>(a, TEST_KEY)).toEqual({ Authorization: "Bearer secret-token" });

    const tampered = `${a.slice(0, -2)}00`;
    expect(() => decryptJson(tampered, TEST_KEY)).toThrow(/decrypt|auth|invalid/i);
  });
});

const fakeFactory: McpClientFactory = async ({ headers }) => ({
  tools: async () => ({
    search_codal: tool({
      description: `Search Codal (auth=${headers?.Authorization ?? "none"})`,
      inputSchema: z.object({}),
      execute: async () => ({ ok: true }),
    }),
    dangerous_write: tool({
      description: "Write something",
      inputSchema: z.object({}),
      execute: async () => ({ ok: true }),
    }),
  }),
  close: async () => {},
});

describe("MCP connector manager", () => {

  it("encrypts headers at rest, discovers tools, enforces per-tool policy, and namespaces tools with deferLoading", async () => {
    const created = await createConnector(ws(), {
      name: "کدال MCP",
      slug: "codal",
      transport: "http",
      url: "http://codal-mcp:8000/mcp",
      headers: { Authorization: "Bearer my-key" },
    });

    const listed = await listConnectors(ws());
    expect(listed[0]).toMatchObject({ id: created.id, slug: "codal", hasHeaders: true });
    expect("encryptedHeaders" in listed[0]).toBe(false);

    const discovered = await discoverConnectorTools(ws(), created.id, fakeFactory);
    expect(discovered.map((t) => t.name)).toEqual(["search_codal", "dangerous_write"]);

    // Disable dangerous_write via per-tool policy
    await updateConnectorPolicy(ws(), created.id, { toolPolicies: { dangerous_write: "disabled" } });

    const loaded = await loadWorkspaceMcpTools(ws(), fakeFactory);
    try {
      expect(Object.keys(loaded.tools)).toEqual(["mcp_codal_search_codal"]);
      expect(loaded.tools.mcp_codal_search_codal.description).toContain("Bearer my-key");
      expect((loaded.tools.mcp_codal_search_codal as { deferLoading?: boolean }).deferLoading).toBe(true);
    } finally {
      await loaded.close();
    }

    // Isolated by workspace
    const otherLoaded = await loadWorkspaceMcpTools({ ...ws(), organizationId: "other" }, fakeFactory);
    expect(Object.keys(otherLoaded.tools)).toEqual([]);
    await otherLoaded.close();
  });

  it("rejects non-HTTP and cloud-metadata SSRF URLs", async () => {
    await expect(
      createConnector(ws(), { name: "bad", slug: "bad1", transport: "http", url: "file:///etc/passwd" }),
    ).rejects.toThrow(/http/i);
    await expect(
      createConnector(ws(), { name: "ssrf", slug: "bad2", transport: "http", url: "http://169.254.169.254/latest/meta-data" }),
    ).rejects.toThrow(/مجاز|آدرس/);
  });
});
