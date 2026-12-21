import Link from "next/link";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ChatLink, TradeAmounts } from "./proposal-details";

it("keeps proposal navigation inside the shared layout", () => {
  const link = ChatLink({ href: "/proposals/123", children: "واریز" });
  expect(link.type).toBe(Link);
  expect(renderToStaticMarkup(link)).toContain('href="/proposals/123"');
});

it("shows the unit price in rial and the gross trade amount in toman", () => {
  const trades = [{ symbol: "مسکن", side: "buy", quantity: 40000, priceRial: 25000 }];
  const html = renderToStaticMarkup(<TradeAmounts input={{ trades }} />);
  expect(html).toContain("۲۵٬۰۰۰ ریال");
  expect(html).toContain("۱۰۰٬۰۰۰٬۰۰۰ تومان");
});
