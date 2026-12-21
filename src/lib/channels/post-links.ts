/** Only build a permalink from the actual sender, never from a signature in the message. */
export function postLink(platform: "tg" | "bale", username?: string | null, id?: number, date?: number) {
  const name = username?.replace(/^@/, "");
  if (!name || !/^[a-zA-Z0-9_]+$/.test(name) || !id || !Number.isSafeInteger(id) || id < 1) return null;
  if (platform === "tg") return `https://t.me/${name}/${id}`;
  if (!date || date < 1 || !Number.isSafeInteger(date)) return null;
  return `https://ble.ir/${name}/${id}/${date < 1e12 ? date * 1000 : date}`;
}

export function telegramPostLink(key: string, source: { externalKey: string; username?: string | null }) {
  const match = /^(tg:-?\d+):(\d+)$/.exec(key);
  return match && match[1] === source.externalKey ? postLink("tg", source.username, Number(match[2])) : null;
}
