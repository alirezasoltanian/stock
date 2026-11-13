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
  source: z.enum(["mofid_excel", "screenshot"]),
  date: isoDate,
  /** Not in the Mofid export; typed by the member or read from a screenshot. */
  cashRial: big.nullable(),
  positions: z.array(importPosition),
  entitlements: z.array(importEntitlement),
  expectedTotalValueRial: big.nullable().default(null),
  warnings: z.array(z.string()).default([]),
});

export type OpeningImportPayload = z.output<typeof openingImportPayload>;

/** JSON-safe copy for the jsonb column. */
export function serializePayload(payload: OpeningImportPayload) {
  return JSON.parse(JSON.stringify(payload, (_key, value) => (typeof value === "bigint" ? value.toString() : value)));
}
