import type { ChatDirectives, TokenSegment } from "./directives";

export type QueuedAttachment = {
  id: string;
  url: string;
  filename: string;
  mediaType: string;
};

export type QueuedMessage<TDraft = TokenSegment[]> = {
  id: string;
  text: string;
  directives?: ChatDirectives;
  draftValue: TDraft;
  attachments: QueuedAttachment[];
};

export type QueueFlushGuard = {
  status: "ready" | "submitted" | "streaming" | "error";
  hasError: boolean;
  editing: boolean;
  paused: boolean;
  hasPendingClientTool: boolean;
  willAutoContinue: boolean;
  awaitingTurnStart: boolean;
  queueLength: number;
};

export function canAutoFlushQueue(guard: QueueFlushGuard): boolean {
  return (
    guard.queueLength > 0 &&
    guard.status === "ready" &&
    !guard.hasError &&
    !guard.editing &&
    !guard.paused &&
    !guard.hasPendingClientTool &&
    !guard.willAutoContinue &&
    !guard.awaitingTurnStart
  );
}

export function enqueueMessage<TDraft>(
  queue: readonly QueuedMessage<TDraft>[],
  item: QueuedMessage<TDraft>,
): QueuedMessage<TDraft>[] {
  return [...queue, item];
}

export function prependQueuedMessage<TDraft>(
  queue: readonly QueuedMessage<TDraft>[],
  item: QueuedMessage<TDraft>,
): QueuedMessage<TDraft>[] {
  return [item, ...queue];
}

export function removeQueuedMessage<TDraft>(
  queue: readonly QueuedMessage<TDraft>[],
  id: string,
): QueuedMessage<TDraft>[] {
  return queue.filter((item) => item.id !== id);
}

export function takeNextQueuedMessage<TDraft>(
  queue: readonly QueuedMessage<TDraft>[],
): { next: QueuedMessage<TDraft> | null; rest: QueuedMessage<TDraft>[] } {
  if (queue.length === 0) return { next: null, rest: [] };
  const [next, ...rest] = queue;
  return { next, rest };
}
