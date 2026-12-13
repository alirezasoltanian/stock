import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { forModel, storeAttachments } from "./attachments";

const png = "data:image/png;base64,iVBORw0KGgo=";
const xlsx = "data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,UEsDBA==";
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const user = (id: string, parts: UIMessage["parts"]): UIMessage => ({ id, role: "user", parts });

const fakePut = async ({ fileName }: { fileName: string }) => ({ key: `org/2026/11/abc-${fileName}`, size: 1, contentType: "x" });

describe("chat attachments", () => {
  it("uploads data-URL files and keeps only a link to them in the stored message", async () => {
    const { message } = await storeAttachments(
      user("u1", [
        { type: "text", text: "این پرتفوی من است" },
        { type: "file", mediaType: "image/png", filename: "p.png", url: png },
      ]),
      fakePut,
    );
    expect(message.parts[1]).toEqual({
      type: "file",
      mediaType: "image/png",
      filename: "p.png",
      url: "/api/files/org/2026/11/abc-p.png",
    });
  });

  it("refuses files it does not accept", async () => {
    await expect(
      storeAttachments(
        user("u1", [{ type: "file", mediaType: "application/x-msdownload", filename: "a.exe", url: "data:application/x-msdownload;base64,AA==" }]),
        fakePut,
      ),
    ).rejects.toThrow(/پذیرفته/);
  });

  it("shows the model this turn's image, notes every file by its key, and drops older images", async () => {
    const earlier = user("u0", [{ type: "file", mediaType: "image/png", filename: "old.png", url: "/api/files/org/1/old.png" }]);
    const { message: current, inline } = await storeAttachments(
      user("u1", [
        { type: "file", mediaType: XLSX, filename: "e.xlsx", url: xlsx },
        { type: "file", mediaType: "image/png", filename: "p.png", url: png },
      ]),
      fakePut,
    );
    const [old, now] = forModel([earlier, current], inline);

    expect(old.parts).toEqual([{ type: "text", text: "[پیوست: old.png — fileKey: org/1/old.png]" }]);
    expect(now.parts.filter((part) => part.type === "file")).toEqual([{ type: "file", mediaType: "image/png", filename: "p.png", url: png }]);
    expect(now.parts.filter((part) => part.type === "text").map((part) => (part as { text: string }).text)).toEqual([
      "[پیوست: e.xlsx — fileKey: org/2026/11/abc-e.xlsx]",
      "[پیوست: p.png — fileKey: org/2026/11/abc-p.png]",
    ]);
  });
});
