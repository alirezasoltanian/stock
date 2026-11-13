import { z } from "zod";

import { jalaliToIso, tehranDate, toLatinDigits } from "@/lib/dates";

/** Integer from a form field; accepts Persian digits and thousands separators. */
export const formInteger = (min = 0n) =>
  z
    .string()
    .transform((value) => toLatinDigits(value).replace(/[,٬\s]/g, ""))
    .pipe(z.string().regex(/^\d+$/))
    .transform((value) => BigInt(value))
    .refine((value) => value >= min);

/** A Jalali date from a form field, as ISO; future dates are refused. */
export const formJalaliDate = (today: () => string = () => tehranDate()) =>
  z
    .string()
    .transform((value) => jalaliToIso(value))
    .pipe(z.string().regex(/^\d{4}-\d{2}-\d{2}$/))
    .refine((iso) => iso <= today(), "تاریخ آینده مجاز نیست.");
