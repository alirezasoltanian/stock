const numberFa = new Intl.NumberFormat("fa-IR");

const dateFa = new Intl.DateTimeFormat("fa-IR-u-ca-persian", {
  timeZone: "Asia/Tehran",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function formatNumberFa(value: number | bigint) {
  return numberFa.format(value);
}

/** Rial amounts are stored as integers; the UI shows toman, rounded half away from zero. */
export function formatToman(rial: bigint) {
  const negative = rial < 0n;
  const magnitude = negative ? -rial : rial;
  const toman = (magnitude + 5n) / 10n;
  return `${negative && toman > 0n ? "−" : ""}${formatNumberFa(toman)} تومان`;
}

export function formatDateFa(date: Date) {
  return dateFa
    .formatToParts(date)
    .filter((part) => part.type !== "literal")
    .map((part) => part.value)
    .join("/");
}
