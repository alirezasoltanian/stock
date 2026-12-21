"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { toast } from "@/components/ui/toast";

import type { ActionResult } from "@/app/(app)/portfolio-actions";

/** Runs a server action, shows a toast, and calls `onDone` when it succeeded. */
export function useAction() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const execute = <T extends ActionResult<Record<string, unknown>>>(
    action: () => Promise<T>,
    { success, onDone }: { success: string; onDone?: (result: Extract<T, { ok: true }>) => void },
  ) =>
    startTransition(async () => {
      const result = await action();
      if (result.ok) {
        toast.success(success);
        onDone?.(result as Extract<T, { ok: true }>);
        router.refresh();
      } else {
        toast.error(result.error);
      }
    });

  return { pending, execute };
}
