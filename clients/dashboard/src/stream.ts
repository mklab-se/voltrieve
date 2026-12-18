import { createSseParser, type SseMessage } from "./sse";

/** Read a text/event-stream until it ends.
 *
 * Both services say something at least every 15 s. A stream that is silent for `silenceMs` is dead (a laptop
 * that slept, a network that changed): the read throws, and the caller connects again. Without this a dead
 * stream looks connected for ever, and nothing more is shown. */
export async function* readEvents(url: string, init: RequestInit, signal: AbortSignal, silenceMs: number, what: string): AsyncGenerator<SseMessage> {
  const silent = new AbortController();
  let reader: ReadableStreamDefaultReader<string> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const heard = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      silent.abort();
      void reader?.cancel().catch(() => {});
    }, silenceMs);
  };
  try {
    heard();
    const response = await fetch(url, { ...init, signal: AbortSignal.any([signal, silent.signal]) });
    if (!response.ok || !response.body) throw new Error(`${what} answered ${response.status}.`);
    const parser = createSseParser();
    reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (silent.signal.aborted) throw new Error(`${what} went silent.`);
      heard();
      yield* done ? parser.flush() : parser.feed(value);
      if (done) return;
    }
  } finally {
    clearTimeout(timer);
  }
}
