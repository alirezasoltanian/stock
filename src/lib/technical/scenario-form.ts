import { toLatinDigits } from "@/lib/dates";
import { parseLevels } from "./levels";
import { watchRule } from "./support";

const numeric = (text: string) => (/^\d+(?:\.\d{1,2})?$/.test(text) ? Number(text) : NaN);
const price = (raw: string) => {
  const values = parseLevels([raw]);
  return values?.length === 1 ? values[0] : NaN;
};

export function parseScenario(form: FormData) {
  const field = (key: string) =>
    toLatinDigits(String(form.get(key) ?? ""))
      .trim()
      .replace("٫", ".");
  const raw = form.getAll("levels").map(String);
  const supports = raw.length ? parseLevels(raw) : [];
  const percent = numeric(field("percent"));
  const distances = form.getAll("margin").map((v) => toLatinDigits(String(v)).trim().replace("٫", "."));
  const margins = distances.length
    ? raw
        .map((v, i) => ({ level: price(v), distance: distances[i] ? numeric(distances[i]) : percent }))
        .toSorted((a, b) => b.level - a.level)
        .map((p) => p.distance)
    : undefined;
  if (!supports || (distances.length && (distances.length !== raw.length || supports.length !== raw.length)))
    return null;
  const clause = (key: string) => {
    const value = field(key);
    if (!value) return undefined;
    if (value.length > 3000) return false;
    try {
      return JSON.parse(value) as unknown;
    } catch {
      return false;
    }
  };
  const trigger = field("breakout")
    ? {
        level: price(field("breakout")),
        direction: form.has("down") ? "below" : "above",
        distance: { unit: form.has("rial") ? "rial" : "percent", value: numeric(field("distance")) },
        confirm: numeric(field("confirm") || "1"),
        ttl: field("ttl") ? numeric(field("ttl")) : undefined,
        reenter: form.has("reenter"),
        rearm: form.has("rearm"),
        volume: form.has("volume"),
        entry: field("entry")
          ? clause("entry")
          : form.has("entryVolume")
            ? { mode: "all", tests: [{ op: "volumeAboveMean" }] }
            : undefined,
        invalidate: clause("invalidate"),
      }
    : undefined;
  if (!trigger && ["entry", "invalidate", "distance", "ttl", "confirm"].some((key) => field(key))) return null;
  const result = watchRule.safeParse({
    version: 1,
    basis: form.get("basis"),
    supports,
    percent,
    margins,
    trigger,
    recover: form.has("recover"),
    resistance: field("resistance") ? price(field("resistance")) : undefined,
    ...(form.get("basis") === "adjusted-close"
      ? { anchorDay: form.get("day"), anchorPrice: Number(form.get("price")) }
      : {}),
    thesis: form.get("thesis"),
  });
  return result.success ? result.data : null;
}
