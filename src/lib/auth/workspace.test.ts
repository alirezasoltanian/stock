import { describe, expect, it } from "vitest";

import { personalWorkspaceFor } from "./workspace";

describe("personal workspace", () => {
  it("is named after the username and gets a slug unique to the user", () => {
    expect(personalWorkspaceFor({ id: "AbC123", name: "Ali", username: "ali" })).toEqual({
      name: "فضای ali",
      slug: "personal-abc123",
    });
  });

  it("falls back to the display name when there is no username", () => {
    expect(personalWorkspaceFor({ id: "x1", name: "Sara", username: null }).name).toBe("فضای Sara");
  });
});
