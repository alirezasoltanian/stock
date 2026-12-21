import type { ledgerEntry } from "@/db/schema";

import type { LedgerEvent } from "./engine";

export type LedgerEntryRow = typeof ledgerEntry.$inferSelect;

export function rowToEvent(row: LedgerEntryRow): LedgerEvent {
  const base = { id: row.id };
  switch (row.kind) {
    case "opening_position":
      return {
        ...base,
        kind: row.kind,
        insCode: row.insCode!,
        quantity: row.quantity!,
        priceRial: row.priceRial!,
        costRial: row.amountRial ?? undefined,
      };
    case "buy":
      return { ...base, kind: row.kind, insCode: row.insCode!, quantity: row.quantity!, priceRial: row.priceRial!, feeRial: row.feeRial };
    case "sell":
      return {
        ...base,
        kind: row.kind,
        insCode: row.insCode!,
        quantity: row.quantity!,
        priceRial: row.priceRial!,
        feeRial: row.feeRial,
        taxRial: row.taxRial,
      };
    case "bonus_issue":
      return { ...base, kind: row.kind, insCode: row.insCode!, quantity: row.quantity! };
    case "dividend":
      return { ...base, kind: row.kind, insCode: row.insCode ?? undefined, amountRial: row.amountRial! };
    case "opening_cash":
    case "deposit":
    case "withdrawal":
      return { ...base, kind: row.kind, amountRial: row.amountRial! };
    case "transfer_out":
      return {
        ...base,
        kind: row.kind,
        transferGroupId: row.transferGroupId ?? undefined,
        insCode: row.insCode ?? undefined,
        quantity: row.quantity ?? undefined,
        amountRial: row.amountRial ?? undefined,
      };
    case "transfer_in":
      return {
        ...base,
        kind: row.kind,
        transferGroupId: row.transferGroupId ?? undefined,
        insCode: row.insCode ?? undefined,
        quantity: row.quantity ?? undefined,
        priceRial: row.priceRial ?? undefined,
        amountRial: row.amountRial ?? undefined,
      };
    case "reversal":
      return { ...base, kind: row.kind, reversesEntryId: row.reversesEntryId! };
  }
}
