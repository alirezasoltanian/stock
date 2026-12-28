import { toLatinDigits } from "@/lib/dates";

export function parseLevels(values: string[]) {
  const parts = values.flatMap((value) => toLatinDigits(value).trim().split(/\s+/));
  if (!parts.length || parts.length > 10) return null;
  const levels: number[] = [];
  for (const raw of parts) {
    if (!/^(?:[1-9]\d*|[1-9]\d{0,2}([,٬])\d{3}(?:\1\d{3})*)$/.test(raw)) return null;
    const price = Number(raw.replace(/[,٬]/g, ""));
    if (price > 1e12 || levels.includes(price)) return null;
    levels.push(price);
  }
  return levels.toSorted((a, b) => b - a);
}
