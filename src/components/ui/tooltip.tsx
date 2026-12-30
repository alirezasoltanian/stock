"use client"
import type * as React from "react"

import {
  Tooltip as TooltipPrimitiveRoot,
  TooltipArrow as TooltipPrimitiveArrow,
  TooltipContent as TooltipPrimitivePopup,
  TooltipTrigger as TooltipPrimitiveTrigger,
} from "@ui-sdk/react/tooltip"
import { cn } from "cn"

function Tooltip({ ...props }: React.ComponentProps<typeof TooltipPrimitiveRoot>) {
  return <TooltipPrimitiveRoot data-slot="tooltip" {...props} />
}

function TooltipTrigger({ ...props }: React.ComponentProps<typeof TooltipPrimitiveTrigger>) {
  return <TooltipPrimitiveTrigger data-slot="tooltip-trigger" {...props} />
}

function TooltipContent({
  className,
  side = "top",
  sideOffset = 4,
  align = "center",
  alignOffset = 0,
  children,
  ...props
}: React.PropsWithChildren<Omit<React.ComponentProps<typeof TooltipPrimitivePopup>, "children">>) {
  return (
    <TooltipPrimitivePopup
      data-slot="tooltip-content"
      side={side}
      sideOffset={sideOffset}
      align={align}
      alignOffset={alignOffset}
      className={cn(
        "z-50 hidden data-open:inline-flex data-ending-style:inline-flex w-fit max-w-xs items-center gap-1.5 rounded-md bg-foreground px-3 py-1.5 text-start text-xs leading-relaxed font-normal whitespace-normal text-background has-data-[slot=kbd]:pe-1.5 **:data-[slot=kbd]:relative **:data-[slot=kbd]:isolate **:data-[slot=kbd]:z-50 **:data-[slot=kbd]:rounded-sm transition-opacity duration-100 ease-out data-starting-style:opacity-0 data-ending-style:opacity-0 data-ending-style:duration-50 data-instant:data-open:transition-none data-instant:data-starting-style:opacity-100 motion-reduce:transition-none",
        className
      )}
      {...props}
    >
      {children}
      <TooltipPrimitiveArrow className="z-50 size-2.5 translate-y-[calc(-50%-2px)] rotate-45 rounded-[2px] bg-foreground fill-foreground data-[side=bottom]:top-1 data-[side=inline-end]:top-1/2! data-[side=inline-end]:-start-1 data-[side=inline-end]:-translate-y-1/2 data-[side=inline-start]:top-1/2! data-[side=inline-start]:-end-1 data-[side=inline-start]:-translate-y-1/2 data-[side=left]:top-1/2! data-[side=left]:-right-1 data-[side=left]:-translate-y-1/2 data-[side=right]:top-1/2! data-[side=right]:-left-1 data-[side=right]:-translate-y-1/2 data-[side=top]:-bottom-2.5" />
    </TooltipPrimitivePopup>
  )
}

export { Tooltip, TooltipTrigger, TooltipContent }
