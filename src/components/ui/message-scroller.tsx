"use client"

import type { ReactNode } from "react"
import {
  ScrollArea,
  ScrollAreaContent,
  ScrollAreaScrollToEnd,
  ScrollAreaViewport,
} from "@ui-sdk/react/scroll-area"
import { ArrowDownIcon } from "lucide-react"

import { Button } from "@/components/ui/button"

export function MessageScroller({ children }: { children: ReactNode }) {
  return (
    <ScrollArea stickToEnd className="relative min-h-0 flex-1 overflow-hidden">
      <ScrollAreaViewport
        role="region"
        aria-label="پیام‌های گفتگو"
        className="size-full scroll-fade-b scrollbar-thin scrollbar-gutter-stable overflow-y-auto overscroll-contain"
      >
        <ScrollAreaContent className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-6 py-4">
          {children}
        </ScrollAreaContent>
      </ScrollAreaViewport>
      <ScrollAreaScrollToEnd
        render={<Button variant="secondary" size="icon-sm" />}
        aria-label="رفتن به آخرین پیام"
        className="absolute bottom-4 left-1/2 hidden -translate-x-1/2 border border-border bg-background text-foreground hover:bg-muted data-visible:inline-flex"
      >
        <ArrowDownIcon />
      </ScrollAreaScrollToEnd>
    </ScrollArea>
  )
}
