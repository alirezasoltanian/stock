"use client"

import { createToaster, Toast, ToastDescription, ToastRegion, ToastTitle } from "@ui-sdk/react/toast"
import { CircleCheckIcon, OctagonXIcon } from "lucide-react"

export const toast = createToaster()

export function Toaster() {
  return (
    <ToastRegion
      toaster={toast}
      aria-label="اعلان‌ها"
      className="pointer-events-none fixed bottom-4 left-4 z-[100] flex w-88 max-w-[calc(100%-2rem)] flex-col-reverse gap-2"
    >
      {() => (
        <Toast className="group/toast pointer-events-auto flex items-center gap-2 rounded-lg border border-border bg-popover px-4 py-3 text-sm text-popover-foreground shadow-lg data-[type=error]:border-destructive/40">
          <CircleCheckIcon aria-hidden="true" className="hidden size-4 shrink-0 text-emerald-600 group-data-[type=success]/toast:block" />
          <OctagonXIcon aria-hidden="true" className="hidden size-4 shrink-0 text-destructive group-data-[type=error]/toast:block" />
          <div className="min-w-0">
            <ToastTitle className="font-medium" />
            <ToastDescription className="text-muted-foreground" />
          </div>
        </Toast>
      )}
    </ToastRegion>
  )
}
