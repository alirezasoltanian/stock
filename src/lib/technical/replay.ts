import { advanceTrigger, type TriggerState, type TriggerRule } from "./trigger";
import { calculate } from "./indicators";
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
  const trigger: TriggerRule = {
    level: rule.line.anchor.price,
    direction: "above",
    distance: rule.distance,
    volume: true,
    confirm: 1,
    reenter: rule.allowReentry,
    rearm: true,
  };
  let state: TriggerState | undefined;
  const samples = data.bars.map((bar) => ({ ...bar, close: bar[rule.basis] }));
  const average = calculate(samples, { version: 1, name: "SMA", period: 10 });
  const momentum = calculate(samples, { version: 1, name: "RSI", period: 14 });
  const volume = calculate(samples, { version: 1, name: "volumeSMA", period: rule.volumeSessions });
  let status: Status = "warming";
  let triggeredAt: number | null = null;

  return data.bars.map((bar, i) => {
    const price = bar[rule.basis];
    const sma = average[i].values?.value ?? null;
    const rsi = momentum[i].values?.value ?? null;
    const volumeMean = volume[i - 1]?.values?.value ?? null;
    const previous = data.bars[i - 1];
    const ready = volumeMean !== null && previous && previous.time >= rule.line.anchor.time;
    const result = advanceTrigger(
      trigger,
      {
        date: new Date(bar.time).toISOString(),
        price,
        high: bar.high,
        low: bar.low,
        volumeRatio: volumeMean ? bar.volume / volumeMean : null,
      },
      ready ? state : undefined,
    );
    state = result.state;
    const { crossed, fired, cap } = result;
    if (fired) triggeredAt = bar.time;
    status = !ready
      ? "warming"
      : state.pattern === "invalidated"
        ? "invalidated"
        : state.entry === "active" || state.entry === "outside"
          ? state.entry
          : "waiting";
    return {
      bar,
      observedAt: bar.time,
      calculationVersion: 2,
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
