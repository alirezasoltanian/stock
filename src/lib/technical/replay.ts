import { RSI, SMA } from "trading-signals";
import { scenario, type Scenario, type Series } from "./contracts";

export type Status = "warming" | "waiting" | "active" | "outside" | "invalidated";

export function replay(data: Series, input: Scenario) {
  const rule = scenario.parse(input);
  if (
    data.insCode !== rule.insCode ||
    data.timeframe !== rule.timeframe ||
    data.adjustment !== rule.adjustment ||
    data.basis !== rule.basis
  )
    throw new Error("سری با قانون سازگار نیست");
  const level = rule.line.anchor.price;
  const { unit, value } = rule.distance;
  const cap =
    unit === "rial" ? level + value : Number((BigInt(level) * BigInt(10000 + Math.round(value * 100))) / 10000n);
  const average = new SMA(10);
  const momentum = new RSI(14);
  const volume = new SMA(rule.volumeSessions);
  let priorVolume: number | null = null;
  let status: Status = "warming";
  let triggeredAt: number | null = null;

  return data.bars.map((bar, i) => {
    const price = bar[rule.basis];
    const sma = average.add(price);
    const rsi = momentum.add(price);
    const volumeMean = priorVolume;
    priorVolume = volume.add(bar.volume);
    const previous = data.bars[i - 1];
    const ready = volumeMean !== null && previous && previous.time >= rule.line.anchor.time;
    const crossed = !!ready && previous[rule.basis] <= level && price > level;
    const fired = crossed && volumeMean !== null && bar.volume > volumeMean;
    if (fired) {
      triggeredAt = bar.time;
      status = price <= cap ? "active" : "outside";
    } else if (status === "active" || status === "outside") {
      if (price <= level) status = "invalidated";
      else if (price > cap) status = "outside";
      else if (rule.allowReentry) status = "active";
    } else if (status === "warming" && ready) status = "waiting";
    return {
      bar,
      observedAt: bar.time,
      calculationVersion: 1,
      sma,
      rsi,
      volumeMean,
      status: status as Status,
      fired,
      crossed,
      triggeredAt,
      cap,
    };
  });
}
