import { describe, expect, it } from "vitest";

import { chatDirectivesSchema, extractDirectivesFromValue } from "./directives";

describe("extractDirectivesFromValue", () => {
  it("extracts skills, commands, connectors, symbols, and workspace context", () => {
    const result = extractDirectivesFromValue([
      { type: "skill", value: "skill:technical-analysis", label: "technical-analysis", data: { kind: "skill" } },
      " وضعیت ",
      { type: "symbol", value: "symbol:46348559193224090", label: "فولاد", data: { kind: "symbol", description: "فولاد مبارکه اصفهان" } },
      " را با ",
      { type: "connector", value: "mcp:iran_bourse", label: "بورس ایران", data: { kind: "connector" } },
      " و ",
      { type: "portfolio", value: "portfolio:p1", label: "پورتفوی اصلی", data: { kind: "portfolio" } },
      " و ",
      { type: "rules", value: "rules:personal", label: "قواعد شخصی", data: { kind: "rules" } },
      " بررسی کن",
    ]);

    expect(result.localAction).toBeUndefined();
    expect(result.text).toBe("/technical-analysis وضعیت @فولاد را با @بورس ایران و @پورتفوی اصلی و @قواعد شخصی بررسی کن");
    expect(result.directives).toEqual({
      skills: ["technical-analysis"],
      connectors: [{ slug: "iran_bourse", name: "بورس ایران" }],
      symbols: [{ insCode: "46348559193224090", symbol: "فولاد", name: "فولاد مبارکه اصفهان" }],
      portfolios: [{ id: "p1", name: "پورتفوی اصلی" }],
      includeRules: true,
    });
    expect(chatDirectivesSchema.safeParse(result.directives).success).toBe(true);
  });

  it("marks /new as a local action instead of a server command", () => {
    const result = extractDirectivesFromValue([
      { type: "command", value: "cmd:new", label: "گفتگوی تازه", data: { kind: "command" } },
    ]);

    expect(result.localAction).toBe("new-conversation");
    expect(result.directives).toBeUndefined();
  });

  it("returns undefined directives for plain text messages", () => {
    const result = extractDirectivesFromValue(["   سلام قیمت فولاد چنده؟   "]);
    expect(result.text).toBe("سلام قیمت فولاد چنده؟");
    expect(result.directives).toBeUndefined();
  });
});
