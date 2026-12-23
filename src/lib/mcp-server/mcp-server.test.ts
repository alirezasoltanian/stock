import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createMCPClient } from "@ai-sdk/mcp";
import { tool } from "ai";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { instrument, member, organization, user } from "@/db/schema";
import type { MarketSources } from "@/lib/market/sources";
import { saveMemory } from "@/lib/memory/service";
import { createAccount, createBroker, createHolder, recordOpeningBalance } from "@/lib/portfolio/service";
import { upsertSkill } from "@/lib/skills/service";
import { createTestDb } from "@/test/db";

import { handleMcpJsonRpcPayload } from "./protocol";
import {
  authenticateMcpBearerToken,
  createMcpAccessToken,
  deleteMcpAccessToken,
  listMcpAccessTokens,
  MCP_TOKEN_PREFIX,
  updateMcpAccessToken,
} from "./tokens";

const FOLAD = "46348559193224090";
const sources = {
  tsetmc: {
    search: async (query: string) =>
      query === "فولاد" ? [{ insCode: FOLAD, symbol: "فولاد", name: "فولاد مبارکه", market: "tse" }] : [],
    quote: async () => ({ tradeDate: "2026-12-20", closeRial: 5200n, lastRial: 5200n, yesterdayRial: 5000n }),
    indexHistory: async () => [{ tradeDate: "2026-12-20", value: "8400000" }],
    history: async () => [],
  },
  nobitex: { usdtRial: async () => 2_700_000n },
} as unknown as MarketSources;

let testDb: Awaited<ReturnType<typeof createTestDb>>;
const ownerCtx = () => ({ db: testDb.db, organizationId: "org-mcp", userId: "user-owner" });
const viewerCtx = () => ({ db: testDb.db, organizationId: "org-mcp", userId: "user-viewer" });

beforeAll(async () => {
  testDb = await createTestDb();
  const now = new Date();
  await testDb.db.insert(organization).values({ id: "org-mcp", name: "MCP Org", slug: "mcp-org", createdAt: now });
  await testDb.db.insert(user).values([
    { id: "user-owner", name: "Owner", email: "owner@example.com", emailVerified: true, createdAt: now, updatedAt: now },
    { id: "user-viewer", name: "Viewer", email: "viewer@example.com", emailVerified: true, createdAt: now, updatedAt: now },
  ]);
  await testDb.db.insert(member).values([
    { id: "m-owner", organizationId: "org-mcp", userId: "user-owner", role: "owner", createdAt: now },
    { id: "m-viewer", organizationId: "org-mcp", userId: "user-viewer", role: "viewer", createdAt: now },
  ]);
  await testDb.db.insert(instrument).values({
    insCode: FOLAD,
    symbol: "فولاد",
    name: "فولاد مبارکه",
    market: "tse",
    kind: "stock",
  });

  const holder = await createHolder(ownerCtx(), "خودم");
  const broker = await createBroker(ownerCtx(), "مفید");
  const account = await createAccount(ownerCtx(), { holderId: holder.id, brokerId: broker.id });
  await recordOpeningBalance(ownerCtx(), {
    accountId: account.id,
    date: "2026-12-19",
    cashRial: 2_500_000n,
    positions: [{ insCode: FOLAD, quantity: 1000n, avgPriceRial: 4000n }],
  });

  await saveMemory(ownerCtx(), {
    content: "سقف وزن هر سهم در سبد من ۲۵ درصد است.",
    category: "risk",
    source: "manual",
  });
  await upsertSkill(ownerCtx(), {
    name: "codal-brief",
    description: "خلاصه‌سازی سریع گزارش‌های کدال",
    body: "ابتدا codal_search را صدا بزن و نکات کلیدی گزارش را در ۳ بولت فارسی بنویس.",
    allowedTools: ["codal_search"],
  });
}, 60_000);

afterAll(() => testDb.close());

