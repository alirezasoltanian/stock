/**
 * Quantity scaling and formatting across asset classes.
 *
 * Stocks, ETFs, options and rights use integer share counts (scale = 1, 0 decimals).
 * Crypto instruments (insCode prefixed with "crypto:") store fixed-point integer units
 * scaled by 10^8 (satoshi precision, 8 decimals) inside Postgres bigint columns so all
 * ledger, cost-basis, and capital-allocation math stays exact with zero float drift.
 */
import { z } from "zod";

import { toLatinDigits } from "@/lib/dates";

export const CRYPTO_PREFIX = "crypto:";
export const CRYPTO_DECIMALS = 8;
export const CRYPTO_SCALE = 100_000_000n;
export const STOCK_SCALE = 1n;

export const INS_CODE_REGEX = /^(?:\d+|crypto:[A-Z0-9_]+)$/;
export const insCodeSchema = z.string().regex(INS_CODE_REGEX);

export function isCryptoInsCode(insCode: string | null | undefined): boolean {
  return Boolean(insCode && insCode.startsWith(CRYPTO_PREFIX));
}

export function cryptoInsCode(baseSymbol: string): string {
  return `${CRYPTO_PREFIX}${baseSymbol.trim().toUpperCase()}`;
}

export function cryptoBaseSymbol(insCode: string): string {
  return isCryptoInsCode(insCode) ? insCode.slice(CRYPTO_PREFIX.length) : insCode;
}

export function quantityDecimals(insCode: string | null | undefined): number {
  return isCryptoInsCode(insCode) ? CRYPTO_DECIMALS : 0;
}

export function quantityScale(insCode: string | null | undefined): bigint {
  return isCryptoInsCode(insCode) ? CRYPTO_SCALE : STOCK_SCALE;
}

/** Rounds numerator / denominator half away from zero (for non-negative or signed bigints). */
export function roundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) throw new Error("Denominator must be positive");
  if (numerator >= 0n) return (numerator * 2n + denominator) / (denominator * 2n);
  return -((-numerator * 2n + denominator) / (denominator * 2n));
}

/**
 * Total rial value of `quantity` units at `priceRial` per 1 whole unit.
 * For stocks (scale = 1) this is exact `quantity * priceRial`.
 * For crypto (scale = 10^8) this divides by 10^8 rounded half up to the nearest rial.
 */
export function tradeValueRial(quantity: bigint, priceRial: bigint, insCode?: string | null): bigint {
  const scale = quantityScale(insCode);
  if (scale === 1n) return quantity * priceRial;
  return roundHalfUp(quantity * priceRial, scale);
}

/**
 * Average rial price per 1 whole unit given total cost and stored quantity.
 * For stocks (scale = 1) this is `(costRial * 2n + quantity) / (quantity * 2n)`.
 */
export function averageUnitPriceRial(costRial: bigint, quantity: bigint, insCode?: string | null): bigint {
  if (quantity <= 0n) return 0n;
  const scale = quantityScale(insCode);
  return roundHalfUp(costRial * scale, quantity);
}

/**
 * Parses a user-entered quantity string into stored bigint units.
 * Accepts Persian or Latin digits and thousands separators.
 * For stocks (decimals = 0), fractional values are rejected.
 * For crypto (decimals = 8), up to 8 fractional digits are accepted ('.' or '٫' or '/' decimal mark).
 */
export function parseQuantity(raw: string, insCode?: string | null, min: bigint = 1n): bigint {
  const decimals = quantityDecimals(insCode);
  const latin = toLatinDigits(raw).trim();
  if (!latin) throw new Error("تعداد خالی است.");

  // Normalize Persian decimal separator '٫' and remove thousands commas/spaces.
  const cleaned = latin.replace(/٫/g, ".").replace(/[,٬\s]/g, "");

  if (decimals === 0) {
    if (!/^\d+$/.test(cleaned)) throw new Error("تعداد این نماد باید عدد صحیح باشد.");
    const value = BigInt(cleaned);
    if (value < min) throw new Error("تعداد باید بیشتر از صفر باشد.");
    return value;
  }

  const match = /^(\d+)(?:\.(\d+))?$|^(\.)(\d+)$/.exec(cleaned);
  if (!match) throw new Error("فرمت تعداد معتبر نیست.");
  const wholePart = match[1] ?? "0";
  const fracPart = match[2] ?? match[4] ?? "";
  if (fracPart.length > decimals) {
    throw new Error(`حداکثر ${decimals} رقم اعشار مجاز است.`);
  }
  const paddedFrac = fracPart.padEnd(decimals, "0");
  const value = BigInt(wholePart) * CRYPTO_SCALE + BigInt(paddedFrac || "0");
  if (value < min) throw new Error("تعداد باید بیشتر از صفر باشد.");
  return value;
}

/** Converts a numeric input (e.g. from AI tool JSON) into stored bigint units without float drift. */
export function decimalNumberToQuantity(value: number, insCode?: string | null): bigint {
  if (!Number.isFinite(value) || value <= 0) throw new Error("تعداد باید عددی مثبت باشد.");
  const decimals = quantityDecimals(insCode);
  if (decimals === 0) {
    if (!Number.isInteger(value)) throw new Error("تعداد این نماد باید عدد صحیح باشد.");
    return BigInt(value);
  }
  // Avoid scientific notation like 1e-7 by formatting with fixed 8 decimals then trimming.
  const fixed = value.toFixed(decimals);
  return parseQuantity(fixed, insCode, 1n);
}

/** Formats stored bigint units as a plain ASCII decimal string (e.g. "100" or "0.005"), ideal for inputs and AI tools. */
export function formatQuantityPlain(quantity: bigint, insCode?: string | null): string {
  const decimals = quantityDecimals(insCode);
  if (decimals === 0) return quantity.toString();
  const negative = quantity < 0n;
  const abs = negative ? -quantity : quantity;
  const whole = abs / CRYPTO_SCALE;
  const frac = abs % CRYPTO_SCALE;
  const sign = negative ? "-" : "";
  if (frac === 0n) return `${sign}${whole.toString()}`;
  const fracStr = frac.toString().padStart(decimals, "0").replace(/0+$/, "");
  return `${sign}${whole.toString()}.${fracStr}`;
}

const faInt = new Intl.NumberFormat("fa-IR");
const toPersianDigits = (text: string) => text.replace(/\d/g, (digit) => "۰۱۲۳۴۵۶۷۸۹"[Number(digit)]);

/** Formats stored bigint units for Persian UI display (e.g. "۱۰۰" or "۰٫۰۰۵"). */
export function formatQuantityFa(quantity: bigint, insCode?: string | null): string {
  const decimals = quantityDecimals(insCode);
  if (decimals === 0) return faInt.format(quantity);
  const negative = quantity < 0n;
  const abs = negative ? -quantity : quantity;
  const whole = abs / CRYPTO_SCALE;
  const frac = abs % CRYPTO_SCALE;
  const sign = negative ? "−" : "";
  const wholeFa = faInt.format(whole);
  if (frac === 0n) return `${sign}${wholeFa}`;
  const fracStr = frac.toString().padStart(decimals, "0").replace(/0+$/, "");
  return `${sign}${wholeFa}٫${toPersianDigits(fracStr)}`;
}
