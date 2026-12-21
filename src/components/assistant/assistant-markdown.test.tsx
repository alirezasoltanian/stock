import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { Markdown } from "./assistant-markdown";

it("renders an inline post with a permanent internal alternative and rejects unknown references", () => {
  const id = "e0097305-e10e-4e31-b39e-cb7aca822225";
  const path = "/channels/posts/" + id;
  const text = `تحلیل [منبع](${path}) [جعلی](/channels/posts/123)`;
  const postUrl = "https://t.me/market/42";
  const render = (url?: string) => renderToStaticMarkup(
    <Markdown text={text} sources={new Map([[id, { id, source: "بازار", postUrl: url }]])} />,
  );
  expect(render(postUrl)).toContain(`href="${postUrl}"`);
  expect(render(postUrl)).toContain(`href="${path}"`);
  expect(render()).toContain(`href="${path}"`);
  expect(render()).not.toContain("/channels/posts/123");
});
