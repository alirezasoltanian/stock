"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, lastAssistantMessageIsCompleteWithToolCalls, type FileUIPart, type UIMessage } from "ai";
import {
  ArrowUpIcon,
  BrainIcon,
  ClockIcon,
  CopyIcon,
  FileSpreadsheetIcon,
  ImageIcon,
  PaperclipIcon,
  PencilIcon,
  RotateCcwIcon,
  SquareIcon,
  WrenchIcon,
  XIcon,
} from "lucide-react";
import { messageSources } from "@/lib/channels/citations";
import { Markdown } from "./assistant-markdown";
import { TradeAmounts } from "./proposal-details";
import { decideMemoryAction } from "@/app/(app)/assistant/actions";
import { ChatComposerInput } from "@/components/assistant/chat-composer-input";
import { ChatImageGallery, ImageLightbox, ImageLightboxTrigger, type ChatImageAttachment, type LightboxImageItem } from "@/components/assistant/chat-image-gallery";
import { VoiceInput } from "@/components/assistant/voice-input";
import { useAppActions } from "@/components/assistant/app-actions";
import { Button } from "@/components/ui/button";
import {
  Questionnaire,
  QuestionnaireActions,
  QuestionnaireChoice,
  QuestionnaireChoiceDescription,
  QuestionnaireChoices,
  QuestionnaireDescription,
  QuestionnaireError,
  QuestionnaireInput,
  QuestionnaireItem,
  QuestionnaireNext,
  QuestionnairePrevious,
  QuestionnaireProgress,
  QuestionnaireSkip,
  QuestionnaireSubmit,
  QuestionnaireTitle,
} from "@/components/ui/questionnaire";
import { Spinner } from "@/components/ui/spinner";
import { createTokenInputController, type TokenInputValue } from "@/components/ui/token-input";
import { appActionName, appActionResult, type AppActionResult, type RunAppAction } from "@/lib/agent/app-actions";
import { askUserInput, askUserName, askUserResult, extractAskUserResult, type AskUserResult } from "@/lib/agent/ask-user";
import { extractDirectivesFromValue, type ChatDirectives } from "@/lib/chat/directives";
import {
  canAutoFlushQueue,
  enqueueMessage,
  prependQueuedMessage,
  removeQueuedMessage,
  takeNextQueuedMessage,
  type QueuedAttachment,
  type QueuedMessage,
} from "@/lib/chat/queue";
import {
  EXCEL_MIME_TYPE,
  isAcceptedAttachmentType,
  isVisionImageType,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS_PER_MESSAGE,
  normalizeAttachmentFilename,
  PDF_MIME_TYPE,
} from "@/lib/chat/attachments";

import { Attachment, AttachmentAction, AttachmentActions, AttachmentContent, AttachmentMedia, AttachmentTitle } from "@/components/ui/attachment";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { buttonVariants } from "@/components/ui/button-variants";
import { InputGroup, InputGroupAddon, InputGroupButton } from "@/components/ui/input-group";
import { Message, MessageContent, MessageFooter } from "@/components/ui/message";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { MessageScroller } from "@/components/ui/message-scroller";
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@/components/ui/trace";

const TOOL_TITLES: Record<string, string> = {
  portfolio_overview: "خواندن پورتفولیو",
  list_accounts: "فهرست حساب‌ها",
  list_proposals: "فهرست پیشنهادها",
  import_portfolio_file: "ساختن پیشنهاد از فایل",
  propose_trades: "ساختن پیشنهاد معامله",
  propose_cash_moves: "ساختن پیشنهاد جابه‌جایی نقد",
  propose_transfer: "ساختن پیشنهاد انتقال",
  list_capital_sources: "خواندن منابع سرمایه و صندوق‌ها",
  capital_source_report: "گزارش منبع سرمایه / صندوق",
  check_trade_rules: "بررسی قواعد شخصی",
  list_journal_entries: "خواندن ژورنال تصمیم",
  create_journal_entry: "ثبت در ژورنال تصمیم",
  save_memory: "ذخیره در حافظهٔ دستیار",
  suggest_memory: "پیشنهاد ذخیره در حافظه",
  confirm_memory: "تأیید یا رد حافظه",
  list_memories: "خواندن حافظهٔ دستیار",
  forget_memory: "حذف از حافظهٔ دستیار",
  codal_search: "جستجو در کدال",
  load_skill: "بارگذاری اسکیل",
  channel_feed: "خواندن فید کانال‌ها",
  read_channel_post: "خواندن متن و پیوست پست کانال",
  channel_scorecard: "کارنامهٔ کانال‌ها و شاخه‌ها",
  instrument_quote: "قیمت نماد",
  instrument_history: "تاریخچه‌ی قیمت",
  index_history: "تاریخچه‌ی شاخص",
  fee_estimate: "محاسبه‌ی کارمزد",
  tool_search: "جستجوی ابزار",
  [appActionName]: "تغییر نمای برنامه",
  [askUserName]: "پرسش از شما",
};

const SUGGESTIONS = ["پورتفوی من الان چقدر می‌ارزد؟", "بازده‌ام را با شاخص و تتر مقایسه کن", "قیمت فولاد چند است؟"];

type ToolPart = Extract<UIMessage["parts"][number], { toolCallId: string }>;

const isToolPart = (part: UIMessage["parts"][number]): part is ToolPart => "toolCallId" in part;

function toolName(part: ToolPart) {
  return part.type === "dynamic-tool" ? part.toolName : part.type.replace(/^tool-/, "");
}

function copyableText(message: UIMessage) {
  return message.parts.flatMap((part) => {
    if (part.type === "text") return part.text ? [part.text] : [];
    if (!isToolPart(part) || part.state !== "output-available" || toolName(part) !== appActionName) return [];
    const output = appActionResult.safeParse(part.output);
    return output.success ? [output.data.navigation, output.data.filter, output.data.dialog].filter(Boolean) : [];
  }).join("\n");
}

async function copyMessage(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success("پیام کپی شد");
  } catch {
    toast.error("کپی پیام انجام نشد");
  }
}

function RetryButton({ retry }: { retry: () => void }) {
  return (
    <Button type="button" size="sm" variant="ghost" onClick={retry} data-agent-confirm="درخواست آخر گفتگو دوباره اجرا می‌شود.">
      <RotateCcwIcon aria-hidden="true" />
      تلاش دوباره برای پاسخ
    </Button>
  );
}

