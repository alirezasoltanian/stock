import { describe, expect, it } from "vitest";

import {
  canAutoFlushQueue,
  enqueueMessage,
  prependQueuedMessage,
  removeQueuedMessage,
  takeNextQueuedMessage,
  type QueuedMessage,
  type QueueFlushGuard,
} from "./queue";

function makeItem(id: string, text = `پیام ${id}`): QueuedMessage {
  return {
    id,
    text,
    draftValue: [text],
    attachments: [],
  };
}

function readyGuard(overrides: Partial<QueueFlushGuard> = {}): QueueFlushGuard {
  return {
    status: "ready",
    hasError: false,
    editing: false,
    paused: false,
    hasPendingClientTool: false,
    willAutoContinue: false,
    awaitingTurnStart: false,
    queueLength: 1,
    ...overrides,
  };
}

describe("chat queue helpers", () => {
  it("preserves FIFO order when enqueueing and taking next message", () => {
    const q1 = enqueueMessage([], makeItem("a"));
    const q2 = enqueueMessage(q1, makeItem("b"));
    const q3 = enqueueMessage(q2, makeItem("c"));

    const first = takeNextQueuedMessage(q3);
    expect(first.next?.id).toBe("a");
    expect(first.rest.map((item) => item.id)).toEqual(["b", "c"]);

    const second = takeNextQueuedMessage(first.rest);
    expect(second.next?.id).toBe("b");
    expect(second.rest.map((item) => item.id)).toEqual(["c"]);
  });

  it("prepends restored failed drafts to the front of the queue", () => {
    const queue = enqueueMessage([], makeItem("next"));
    const restored = prependQueuedMessage(queue, makeItem("failed"));
    expect(restored.map((item) => item.id)).toEqual(["failed", "next"]);
  });

  it("removes a specific queued message without disturbing others", () => {
    const queue = [makeItem("a"), makeItem("b"), makeItem("c")];
    expect(removeQueuedMessage(queue, "b").map((item) => item.id)).toEqual(["a", "c"]);
  });

  it("returns null when taking from an empty queue", () => {
    expect(takeNextQueuedMessage([])).toEqual({ next: null, rest: [] });
  });

  it("allows auto-flush only when ready and unblocked", () => {
    expect(canAutoFlushQueue(readyGuard())).toBe(true);
    expect(canAutoFlushQueue(readyGuard({ queueLength: 0 }))).toBe(false);
    expect(canAutoFlushQueue(readyGuard({ status: "submitted" }))).toBe(false);
    expect(canAutoFlushQueue(readyGuard({ status: "streaming" }))).toBe(false);
    expect(canAutoFlushQueue(readyGuard({ status: "error" }))).toBe(false);
    expect(canAutoFlushQueue(readyGuard({ hasError: true }))).toBe(false);
    expect(canAutoFlushQueue(readyGuard({ editing: true }))).toBe(false);
    expect(canAutoFlushQueue(readyGuard({ paused: true }))).toBe(false);
    expect(canAutoFlushQueue(readyGuard({ hasPendingClientTool: true }))).toBe(false);
    expect(canAutoFlushQueue(readyGuard({ willAutoContinue: true }))).toBe(false);
    expect(canAutoFlushQueue(readyGuard({ awaitingTurnStart: true }))).toBe(false);
  });
});
