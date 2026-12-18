import { afterEach, describe, expect, it, vi } from "vitest";
import { readEvents } from "./stream";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** A stream that sends one chunk and then never says anything again, like a connection that died quietly. */
function silentAfter(first: string): Response {
  const body = new ReadableStream<Uint8Array>({ start: (c) => c.enqueue(new TextEncoder().encode(first)) });
  return new Response(body, { status: 200 });
}

describe("readEvents", () => {
  it("yields the messages until the stream ends", async () => {
    vi.stubGlobal("fetch", async () => new Response(": open\n\nevent: a\ndata: 1\n\nevent: b\ndata: 2\n\n", { status: 200 }));
    const got = [];
    for await (const m of readEvents("https://x", {}, new AbortController().signal, 1000, "The feed")) got.push(m);
    expect(got).toEqual([{ event: "a", data: "1" }, { event: "b", data: "2" }]);
  });

  it("gives up on a stream that went silent, so that the page connects again", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", async () => silentAfter("event: a\ndata: 1\n\n"));
    const got: unknown[] = [];
    const run = (async () => {
      for await (const m of readEvents("https://x", {}, new AbortController().signal, 30_000, "The feed")) got.push(m);
    })();
    const failed = expect(run).rejects.toThrow("The feed went silent.");
    await vi.advanceTimersByTimeAsync(29_000);
    expect(got).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1_500);
    await failed;
  });

  it("says what answered when it is refused", async () => {
    vi.stubGlobal("fetch", async () => new Response("", { status: 403 }));
    const run = async () => { for await (const _ of readEvents("https://x", {}, new AbortController().signal, 1000, "The feed")) { /* */ } };
    await expect(run()).rejects.toThrow("The feed answered 403.");
  });
});
