"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, lastAssistantMessageIsCompleteWithToolCalls, type UIMessage } from "ai";
import {
  ArrowUpIcon,
  BrainIcon,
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
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { decideMemoryAction } from "@/app/(app)/assistant/actions";
import { VoiceInput } from "@/components/assistant/voice-input";
import { useAppActions } from "@/components/assistant/app-actions";
import { Button } from "@/components/ui/button";
import { appActionName, appActionResult, type AppActionResult, type RunAppAction } from "@/lib/agent/app-actions";

import { Attachment, AttachmentAction, AttachmentActions, AttachmentContent, AttachmentMedia, AttachmentTitle } from "@/components/ui/attachment";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { buttonVariants } from "@/components/ui/button-variants";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from "@/components/ui/input-group";
import { Message, MessageContent, MessageFooter } from "@/components/ui/message";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/message-scroller";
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
  instrument_quote: "قیمت نماد",
  instrument_history: "تاریخچه‌ی قیمت",
  index_history: "تاریخچه‌ی شاخص",
  fee_estimate: "محاسبه‌ی کارمزد",
  tool_search: "جستجوی ابزار",
  [appActionName]: "تغییر نمای برنامه",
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

  if (output && (name === "import_portfolio_file" || name === "propose_trades") && typeof output.link === "string") {
    return (
      <div className="grid gap-2 rounded-lg border p-3 text-sm">
        <span>{String(output.title)}</span>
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

function Markdown({ text }: { text: string }) {
  return (
    <div className="prose prose-sm max-w-none dark:prose-invert [&_table]:w-full [&_table]:text-sm [&_td]:border [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:px-2 [&_th]:py-1">
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown>
    </div>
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

export function AssistantChat({ id, initialMessages }: { id: string; initialMessages: UIMessage[] }) {
  const [text, setText] = useState("");
  const [files, setFiles] = useState<FileList | null>(null);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const editInput = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const turn = useRef<AbortController | null>(null);
  const run = useAppActions();
  const { messages, sendMessage, regenerate, addToolOutput, status, stop, error } = useChat({
    id,
    messages: initialMessages,
    transport: new DefaultChatTransport({
      api: "/api/chat",
      prepareSendMessagesRequest: ({ id: chatId, messages: all, body }) => {
        const message = all.at(-1);
        return {
          body: { id: chatId, message, currentPage: window.location.pathname, replay: message?.role === "user" ? body?.replay : undefined },
        };
      },
    }),
    sendAutomaticallyWhen: ({ messages: transcript }) => !turn.current?.signal.aborted &&
      !!transcript.at(-1)?.parts.some((part) => isToolPart(part) && toolName(part) === appActionName && part.state === "output-available") &&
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
  });
  const busy = status === "submitted" || status === "streaming";
  const lastUser = messages.findLast((message) => message.role === "user");
  const editingId = editing?.id;

  useEffect(() => {
    if (editingId) editInput.current?.focus();
  }, [editingId]);

  const retry = () => {
    if (!lastUser || busy || editing) return;
    turn.current = new AbortController();
    void regenerate({ messageId: lastUser.id, body: { replay: "retry" } });
  };

  const submitEdit = (message: UIMessage) => {
    if (busy || editing?.id !== message.id || !editing.text.trim()) return;
    turn.current = new AbortController();
    void sendMessage({
      messageId: message.id,
      parts: [...message.parts.filter((part) => part.type === "file"), { type: "text", text: editing.text.trim() }],
    }, { body: { replay: "edit" } });
    setEditing(null);
  };

  const submit = (value: string) => {
    if (busy || editing || (!value.trim() && !files?.length)) return;
    turn.current = new AbortController();
    sendMessage({ text: value.trim() || "این فایل را بخوان.", files: files ?? undefined });
    setText("");
    setFiles(null);
    if (fileInput.current) fileInput.current.value = "";
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <MessageScrollerProvider autoScroll>
        <MessageScroller className="min-h-0 flex-1">
          <MessageScrollerViewport>
            <MessageScrollerContent className="mx-auto w-full max-w-3xl gap-6 py-4">
              {messages.length === 0 && (
                <div className="grid gap-3 py-10 text-center">
                  <p className="text-lg font-semibold">چه کمکی از دستم برمی‌آید؟</p>
                  <p className="text-sm text-muted-foreground">
                    دستیار عددها را از پورتفولیو و بازار می‌خواند و فقط پیشنهاد می‌سازد؛ چیزی بدون تأیید شما ثبت نمی‌شود.
                  </p>
                  <div className="flex flex-wrap justify-center gap-2">
                    {SUGGESTIONS.map((suggestion) => (
                      <button key={suggestion} type="button" className={buttonVariants({ variant: "outline", size: "sm" })} onClick={() => submit(suggestion)}>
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
                  return (
                    <MessageScrollerItem key={message.id} messageId={message.id} scrollAnchor>
                      <Message align="end">
                        <MessageContent>
                          <div className="flex flex-wrap justify-end gap-2">
                            {message.parts.map((part, i) => (part.type === "file" ? <FileChip key={i} part={part} /> : null))}
                          </div>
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
                    </MessageScrollerItem>
                  );
                }
                const tools = message.parts.filter(isToolPart);
                const copyText = copyableText(message);
                return (
                  <MessageScrollerItem key={message.id} messageId={message.id}>
                    <Message>
                      <MessageContent className="gap-3">
                        {(tools.length > 0 || message.parts.some((part) => part.type === "reasoning")) && (
                          <Trace>
                            {message.parts.some((part) => part.type === "reasoning") && (
                              <TraceLine status={running && tools.length === 0 ? "running" : undefined}>
                                <TraceIcon>
                                  <BrainIcon />
                                </TraceIcon>
                                <TraceTitle>فکر کردن</TraceTitle>
                              </TraceLine>
                            )}
                            {tools.map((part) => (
                              <ToolLine key={part.toolCallId} part={part} running={running} run={run} />
                            ))}
                          </Trace>
                        )}
                        {message.parts.map((part, i) => (part.type === "text" && part.text ? <Markdown key={i} text={part.text} /> : null))}
                        {!running && (
                          <MessageFooter className="gap-1 px-0">
                            {copyText && <Button type="button" variant="ghost" size="icon-sm" aria-label="کپی پاسخ" title="کپی پاسخ"
                              onClick={() => copyMessage(copyText)}><CopyIcon /></Button>}
                            {message === messages.at(-1) && lastUser && !busy && !error && !editing && <RetryButton retry={retry} />}
                          </MessageFooter>
                        )}
                      </MessageContent>
                    </Message>
                  </MessageScrollerItem>
                );
              })}
              {status === "submitted" && (
                <TraceLine status="running">
                  <TraceTitle>در حال فکر کردن…</TraceTitle>
                </TraceLine>
              )}
              {error && (
                <div className="grid justify-items-start gap-1">
                  <p className="text-sm text-destructive" role="alert">{error.message || "دستیار جواب نداد."}</p>
                  {lastUser && !busy && !editing && <RetryButton retry={retry} />}
                </div>
              )}
            </MessageScrollerContent>
          </MessageScrollerViewport>
          <MessageScrollerButton />
        </MessageScroller>
      </MessageScrollerProvider>

      <form
        ref={formRef}
        className="mx-auto w-full max-w-3xl"
        onSubmit={(event) => {
          event.preventDefault();
          submit(text);
        }}
      >
        <input
          ref={fileInput}
          type="file"
          multiple
          accept=".xlsx,image/png,image/jpeg,image/webp"
          className="sr-only"
          tabIndex={-1}
          onChange={(event) => setFiles(event.target.files)}
        />
        <InputGroup>
          {files && files.length > 0 && (
            <InputGroupAddon align="block-start" className="flex-wrap">
              {Array.from(files).map((file) => (
                <Attachment key={file.name} size="sm">
                  <AttachmentMedia>{file.type.startsWith("image/") ? <ImageIcon /> : <FileSpreadsheetIcon />}</AttachmentMedia>
                  <AttachmentContent>
                    <AttachmentTitle>{file.name}</AttachmentTitle>
                  </AttachmentContent>
                  <AttachmentActions>
                    <AttachmentAction aria-label={`حذف ${file.name}`} onClick={() => setFiles(null)}>
                      <XIcon />
                    </AttachmentAction>
                  </AttachmentActions>
                </Attachment>
              ))}
            </InputGroupAddon>
          )}
          <InputGroupTextarea
            aria-label="متن پیام"
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder="بپرسید، یا خروجی اکسل و اسکرین‌شات پرتفوی را بفرستید…"
            className="p-3"
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                formRef.current?.requestSubmit();
              }
            }}
          />
          <InputGroupAddon align="block-end">
            <InputGroupButton size="icon-sm" variant="outline" className="rounded-full" aria-label="پیوست فایل" onClick={() => fileInput.current?.click()}>
              <PaperclipIcon />
            </InputGroupButton>
            <VoiceInput disabled={busy} onTranscript={(draft) => setText((current) => current.trim() ? `${current}\n${draft}` : draft)} />
            {busy ? (
              <InputGroupButton size="icon-sm" variant="default" className="ms-auto rounded-full" aria-label="توقف" onClick={() => {
                turn.current?.abort();
                void stop();
              }}>
                <SquareIcon />
              </InputGroupButton>
            ) : (
              <InputGroupButton
                type="submit"
                size="icon-sm"
                variant="default"
                className="ms-auto rounded-full"
                aria-label="ارسال"
                disabled={!!editing || (!text.trim() && !files?.length)}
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
