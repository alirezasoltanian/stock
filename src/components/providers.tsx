"use client";

import { DirectionProvider } from "@base-ui/react/direction-provider";

import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <DirectionProvider direction="rtl">
      <TooltipProvider>
        {children}
        <Toaster position="bottom-left" dir="rtl" richColors />
      </TooltipProvider>
    </DirectionProvider>
  );
}
