"use client"

import * as React from "react"
import {
  createToaster,
  Toast as ToastPrimitive,
  ToastAction as ToastPrimitiveAction,
  ToastClose as ToastPrimitiveClose,
  ToastDescription as ToastPrimitiveDescription,
  ToastRegion as ToastPrimitiveRegion,
  ToastTitle as ToastPrimitiveTitle,
} from "@ui-sdk/react/toast"
import { cn } from "cn"
import {
  CircleCheckIcon,
  InfoIcon,
  Loader2Icon,
  OctagonXIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react"

import { Button } from "@/components/ui/button"

const toast = createToaster()

function ToastIcon({ type }: { type: string | undefined }) {
  let icon: React.ReactNode = null

  if (type === "success") {
    icon = <CircleCheckIcon aria-hidden="true" className="text-emerald-600 dark:text-emerald-400" />
  } else if (type === "info") {
    icon = <InfoIcon aria-hidden="true" className="text-sky-600 dark:text-sky-400" />
  } else if (type === "warning") {
    icon = <TriangleAlertIcon aria-hidden="true" className="text-amber-600 dark:text-amber-400" />
  } else if (type === "error") {
    icon = <OctagonXIcon aria-hidden="true" className="text-destructive" />
  } else if (type === "loading") {
    icon = <Loader2Icon aria-hidden="true" className="animate-spin text-muted-foreground" />
  }

  if (!icon) return null

  return (
    <span
      data-slot="toast-icon"
      className="shrink-0 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4"
    >
      {icon}
    </span>
  )
}

function Toast({ className, ...props }: React.ComponentProps<typeof ToastPrimitive>) {
  return (
    <ToastPrimitive
      className={cn(
        "group/toast pointer-events-auto absolute inset-x-0 bottom-0 z-[calc(1000-var(--toast-index,0))] w-full origin-bottom rounded-2xl border border-border bg-popover text-popover-foreground shadow-lg will-change-transform outline-none select-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[type=error]:border-destructive/40",
        "[--gap:0.75rem] [--height:var(--toast-front-height,var(--toast-height,0px))] [--offset-y:calc(var(--toast-offset,0px)*-1-var(--toast-index,0)*var(--gap)+var(--toast-swipe-y,0px))] [--peek:0.75rem] [--scale:calc(max(0,1-(var(--toast-index,0)*0.08)))] [--shrink:calc(1-var(--scale))]",
        "h-(--toast-front-height,auto) data-front:h-(--toast-height,auto) [transform:translateX(var(--toast-swipe-x,0px))_translateY(calc(var(--toast-swipe-y,0px)-(var(--toast-index,0)*var(--peek))-(var(--shrink)*var(--height))))_scale(var(--scale))]",
        "[transition:transform_500ms_cubic-bezier(0.22,1,0.36,1),opacity_400ms_ease,height_200ms_cubic-bezier(0.22,1,0.36,1)] motion-reduce:[transition:opacity_150ms_ease]",
        "after:absolute after:top-full after:inset-x-0 after:h-[calc(var(--gap)+2px)] after:content-['']",
        "data-expanded:h-(--toast-height,auto) data-expanded:[transform:translateX(var(--toast-swipe-x,0px))_translateY(var(--offset-y))_scale(1)]",
        "data-swiping:transition-none",
        "data-starting-style:opacity-0 data-starting-style:transition-none data-starting-style:[transform:translateY(150%)] data-expanded:data-starting-style:[transform:translateY(150%)]",
        "[&[data-ending-style]:not([data-swipe-direction])]:opacity-0 [&[data-ending-style]:not([data-swipe-direction])]:[transform:translateY(150%)]",
        "data-ending-style:data-[swipe-direction=down]:opacity-0 data-ending-style:data-[swipe-direction=down]:[transform:translateY(calc(var(--toast-swipe-y,0px)+150%))]",
        "data-ending-style:data-[swipe-direction=up]:opacity-0 data-ending-style:data-[swipe-direction=up]:[transform:translateY(calc(var(--toast-swipe-y,0px)-150%))]",
        "data-ending-style:data-[swipe-direction=left]:opacity-0 data-ending-style:data-[swipe-direction=left]:[transform:translateX(calc(var(--toast-swipe-x,0px)-150%))_translateY(var(--offset-y))]",
        "data-ending-style:data-[swipe-direction=right]:opacity-0 data-ending-style:data-[swipe-direction=right]:[transform:translateX(calc(var(--toast-swipe-x,0px)+150%))_translateY(var(--offset-y))]",
        className,
      )}
      {...props}
    />
  )
}

function ToastContent({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="toast-content"
      className={cn(
        "flex h-full items-center gap-3 overflow-hidden p-4 transition-opacity duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] group-[:not([data-front]):not([data-expanded])]/toast:opacity-0",
        className,
      )}
      {...props}
    />
  )
}

function ToastTitle({ className, ...props }: React.ComponentProps<typeof ToastPrimitiveTitle>) {
  return <ToastPrimitiveTitle className={cn("text-sm font-medium", className)} {...props} />
}

function ToastDescription({
  className,
  ...props
}: React.ComponentProps<typeof ToastPrimitiveDescription>) {
  return (
    <ToastPrimitiveDescription
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  )
}

function ToastAction({
  className,
  render = <Button variant="outline" size="sm" />,
  ...props
}: React.ComponentProps<typeof ToastPrimitiveAction>) {
  return <ToastPrimitiveAction render={render} className={cn("shrink-0", className)} {...props} />
}

function ToastClose({
  className,
  children,
  render = <Button variant="ghost" size="icon-sm" />,
  ...props
}: React.ComponentProps<typeof ToastPrimitiveClose>) {
  return (
    <ToastPrimitiveClose
      aria-label="بستن اعلان"
      render={render}
      className={cn(
        "relative shrink-0 text-muted-foreground after:absolute after:-inset-2 after:content-[''] hover:text-foreground",
        className,
      )}
      {...props}
    >
      {children ?? <XIcon aria-hidden="true" />}
    </ToastPrimitiveClose>
  )
}

function Toaster({
  className,
  toaster = toast,
  side = "bottom",
  align = "end",
  ...props
}: Omit<React.ComponentProps<typeof ToastPrimitiveRegion>, "children">) {
  return (
    <ToastPrimitiveRegion
      toaster={toaster}
      side={side}
      align={align}
      aria-label="اعلان‌ها"
      className={cn(
        "pointer-events-none fixed inset-x-4 top-auto bottom-4 z-[100] mx-auto my-0 w-auto max-w-sm overflow-visible border-0 bg-transparent p-0 outline-none sm:inset-x-auto sm:end-4 sm:mx-0 sm:w-full",
        "h-(--toast-front-height,0px) data-expanded:h-[calc(var(--toast-stack-height,0px)+max(0,var(--toast-count,1)-1)*0.75rem)]",
        "[&>[data-slot=toast-list]]:relative [&>[data-slot=toast-list]]:m-0 [&>[data-slot=toast-list]]:h-full [&>[data-slot=toast-list]]:w-full [&>[data-slot=toast-list]]:list-none [&>[data-slot=toast-list]]:p-0",
        className,
      )}
      {...props}
    >
      {(item) => (
        <Toast>
          <ToastContent>
            <ToastIcon type={item.type} />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <ToastTitle />
              <ToastDescription />
            </div>
            <ToastAction />
            {item.dismissible !== false ? <ToastClose /> : null}
          </ToastContent>
        </Toast>
      )}
    </ToastPrimitiveRegion>
  )
}

export {
  createToaster,
  toast,
  Toast,
  ToastAction,
  ToastClose,
  ToastContent,
  ToastDescription,
  Toaster,
  ToastTitle,
}
