import { z } from "zod";

import { jalaliToIso, tehranDate, toLatinDigits } from "@/lib/dates";
import { parseQuantity } from "@/lib/quantity";

/** Integer from a form field; accepts Persian digits and thousands separators. */
export const formInteger = (min = 0n) =>
  z
    .string()
    .transform((value) => toLatinDigits(value).replace(/[,٬\s]/g, ""))
    .pipe(z.string().regex(/^\d+$/))
    .transform((value) => BigInt(value))
    .refine((value) => value >= min);

/** Quantity from a form field: integer for stocks/ETFs, up to 8 decimals for crypto. */
export const formQuantity = (insCode?: string | null, min = 1n) =>
  z.string().transform((value, ctx) => {
    try {
      return parseQuantity(value, insCode, min);
    } catch (error) {
      ctx.addIssue({ code: "custom", message: (error as Error).message });
      return z.NEVER;
    }
  });

/** A Jalali date from a form field, as ISO; future dates are refused. */
export const formJalaliDate = (today: () => string = () => tehranDate()) =>
  z
    .string()
    .transform((value) => jalaliToIso(value))
    .pipe(z.string().regex(/^\d{4}-\d{2}-\d{2}$/))
    .refine((iso) => iso <= today(), "تاریخ آینده مجاز نیست.");
