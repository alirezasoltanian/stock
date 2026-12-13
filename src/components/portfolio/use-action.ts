"use client";

import { useTransition } from "react";
import { toast } from "@/components/ui/toast";

import type { ActionResult } from "@/app/(app)/portfolio-actions";

/** Runs a server action, shows a toast, and calls `onDone` when it succeeded. */
export function useAction() {
  const [pending, startTransition] = useTransition();

  const execute = (action: () => Promise<ActionResult>, { success, onDone }: { success: string; onDone?: () => void }) =>
    startTransition(async () => {
      const result = await action();
      if (result.ok) {
        toast.success(success);
        onDone?.();
      } else {
        toast.error(result.error);
      }
    });

  return { pending, execute };
}
