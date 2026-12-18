import { readEvents } from "../stream";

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

/** The service sends a keepalive every 15 s. After this long without one, the connection is dead. */
const SILENCE_MS = 45_000;

/** Where a reader is in the log: the id of the last entry it saw. */
export interface Place {
  after?: number;
}

/** Follow the dealer's live log (the dealer page's own stream) until the signal aborts or it ends.
 *  The service ends it with the token, at the latest after 30 minutes. With a `place`, the next call first
 *  gets what happened since the last one, so nothing is lost between two streams. */
export async function* streamDealer(dealerUrl: string, token: string, signal: AbortSignal, place: Place = {}): AsyncGenerator<DealerFlowEntry> {
  const url = `${dealerUrl.replace(/\/+$/, "")}/staff/events${place.after === undefined ? "" : `?after=${place.after}`}`;
  const init = { headers: { Accept: "text/event-stream", Authorization: `Bearer ${token}` } };
  for await (const m of readEvents(url, init, signal, SILENCE_MS, "The dealer log")) {
    if (m.event !== "log") continue;
    let entry: DealerFlowEntry | null = null;
    try {
      const raw: unknown = JSON.parse(m.data);
      const id = (raw as { id?: unknown } | null)?.id;
      if (typeof id === "number") place.after = id;
      entry = dealerEntry(raw);
    } catch {
      entry = null;
    }
    if (entry) yield entry;
  }
}
