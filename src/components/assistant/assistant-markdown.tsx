"use client";

import { createContext, useContext, type ComponentProps } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { FeedSource } from "@/lib/channels/citations";
import { ChatLink } from "./proposal-details";

const SourceContext = createContext<ReadonlyMap<string, FeedSource>>(new Map());

function SourceLink({ href, children, title }: ComponentProps<"a">) {
  const sources = useContext(SourceContext);
  if (!href?.startsWith("/channels/posts/")) return <ChatLink href={href} title={title}>{children}</ChatLink>;
  const item = sources.get(href.slice("/channels/posts/".length));
  if (!item) return <span>منبع تأیید نشد</span>;
  return (
    <span className="mx-1 inline-flex flex-wrap gap-1 text-xs font-medium text-primary">
      <a className="underline underline-offset-4" href={item.postUrl ?? href} target="_blank" rel="noreferrer">[{item.source}]</a>
      {item.postUrl && (
        <a className="underline underline-offset-4" href={href} target="_blank" rel="noreferrer"
          aria-label={`نسخه داخلی ${item.source}`}>نسخه داخلی</a>
      )}
    </span>
  );
}

export function Markdown({ text, sources }: { text: string; sources: Map<string, FeedSource> }) {
  return (
    <div className="prose prose-sm max-w-none dark:prose-invert [&_table]:w-full [&_table]:text-sm [&_td]:border [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:px-2 [&_th]:py-1">
      <SourceContext value={sources}>
        <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ a: SourceLink }}>{text}</ReactMarkdown>
      </SourceContext>
    </div>
  );
}
