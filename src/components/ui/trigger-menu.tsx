"use client"

import * as React from "react"
import {
  TriggerMenu as TriggerMenuPrimitive,
  TriggerMenuContent as TriggerMenuPrimitiveContent,
  TriggerMenuEmpty as TriggerMenuPrimitiveEmpty,
  TriggerMenuGroup as TriggerMenuPrimitiveGroup,
  TriggerMenuGroupLabel as TriggerMenuPrimitiveGroupLabel,
  TriggerMenuHint as TriggerMenuPrimitiveHint,
  TriggerMenuInput as TriggerMenuPrimitiveInput,
  TriggerMenuItem as TriggerMenuPrimitiveItem,
  TriggerMenuItemIcon as TriggerMenuPrimitiveItemIcon,
  TriggerMenuList as TriggerMenuPrimitiveList,
  TriggerMenuSeparator as TriggerMenuPrimitiveSeparator,
  TriggerMenuStatus as TriggerMenuPrimitiveStatus,
  createTriggerMenuController,
  type TriggerDefinition,
  type TriggerMenuDataItem,
} from "@ui-sdk/react/trigger-menu"
import { cn } from "cn"

const TriggerMenu = TriggerMenuPrimitive

function TriggerMenuInput({
  className,
  ...props
}: React.ComponentProps<typeof TriggerMenuPrimitiveInput>) {
  return (
    <TriggerMenuPrimitiveInput
      data-slot="trigger-menu-input"
      className={cn(
        "flex field-sizing-content min-h-16 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-base transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 md:text-sm dark:bg-input/30",
        className
      )}
      {...props}
    />
  )
}

function TriggerMenuContent({
  className,
  side = "top",
  align = "start",
  sideOffset = 8,
  ...props
}: React.ComponentProps<typeof TriggerMenuPrimitiveContent>) {
  return (
    <TriggerMenuPrimitiveContent
      data-slot="trigger-menu-content"
      side={side}
      align={align}
      sideOffset={sideOffset}
      className={cn(
        "z-50 max-h-80 w-(--anchor-width) max-w-[min(36rem,calc(100vw-2rem))] min-w-64 origin-(--transform-origin) overflow-hidden rounded-xl bg-popover p-1.5 text-sm text-popover-foreground shadow-lg ring-1 ring-foreground/10 outline-hidden transition-[opacity,scale] duration-100 ease-out data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0 motion-reduce:transition-none",
        className
      )}
      {...props}
    />
  )
}

function TriggerMenuList({
  className,
  ...props
}: React.ComponentProps<typeof TriggerMenuPrimitiveList>) {
  return (
    <TriggerMenuPrimitiveList
      data-slot="trigger-menu-list"
      className={cn(
        "no-scrollbar max-h-68 scroll-py-1 overflow-x-hidden overflow-y-auto outline-none aria-busy:opacity-65",
        className
      )}
      {...props}
    />
  )
}

function TriggerMenuGroup({
  className,
  ...props
}: React.ComponentProps<typeof TriggerMenuPrimitiveGroup>) {
  return (
    <TriggerMenuPrimitiveGroup
      data-slot="trigger-menu-group"
      className={cn("py-0.5 not-first:mt-1", className)}
      {...props}
    />
  )
}

function TriggerMenuGroupLabel({
  className,
  ...props
}: React.ComponentProps<typeof TriggerMenuPrimitiveGroupLabel>) {
  return (
    <TriggerMenuPrimitiveGroupLabel
      data-slot="trigger-menu-group-label"
      className={cn(
        "px-2 py-1 text-xs font-medium text-muted-foreground select-none",
        className
      )}
      {...props}
    />
  )
}

function TriggerMenuItem({
  className,
  ...props
}: React.ComponentProps<typeof TriggerMenuPrimitiveItem>) {
  return (
    <TriggerMenuPrimitiveItem
      data-slot="trigger-menu-item"
      className={cn(
        "relative flex cursor-default items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-50",
        className
      )}
      {...props}
    />
  )
}

function TriggerMenuItemIcon({
  className,
  ...props
}: React.ComponentProps<typeof TriggerMenuPrimitiveItemIcon>) {
  return (
    <TriggerMenuPrimitiveItemIcon
      data-slot="trigger-menu-item-icon"
      className={cn(
        "flex size-4 shrink-0 items-center justify-center text-muted-foreground [&_svg]:size-4",
        className
      )}
      {...props}
    />
  )
}

function TriggerMenuEmpty({
  className,
  ...props
}: React.ComponentProps<typeof TriggerMenuPrimitiveEmpty>) {
  return (
    <TriggerMenuPrimitiveEmpty
      data-slot="trigger-menu-empty"
      className={cn("px-2 py-4 text-center text-xs text-muted-foreground", className)}
      {...props}
    />
  )
}

function TriggerMenuSeparator({
  className,
  ...props
}: React.ComponentProps<typeof TriggerMenuPrimitiveSeparator>) {
  return (
    <TriggerMenuPrimitiveSeparator
      data-slot="trigger-menu-separator"
      className={cn("my-1 h-px bg-border", className)}
      {...props}
    />
  )
}

function TriggerMenuStatus({
  className,
  ...props
}: React.ComponentProps<typeof TriggerMenuPrimitiveStatus>) {
  return (
    <TriggerMenuPrimitiveStatus
      data-slot="trigger-menu-status"
      className={cn("px-2 py-1 text-xs text-muted-foreground", className)}
      {...props}
    />
  )
}

function TriggerMenuHint({
  className,
  ...props
}: React.ComponentProps<typeof TriggerMenuPrimitiveHint>) {
  return (
    <TriggerMenuPrimitiveHint
      data-slot="trigger-menu-hint"
      className={cn("pointer-events-none text-muted-foreground/60", className)}
      {...props}
    />
  )
}

export {
  TriggerMenu,
  TriggerMenuContent,
  TriggerMenuEmpty,
  TriggerMenuGroup,
  TriggerMenuGroupLabel,
  TriggerMenuHint,
  TriggerMenuInput,
  TriggerMenuItem,
  TriggerMenuItemIcon,
  TriggerMenuList,
  TriggerMenuSeparator,
  TriggerMenuStatus,
  createTriggerMenuController,
  type TriggerDefinition,
  type TriggerMenuDataItem,
}
