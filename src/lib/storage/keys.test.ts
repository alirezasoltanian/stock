import { describe, expect, it } from "vitest";

import { objectKeyFor } from "./keys";

const base = { workspaceId: "ws1", id: "f00d", now: new Date("2026-11-13T10:00:00Z") };

describe("object keys", () => {
  it("groups files by workspace and month", () => {
    expect(objectKeyFor({ ...base, fileName: "portfolio.png" })).toBe("ws1/2026/11/f00d-portfolio.png");
  });

  it("keeps the extension but drops characters that are unsafe in a key", () => {
    expect(objectKeyFor({ ...base, fileName: "پرتفوی مفید (1).PNG" })).toBe("ws1/2026/11/f00d-1.png");
    expect(objectKeyFor({ ...base, fileName: "../../etc/passwd" })).toBe("ws1/2026/11/f00d-passwd");
    expect(objectKeyFor({ ...base, fileName: "C:\\Users\\me\\statement.xlsx" })).toBe(
      "ws1/2026/11/f00d-statement.xlsx",
    );
  });

  it("still produces a key when nothing usable is left of the name", () => {
    expect(objectKeyFor({ ...base, fileName: "عکس.jpg" })).toBe("ws1/2026/11/f00d.jpg");
  });

  it("derives the extension from contentType when clipboard filenames omit one", () => {
    expect(objectKeyFor({ ...base, fileName: "image", contentType: "image/png" })).toBe("ws1/2026/11/f00d-image.png");
    expect(objectKeyFor({ ...base, fileName: "پست", contentType: "image/avif" })).toBe("ws1/2026/11/f00d.avif");
  });
});
