import type { UIMessage } from "ai";
import { z } from "zod";

const source = z.object({
  id: z.uuid(),
  source: z.string(),
  postUrl: z.string().regex(/^https:\/\/(?:ble\.ir|t\.me)\/[\w]+\/\d+(?:\/\d+)?$/).nullish(),
});
export type FeedSource = z.infer<typeof source>;

export function feedSources(output: unknown): FeedSource[] {
  const parsed = z.object({ items: z.array(source) }).safeParse(output);
  return parsed.success ? parsed.data.items : [];
}

export const citationPattern = /\[([^\]\n]+)\]\(\/channels\/posts\/([\da-f-]+)\)/gi;

export function messageSources(message: UIMessage) {
  const offered = new Map<string, FeedSource>();
  const cited = new Set<string>();
  if (message.role === "assistant") {
    const metadata = z.object({ channelSources: z.array(source) }).safeParse(message.metadata);
    if (metadata.success) for (const item of metadata.data.channelSources) offered.set(item.id, item);
    for (const part of message.parts) {
      if ((part.type === "tool-channel_feed" || (part.type === "dynamic-tool" && part.toolName === "channel_feed"))
        && part.state === "output-available") {
        for (const item of feedSources(part.output)) offered.set(item.id, item);
      }
    }
    for (const part of message.parts) {
      if (part.type !== "text") continue;
      for (const match of part.text.matchAll(citationPattern)) {
        if (offered.has(match[2])) cited.add(match[2]);
      }
    }
  }
  return { offered, cited };
}

export function baleCitations(text: string, sources: FeedSource[], base?: string) {
  const links = new Map(sources.map(item => [item.id, item]));
  return text.replace(citationPattern, (_, _label, id: string) => {
    const item = links.get(id);
    if (!item) return "";
    return [item.source, item.postUrl, base && `${base}/channels/posts/${id}`].filter(Boolean).join(" · ") + " ";
  });
}
