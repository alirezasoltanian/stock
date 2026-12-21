import { z } from "zod";

export const assistantPages = {
  "/dashboard": "داشبورد",
  "/portfolios": "پورتفولیوها",
  "/sources": "منابع سرمایه",
  "/proposals": "پیشنهادها",
  "/journal": "ژورنال و قواعد",
  "/channels": "کانال‌ها و شاخه‌ها",
  "/assistant": "گفتگوها",
  "/settings": "تنظیمات",
} as const;

export const dashboardScopeLabel = "کدام دارایی‌ها";
export const newPortfolioTitle = "پورتفولیوی جدید";
export const appActionName = "change_app_view";
export const appActionDescription =
  "Open an app page, open the New Portfolio dialog, or change the dashboard portfolio filter, only on an explicit user command. Set newPortfolio to 'portfolio' when the user asks for a new portfolio, or 'account' when they say new account in the context of creating a named portfolio on the portfolios page. This only opens the dialog. An explicit brokerage account is a different entity. The dashboard has no date filter. Pass unavailable filter options unchanged so the result shows the available choices. A filter without a page applies only on the current dashboard.";

export const appActionInput = z.object({
  page: z.enum(["/dashboard", "/portfolios", "/sources", "/proposals", "/journal", "/channels", "/assistant", "/settings"]).optional(),
  portfolio: z.string().trim().min(1).max(200).optional(),
  newPortfolio: z.enum(["portfolio", "account"]).optional(),
}).strict();

export const appActionResult = z.object({
  navigation: z.string().optional(),
  filter: z.string().optional(),
  dialog: z.string().optional(),
  choices: z.array(z.object({ value: z.string(), label: z.string() })).optional(),
  retry: appActionInput.optional(),
});

export type AppActionResult = z.infer<typeof appActionResult>;
export type RunAppAction = (input: unknown, signal?: AbortSignal) => Promise<AppActionResult>;
