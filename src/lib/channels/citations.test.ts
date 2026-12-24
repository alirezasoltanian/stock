import { expect, it } from "vitest";
import { baleCitations, feedSources, messageSources } from "./citations";
import { postLink, telegramPostLink } from "./post-links";

it("keeps a working internal permalink and rejects invented links", () => {
  const id = "e0097305-e10e-4e31-b39e-cb7aca822225";
  const postUrl = telegramPostLink("tg:-88:124", { externalKey: "tg:-88", username: "@market" });
  expect(postUrl).toBe("https://t.me/market/124");
  expect(telegramPostLink("tg:-88:124", { externalKey: "tg:-89", username: "market" })).toBeNull();
  expect(postLink("bale", "market", 15)).toBeNull();
  expect(postLink("bale", "market", 15, 1700000000)).toBe("https://ble.ir/market/15/1700000000000");
  const channelSources = feedSources({ items: [{ id, source: "بازار", postUrl }] });
  const text = `[منبع](/channels/posts/${id}) [bogus](/channels/posts/123)`;
  expect(baleCitations(text, channelSources, "https://app.test").trim()).toBe(
    `بازار · https://t.me/market/124 · https://app.test/channels/posts/${id}`,
  );
  expect([...messageSources({ id: "answer", role: "assistant", metadata: { channelSources },
    parts: [{ type: "text", text }] }).cited]).toEqual([id]);

  // Single-post output from read_channel_post is also recognized as a valid citation source
  expect(feedSources({ id, source: "بازار", postUrl })).toEqual([{ id, source: "بازار", postUrl }]);
  expect([
    ...messageSources({
      id: "answer-2",
      role: "assistant",
      parts: [
        {
          type: "dynamic-tool",
          toolName: "read_channel_post",
          toolCallId: "tc-1",
          state: "output-available",
          input: { postId: id },
          output: { id, source: "بازار", postUrl },
        },
        { type: "text", text },
      ],
    }).cited,
  ]).toEqual([id]);
});
