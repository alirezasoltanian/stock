import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ScenarioFields } from "./scenario-fields";

it("keeps labels linked to distinct controls when the general and Folad forms share the page", () => {
  const html = renderToStaticMarkup(
    <>
      <ScenarioFields options={[]} onlyBreakout />
      <ScenarioFields options={[]} folad />
    </>,
  );
  const labels = Array.from(html.matchAll(/<label[^>]* for="([^"]+)"/g), (match) => match[1]);
  const controls = Array.from(html.matchAll(/ id="([^"]+)"/g), (match) => match[1]);
  expect(labels).toHaveLength(html.match(/<label\b/g)?.length ?? 0);
  expect(labels.length).toBeGreaterThan(10);
  expect(new Set(labels).size).toBe(labels.length);
  for (const id of labels) expect(controls.filter((value) => value === id)).toHaveLength(1);
});
