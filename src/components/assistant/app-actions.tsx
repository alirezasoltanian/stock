"use client";

import { createAgent } from "@ui-sdk/react/agent";
import { createDialogController } from "@ui-sdk/react/dialog";
import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { z } from "zod";

import {
  appActionDescription, appActionInput, appActionName, assistantPages, dashboardScopeLabel,
  type AppActionResult, type RunAppAction,
} from "@/lib/agent/app-actions";

async function waitFor(check: () => boolean, signal?: AbortSignal) {
  const deadline = Date.now() + 10_000;
  for (;;) {
    if (signal?.aborted) return false;
    if (check()) return true;
    if (Date.now() >= deadline) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return false;
}

const dashboard = () => document.querySelector<HTMLElement>("[data-dashboard-scope]");
const portfolioControls = () => document.querySelector<HTMLElement>("[data-portfolio-create]");
const portfolioDialogOpen = () => window.location.pathname === "/portfolios" &&
  document.querySelector("[data-new-portfolio-dialog][data-open]") !== null;
const normalize = (label: string) => label.trim().replace(/ي/g, "ی").replace(/ك/g, "ک").replace(/‌/g, " ").replace(/\s+/g, " ");

type PortfolioDialogController = ReturnType<typeof createDialogController<unknown, string>>;
const NewPortfolioController = createContext<PortfolioDialogController | undefined>(undefined);

export function useNewPortfolioController() {
  return useContext(NewPortfolioController);
}

export function createAppActions(navigate: (page: string) => void, portfolioDialog: Pick<PortfolioDialogController, "setOpen">): RunAppAction {
  const agent = createAgent({
    allow: (step) => !step.confirm && window.location.pathname === "/dashboard" &&
      step.label === dashboardScopeLabel && step.action === "setValue",
  });
  let running = false;

  return async (input, signal) => {
    const parsed = appActionInput.safeParse(input);
    if (!parsed.success) return { filter: "درخواست تغییر نما نامعتبر است." };
    const { portfolio, newPortfolio } = parsed.data;
    const page = newPortfolio ? "/portfolios" : parsed.data.page;
    if (signal?.aborted) return { filter: "درخواست متوقف شد." };
    if (running) return { filter: "تغییر نمای دیگری در حال انجام است." };
    running = true;
    const result: AppActionResult = {};
    try {
      if (page) {
        if (window.location.pathname !== page) navigate(page);
        const reached = await waitFor(() => window.location.pathname === page && (!newPortfolio || portfolioControls() !== null), signal);
        result.navigation = reached ? `صفحهٔ «${assistantPages[page]}» باز شد.` : `صفحهٔ «${assistantPages[page]}» باز نشد.`;
        if (!reached) return { ...result, retry: parsed.data };
      }
      if (newPortfolio) {
        const availability = portfolioControls()?.dataset.portfolioCreate;
        if (availability === "read-only") {
          return { ...result, dialog: "مجوز ساخت پورتفولیو در این فضای کاری را ندارید." };
        }
        if (availability === "no-accounts") {
          return { ...result, dialog: "فرم پورتفولیوی جدید پس از ثبت اولین حساب کارگزاری در دسترس است." };
        }
        const requested = await waitFor(() =>
          window.location.pathname !== "/portfolios" || portfolioDialogOpen() || portfolioDialog.setOpen(true), signal);
        const opened = requested && await waitFor(() =>
          window.location.pathname !== "/portfolios" || portfolioDialogOpen(), signal);
        if (!opened || !portfolioDialogOpen()) {
          return { ...result, dialog: "فرم «پورتفولیوی جدید» باز نشد.", retry: parsed.data };
        }
        const clarification = newPortfolio === "account" ? "گفتید «حساب جدید». این فرم برای ساخت پورتفولیو، یعنی مجموعه‌ای از حساب‌های کارگزاری، است. " : "";
        return { ...result, dialog: `${clarification}فرم «پورتفولیوی جدید» باز شد. چه نامی برای پورتفولیو انتخاب می‌کنید؟` };
      }
      if (!portfolio) return result.navigation ? result : { filter: "نام صفحه یا گزینهٔ فیلتر را مشخص کنید." };
      if (window.location.pathname !== "/dashboard") {
        return { ...result, filter: "فیلتر پورتفولیو در داشبورد قرار دارد.", retry: { page: "/dashboard", portfolio } };
      }
      const ready = await waitFor(() => window.location.pathname !== "/dashboard" || dashboard() !== null, signal);
      if (!ready || window.location.pathname !== "/dashboard") {
        return { ...result, filter: "فیلتر داشبورد در دسترس نبود.", retry: { portfolio } };
      }
      if (dashboard()?.dataset.dashboardScope === "") {
        return { ...result, filter: "پس از ثبت حساب کارگزاری، فیلتر پورتفولیو در داشبورد در دسترس است." };
      }
      const found = await agent.query({ within: dashboardScopeLabel });
      if (signal?.aborted) return { ...result, filter: "تغییر فیلتر متوقف شد.", retry: { portfolio } };
      const control = Array.isArray(found) ? found.find((item) => item.label === dashboardScopeLabel && !item.offPage) : undefined;
      const choices = (control?.items ?? []).flatMap(({ value, label }) =>
        typeof value === "string" && typeof label === "string" ? [{ value, label }] : [],
      );
      if (!control || choices.length === 0) {
        return { ...result, filter: "فیلتر در دسترس نبود. می‌توانید آن را با «کدام دارایی‌ها» تنظیم کنید.", retry: { portfolio } };
      }
      const target = normalize(portfolio);
      const exact = choices.filter(({ value, label }) => value === portfolio || normalize(label) === target);
      const matches = exact.length ? exact : choices.filter(({ label }) =>
        (` ${normalize(label)} `).includes(` ${target} `),
      );
      if (matches.length !== 1) {
        return { ...result, filter: matches.length ? "کدام گزینه را می‌خواهید؟" : `گزینهٔ «${portfolio}» در فیلتر نیست. کدام گزینه را می‌خواهید؟`, choices };
      }
      const choice = matches[0];
      if (dashboard()?.dataset.dashboardScope !== choice.value) {
        const change = await agent.act({ steps: [{ ref: control.ref, action: "setValue", args: [choice.value] }] }, { signal });
        const applied = change.ok && await waitFor(() =>
          window.location.pathname !== "/dashboard" || dashboard()?.dataset.dashboardScope === choice.value, signal);
        if (!applied || window.location.pathname !== "/dashboard") {
          return { ...result, filter: "فیلتر اعمال نشد. می‌توانید آن را با «کدام دارایی‌ها» تنظیم کنید.", retry: { portfolio: choice.value } };
        }
      }
      return { ...result, filter: `فیلتر روی «${choice.label}» است.` };
    } finally {
      running = false;
    }
  };
}

type ModelContext = {
  registerTool(tool: {
    name: string;
    description: string;
    inputSchema: unknown;
    execute: (input: unknown, options?: { signal?: AbortSignal }) => Promise<{ content: { type: "text"; text: string }[] }>;
  }, options: { signal: AbortSignal }): void | Promise<void>;
  unregisterTool?(name: string): void;
};

const AppActions = createContext<RunAppAction | null>(null);

export function useAppActions() {
  return useContext(AppActions);
}

export function AppActionsProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [portfolioDialog] = useState(() => createDialogController());
  const [run] = useState<RunAppAction>((): RunAppAction => {
    const navigate = (page: string) => router.push(page);
    let execute: RunAppAction | undefined;
    return (input, signal) => (execute ??= createAppActions(navigate, portfolioDialog))(input, signal);
  });
  useWebMcp(run);
  return (
    <AppActions.Provider value={run}>
      <NewPortfolioController.Provider value={portfolioDialog}>{children}</NewPortfolioController.Provider>
    </AppActions.Provider>
  );
}

function useWebMcp(run: RunAppAction) {
  useEffect(() => {
    const context = (document as Document & { modelContext?: ModelContext }).modelContext ??
      (navigator as Navigator & { modelContext?: ModelContext }).modelContext;
    if (!context?.registerTool) return;
    const registration = new AbortController();
    void (async () => {
      try {
        await context.registerTool({
          name: appActionName,
          description: appActionDescription,
          inputSchema: z.toJSONSchema(appActionInput),
          execute: async (input, options) => ({
            content: [{ type: "text", text: JSON.stringify(await run(input, options?.signal)) }],
          }),
        }, { signal: registration.signal });
      } catch {
        if (!registration.signal.aborted) console.warn("WebMCP tool registration failed.");
      }
    })();
    return () => {
      registration.abort();
      context.unregisterTool?.(appActionName);
    };
  }, [run]);
}
