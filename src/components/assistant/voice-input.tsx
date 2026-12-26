"use client";

import { useEffect, useRef, useState } from "react";
import { LoaderCircleIcon, MicIcon, SquareIcon } from "lucide-react";
import { InputGroupButton } from "@/components/ui/input-group";

const mimeTypes = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"];

export function VoiceInput({ disabled = false, onTranscript }: { disabled?: boolean; onTranscript: (text: string) => void }) {
  const [status, setStatus] = useState<"idle" | "permission" | "recording" | "transcribing">("idle");
  const [error, setError] = useState("");
  const session = useRef<AbortController | null>(null);

  useEffect(() => () => session.current?.abort(), []);

  async function record() {
    if (session.current) return;
    const mimeType = typeof MediaRecorder !== "undefined" && mimeTypes.find((type) => MediaRecorder.isTypeSupported(type));
    if (!mimeType || !navigator.mediaDevices?.getUserMedia) {
      setError("ضبط صدا در این مرورگر یا اتصال در دسترس نیست.");
      return;
    }

    const controller = new AbortController();
    session.current = controller;
    const { signal } = controller;
    setError("");
    setStatus("permission");
    let stream: MediaStream | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (signal.aborted) return;
      const recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 64_000 });
      const stop = () => { if (recorder.state === "recording") recorder.stop(); };
      signal.addEventListener("abort", stop, { once: true });
      const audio = await new Promise<Blob>((resolve, reject) => {
        const chunks: Blob[] = [];
        recorder.addEventListener("dataavailable", (event) => { if (event.data.size) chunks.push(event.data); });
        recorder.addEventListener("error", () => reject(new Error("ضبط صدا انجام نشد.")), { once: true });
        recorder.addEventListener("stop", () => resolve(new Blob(chunks, { type: recorder.mimeType })), { once: true });
        stopRecording.current = stop;
        recorder.start();
        timer = setTimeout(stop, 60_000);
        setStatus("recording");
      });
      stream.getTracks().forEach((track) => track.stop());
      if (signal.aborted) return;
      if (!audio.size) throw new Error("صدایی ضبط نشد.");
      setStatus("transcribing");
      const form = new FormData();
      form.set("file", audio, "recording");
      const response = await fetch("/api/chat/transcribe", { method: "POST", body: form, signal });
      const result = await response.json().catch(() => null);
      if (!response.ok || typeof result?.text !== "string") {
        throw new Error(result?.error || "تبدیل صدا انجام نشد.");
      }
      if (!signal.aborted) onTranscript(result.text);
    } catch (cause) {
      if (!signal.aborted) {
        setError(cause instanceof DOMException && cause.name === "NotAllowedError"
          ? "دسترسی به میکروفون داده نشد."
          : cause instanceof Error ? cause.message : "ضبط صدا انجام نشد.");
      }
    } finally {
      clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
      stopRecording.current = null;
      session.current = null;
      if (!signal.aborted) setStatus("idle");
    }
  }

  const stopRecording = useRef<(() => void) | null>(null);
  const recording = status === "recording";
  const waiting = status === "permission" || status === "transcribing";

  return (
    <>
      <InputGroupButton
        type="button"
        size="icon-sm"
        variant={recording ? "destructive" : "outline"}
        className="rounded-full"
        aria-label={recording ? "پایان ضبط" : "ضبط صدا"}
        disabled={waiting || (disabled && !recording)}
        onClick={() => recording ? stopRecording.current?.() : void record()}
      >
        {recording ? <SquareIcon /> : waiting ? <LoaderCircleIcon className="animate-spin" /> : <MicIcon />}
      </InputGroupButton>
      {status !== "idle" && <output className="text-xs text-muted-foreground">
        {recording ? "در حال ضبط…" : status === "permission" ? "در انتظار میکروفون…" : "در حال تبدیل صدا…"}
      </output>}
      {error && <span role="alert" className="text-xs text-destructive">{error}</span>}
    </>
  );
}