function AppActionOutput({ output, run }: { output: AppActionResult; run: RunAppAction | null }) {
  const [result, setResult] = useState(output);
  const [working, setWorking] = useState(false);
  async function apply(input: unknown) {
    if (!run || working) return;
    setWorking(true);
    try {
      const next = await run(input);
      setResult((previous) => ({ ...next, navigation: next.navigation ?? previous.navigation }));
    } catch {
      setResult((previous) => ({ ...previous, filter: "اجرای اکشن با خطا روبه‌رو شد." }));
    } finally {
      setWorking(false);
    }
  }
  return (
    <div className="grid gap-2 rounded-lg border p-3 text-sm">
      <div aria-live="polite">
        {result.navigation && <p>{result.navigation}</p>}
        {result.filter && <p>{result.filter}</p>}
        {result.dialog && <p>{result.dialog}</p>}
      </div>
      {run && (result.retry || result.choices) && (
        <div className="flex flex-wrap gap-2">
          {result.retry && <Button size="sm" variant="outline" disabled={working} onClick={() => apply(result.retry)}>تلاش دوباره</Button>}
          {result.choices?.map(({ value, label }) => (
            <Button key={value} size="sm" variant="outline" disabled={working} onClick={() => apply({ portfolio: value })}>{label}</Button>
          ))}
        </div>
      )}
    </div>
  );
}

function MemorySuggestionCard({ memoryId, content, reason }: { memoryId: string; content: string; reason?: string }) {
  const [state, setState] = useState<"pending" | "approved" | "dismissed">("pending");
  const [working, setWorking] = useState(false);

  async function decide(decision: "approve" | "dismiss") {
    if (working || state !== "pending") return;
    setWorking(true);
    try {
      const result = await decideMemoryAction({ memoryId, decision });
      if (!result.ok) return void toast.error(result.error);
      setState(decision === "approve" ? "approved" : "dismissed");
      toast.success(decision === "approve" ? "در حافظهٔ دستیار ذخیره شد." : "پیشنهاد حافظه رد شد.");
    } finally {
      setWorking(false);
    }
  }

  return (
    <div className="grid gap-2 rounded-lg border p-3 text-sm">
      <div className="font-medium">پیشنهاد ذخیره در حافظهٔ بلندمدت</div>
      <p>{content}</p>
      {reason && <p className="text-xs text-muted-foreground">{reason}</p>}
      {state === "pending" ? (
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" disabled={working} onClick={() => void decide("approve")}>
            ذخیره در حافظه
          </Button>
          <Button type="button" size="sm" variant="outline" disabled={working} onClick={() => void decide("dismiss")}>
            نادیده بگیر
          </Button>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          {state === "approved" ? "تأیید و در حافظهٔ فعال ذخیره شد." : "رد شد و در حافظه ذخیره نشد."}
        </p>
      )}
    </div>
  );
}

