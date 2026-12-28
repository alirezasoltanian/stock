import { z } from "zod";

/** BigInts travel through JSON as decimal strings. */
const big = z.union([z.string().regex(/^-?\d+$/), z.bigint()]).transform((value) => BigInt(value));
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const importPosition = z.object({
  symbol: z.string(),
  description: z.string().default(""),
  status: z.enum(["resolved", "ambiguous", "unresolved"]),
  insCode: z.string().nullable(),
  name: z.string().default(""),
  candidates: z.array(z.object({ insCode: z.string(), name: z.string() })).default([]),
  quantity: big,
  avgPriceRial: big,
  costRial: big,
  /** The broker's own numbers, kept to check our valuation after import. */
  closeRial: big.nullable().default(null),
  valueRial: big.nullable().default(null),
  /** Set when quantity x close disagrees with the value the broker showed. */
  checkWarning: z.string().nullable().default(null),
  /** Left out of the import by the member. */
  excluded: z.boolean().default(false),
});

export const importEntitlement = z.object({
  symbol: z.string(),
  insCode: z.string().nullable(),
  kind: z.enum(["bonus_shares", "rights"]),
  quantity: big,
});

export const openingImportPayload = z.object({
  accountId: z.uuid(),
  source: z.enum(["mofid_excel", "agah_excel", "screenshot", "agent"]),
  date: isoDate,
  /** Not in the Mofid export; typed by the member or read from a screenshot. */
  cashRial: big.nullable(),
  positions: z.array(importPosition),
  entitlements: z.array(importEntitlement),
  expectedTotalValueRial: big.nullable().default(null),
  /** True when appending pre-existing holdings/cash onto an account that already has opening entries. */
  incremental: z.boolean().default(false),
  warnings: z.array(z.string()).default([]),
});

export type OpeningImportPayload = z.output<typeof openingImportPayload>;

export const proposalAllocationItem = z.object({
  capitalSourceId: z.uuid().nullable().default(null),
  sourceName: z.string().default(""),
  quantity: big.nullable().default(null),
  amountRial: big.nullable().default(null),
});

export type ProposalAllocationItem = z.output<typeof proposalAllocationItem>;

export const tradeImportItem = z.object({
  symbol: z.string(),
  status: z.enum(["resolved", "ambiguous", "unresolved"]),
  insCode: z.string().nullable(),
  name: z.string().default(""),
  candidates: z.array(z.object({ insCode: z.string(), name: z.string() })).default([]),
  side: z.enum(["buy", "sell"]),
  date: isoDate,
  /** Optional order/trade execution time (HH:MM:SS or HH:MM) read from broker screenshot or chat. */
  executedTime: z.string().nullable().default(null),
  quantity: big,
  priceRial: big,
  /** Null means compute from the dated fee schedule on approval. */
  feeRial: big.nullable().default(null),
  taxRial: big.nullable().default(null),
  strategyTags: z.array(z.string()).default([]),
  allocations: z.array(proposalAllocationItem).default([]),
  note: z.string().default(""),
  /** Set when execution price is far from the latest market close (e.g. toman vs rial). */
  checkWarning: z.string().nullable().default(null),
  /** Set when this trade matches an already-recorded ledger entry or another pending proposal. */
  duplicateWarning: z.string().nullable().default(null),
  excluded: z.boolean().default(false),
});

export const tradeImportPayload = z.object({
  accountId: z.uuid(),
  source: z.enum(["screenshot", "agent"]),
  trades: z.array(tradeImportItem),
  warnings: z.array(z.string()).default([]),
});

export type TradeImportPayload = z.output<typeof tradeImportPayload>;

export const cashMoveItem = z.object({
  kind: z.enum(["deposit", "withdrawal", "dividend"]),
  date: isoDate,
  amountRial: big,
  insCode: z.string().nullable().default(null),
  strategyTags: z.array(z.string()).default([]),
  allocations: z.array(proposalAllocationItem).default([]),
  note: z.string().default(""),
  excluded: z.boolean().default(false),
});

export const cashMovePayload = z.object({
  accountId: z.uuid(),
  source: z.enum(["agent", "manual"]),
  moves: z.array(cashMoveItem),
  warnings: z.array(z.string()).default([]),
});

export type CashMovePayload = z.output<typeof cashMovePayload>;

export const transferPayload = z.object({
  /** Equal to fromAccountId so generic proposal summaries keep a primary account reference. */
  accountId: z.uuid(),
  transferKind: z.enum(["broker_cash", "broker_share", "source_cash", "source_share"]),
  fromAccountId: z.uuid(),
  toAccountId: z.uuid().nullable().default(null),
  date: isoDate,
  arrivalDate: isoDate.nullable().default(null),
  symbol: z.string().default(""),
  insCode: z.string().nullable().default(null),
  quantity: big.nullable().default(null),
  amountRial: big.nullable().default(null),
  fromSourceId: z.uuid().nullable().default(null),
  fromSourceName: z.string().default(""),
  toSourceId: z.uuid().nullable().default(null),
  toSourceName: z.string().default(""),
  allocations: z.array(proposalAllocationItem).default([]),
  note: z.string().default(""),
  warnings: z.array(z.string()).default([]),
  source: z.enum(["agent", "manual"]).default("agent"),
});

export type TransferPayload = z.output<typeof transferPayload>;

/** JSON-safe copy for the jsonb column. */
export function serializePayload(payload: OpeningImportPayload | TradeImportPayload | CashMovePayload | TransferPayload) {
  return JSON.parse(JSON.stringify(payload, (_key, value) => (typeof value === "bigint" ? value.toString() : value)));
}
