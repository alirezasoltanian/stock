import { afterEach, describe, expect, it, vi } from "vitest";

import { getText, SourceError } from "./http";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const ok = (body: string) => new Response(body, { status: 200 });

describe("fetching from market sources", () => {
  it("tries again once when the request times out or the connection drops", async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new DOMException("The operation was aborted due to timeout", "TimeoutError"))
      .mockResolvedValueOnce(ok("fine"));
    vi.stubGlobal("fetch", fetchMock);
    const result = getText("https://cdn.tsetmc.com/api/x");
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await result).toBe("fine");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("gives up after the second failure with a readable error", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockRejectedValue(new TypeError("fetch failed")));
    const failure = getText("https://cdn.tsetmc.com/api/x").catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await failure).toBeInstanceOf(SourceError);
  });

  it("does not retry a 404", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response("", { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(getText("https://cdn.tsetmc.com/api/x")).rejects.toMatchObject({ status: 404 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
