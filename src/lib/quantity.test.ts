import { describe, expect, it } from "vitest";

import {
  CRYPTO_SCALE,
  averageUnitPriceRial,
  cryptoBaseSymbol,
  cryptoInsCode,
  decimalNumberToQuantity,
  formatQuantityFa,
  formatQuantityPlain,
  insCodeSchema,
  isCryptoInsCode,
  parseQuantity,
  tradeValueRial,
} from "./quantity";

describe("quantity helpers", () => {
  it("distinguishes TSETMC and crypto insCodes", () => {
    expect(isCryptoInsCode("46348559193224090")).toBe(false);
    expect(isCryptoInsCode("crypto:BTC")).toBe(true);
    expect(cryptoInsCode("eth")).toBe("crypto:ETH");
    expect(cryptoBaseSymbol("crypto:USDT")).toBe("USDT");
    expect(insCodeSchema.safeParse("46348559193224090").success).toBe(true);
    expect(insCodeSchema.safeParse("crypto:BTC").success).toBe(true);
    expect(insCodeSchema.safeParse("crypto:1K_SHIB").success).toBe(true);
    expect(insCodeSchema.safeParse("crypto:btc").success).toBe(false);
    expect(insCodeSchema.safeParse("abc").success).toBe(false);
  });

  it("parses stock quantities as integers and rejects decimals", () => {
    expect(parseQuantity("۱٬۲۵۰", "46348559193224090")).toBe(1250n);
    expect(parseQuantity("500", null)).toBe(500n);
    expect(() => parseQuantity("0.5", "46348559193224090")).toThrow("عدد صحیح");
    expect(() => parseQuantity("0", "46348559193224090")).toThrow("بیشتر از صفر");
  });

  it("parses fractional crypto quantities up to 8 decimals with Persian or Latin digits", () => {
    expect(parseQuantity("0.005", "crypto:BTC")).toBe(500_000n);
    expect(parseQuantity("۰٫۰۱۵", "crypto:BTC")).toBe(1_500_000n);
    expect(parseQuantity("2", "crypto:ETH")).toBe(2n * CRYPTO_SCALE);
    expect(parseQuantity("1,250.5", "crypto:USDT")).toBe(125_050_000_000n);
    expect(parseQuantity("0.00000001", "crypto:BTC")).toBe(1n);
    expect(() => parseQuantity("0.000000001", "crypto:BTC")).toThrow("رقم اعشار");
    expect(() => parseQuantity("0", "crypto:BTC")).toThrow("بیشتر از صفر");
  });

  it("converts JS numbers safely including scientific notation for tiny crypto amounts", () => {
    expect(decimalNumberToQuantity(0.005, "crypto:BTC")).toBe(500_000n);
    expect(decimalNumberToQuantity(1e-7, "crypto:BTC")).toBe(10n);
    expect(decimalNumberToQuantity(100, "46348559193224090")).toBe(100n);
    expect(() => decimalNumberToQuantity(1.5, "46348559193224090")).toThrow("عدد صحیح");
  });

  it("computes exact trade values and unit average prices for stocks and crypto", () => {
    // Stock: 100 * 5000 = 500,000 rial
    expect(tradeValueRial(100n, 5000n, "46348559193224090")).toBe(500_000n);
    expect(averageUnitPriceRial(500_000n, 100n, "46348559193224090")).toBe(5000n);

    // Crypto: 0.005 BTC @ 143,800,000,010 rial = 719,000,000.05 -> rounds half up to 719,000,000 rial
    const qty = parseQuantity("0.005", "crypto:BTC");
    expect(tradeValueRial(qty, 143_800_000_010n, "crypto:BTC")).toBe(719_000_000n);
    expect(averageUnitPriceRial(700_000_000n, qty, "crypto:BTC")).toBe(140_000_000_000n);
  });

  it("formats quantities cleanly for plain inputs and Persian UI", () => {
    expect(formatQuantityPlain(100n, "46348559193224090")).toBe("100");
    expect(formatQuantityPlain(500_000n, "crypto:BTC")).toBe("0.005");
    expect(formatQuantityPlain(200_000_000n, "crypto:ETH")).toBe("2");
    expect(formatQuantityFa(500_000n, "crypto:BTC")).toBe("۰٫۰۰۵");
    expect(formatQuantityFa(125_050_000_000n, "crypto:USDT")).toBe("۱٬۲۵۰٫۵");
  });
});
