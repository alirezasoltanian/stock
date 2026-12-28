/** Small fetch wrapper for Iranian market sources: browser-like headers, timeout, one retry, limited concurrency. */

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";

const MAX_CONCURRENT = 3;
let active = 0;
const waiting: (() => void)[] = [];

async function acquire() {
  if (active < MAX_CONCURRENT) {
    active++;
    return;
  }
  await new Promise<void>((resolve) => waiting.push(resolve));
  active++;
}

function release() {
  active--;
  waiting.shift()?.();
}

export class SourceError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "SourceError";
  }
}

/** GET a URL and return the body as text. Retries once on 429 or 5xx. */
export async function getText(url: string, { timeoutMs = 10_000, reportHtml = false } = {}) {
  if (process.env.MARKET_OFFLINE === "1") {
    throw new SourceError("Live market data is disabled for this preview.");
  }
  await acquire();
  try {
    for (let attempt = 0; ; attempt++) {
      let response: Response;
      try {
        const options: RequestInit = {
          headers: { "user-agent": USER_AGENT, accept: reportHtml ? "text/html" : "application/json" },
          redirect: reportHtml ? "manual" : "follow",
          signal: AbortSignal.timeout(timeoutMs),
          cache: "no-store",
        };
        response = await fetch(url, options);
        if (reportHtml && response.status >= 300 && response.status < 400) {
          const location = response.headers.get("location");
          await response.body?.cancel();
          if (!location) throw new SourceError("Missing report redirect");
          const target = new URL(location, url);
          if (target.origin !== new URL(url).origin || !/^\/Reports\/[a-z0-9_-]+\.aspx$/i.test(target.pathname)) {
            throw new SourceError("Unexpected report redirect");
          }
          response = await fetch(target.href, { ...options, redirect: "error" });
        }
      } catch (error) {
        // Timeouts and dropped connections are common on these sources; try once more.
        if (reportHtml || attempt >= 1) throw new SourceError(`${new URL(url).host} did not answer: ${(error as Error).message}`);
        await new Promise((resolve) => setTimeout(resolve, 1_500));
        continue;
      }
      if (response.ok) {
        if (!reportHtml || !response.body) return await response.text();
        const decoder = new TextDecoder();
        let text = "";
        let bytes = 0;
        const reader = response.body.getReader();
        for (;;) {
          const { value, done } = await reader.read();
          if (done) return text + decoder.decode();
          bytes += value.length;
          if (bytes > 8_000_000) {
            await reader.cancel();
            throw new SourceError("Report too large");
          }
          text += decoder.decode(value, { stream: true });
        }
      }
      const retryable = response.status === 429 || response.status >= 500;
      if (!retryable || attempt >= 1) throw new SourceError(`${response.status} from ${new URL(url).host}`, response.status);
      await new Promise((resolve) => setTimeout(resolve, response.status === 429 ? 5_000 : 1_500));
    }
  } finally {
    release();
  }
}