function AskUserCard({
  part,
  disabled,
  onSubmitAnswer,
}: {
  part: ToolPart;
  disabled: boolean;
  onSubmitAnswer: (toolCallId: string, output: AskUserResult) => void;
}) {
  const parsedInput = askUserInput.safeParse(part.input);
  if (!parsedInput.success) return null;
  const { title, questions } = parsedInput.data;

  if (part.state === "output-available") {
    const parsedOutput = askUserResult.safeParse(part.output);
    const summary = parsedOutput.success ? parsedOutput.data.summary : [];
    const dismissed = parsedOutput.success ? Boolean(parsedOutput.data.dismissed) : false;
    return (
      <div className="w-full max-w-lg rounded-xl border border-border bg-card px-3.5 py-2.5 text-sm shadow-xs">
        <p className="text-xs font-medium text-muted-foreground">
          {dismissed ? "پرسش رد شد" : (title ?? "پاسخ‌های ثبت‌شده")}
        </p>
        {summary.length > 0 && !dismissed && (
          <dl className="mt-2 grid gap-1.5">
            {summary.map((row) => (
              <div key={row.id} className="flex flex-wrap items-baseline justify-between gap-2 border-t border-border/60 pt-1.5 first:border-t-0 first:pt-0">
                <dt className="text-xs text-muted-foreground">{row.question}</dt>
                <dd className="text-xs font-medium text-foreground">{row.answer}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    );
  }

  if (part.state !== "input-available") {
    return (
      <TraceLine status="running">
        <TraceIcon>
          <WrenchIcon />
        </TraceIcon>
        <TraceTitle>آماده‌سازی گزینه‌های انتخاب…</TraceTitle>
      </TraceLine>
    );
  }

  const items = questions.map((question) => ({
    name: question.id,
    required: question.required ?? false,
    disabled,
    choices: question.type === "text" ? undefined : (question.options ?? []).map((option) => ({ value: option.id })),
  }));

  const handleDismissAll = () => {
    const answers: AskUserResult["answers"] = Object.fromEntries(questions.map((q) => [q.id, { skipped: true }]));
    const summary = questions.map((q) => ({ id: q.id, question: q.title, answer: "رد شده" }));
    onSubmitAnswer(part.toolCallId, { dismissed: true, answers, summary });
  };

  return (
    <div className="w-full max-w-lg rounded-xl border border-border bg-card p-3.5 text-card-foreground shadow-xs">
      <Questionnaire
        items={items}
        shortcuts="numbers"
        onSubmit={(event) => {
          event.preventDefault();
          if (disabled) return;
          const result = extractAskUserResult(questions, new FormData(event.currentTarget));
          onSubmitAnswer(part.toolCallId, result);
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            {title ? <span className="truncate text-xs font-medium text-muted-foreground">{title}</span> : null}
            {questions.length > 1 ? <QuestionnaireProgress /> : null}
          </div>
          <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={disabled} onClick={handleDismissAll}>
            رد همه
          </Button>
        </div>

        {questions.map((question) => (
          <QuestionnaireItem
            key={question.id}
            name={question.id}
            multiple={question.type === "multi"}
            required={question.required ?? false}
            disabled={disabled}
          >
            <QuestionnaireTitle className="flex flex-wrap items-center gap-2">
              <span>{question.title}</span>
              {question.type === "multi" && (
                <span className="rounded-md bg-muted px-1.5 py-0.5 text-[11px] font-normal text-muted-foreground">چندانتخابی</span>
              )}
            </QuestionnaireTitle>
            {question.description ? <QuestionnaireDescription>{question.description}</QuestionnaireDescription> : null}

            {question.type !== "text" && (question.options?.length ?? 0) > 0 && (
              <QuestionnaireChoices>
                {(question.options ?? []).map((option) => (
                  <QuestionnaireChoice key={option.id} value={option.id}>
                    <span>{option.label}</span>
                    {option.description ? (
                      <QuestionnaireChoiceDescription>{option.description}</QuestionnaireChoiceDescription>
                    ) : null}
                  </QuestionnaireChoice>
                ))}
              </QuestionnaireChoices>
            )}

            {(question.type === "text" || question.allowOther) && (
              <QuestionnaireInput
                placeholder={question.placeholder ?? (question.type === "text" ? "پاسخ خود را بنویسید…" : "یا مورد دلخواه را بنویسید…")}
              />
            )}

            <QuestionnaireError />
          </QuestionnaireItem>
        ))}

        <QuestionnaireActions>
          <QuestionnairePrevious disabled={disabled} />
          <QuestionnaireSkip disabled={disabled} />
          <QuestionnaireNext disabled={disabled} />
          <QuestionnaireSubmit disabled={disabled} />
        </QuestionnaireActions>
      </Questionnaire>
    </div>
  );
}

function ToolLine({ part, running, run }: { part: ToolPart; running: boolean; run: RunAppAction | null }) {
  const name = toolName(part);
  const title = TOOL_TITLES[name] ?? name;
  const output = part.state === "output-available" ? (part.output as Record<string, unknown>) : null;

  if (name === appActionName && output) {
    const parsed = appActionResult.safeParse(output);
    if (parsed.success) return <AppActionOutput output={parsed.data} run={run} />;
  }

  if (output && name === "suggest_memory" && output.status === "pending" && typeof output.memoryId === "string" && typeof output.content === "string") {
    return (
      <MemorySuggestionCard
        memoryId={output.memoryId}
        content={output.content}
        reason={typeof output.reason === "string" ? output.reason : undefined}
      />
    );
  }

  if (output && ["import_portfolio_file", "propose_trades", "propose_cash_moves", "propose_transfer"].includes(name) && typeof output.link === "string") {
    return (
      <div className="grid gap-2 rounded-lg border p-3 text-sm">
        <span>{String(output.title)}</span>
        {name === "propose_trades" && <TradeAmounts input={part.input} />}
        <Link href={output.link} className={buttonVariants({ size: "sm", className: "justify-self-start" })}>
          بازبینی و تأیید پیشنهاد
        </Link>
      </div>
    );
  }

  if (part.state === "output-available" || part.state === "output-error") {
    const failed = part.state === "output-error" || (output !== null && "error" in output);
    return (
      <TraceCollapsible>
        <TraceCollapsibleTrigger>
          <TraceLine status={failed ? "error" : undefined}>
            <TraceIcon>
              <WrenchIcon />
            </TraceIcon>
            <TraceTitle>{title}</TraceTitle>
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent>
          <pre className="max-h-64 overflow-auto rounded-md bg-muted p-2 text-left text-xs" dir="ltr">
            {part.state === "output-error" ? part.errorText : JSON.stringify(output, null, 2)}
          </pre>
        </TraceCollapsibleContent>
      </TraceCollapsible>
    );
  }

  return (
    <TraceLine status={running ? "running" : "error"}>
      <TraceIcon>
        <WrenchIcon />
      </TraceIcon>
      <TraceTitle>{title}</TraceTitle>
    </TraceLine>
  );
}

function FileChip({ part }: { part: Extract<UIMessage["parts"][number], { type: "file" }> }) {
  const isImage = part.mediaType.startsWith("image/");
  return (
    <a href={part.url} target="_blank" rel="noreferrer" aria-label={part.filename ?? "پیوست"}>
      <Attachment size="sm">
        <AttachmentMedia>{isImage ? <ImageIcon /> : <FileSpreadsheetIcon />}</AttachmentMedia>
        <AttachmentContent>
          <AttachmentTitle>{part.filename ?? "پیوست"}</AttachmentTitle>
        </AttachmentContent>
      </Attachment>
    </a>
  );
}

type ComposerAttachment = {
  id: string;
  filename: string;
  mediaType: string;
  status: "uploading" | "done";
  url?: string;
  previewUrl?: string;
};

function resolveMimeType(file: File): string {
  if (file.type) return file.type.toLowerCase();
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".xlsx")) return EXCEL_MIME_TYPE;
  if (lower.endsWith(".pdf")) return PDF_MIME_TYPE;
  return "";
}

function splitFileParts(parts: UIMessage["parts"]) {
  const images: ChatImageAttachment[] = [];
  const otherFiles: Extract<UIMessage["parts"][number], { type: "file" }>[] = [];
  for (const part of parts) {
    if (part.type !== "file") continue;
    if (part.mediaType.startsWith("image/")) {
      images.push({ url: part.url, mediaType: part.mediaType, filename: part.filename });
    } else {
      otherFiles.push(part);
    }
  }
  return { images, otherFiles };
}

export function AssistantChat({ id, initialMessages }: { id: string; initialMessages: UIMessage[] }) {
  const router = useRouter();
  const [composer] = useState(createTokenInputController);
  const [composerValue, setComposerValue] = useState<TokenInputValue>([]);
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  const [queuedMessages, setQueuedMessages] = useState<QueuedMessage<TokenInputValue>[]>([]);
  const [queuePaused, setQueuePaused] = useState(false);
  const [turnAborted, setTurnAborted] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const editInput = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const turn = useRef<AbortController | null>(null);
  const attachmentsRef = useRef<ComposerAttachment[]>([]);
  const queuedCountRef = useRef(0);
  const flushingIdRef = useRef<string | null>(null);
  const awaitingTurnStartRef = useRef(false);
  const objectUrlsRef = useRef(new Set<string>());
  const lastDraftRef = useRef<{
    text: string;
    directives?: ChatDirectives;
    value: TokenInputValue;
    attachments: ComposerAttachment[];
  } | null>(null);
  const run = useAppActions();

  useEffect(() => {
    attachmentsRef.current = attachments;
  }, [attachments]);

  useEffect(() => {
    queuedCountRef.current = queuedMessages.length;
  }, [queuedMessages.length]);

  useEffect(() => {
    const urls = objectUrlsRef.current;
    return () => {
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, []);

  const revokePreview = useCallback((previewUrl?: string) => {
    if (!previewUrl) return;
    URL.revokeObjectURL(previewUrl);
    objectUrlsRef.current.delete(previewUrl);
  }, []);

  const [progress, setProgress] = useState("ارسال پیام و بررسی پیوست‌ها");
  const { messages, sendMessage, regenerate, addToolOutput, status, stop, error } = useChat({
    id,
    messages: initialMessages,
    onData(part) {
      if (part.type === "data-progress") {
        if (part.data === "context") setProgress("آماده‌سازی حافظه و ابزارها");
        if (part.data === "model") setProgress("در انتظار پاسخ مدل");
        return;
      }
      if (part.type === "data-chat-title" && part.data && typeof part.data === "object") {
        const payload = part.data as { id?: unknown; title?: unknown };
        if (typeof payload.title === "string" && payload.title.trim()) {
          document.title = `${payload.title.trim()} | دستیار`;
        }
        if (typeof payload.id === "string" && window.location.pathname === "/assistant/new") {
          window.history.replaceState({}, "", `/assistant/${payload.id}`);
        }
      }
    },
    transport: new DefaultChatTransport({
      api: "/api/chat",
      prepareSendMessagesRequest: ({ id: chatId, messages: all, body }) => {
        setProgress("ارسال پیام و بررسی پیوست‌ها");
        const message = all.at(-1);
        return {
          body: {
            id: chatId,
            message,
            currentPage: window.location.pathname,
            replay: message?.role === "user" ? body?.replay : undefined,
            directives: message?.role === "user" ? body?.directives : undefined,
          },
        };
      },
    }),
    sendAutomaticallyWhen: ({ messages: transcript }) => !turn.current?.signal.aborted &&
      !!transcript.at(-1)?.parts.some(
        (part) => isToolPart(part) && (toolName(part) === appActionName || toolName(part) === askUserName) && part.state === "output-available",
      ) &&
      lastAssistantMessageIsCompleteWithToolCalls({ messages: transcript }),
    async onToolCall({ toolCall }) {
      if (toolCall.toolName !== appActionName || toolCall.providerExecuted) return;
      const output = await run?.(toolCall.input, turn.current?.signal).catch(() => ({ filter: "اجرای اکشن با خطا روبه‌رو شد." }));
      void addToolOutput({
        tool: appActionName,
        toolCallId: toolCall.toolCallId,
        output: output ?? { filter: "اکشن در این صفحه در دسترس نبود." },
      });
    },
    onFinish: () => {
      lastDraftRef.current = null;
    },
    onError: () => {
      awaitingTurnStartRef.current = false;
      if (queuedCountRef.current > 0) setQueuePaused(true);
      const draft = lastDraftRef.current;
      if (!draft) return;
      lastDraftRef.current = null;
      const hasDraftContent = draft.value.length > 0 || draft.attachments.length > 0;
      if (!hasDraftContent) return;

      const composerHasContent = composer.getLabel().trim().length > 0 || attachmentsRef.current.length > 0;
      if (composerHasContent) {
        const restoredAttachments: QueuedAttachment[] = draft.attachments
          .filter((item): item is ComposerAttachment & { url: string } => item.status === "done" && typeof item.url === "string")
          .map((item) => ({
            id: item.id,
            url: item.url,
            filename: item.filename,
            mediaType: item.mediaType,
          }));
        if (draft.text || restoredAttachments.length > 0) {
          setQueuedMessages((current) =>
            prependQueuedMessage(current, {
              id: crypto.randomUUID(),
              text: draft.text,
              directives: draft.directives,
              draftValue: draft.value,
              attachments: restoredAttachments,
            }),
          );
          setQueuePaused(true);
        }
        return;
      }

      if (draft.value.length > 0) {
        composer.setValue(draft.value);
        setComposerValue(draft.value);
      }
      if (draft.attachments.length > 0) {
        setAttachments((current) => {
          const existingUrls = new Set(current.map((item) => item.url).filter(Boolean));
          const restored = draft.attachments.filter((item) => !item.url || !existingUrls.has(item.url));
          return [...restored, ...current].slice(0, MAX_ATTACHMENTS_PER_MESSAGE);
        });
      }
    },
  });
  const busy = status === "submitted" || status === "streaming";
  const tail = messages.at(-1);
  const latest = tail?.role === "assistant" ? tail.parts.at(-1) : undefined;
  const hasPendingAppAction =
    tail?.role === "assistant" &&
    tail.parts.some(
      (part) =>
        isToolPart(part) &&
        toolName(part) === appActionName &&
        (part.state === "input-available" || part.state === "input-streaming"),
    );
  const hasPendingAskUser =
    tail?.role === "assistant" &&
    tail.parts.some(
      (part) =>
        isToolPart(part) &&
        toolName(part) === askUserName &&
        (part.state === "input-available" || part.state === "input-streaming"),
    );
  const hasPendingClientTool = hasPendingAppAction || hasPendingAskUser;
  const willAutoContinue =
    !turnAborted &&
    tail?.role === "assistant" &&
    tail.parts.some(
      (part) =>
        isToolPart(part) &&
        (toolName(part) === appActionName || toolName(part) === askUserName) &&
        part.state === "output-available",
    ) &&
    lastAssistantMessageIsCompleteWithToolCalls({ messages });
  const shouldQueue = busy || hasPendingAppAction || willAutoContinue;
  const isQueuePaused = queuePaused && queuedMessages.length > 0;
  const waiting = status === "submitted" || (busy && (!latest || latest.type === "step-start" ||
    ("state" in latest && (latest.state === "output-available" || latest.state === "output-error"))));
  const uploadingCount = attachments.filter((item) => item.status === "uploading").length;
  const readyAttachments = attachments.filter(
    (item): item is ComposerAttachment & { url: string } => item.status === "done" && typeof item.url === "string",
  );
  const lastUser = messages.findLast((message) => message.role === "user");
  const editingId = editing?.id;

  useEffect(() => {
    if (editingId) editInput.current?.focus();
  }, [editingId]);

  const addFiles = useCallback(async (incoming: File[]) => {
    if (incoming.length === 0) return;

    const remaining = MAX_ATTACHMENTS_PER_MESSAGE - attachmentsRef.current.length;
    if (remaining <= 0) {
      toast.error(`حداکثر ${MAX_ATTACHMENTS_PER_MESSAGE} پیوست در هر پیام مجاز است.`);
      return;
    }

    const batch = incoming.slice(0, remaining);
    if (incoming.length > remaining) {
      toast.error(`حداکثر ${MAX_ATTACHMENTS_PER_MESSAGE} پیوست در هر پیام مجاز است.`);
    }

    const pending: Array<{ tempId: string; file: File; filename: string; mediaType: string; previewUrl?: string }> = [];
    for (const file of batch) {
      const mediaType = resolveMimeType(file);
      if (!isAcceptedAttachmentType(mediaType)) {
        toast.error("فقط تصویر (PNG، JPG، WebP، AVIF)، فایل PDF و اکسل (XLSX) پذیرفته می‌شود.");
        continue;
      }
      if (file.size <= 0 || file.size > MAX_ATTACHMENT_BYTES) {
        toast.error(`حجم فایل «${file.name || "پیوست"}» باید کمتر از ۱۰ مگابایت باشد.`);
        continue;
      }
      const tempId = crypto.randomUUID();
      const filename = normalizeAttachmentFilename(file.name, mediaType);
      const previewUrl = isVisionImageType(mediaType) ? URL.createObjectURL(file) : undefined;
      if (previewUrl) objectUrlsRef.current.add(previewUrl);
      pending.push({ tempId, file, filename, mediaType, previewUrl });
    }

    if (pending.length === 0) return;

    setAttachments((current) => [
      ...current,
      ...pending.map((item) => ({
        id: item.tempId,
        filename: item.filename,
        mediaType: item.mediaType,
        status: "uploading" as const,
        previewUrl: item.previewUrl,
      })),
    ]);

    await Promise.all(
      pending.map(async (item) => {
        try {
          const formData = new FormData();
          formData.append("file", item.file, item.filename);
          const response = await fetch("/api/chat/upload", { method: "POST", body: formData });
          const payload = (await response.json().catch(() => null)) as
            | { id: string; url: string; filename: string; mediaType: string }
            | { error?: string }
            | null;

          if (!response.ok || !payload || !("url" in payload)) {
            const message = payload && "error" in payload && payload.error ? payload.error : "آپلود فایل انجام نشد.";
            throw new Error(message);
          }

          revokePreview(item.previewUrl);
          setAttachments((current) =>
            current.map((entry) =>
              entry.id === item.tempId
                ? {
                    id: payload.id,
                    url: payload.url,
                    filename: payload.filename,
                    mediaType: payload.mediaType,
                    status: "done",
                  }
                : entry,
            ),
          );
        } catch (uploadError) {
          revokePreview(item.previewUrl);
          setAttachments((current) => current.filter((entry) => entry.id !== item.tempId));
          toast.error(uploadError instanceof Error ? uploadError.message : "آپلود فایل انجام نشد.");
        }
      }),
    );
  }, [revokePreview]);

  const removeAttachment = useCallback((attachmentId: string) => {
    setAttachments((current) => {
      const target = current.find((item) => item.id === attachmentId);
      if (target?.previewUrl) revokePreview(target.previewUrl);
      return current.filter((item) => item.id !== attachmentId);
    });
  }, [revokePreview]);

  const reattachImage = useCallback((image: ChatImageAttachment) => {
    if (attachmentsRef.current.some((item) => item.url === image.url)) {
      composer.focus({ at: "end" });
      return;
    }
    if (attachmentsRef.current.length >= MAX_ATTACHMENTS_PER_MESSAGE) {
      toast.error(`حداکثر ${MAX_ATTACHMENTS_PER_MESSAGE} پیوست در هر پیام مجاز است.`);
      return;
    }
    setAttachments((current) => [
      ...current,
      {
        id: crypto.randomUUID(),
        url: image.url,
        filename: image.filename ?? "image",
        mediaType: image.mediaType,
        status: "done",
      },
    ]);
    composer.focus({ at: "end" });
  }, [composer]);

  useEffect(() => {
    const form = formRef.current;
    if (!form) return;
    const onDragOver = (event: globalThis.DragEvent) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      setIsDragging(true);
    };
    const onDragLeave = (event: globalThis.DragEvent) => {
      if (form.contains(event.relatedTarget as Node | null)) return;
      setIsDragging(false);
    };
    const onDrop = (event: globalThis.DragEvent) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      setIsDragging(false);
      const dropped = Array.from(event.dataTransfer.files);
      if (dropped.length > 0) void addFiles(dropped);
    };
    form.addEventListener("dragover", onDragOver);
    form.addEventListener("dragleave", onDragLeave);
    form.addEventListener("drop", onDrop);
    return () => {
      form.removeEventListener("dragover", onDragOver);
      form.removeEventListener("dragleave", onDragLeave);
      form.removeEventListener("drop", onDrop);
    };
  }, [addFiles]);

  const retry = () => {
    if (!lastUser || busy || editing) return;
    setTurnAborted(false);
    turn.current = new AbortController();
    void regenerate({ messageId: lastUser.id, body: { replay: "retry" } });
  };

  const submitEdit = (message: UIMessage) => {
    if (busy || editing?.id !== message.id || !editing.text.trim()) return;
    setTurnAborted(false);
    turn.current = new AbortController();
    void sendMessage({
      messageId: message.id,
      parts: [...message.parts.filter((part) => part.type === "file"), { type: "text", text: editing.text.trim() }],
    }, { body: { replay: "edit" } });
    setEditing(null);
  };

  const dispatchMessage = useCallback(
    (payload: {
      text: string;
      directives?: ChatDirectives;
      draftValue: TokenInputValue;
      attachments: QueuedAttachment[];
    }) => {
      const fileParts: FileUIPart[] = payload.attachments.map((item) => ({
        type: "file",
        url: item.url,
        mediaType: item.mediaType,
        filename: item.filename,
      }));
      lastDraftRef.current = {
        text: payload.text,
        directives: payload.directives,
        value: payload.draftValue,
        attachments: payload.attachments.map((item) => ({ ...item, status: "done" as const })),
      };
      setTurnAborted(false);
      turn.current = new AbortController();
      const requestOptions = payload.directives ? { body: { directives: payload.directives } } : undefined;
      const pending = payload.text
        ? sendMessage({ text: payload.text, files: fileParts.length > 0 ? fileParts : undefined }, requestOptions)
        : sendMessage({ files: fileParts }, requestOptions);
      void pending.catch(() => {
        awaitingTurnStartRef.current = false;
      });
    },
    [sendMessage],
  );

  useEffect(() => {
    if (status !== "ready") {
      awaitingTurnStartRef.current = false;
    }
  }, [status]);

  useEffect(() => {
    if (
      !canAutoFlushQueue({
        status,
        hasError: Boolean(error),
        editing: Boolean(editing),
        paused: isQueuePaused,
        hasPendingClientTool,
        willAutoContinue,
        awaitingTurnStart: awaitingTurnStartRef.current,
        queueLength: queuedMessages.length,
      })
    ) {
      return;
    }
    const { next } = takeNextQueuedMessage(queuedMessages);
    if (!next || flushingIdRef.current === next.id) return;
    flushingIdRef.current = next.id;
    awaitingTurnStartRef.current = true;
    setQueuedMessages((current) => removeQueuedMessage(current, next.id));
    dispatchMessage(next);
  }, [
    status,
    error,
    editing,
    isQueuePaused,
    hasPendingClientTool,
    willAutoContinue,
    queuedMessages,
    dispatchMessage,
  ]);

  const sendPayload = (trimmed: string, directives?: ChatDirectives, draftValue: TokenInputValue = trimmed ? [trimmed] : []) => {
    if (editing || uploadingCount > 0 || (!trimmed && readyAttachments.length === 0)) return;
    const queuedAttachments: QueuedAttachment[] = readyAttachments.map((item) => ({
      id: item.id,
      url: item.url,
      filename: item.filename,
      mediaType: item.mediaType,
    }));
    if (shouldQueue) {
      const item: QueuedMessage<TokenInputValue> = {
        id: crypto.randomUUID(),
        text: trimmed,
        directives,
        draftValue,
        attachments: queuedAttachments,
      };
      setQueuePaused(false);
      setQueuedMessages((current) => enqueueMessage(current, item));
    } else {
      awaitingTurnStartRef.current = true;
      dispatchMessage({
        text: trimmed,
        directives,
        draftValue,
        attachments: queuedAttachments,
      });
    }
    composer.clear();
    setComposerValue([]);
    setAttachments([]);
    if (fileInput.current) fileInput.current.value = "";
  };

  const removeQueuedItem = (itemId: string) => {
    setQueuedMessages((current) => {
      const next = removeQueuedMessage(current, itemId);
      if (next.length === 0) setQueuePaused(false);
      return next;
    });
  };

  const editQueuedItem = (item: QueuedMessage<TokenInputValue>) => {
    if (hasComposerContent || attachments.length > 0) {
      toast.info("ابتدا متن فعلی ویرایشگر را خالی یا به صف اضافه کنید.");
      return;
    }
    setQueuedMessages((current) => {
      const next = removeQueuedMessage(current, item.id);
      if (next.length === 0) setQueuePaused(false);
      return next;
    });
    composer.setValue(item.draftValue);
    setComposerValue(item.draftValue);
    if (item.attachments.length > 0) {
      setAttachments(item.attachments.map((att) => ({ ...att, status: "done" as const })));
    }
    composer.focus({ at: "end" });
  };

  const sendQueuedNow = (item: QueuedMessage<TokenInputValue>) => {
    if (shouldQueue || editing) return;
    flushingIdRef.current = item.id;
    awaitingTurnStartRef.current = true;
    setQueuePaused(false);
    setQueuedMessages((current) => removeQueuedMessage(current, item.id));
    dispatchMessage(item);
  };

  const submitTokens = (value: TokenInputValue) => {
    const extracted = extractDirectivesFromValue(value);
    if (extracted.localAction === "new-conversation") {
      composer.clear();
      setComposerValue([]);
      router.push("/assistant/new");
      return;
    }
    sendPayload(extracted.text, extracted.directives, value);
  };

  const hasComposerContent = extractDirectivesFromValue(composerValue).text.length > 0;
  const canSubmit = !editing && uploadingCount === 0 && (hasComposerContent || readyAttachments.length > 0);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <MessageScroller>
        {messages.length === 0 && (
          <div className="grid gap-3 py-10 text-center">
            <p className="text-lg font-semibold">چه کمکی از دستم برمی‌آید؟</p>
            <p className="text-sm text-muted-foreground">
              دستیار عددها را از پورتفولیو و بازار می‌خواند و فقط پیشنهاد می‌سازد؛ چیزی بدون تأیید شما ثبت نمی‌شود.
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              {SUGGESTIONS.map((suggestion) => (
                <button key={suggestion} type="button" className={buttonVariants({ variant: "outline", size: "sm" })} onClick={() => sendPayload(suggestion)}>
                  {suggestion}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((message, index) => {
          const running = busy && index === messages.length - 1;
          if (message.role === "user") {
            const userText = message.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");
            const { images, otherFiles } = splitFileParts(message.parts);
            return (
              <div key={message.id} className="min-w-0 shrink-0">
                <Message align="end">
                  <MessageContent>
                    {images.length > 0 && (
                      <ChatImageGallery images={images} align="end" onReattach={reattachImage} />
                    )}
                    {otherFiles.length > 0 && (
                      <div className="flex flex-wrap justify-end gap-2">
                        {otherFiles.map((part, i) => (
                          <FileChip key={`${part.url}-${i}`} part={part} />
                        ))}
                      </div>
                    )}
                    {editing?.id === message.id ? (
                      <form className="grid w-full gap-2" onSubmit={(event) => {
                        event.preventDefault();
                        submitEdit(message);
                      }}>
                        <Textarea ref={editInput} aria-label="ویرایش متن پیام" value={editing.text}
                          onChange={(event) => setEditing({ id: message.id, text: event.target.value })} />
                        <div className="flex flex-wrap gap-2">
                          <Button type="submit" size="sm" disabled={!editing.text.trim()}
                            data-agent-confirm="پیام ویرایش‌شده ارسال و پاسخ قبلی جایگزین می‌شود.">ذخیره و ارسال</Button>
                          <Button type="button" variant="outline" size="sm" onClick={() => setEditing(null)}>انصراف</Button>
                        </div>
                      </form>
                    ) : userText && (
                      <Bubble align="end" variant="muted">
                        <BubbleContent className="whitespace-pre-wrap">{userText}</BubbleContent>
                      </Bubble>
                    )}
                    {editing?.id !== message.id && (
                      <MessageFooter className="gap-1 px-0">
                        {userText && <Button type="button" variant="ghost" size="icon-sm" aria-label="کپی پیام" title="کپی پیام"
                          onClick={() => copyMessage(userText)}><CopyIcon /></Button>}
                        {userText && message.id === lastUser?.id && (
                          <Button type="button" variant="ghost" size="icon-sm" aria-label="ویرایش پیام" title="ویرایش آخرین پیام"
                            disabled={busy || !!editing} onClick={() => setEditing({ id: message.id, text: userText })}><PencilIcon /></Button>
                        )}
                        {message === messages.at(-1) && !busy && !error && !editing && <RetryButton retry={retry} />}
                      </MessageFooter>
                    )}
                  </MessageContent>
                </Message>
              </div>
            );
          }
          const { offered, cited } = messageSources(message);
          const tools = message.parts.filter(isToolPart);
          const traceTools = tools.filter((part) => toolName(part) !== askUserName);
          const copyText = copyableText(message);
          const { images: assistantImages, otherFiles: assistantFiles } = splitFileParts(message.parts);
          return (
            <div key={message.id} className="min-w-0 shrink-0">
              <Message>
                <MessageContent className="gap-3">
                  {assistantImages.length > 0 && (
                    <ChatImageGallery images={assistantImages} align="start" onReattach={reattachImage} />
                  )}
                  {assistantFiles.length > 0 && (
                    <div className="flex flex-wrap justify-start gap-2">
                      {assistantFiles.map((part, i) => (
                        <FileChip key={`${part.url}-${i}`} part={part} />
                      ))}
                    </div>
                  )}
                  {(traceTools.length > 0 || message.parts.some((part) => part.type === "reasoning")) && (
                    <Trace>
                      {message.parts.some((part) => part.type === "reasoning") && (
                        <TraceLine status={running && traceTools.length === 0 ? "running" : undefined}>
                          <TraceIcon>
                            <BrainIcon />
                          </TraceIcon>
                          <TraceTitle>فکر کردن</TraceTitle>
                        </TraceLine>
                      )}
                      {traceTools.map((part) => (
                        <ToolLine key={part.toolCallId} part={part} running={running} run={run} />
                      ))}
                    </Trace>
                  )}
                  {message.parts.map((part, i) => {
                    if (part.type === "text" && part.text) {
                      return <Markdown key={i} text={part.text} sources={offered} />;
                    }
                    if (isToolPart(part) && toolName(part) === askUserName) {
                      return (
                        <AskUserCard
                          key={part.toolCallId}
                          part={part}
                          disabled={busy || index !== messages.length - 1}
                          onSubmitAnswer={(toolCallId, output) => {
                            setTurnAborted(false);
                            turn.current = new AbortController();
                            void addToolOutput({ tool: askUserName, toolCallId, output });
                          }}
                        />
                      );
                    }
                    return null;
                  })}
                  {!cited.size && offered.size > 0 && (
                    <TraceCollapsible>
                      <TraceCollapsibleTrigger>پست‌های بررسی‌شده (بدون ارجاع مشخص)</TraceCollapsibleTrigger>
                      <TraceCollapsibleContent>
                      {Array.from(offered.values(), item => (
                        <a key={item.id} className="block underline" target="_blank" rel="noreferrer" href={`/channels/posts/${item.id}`}>{item.source}</a>
                      ))}
                      </TraceCollapsibleContent>
                    </TraceCollapsible>
                  )}
                  {!running && (
                    <MessageFooter className="gap-1 px-0">
                      {copyText && <Button type="button" variant="ghost" size="icon-sm" aria-label="کپی پاسخ" title="کپی پاسخ"
                        onClick={() => copyMessage(copyText)}><CopyIcon /></Button>}
                      {message === messages.at(-1) && lastUser && !busy && !error && !editing && <RetryButton retry={retry} />}
                    </MessageFooter>
                  )}
                </MessageContent>
              </Message>
            </div>
          );
        })}
        {waiting && (
          <TraceLine status="running">
            <TraceTitle><WaitStatus label={progress} /></TraceTitle>
          </TraceLine>
        )}
        {error && (
          <div className="grid justify-items-start gap-1">
            <p className="text-sm text-destructive" role="alert">{error.message || "دستیار جواب نداد."}</p>
            {lastUser && !busy && !editing && <RetryButton retry={retry} />}
          </div>
        )}
      </MessageScroller>

      <form
        ref={formRef}
        className={`mx-auto w-full max-w-3xl rounded-2xl transition-colors ${isDragging ? "ring-2 ring-primary ring-offset-2 ring-offset-background" : ""}`}
        onSubmit={(event) => {
          event.preventDefault();
          submitTokens(composer.getValue());
        }}
      >
        <input
          ref={fileInput}
          type="file"
          multiple
          accept="image/png,image/jpeg,image/webp,image/avif,.pdf,.xlsx"
          className="hidden"
          tabIndex={-1}
          onChange={(event) => {
            const selected = Array.from(event.target.files ?? []);
            event.target.value = "";
            if (selected.length > 0) void addFiles(selected);
          }}
        />
        {queuedMessages.length > 0 && (
          <div
            className="mb-2 rounded-xl border border-border/80 bg-muted/40 px-2.5 py-2 text-xs"
            aria-live="polite"
            aria-label="صف پیام‌های آماده ارسال"
          >
            <div className="mb-1.5 flex items-center justify-between gap-2 text-muted-foreground">
              <span className="flex items-center gap-1.5 font-medium">
                <ClockIcon aria-hidden="true" className="size-3.5 shrink-0" />
                <span>
                  {isQueuePaused
                    ? `صف ارسال متوقف شد (${queuedMessages.length.toLocaleString("fa-IR")})`
                    : hasPendingAskUser
                      ? `در انتظار پاسخ به پرسش (${queuedMessages.length.toLocaleString("fa-IR")})`
                      : `در صف ارسال (${queuedMessages.length.toLocaleString("fa-IR")})`}
                </span>
              </span>
              {isQueuePaused && !shouldQueue && !editing && (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => {
                    const first = queuedMessages[0];
                    if (first) sendQueuedNow(first);
                  }}
                >
                  ادامه صف
                </Button>
              )}
            </div>
            <ul className="grid max-h-32 gap-1 overflow-y-auto">
              {queuedMessages.map((item) => (
                <li
                  key={item.id}
                  className="flex items-start gap-2 rounded-lg bg-background/85 px-2.5 py-1.5 ring-1 ring-border/60"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    {item.text ? (
                      <p className="line-clamp-2 whitespace-pre-wrap break-words text-foreground">{item.text}</p>
                    ) : (
                      <p className="text-muted-foreground">فقط پیوست</p>
                    )}
                    {item.attachments.length > 0 && (
                      <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
                        <PaperclipIcon aria-hidden="true" className="size-3 shrink-0" />
                        <span>{item.attachments.length.toLocaleString("fa-IR")} پیوست</span>
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    {!shouldQueue && (
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        aria-label="ارسال این پیام"
                        title="ارسال الان"
                        disabled={!!editing}
                        onClick={() => sendQueuedNow(item)}
                      >
                        <ArrowUpIcon aria-hidden="true" />
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      aria-label="ویرایش پیام در صف"
                      title="ویرایش"
                      onClick={() => editQueuedItem(item)}
                    >
                      <PencilIcon aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      aria-label="حذف از صف"
                      title="حذف از صف"
                      onClick={() => removeQueuedItem(item.id)}
                    >
                      <XIcon aria-hidden="true" />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
        <InputGroup>
          {attachments.length > 0 && (() => {
            const previewItems: LightboxImageItem[] = attachments.flatMap((item) => {
              const src = item.previewUrl ?? item.url;
              if (!item.mediaType.startsWith("image/") || !src) return [];
              return [{ itemId: item.id, url: src, mediaType: item.mediaType, filename: item.filename, label: item.filename }];
            });
            return (
              <InputGroupAddon align="block-start" className="cursor-default flex-wrap gap-2">
                <ImageLightbox items={previewItems}>
                  {attachments.map((item) => {
                    const isImage = item.mediaType.startsWith("image/");
                    const src = item.previewUrl ?? item.url;
                    return (
                      <Attachment key={item.id} size="sm" state={item.status === "uploading" ? "uploading" : "done"}>
                        {isImage && src ? (
                          <ImageLightboxTrigger
                            itemId={item.id}
                            aria-label={`بزرگ‌نمایی ${item.filename}`}
                            className="cursor-pointer rounded-lg focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
                          >
                            {({ imageRef }) => (
                              <AttachmentMedia variant="image" className="ring-1 ring-border/60">
                                {/* oxlint-disable-next-line next/no-img-element -- local blob preview or /api/files/ redirect */}
                                <img ref={imageRef} src={src} alt={item.filename} className="size-full object-cover" />
                                {item.status === "uploading" && (
                                  <span className="absolute inset-0 flex items-center justify-center bg-black/45 text-white">
                                    <Spinner className="size-4" />
                                  </span>
                                )}
                              </AttachmentMedia>
                            )}
                          </ImageLightboxTrigger>
                        ) : (
                          <AttachmentMedia variant="icon">
                            {item.status === "uploading" ? (
                              <Spinner className="size-4" />
                            ) : isImage ? (
                              <ImageIcon />
                            ) : (
                              <FileSpreadsheetIcon />
                            )}
                          </AttachmentMedia>
                        )}
                        <AttachmentContent>
                          <AttachmentTitle>{item.filename}</AttachmentTitle>
                        </AttachmentContent>
                        <AttachmentActions>
                          <AttachmentAction className="cursor-pointer" aria-label={`حذف ${item.filename}`} onClick={() => removeAttachment(item.id)}>
                            <XIcon />
                          </AttachmentAction>
                        </AttachmentActions>
                      </Attachment>
                    );
                  })}
                </ImageLightbox>
              </InputGroupAddon>
            );
          })()}
          <ChatComposerInput
            controller={composer}
            anchorRef={formRef}
            placeholder={shouldQueue ? "پیام بعدی را بنویسید (در صف ارسال قرار می‌گیرد)…" : "بپرسید، @ برای ارجاع، / برای دستورها…"}
            onValueChange={setComposerValue}
            onSubmit={submitTokens}
            onPasteFiles={(files) => void addFiles(files)}
          />
          <InputGroupAddon align="block-end">
            <InputGroupButton size="icon-sm" variant="outline" className="rounded-full" aria-label="پیوست فایل" onClick={() => fileInput.current?.click()}>
              <PaperclipIcon />
            </InputGroupButton>
            <VoiceInput
              disabled={!!editing}
              onTranscript={(draft) => {
                const current = composer.getLabel();
                composer.insert(current.trim() ? `\n${draft}` : draft, { at: "end" });
                composer.focus({ at: "end" });
              }}
            />
            {busy ? (
              <div className="ms-auto flex items-center gap-1.5">
                <InputGroupButton
                  size="icon-sm"
                  variant={canSubmit ? "outline" : "default"}
                  className="rounded-full"
                  aria-label="توقف"
                  title="توقف پاسخ فعلی"
                  onClick={() => {
                    if (queuedMessages.length > 0) setQueuePaused(true);
                    setTurnAborted(true);
                    turn.current?.abort();
                    void stop();
                  }}
                >
                  <SquareIcon />
                </InputGroupButton>
                {canSubmit && (
                  <InputGroupButton
                    type="submit"
                    size="icon-sm"
                    variant="default"
                    className="rounded-full"
                    aria-label="افزودن به صف ارسال"
                    title="افزودن به صف ارسال"
                  >
                    <ArrowUpIcon />
                  </InputGroupButton>
                )}
              </div>
            ) : (
              <InputGroupButton
                type="submit"
                size="icon-sm"
                variant="default"
                className="ms-auto rounded-full"
                aria-label="ارسال"
                disabled={!canSubmit}
              >
                <ArrowUpIcon />
              </InputGroupButton>
            )}
          </InputGroupAddon>
        </InputGroup>
      </form>
    </div>
  );
}

function WaitStatus({ label }: { label: string }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const timer = window.setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <span>
      <output>{label}…</output>
      <span aria-hidden="true"> {seconds.toLocaleString("fa-IR")} ثانیه</span>
    </span>
  );
}
