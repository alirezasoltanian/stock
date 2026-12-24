import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { forModel, MAX_ATTACHMENTS_PER_MESSAGE, safeFileKeyFromUrl, storeAttachments } from "./attachments";

const png = "data:image/png;base64,iVBORw0KGgo=";
const avif = "data:image/avif;base64,AAAAIGZ0eXBhdmlm";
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

  it("accepts pre-uploaded workspace URLs, strips extra fields, and loads vision bytes", async () => {
    const rawPart = {
      type: "file",
      mediaType: "image/avif",
      filename: "chart",
      url: "/api/files/org/2026/11/abc-chart.avif",
      extraInjected: "drop-me",
    } as unknown as UIMessage["parts"][number];

    const { message, inline } = await storeAttachments(user("u1", [rawPart]), fakePut, {
      workspaceId: "org",
      read: async () => new Uint8Array([1, 2, 3]),
    });

    expect(message.parts[0]).toEqual({
      type: "file",
      mediaType: "image/avif",
      filename: "chart.avif",
      url: "/api/files/org/2026/11/abc-chart.avif",
    });
    expect(inline.get("/api/files/org/2026/11/abc-chart.avif")).toBe("data:image/avif;base64,AQID");
  });

  it("blocks SSRF, path traversal, cross-workspace URLs, and SVG uploads", async () => {
    expect(safeFileKeyFromUrl("http://169.254.169.254/latest/meta-data/", "org")).toBeNull();
    expect(safeFileKeyFromUrl("https://evil.example/a.png", "org")).toBeNull();
    expect(safeFileKeyFromUrl("//evil.example/a.png", "org")).toBeNull();
    expect(safeFileKeyFromUrl("/api/files/org/../other/a.png", "org")).toBeNull();
    expect(safeFileKeyFromUrl("/api/files/org/%2e%2e/other/a.png", "org")).toBeNull();
    expect(safeFileKeyFromUrl("/api/files/other/2026/11/a.png", "org")).toBeNull();

    await expect(
      storeAttachments(
        user("u1", [{ type: "file", mediaType: "image/png", filename: "x.png", url: "http://169.254.169.254/latest/meta-data/" }]),
        fakePut,
        { workspaceId: "org" },
      ),
    ).rejects.toThrow(/معتبر نیست/);

    await expect(
      storeAttachments(
        user("u1", [{ type: "file", mediaType: "image/svg+xml", filename: "x.svg", url: "data:image/svg+xml;base64,PHN2Zz4=" }]),
        fakePut,
      ),
    ).rejects.toThrow(/پذیرفته/);
  });

  it("refuses files it does not accept and enforces max attachment count", async () => {
    await expect(
      storeAttachments(
        user("u1", [{ type: "file", mediaType: "application/x-msdownload", filename: "a.exe", url: "data:application/x-msdownload;base64,AA==" }]),
        fakePut,
      ),
    ).rejects.toThrow(/پذیرفته/);

    const tooMany = Array.from({ length: MAX_ATTACHMENTS_PER_MESSAGE + 1 }, (_, index) => ({
      type: "file" as const,
      mediaType: "image/avif",
      filename: `img-${index}.avif`,
      url: avif,
    }));
    await expect(storeAttachments(user("u1", tooMany), fakePut)).rejects.toThrow(/حداکثر/);
  });

  it("drops file parts from non-user messages", async () => {
    const assistantMsg: UIMessage = {
      id: "a1",
      role: "assistant",
      parts: [
        { type: "text", text: "ok" },
        { type: "file", mediaType: "image/png", filename: "x.png", url: "/api/files/org/1/x.png" },
      ],
    };
    const { message } = await storeAttachments(assistantMsg, fakePut, { workspaceId: "org" });
    expect(message.parts).toEqual([{ type: "text", text: "ok" }]);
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

  it("accepts PDF attachments and passes current-turn PDFs inline to the model", async () => {
    const pdf = "data:application/pdf;base64,JVBERi0xLjQ=";
    const earlier = user("u0", [{ type: "file", mediaType: "application/pdf", filename: "old.pdf", url: "/api/files/org/1/old.pdf" }]);
    const { message: current, inline } = await storeAttachments(
      user("u1", [{ type: "file", mediaType: "application/pdf", filename: "decree.pdf", url: pdf }]),
      fakePut,
    );
    const [old, now] = forModel([earlier, current], inline);

    expect(old.parts).toEqual([{ type: "text", text: "[پیوست: old.pdf — fileKey: org/1/old.pdf]" }]);
    expect(now.parts.filter((part) => part.type === "file")).toEqual([
      { type: "file", mediaType: "application/pdf", filename: "decree.pdf", url: pdf },
    ]);
  });
});