describe("MCP access tokens", () => {
  it("creates, authenticates, updates, and revokes bearer tokens without exposing hashes", async () => {
    const created = await createMcpAccessToken(ownerCtx(), {
      name: "ChatGPT Desktop",
      scope: "propose",
      includeConnectors: true,
    });

    expect(created.token.startsWith(MCP_TOKEN_PREFIX)).toBe(true);
    expect(created.record.tokenPrefix).toBe(created.token.slice(0, 16));
    expect(created.record.lastUsedAt).toBeNull();

    const listed = await listMcpAccessTokens(ownerCtx());
    expect(listed.some((t) => t.id === created.record.id)).toBe(true);

    // Invalid auth headers fail
    expect(await authenticateMcpBearerToken(testDb.db, null)).toBeNull();
    expect(await authenticateMcpBearerToken(testDb.db, "Bearer invalid")).toBeNull();

    // Valid token authenticates and updates lastUsedAt
    const authed = await authenticateMcpBearerToken(testDb.db, `Bearer ${created.token}`);
    expect(authed).not.toBeNull();
    expect(authed?.scope).toBe("propose");
    expect(authed?.ctx.organizationId).toBe("org-mcp");

    const afterUse = (await listMcpAccessTokens(ownerCtx())).find((t) => t.id === created.record.id);
    expect(afterUse?.lastUsedAt).not.toBeNull();

    // Disabling token immediately blocks auth
    await updateMcpAccessToken(ownerCtx(), created.record.id, { enabled: false });
    expect(await authenticateMcpBearerToken(testDb.db, `Bearer ${created.token}`)).toBeNull();

    await deleteMcpAccessToken(ownerCtx(), created.record.id);
  });

  it("clamps a viewer's propose token down to read-only scope", async () => {
    const created = await createMcpAccessToken(viewerCtx(), {
      name: "Viewer Client",
      scope: "propose",
      includeConnectors: false,
    });
    const authed = await authenticateMcpBearerToken(testDb.db, `Bearer ${created.token}`);
    expect(authed?.scope).toBe("read");
    expect(authed?.role).toBe("viewer");

    await deleteMcpAccessToken(ownerCtx(), created.record.id);
  });
});

