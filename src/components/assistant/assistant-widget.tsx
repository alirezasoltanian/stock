"use client";

import { BotIcon } from "lucide-react";
import { useState } from "react";

import { startAssistantConversation } from "@/app/(app)/assistant/actions";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { AssistantChat } from "./assistant-chat";

export function AssistantWidget() {
  const [open, setOpen] = useState(false);
  const [id, setId] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  async function start() {
    if (id || loading) return;
    setLoading(true);
    setFailed(false);
    try {
      setId(await startAssistantConversation());
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="fixed bottom-4 left-4 z-40 sm:bottom-6 sm:left-6">
      <Popover open={open} onOpenChange={(next, details) => {
        if (["outside-press", "focus-out", "window-blur"].includes(details.reason)) {
          details.cancel();
          return;
        }
        setOpen(next);
        if (next) void start();
      }}>
        <PopoverTrigger render={<Button type="button" className="h-11 rounded-full px-4 shadow-lg" />}>
          <BotIcon aria-hidden="true" />
          دستیار بورس
        </PopoverTrigger>
        <PopoverContent
          keepMounted
          side="top"
          align="end"
          sideOffset={10}
          initialFocus="none"
          className="h-[min(36rem,calc(100dvh-6rem))] w-[min(26rem,calc(100vw-2rem))] bg-background p-3"
        >
          <PopoverTitle className="border-b pb-2">دستیار بورس</PopoverTitle>
          {id && <AssistantChat id={id} initialMessages={[]} />}
          {loading && <output>در حال باز کردن گفتگو…</output>}
          {failed && <Button variant="outline" onClick={start}>تلاش دوباره برای باز کردن گفتگو</Button>}
        </PopoverContent>
      </Popover>
    </div>
  );
}
