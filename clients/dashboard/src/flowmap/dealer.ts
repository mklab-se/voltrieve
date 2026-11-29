import { createSseParser } from "../sse";

/** Where a dealer log entry came from: Runa through the API, a door, or the staff page. */
export type DealerSource = "api" | "door" | "staff";

/** What the flow map keeps of a dealer log entry. Names, cities, models and order numbers never get this far. */
export interface DealerFlowEntry {
  kind: string;
  source: DealerSource;
  at: number;
}

/** RUNA in services/dealer/app/routes.py: the one caller of the machine routes. */
const RUNA = "Runa";

export function dealerEntry(raw: unknown): DealerFlowEntry | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { kind, who, client, at } = raw as Record<string, unknown>;
  const time = typeof at === "string" ? Date.parse(at) : NaN;
  if (typeof kind !== "string" || !kind || Number.isNaN(time)) return null;
  const source: DealerSource = who === RUNA ? "api" : typeof client === "string" && client ? "door" : "staff";
  return { kind: kind.slice(0, 40), source, at: time };
}

/** Follow the dealer's live log (the dealer page's own stream) until the signal aborts or it ends. */
export async function* streamDealer(dealerUrl: string, token: string, signal: AbortSignal): AsyncGenerator<DealerFlowEntry> {
  const response = await fetch(`${dealerUrl.replace(/\/+$/, "")}/staff/events`, {
    headers: { Accept: "text/event-stream", Authorization: `Bearer ${token}` },
    signal,
  });
  if (!response.ok || !response.body) throw new Error(`The dealer log answered ${response.status}.`);
  const parser = createSseParser();
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  for (;;) {
    const { value, done } = await reader.read();
    for (const m of done ? parser.flush() : parser.feed(value)) {
      if (m.event !== "log") continue;
      let entry: DealerFlowEntry | null = null;
      try {
        entry = dealerEntry(JSON.parse(m.data));
      } catch {
        entry = null;
      }
      if (entry) yield entry;
    }
    if (done) return;
  }
}
