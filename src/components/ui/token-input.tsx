"use client"

import * as React from "react"
import {
  TokenInput as TokenInputPrimitive,
  TokenInputEditor as TokenInputPrimitiveEditor,
  TokenInputToken as TokenInputPrimitiveToken,
  TokenInputTokenRemove as TokenInputPrimitiveTokenRemove,
  createTokenInputController,
  toText,
  type Token,
  type TokenDeletion,
  type TokenInputValue,
} from "@ui-sdk/react/token-input"
import { cn } from "cn"

const TokenInput = TokenInputPrimitive

function TokenInputEditor({
  className,
  ...props
}: React.ComponentProps<typeof TokenInputPrimitiveEditor>) {
  return (
    <TokenInputPrimitiveEditor
      data-slot="input-group-control"
      className={cn(
        "min-h-14 max-h-48 w-full flex-1 overflow-y-auto px-3 py-2.5 text-base leading-relaxed wrap-break-word whitespace-pre-wrap outline-none md:text-sm data-empty:before:pointer-events-none data-empty:before:text-muted-foreground data-empty:before:content-[attr(aria-placeholder)] data-disabled:cursor-not-allowed data-disabled:opacity-50",
        className
      )}
      {...props}
    />
  )
}

function TokenInputToken({
  className,
  ...props
}: React.ComponentProps<typeof TokenInputPrimitiveToken>) {
  return (
    <TokenInputPrimitiveToken
      data-slot="token-input-token"
      className={cn(
        "mx-0.5 inline-flex items-center gap-1 rounded-md border border-border/70 bg-muted px-1.5 py-0.5 align-baseline text-xs font-medium text-foreground transition-colors select-none data-selected:border-ring data-selected:bg-accent data-selected:ring-2 data-selected:ring-ring/40 [&_svg:not([class*='size-'])]:size-3",
        className
      )}
      {...props}
    />
  )
}

function TokenInputTokenRemove({
  className,
  ...props
}: React.ComponentProps<typeof TokenInputPrimitiveTokenRemove>) {
  return (
    <TokenInputPrimitiveTokenRemove
      data-slot="token-input-token-remove"
      className={cn(
        "inline-flex size-3.5 cursor-pointer items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-background/80 hover:text-foreground",
        className
      )}
      {...props}
    />
  )
}

export {
  TokenInput,
  TokenInputEditor,
  TokenInputToken,
  TokenInputTokenRemove,
  createTokenInputController,
  toText,
  type Token,
  type TokenDeletion,
  type TokenInputValue,
}
