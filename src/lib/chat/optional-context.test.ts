import { expect, it } from "vitest";

import { optionalContext } from "./optional-context";

it("keeps chat available when an optional table is missing", async () => {
  const missing = new Error("query failed", { cause: { code: "42P01" } });
  await expect(optionalContext(Promise.reject(missing), [])).resolves.toEqual([]);
  await expect(optionalContext(Promise.resolve(["skill"]), [])).resolves.toEqual(["skill"]);
});

it("propagates database permission failures", async () => {
  const denied = new Error("query failed", { cause: { code: "42501" } });
  await expect(optionalContext(Promise.reject(denied), "")).rejects.toBe(denied);
});
