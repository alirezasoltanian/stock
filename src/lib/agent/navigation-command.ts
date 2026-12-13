import { assistantPages } from "./app-actions";

const pages = {
  داشبورد: "/dashboard",
  پورتفولیو: "/portfolios",
  پورتفولیوها: "/portfolios",
  پرتفوی: "/portfolios",
  پیشنهادها: "/proposals",
  گفتگوها: "/assistant",
} as const satisfies Record<string, keyof typeof assistantPages>;

const page = "(?:صفحه(?: ی| ای)? )?(داشبورد|پورتفولیوها|پورتفولیو|پرتفوی|پیشنهادها|گفتگوها)";
const command = new RegExp(
  `^(?:لطفا[ً،]? )?(?:(?:ببرم|برنم|ببر منو|منو ببر|برو)(?: به| توی)? ${page}|${page}(?: رو| را)? (?:باز کن|نشون بده|نشان بده))(?: و فیلتر(?: رو| را)? (?:روی|بر روی) ([^؟?]{1,200}) (?:بذار|بگذار|قرار بده|تنظیم کن))?$`,
);
const newPortfolioCommand = /^(?:لطفا[ً،]? )?(?:(.+) و )?(?:(?:یه|یک)(?: دونه)? )?(حساب|پورتفولیو(?:ی)?|پرتفوی) جدید(?: رو| را)? (?:برام |برای من )?(?:باز کن|باز کنم|بساز|بسازم|برنم باس کنم)$/;

export function navigationCommand(text: string) {
  const normalized = text.trim().replace(/[يك‌]/g, (letter) => ({ ي: "ی", ك: "ک", "‌": " " })[letter]!)
    .replace(/\s+/g, " ").replace(/[.!！]+$/, "");
  const creation = newPortfolioCommand.exec(normalized);
  if (creation) {
    const [, navigation, entity] = creation;
    const destination = navigation && command.exec(navigation);
    const opensPortfolios = destination && pages[(destination[1] ?? destination[2]) as keyof typeof pages] === "/portfolios";
    if (opensPortfolios || (!navigation && entity !== "حساب")) {
      return { page: "/portfolios", newPortfolio: entity === "حساب" ? "account" : "portfolio" } as const;
    }
  }
  const match = command.exec(normalized);
  const destination = match?.[1] ?? match?.[2];
  if (!destination || !Object.hasOwn(pages, destination)) return;
  const path = pages[destination as keyof typeof pages];
  const portfolio = match?.[3]?.trim();
  if (portfolio && path !== "/dashboard") return;
  return portfolio ? { page: path, portfolio } : { page: path };
}
