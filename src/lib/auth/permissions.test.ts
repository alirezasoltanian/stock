import { describe, expect, it } from "vitest";

import { roleCan } from "./permissions";

describe("workspace roles", () => {
  it("lets a viewer read the portfolio but not change it", () => {
    expect(roleCan("viewer", { portfolio: ["read"] })).toBe(true);
    expect(roleCan("viewer", { portfolio: ["write"] })).toBe(false);
    expect(roleCan("viewer", { proposal: ["approve"] })).toBe(false);
  });

  it("lets an editor approve proposals but not manage members", () => {
    expect(roleCan("editor", { proposal: ["approve"] })).toBe(true);
    expect(roleCan("editor", { portfolio: ["write"] })).toBe(true);
    expect(roleCan("editor", { member: ["create"] })).toBe(false);
    expect(roleCan("editor", { organization: ["delete"] })).toBe(false);
  });

  it("lets the owner do everything, including managing skills and connectors", () => {
    expect(roleCan("owner", { member: ["create", "delete"] })).toBe(true);
    expect(roleCan("owner", { skill: ["write"], connector: ["write"] })).toBe(true);
    expect(roleCan("owner", { organization: ["delete"] })).toBe(true);
  });

  it("does not let an editor change skills or connectors", () => {
    expect(roleCan("editor", { skill: ["write"] })).toBe(false);
    expect(roleCan("editor", { connector: ["write"] })).toBe(false);
  });
});
