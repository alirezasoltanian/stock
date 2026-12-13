import { describe, expect, it } from "vitest";

import { navigationCommand } from "./navigation-command";

describe("explicit app commands without the gateway", () => {
  it("recognizes the portfolio navigation command", () => {
    expect(navigationCommand("ببرم صفحه پورتفولیو")).toEqual({ page: "/portfolios" });
  });

  it.each([
    "برنم توی صفحه پورتفولیو و یه دونه حساب جدید برنم باس کنم",
    "ببرم صفحه پورتفولیو و یه حساب جدید باز کن",
  ])("opens the new portfolio form and acknowledges the word account in %s", (text) => {
    expect(navigationCommand(text)).toEqual({ page: "/portfolios", newPortfolio: "account" });
  });

  it.each(["یه پورتفولیوی جدید بساز", "یه پورتفولیو جدید برام بساز"])("opens the portfolio form for %s", (text) => {
    expect(navigationCommand(text)).toEqual({
      page: "/portfolios",
      newPortfolio: "portfolio",
    });
  });

  it("opens the dashboard and passes the requested filter to its real control", () => {
    expect(navigationCommand("داشبورد رو باز کن و فیلتر رو روی امروز بذار")).toEqual({
      page: "/dashboard",
      portfolio: "امروز",
    });
  });

  it.each([
    "چطور صفحه پورتفولیو رو باز کنم؟",
    "داشبورد رو باز نکن",
    "پورتفولیو رو باز کن یا داشبورد",
    "پیشنهادها رو باز کن و فیلتر رو روی امروز بذار",
    "حساب کارگزاری جدید بساز",
    "چطور پورتفولیوی جدید بسازم؟",
    "پورتفولیو رو باز کن و حساب جدید باز نکن",
  ])("leaves %s for the conversation", (text) => {
    expect(navigationCommand(text)).toBeUndefined();
  });
});
