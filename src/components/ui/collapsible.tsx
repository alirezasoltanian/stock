"use client"

import { Collapsible as Root, CollapsibleTrigger as Trigger, CollapsiblePanel as Panel } from "@ui-sdk/react/collapsible"

function Collapsible({ ...props }: React.ComponentProps<typeof Root>) {
  return <Root data-slot="collapsible" {...props} />
}

function CollapsibleTrigger({ ...props }: React.ComponentProps<typeof Trigger>) {
  return (
    <Trigger data-slot="collapsible-trigger" {...props} />
  )
}

function CollapsibleContent({ ...props }: React.ComponentProps<typeof Panel>) {
  return (
    <Panel data-slot="collapsible-content" {...props} />
  )
}

export { Collapsible, CollapsibleTrigger, CollapsibleContent }
