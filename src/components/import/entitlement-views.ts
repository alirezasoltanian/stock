import { bigintSortValue } from "@/components/ui/data-table-utils";
import { formatNumberFa, formatToman } from "@/lib/format";
import type { pendingEntitlementsWithValue } from "@/lib/proposals/entitlements";

import type { EntitlementView } from "./entitlements-card";

/** Server-side: shapes valued entitlements for the client table. */
export function entitlementViews(items: Awaited<ReturnType<typeof pendingEntitlementsWithValue>>): EntitlementView[] {
  return items.map((item) => ({
    id: item.id,
    label: item.kind === "bonus_shares" ? `سهام جایزه‌ی ${item.symbol}` : `حق تقدم ${item.symbol}`,
    quantity: formatNumberFa(item.quantity),
    quantitySort: bigintSortValue(item.quantity),
    estimate: item.estimateRial === null ? null : `حدود ${formatToman(item.estimateRial)}`,
    estimateSort: bigintSortValue(item.estimateRial),
    isRights: item.kind === "rights",
  }));
}
