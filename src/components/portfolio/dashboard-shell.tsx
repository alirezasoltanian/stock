"use client";

import { createContext, useContext, useTransition, type ReactNode, type TransitionStartFunction } from "react";

type DashboardScopeTransition = {
  isPending: boolean;
  startTransition: TransitionStartFunction;
};

const DashboardScopeContext = createContext<DashboardScopeTransition | null>(null);

export function useDashboardScopeTransition(): DashboardScopeTransition {
  const ctx = useContext(DashboardScopeContext);
  const [localPending, localStart] = useTransition();
  return ctx ?? { isPending: localPending, startTransition: localStart };
}

export function DashboardShell({ children }: { children: ReactNode }) {
  const [isPending, startTransition] = useTransition();

  return (
    <DashboardScopeContext.Provider value={{ isPending, startTransition }}>
      <div className="flex flex-col gap-6">{children}</div>
    </DashboardScopeContext.Provider>
  );
}

export function DashboardBody({ children }: { children: ReactNode }) {
  const { isPending } = useDashboardScopeTransition();

  return (
    <div
      data-pending={isPending ? "" : undefined}
      aria-busy={isPending || undefined}
      className="flex flex-col gap-6 transition-opacity duration-150 data-pending:opacity-60"
    >
      {children}
    </div>
  );
}
