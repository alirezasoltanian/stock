import { tehranDate } from "@/lib/dates";

// Tehran has observed UTC+03:30 year-round since 2023.
export function supportSchedule(now: Date) {
  const midnight = Date.parse(tehranDate(now) + "T00:00:00+03:30");
  const slots: Date[] = [];
  for (let d = -3; d <= 3; d++) {
    const noon = midnight + (d * 24 + 12) * 3600000;
    if ([4, 5].includes(new Date(noon).getUTCDay())) continue;
    for (const minutes of [75, 375]) slots.push(new Date(noon + minutes * 60000));
  }
  return { last: slots.findLast((slot) => slot <= now)!, next: slots.find((slot) => slot > now)! };
}
