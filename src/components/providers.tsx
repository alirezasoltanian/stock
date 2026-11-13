"use client";

import { DirectionProvider } from "@base-ui/react/direction-provider";

import { TooltipProvider } from "@/components/ui/tooltip";

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <DirectionProvider direction="rtl">
      <TooltipProvider>{children}</TooltipProvider>
    </DirectionProvider>
  );
}
