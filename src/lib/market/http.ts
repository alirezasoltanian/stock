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
export async function getText(url: string, { timeoutMs = 10_000 } = {}) {
  if (process.env.MARKET_OFFLINE === "1") {
    throw new SourceError("Live market data is disabled for this preview.");
  }
  await acquire();
  try {
    for (let attempt = 0; ; attempt++) {
      let response: Response;
      try {
        response = await fetch(url, {
          headers: { "user-agent": USER_AGENT, accept: "application/json" },
          signal: AbortSignal.timeout(timeoutMs),
          cache: "no-store",
        });
      } catch (error) {
        // Timeouts and dropped connections are common on these sources; try once more.
        if (attempt >= 1) throw new SourceError(`${new URL(url).host} did not answer: ${(error as Error).message}`);
        await new Promise((resolve) => setTimeout(resolve, 1_500));
        continue;
      }
      if (response.ok) return await response.text();
      const retryable = response.status === 429 || response.status >= 500;
      if (!retryable || attempt >= 1) throw new SourceError(`${response.status} from ${new URL(url).host}`, response.status);
      await new Promise((resolve) => setTimeout(resolve, response.status === 429 ? 5_000 : 1_500));
    }
  } finally {
    release();
  }
}