describe("MCP Streamable HTTP protocol handler", () => {
  it("handles initialize, notifications, read vs propose scoping, prompts, resources, and connector bridging", async () => {
    const init = (await handleMcpJsonRpcPayload(
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } },
      { ctx: ownerCtx(), sources, scope: "read", includeConnectors: false },
    )) as { result: { protocolVersion: string; serverInfo: { name: string }; instructions: string } };
    expect(init).toMatchObject({
      jsonrpc: "2.0",
      id: 1,
      result: {
        protocolVersion: "2025-06-18",
        serverInfo: { name: "stock-assistant" },
        instructions: expect.stringContaining("در گفتگوهای غیرمرتبط"),
      },
    });
    // Initialize stays lightweight and does not inject workspace memory into unrelated chats
    expect(init.result.instructions).not.toContain("سقف وزن هر سهم");

    // Notification returns null (-> HTTP 202)
    const notif = await handleMcpJsonRpcPayload(
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { ctx: ownerCtx(), sources, scope: "read", includeConnectors: false },
    );
    expect(notif).toBeNull();

    // Read-only scope excludes propose tools and blocks calling them
    const readList = (await handleMcpJsonRpcPayload(
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
      { ctx: ownerCtx(), sources, scope: "read", includeConnectors: false },
    )) as { result: { tools: Array<{ name: string; annotations?: { readOnlyHint?: boolean } }> } };
    const readNames = readList.result.tools.map((t) => t.name);
    expect(readNames).toContain("portfolio_overview");
    expect(readNames).toContain("codal_search");
    expect(readNames).toContain("load_skill");
    expect(readNames).not.toContain("propose_trades");
    expect(readNames).not.toContain("import_portfolio_file");

    const blockedCall = await handleMcpJsonRpcPayload(
      { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "propose_trades", arguments: {} } },
      { ctx: ownerCtx(), sources, scope: "read", includeConnectors: false },
    );
    expect(blockedCall).toMatchObject({ error: { code: -32602 } });

    // Propose scope + bridged external connector exposes both
    const proposeList = (await handleMcpJsonRpcPayload(
      { jsonrpc: "2.0", id: 4, method: "tools/list" },
      {
        ctx: ownerCtx(),
        sources,
        scope: "propose",
        includeConnectors: true,
        loadConnectors: async () => ({
          tools: {
            mcp_codal_mcp__latest_reports: tool({
              description: "Latest Codal reports",
              inputSchema: z.object({ symbol: z.string() }),
              execute: async ({ symbol }) => ({ symbol, reports: ["صورت مالی ۱۲ ماهه"] }),
            }),
          },
          close: async () => {},
        }),
      },
    )) as { result: { tools: Array<{ name: string }> } };
    const proposeNames = proposeList.result.tools.map((t) => t.name);
    expect(proposeNames).toContain("propose_trades");
    expect(proposeNames).toContain("mcp_codal_mcp__latest_reports");

    // Calling load_skill returns instructions directly without needing an LLM
    const skillCall = (await handleMcpJsonRpcPayload(
      { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "load_skill", arguments: { name: "codal-brief" } } },
      { ctx: ownerCtx(), sources, scope: "read", includeConnectors: false },
    )) as { result: { content: Array<{ text: string }> } };
    expect(JSON.parse(skillCall.result.content[0].text)).toMatchObject({
      name: "codal-brief",
      instructions: expect.stringContaining("codal_search"),
    });

    // Prompts and resources expose workspace skills and memory
    const prompts = (await handleMcpJsonRpcPayload(
      { jsonrpc: "2.0", id: 6, method: "prompts/list" },
      { ctx: ownerCtx(), sources, scope: "read", includeConnectors: false },
    )) as { result: { prompts: Array<{ name: string }> } };
    expect(prompts.result.prompts.map((p) => p.name)).toContain("skill_codal-brief");

    const rulesPrompt = (await handleMcpJsonRpcPayload(
      { jsonrpc: "2.0", id: 61, method: "prompts/get", params: { name: "stock_advisor_rules" } },
      { ctx: ownerCtx(), sources, scope: "read", includeConnectors: false },
    )) as { result: { messages: Array<{ content: { text: string } }> } };
    expect(rulesPrompt.result.messages[0].content.text).toContain("سقف وزن هر سهم");

    const memResource = (await handleMcpJsonRpcPayload(
      { jsonrpc: "2.0", id: 7, method: "resources/read", params: { uri: "stock://advisor/memory" } },
      { ctx: ownerCtx(), sources, scope: "read", includeConnectors: false },
    )) as { result: { contents: Array<{ text: string }> } };
    expect(memResource.result.contents[0].text).toContain("سقف وزن هر سهم");
  });

  it("interoperates end-to-end with @ai-sdk/mcp Streamable HTTP client", async () => {
    const created = await createMcpAccessToken(ownerCtx(), {
      name: "AI SDK MCP Client Test",
      scope: "read",
      includeConnectors: false,
    });

    const server = createServer(async (req, res) => {
      if (req.method === "GET") {
        res.writeHead(405, { Allow: "POST, DELETE" }).end();
        return;
      }
      if (req.method === "DELETE") {
        res.writeHead(204).end();
        return;
      }
      const authed = await authenticateMcpBearerToken(testDb.db, req.headers.authorization ?? null);
      if (!authed) {
        res.writeHead(401, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "unauthorized" }));
        return;
      }
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const out = await handleMcpJsonRpcPayload(body, {
        ctx: authed.ctx,
        sources,
        scope: authed.scope,
        includeConnectors: authed.includeConnectors,
      });
      if (out === null) {
        res.writeHead(202).end();
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(out));
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const port = (server.address() as AddressInfo).port;
    const client = await createMCPClient({
      transport: {
        type: "http",
        url: `http://127.0.0.1:${port}/api/mcp`,
        headers: { Authorization: `Bearer ${created.token}` },
      },
    });

    try {
      const tools = await client.tools();
      expect(Object.keys(tools)).toContain("portfolio_overview");
      const exec = tools.portfolio_overview.execute as (input: object, opts: object) => Promise<{
        content: Array<{ type: string; text: string }>;
      }>;
      const response = await exec({}, { toolCallId: "e2e-1", messages: [] });
      const parsed = JSON.parse(response.content[0].text);
      expect(parsed).toMatchObject({
        scope: "همه‌ی حساب‌ها",
        cashRial: "2500000",
        holdings: [{ symbol: "فولاد", quantity: "1000", closeRial: "5200" }],
      });
    } finally {
      await client.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await deleteMcpAccessToken(ownerCtx(), created.record.id);
    }
  });
});
