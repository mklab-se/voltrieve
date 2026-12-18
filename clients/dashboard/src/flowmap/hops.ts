import type { DoorCall, FeedStep, FeedTurn } from "../dashboard";
import type { DealerFlowEntry } from "./dealer";
import type { NodeId } from "./layout";

/** One move on the map: from a part to another, or (to null) something done in place. */
export interface Hop {
  from: NodeId;
  to: NodeId | null;
  chip: string;
  title: string;
  detail: string;
  /** How long it took in reality, when the events tell it. */
  ms: number | null;
  /** Hops with the same group run at the same time. */
  group?: number;
}

export interface FlowRequest {
  id: string;
  client: NodeId;
  at: number;
  title: string;
  backend?: string;
  hops: Hop[];
  totalMs: number | null;
  /** The masked prompt, when the feed sent one. Shown only while Show prompts is on. */
  prompt?: string;
  /** Built from a turn's summary, before the page opened: the order of its tools, but no times. */
  fromSummary?: boolean;
}

export interface Collector {
  /** The API's stream opened. From the second time on, what it sends again and was never seen is played. */
  opened(): void;
  turn(t: FeedTurn): void;
  step(s: FeedStep): void;
  door(d: DoorCall): void;
  dealer(e: DealerFlowEntry): void;
  /** Hands over a client tool turn whose client never came back, and forgets old strays. */
  tick(now: number): void;
}

// The tool names of agent_core/src/voltrieve_agent/server_tools.py, by where they go.
export const SEARCH_TOOLS = new Set(["search_voltrieve_docs", "search_spare_parts"]);
export const DEALER_TOOLS = new Set([
  "check_stock", "check_part_stock", "get_prices", "book_test_drive", "prepare_car_order", "place_car_order",
]);
const KNOWLEDGE_BASES = new Set(["voltrieve-kb", "voltrieve-parts-kb"]);
// The customer door's tools (api/app/doors/customer.py), by where they go.
const DOOR_SEARCH = new Set(["search_documents", "search_parts"]);
const DOOR_DEALER = new Set(["check_car_stock", "check_part_stock", "car_prices", "book_test_drive"]);

const CLIENT_TOOL_WAIT_MS = 30_000;
const STRAY_MS = 10_000;
const KNOWN = 500;

const CLIENTS: Record<string, NodeId> = { car: "car", web: "web", cli: "cli", mcp: "ai" };
const clientNode = (client: string | undefined): NodeId => CLIENTS[client ?? ""] ?? "cli";
const WHO: Record<NodeId, string> = {
  car: "the car", web: "the website", cli: "the command line", ai: "your own AI", api: "the API", doors: "a door",
  agent: "the agent", foundry: "the model", search: "Azure AI Search", conv: "the conversation",
  ddoor: "the dealer door", dealer: "the dealer service", dpage: "the dealer page",
};

const hop = (from: NodeId, to: NodeId | null, chip: string, title: string, detail: string): Hop =>
  ({ from, to, chip, title, detail, ms: null });

type Item = { seq: number } & ({ type: "turn"; data: FeedTurn } | { type: "step"; data: FeedStep });

interface Pending {
  id: string;
  at: number;
  client: NodeId;
  items: Item[];
  waitingSince: number | null; // a client tool is out, since this wall clock time
}

/** Turn the feed's events into requests made of hops. */
export function createCollector(deliver: (r: FlowRequest, play: boolean) => void): Collector {
  const pending = new Map<string, Pending>();
  const strays = new Map<string, { since: number; steps: FeedStep[] }>();
  const known = new Set<string>(); // the ids of what was handed over, the oldest first
  let opens = 0;

  function ready(r: FlowRequest, play: boolean) {
    known.delete(r.id);
    known.add(r.id);
    if (known.size > KNOWN) known.delete(known.values().next().value!);
    deliver(r, play);
  }
  /** Sent when the stream opens: history the first time. After that, what is new happened while the stream
   *  was gone, and is played like anything else. */
  const missed = (id: string) => opens > 1 && !known.has(id);

  function hand(p: Pending) {
    pending.delete(p.id);
    const r = build(p);
    if (r.hops.length) ready(r, true);
  }

  return {
    opened() {
      opens++;
    },
    turn(t) {
      const seq = (t as FeedTurn & { seq?: number }).seq;
      let p = pending.get(t.turn_id);
      if (seq === undefined && !p) {
        // From before the page opened, or from while the stream was gone. A turn still running is followed from here on.
        if (t.outcome !== "running") return ready(fromSummary(t), missed(t.turn_id));
      }
      if (!p) {
        p = { id: t.turn_id, at: typeof t.at === "number" ? t.at * 1000 : Date.now(), client: clientNode(t.client), items: [], waitingSince: null };
        pending.set(t.turn_id, p);
        for (const s of strays.get(t.turn_id)?.steps ?? []) p.items.push({ type: "step", seq: s.seq, data: s });
        strays.delete(t.turn_id);
      }
      // Sent again after a reconnect, without a sequence number: it comes after what is already held.
      p.items.push({ type: "turn", seq: seq ?? Math.max(0, ...p.items.map((i) => i.seq)) + 0.5, data: t });
      if (t.outcome === "client_tool") p.waitingSince = Date.now();
      else if (t.outcome === "running") p.waitingSince = null;
      else hand(p);
    },
    step(s) {
      const p = pending.get(s.turn_id);
      if (p) p.items.push({ type: "step", seq: s.seq, data: s });
      else {
        const stray = strays.get(s.turn_id) ?? { since: Date.now(), steps: [] };
        stray.steps.push(s);
        strays.set(s.turn_id, stray);
      }
    },
    door(d) {
      const r = fromDoor(d);
      // Without a sequence number it is one of the recent calls sent when the stream opens: list it, and play
      // it only when it happened while the stream was gone.
      if (r) ready(r, (d as DoorCall & { seq?: number }).seq !== undefined || missed(r.id));
    },
    dealer(e) {
      const r = fromDealer(e);
      if (r) ready(r, true);
    },
    tick(now) {
      for (const p of [...pending.values()]) if (p.waitingSince !== null && now - p.waitingSince > CLIENT_TOOL_WAIT_MS) hand(p);
      for (const [id, stray] of strays) if (now - stray.since > STRAY_MS) strays.delete(id);
    },
  };
}

function build(p: Pending): FlowRequest {
  const items = [...p.items].sort((a, b) => a.seq - b.seq);
  const hops: Hop[] = [];
  const owner: number[] = []; // for each hop, the item it came from, to give it a time
  const client = p.client;
  let started = false, paused = false, backend: string | undefined, totalMs: number | null = null;
  let parallel: { outGroup: number; backGroup: number; left: number } | null = null;
  let groups = 0;
  let pausedTool = "";
  const add = (i: number, ...more: Hop[]) => more.forEach((h) => (hops.push(h), owner.push(i)));

  items.forEach((item, i) => {
    if (item.type === "turn") {
      const t = item.data;
      if (t.outcome === "running" && !started) {
        started = true;
        add(i, hop(client, "api", client === "ai" ? "ask_runa" : "POST /chat", `The question leaves ${WHO[client]}`,
          "It goes to the API, signed in as the person who asks."));
        add(i, hop("api", "agent", t.backend, "A turn starts", "The API hands it to the agent that runs this turn."));
        backend = t.backend;
      } else if (t.outcome === "running" && paused) {
        paused = false;
        add(i, hop(client, null, pausedTool, `${cap(WHO[client])} does it itself`,
          "Only the client can do this. It checks that it may, and does it."));
        add(i, hop(client, "api", "tool result", "It says what happened", "The result goes back up on the same turn."));
        add(i, hop("api", "agent", "resume", "The turn goes on", "With the result in hand."));
      } else if (t.outcome === "client_tool") {
        paused = true;
      } else if (t.outcome !== "running") {
        totalMs = t.duration_ms ?? null;
        const failed = t.outcome === "error";
        add(i, hop("agent", "api", failed ? "error" : "answer", failed ? "The turn fails" : "The answer streams",
          failed ? "The API says so to the client, without the details." : "Text goes out as the model writes it."));
        add(i, hop("api", client, failed ? (t.error_code ?? "error") : "answer", failed ? "The client is told" : `${cap(WHO[client])} shows it`,
          t.first_text_ms ? `First text after ${(t.first_text_ms / 1000).toFixed(1)} s.` : ""));
      }
      return;
    }
    const s = item.data;
    switch (s.step) {
      case "backend_selected": {
        const first = hops.findIndex((h) => h.from === "api" && h.to === "agent");
        backend = s.backend ?? backend;
        if (first >= 0 && backend) hops[first] = { ...hops[first], chip: `turn on ${backend}` };
        break;
      }
      case "conversation_created":
        add(i, hop("api", "conv", "new conversation", "A conversation is made", "In Foundry, owned by the person. History lives there."));
        add(i, hop("conv", "api", "id", "Its id comes back", "The API sends only this id later, never the history."));
        break;
      case "model_called":
        add(i, hop("agent", "foundry", "question + tools", "The model gets the question", "With the tools it may use."));
        add(i, hop("foundry", "agent", "text or tools", "The model answers or picks tools", "It never calls anything itself."));
        break;
      case "tools_parallel_started":
        parallel = { outGroup: ++groups, backGroup: ++groups, left: s.tools?.length ?? 0 };
        break;
      case "server_tool_called": {
        const tool = s.tool ?? "other";
        const group = parallel?.outGroup;
        if (SEARCH_TOOLS.has(tool)) {
          add(i, { ...hop("agent", "search", tool, "Search the documents", "Words and meaning together, in the knowledge base."), group });
        } else if (DEALER_TOOLS.has(tool)) {
          add(i, { ...hop("agent", "dealer", tool, "Ask the dealer system", "The API calls it with its own identity, no secret."), group });
          add(i, hop("dealer", "dpage", "live log", "The dealer page sees it", "Its live log shows the call at once. Never a name."));
        } else {
          add(i, { ...hop("agent", null, tool, "A tool runs in the agent", "It needs nothing outside the agent."), group });
        }
        break;
      }
      case "server_tool_returned": {
        const tool = s.tool ?? "other";
        const group = parallel ? parallel.backGroup : undefined;
        if (parallel && --parallel.left <= 0) parallel = null;
        const extra = s.duration_ms ? `It took ${Math.round(s.duration_ms)} ms.` : "";
        if (SEARCH_TOOLS.has(tool)) add(i, { ...hop("search", "agent", "passages", "The right passages come back", extra), group });
        else if (DEALER_TOOLS.has(tool)) add(i, { ...hop("dealer", "agent", "facts", "The facts come back", extra), group });
        break;
      }
      case "knowledge_base_retrieved": {
        const kb = s.knowledge_base ?? "other";
        const last = hops.map((h) => h.from === "agent" && h.to === "search").lastIndexOf(true);
        if (last >= 0) hops[last] = { ...hops[last], chip: kb };
        else {
          add(i, hop("agent", "search", kb, "Search the documents", "A knowledge base plans its own queries."));
          add(i, hop("search", "agent", "passages", "The right passages come back", ""));
        }
        break;
      }
      case "mcp_tool_called": {
        const server = s.server ?? "other";
        if (KNOWLEDGE_BASES.has(server)) {
          add(i, hop("foundry", "search", server, "The model searches by itself", "On this backend, Foundry reaches the knowledge base."));
          add(i, hop("search", "foundry", "passages", "The passages come back", ""));
        } else add(i, hop("foundry", null, server, "The model calls a tool", ""));
        break;
      }
      case "client_tool_requested": {
        pausedTool = s.tool ?? "other";
        add(i, hop("agent", "api", pausedTool, "The agent asks the client", "The backend cannot run this tool, so the turn pauses."));
        add(i, hop("api", client, pausedTool, `Down to ${WHO[client]}`, "On the same stream the answer will use."));
        break;
      }
      default:
        break;
    }
  });

  timeHops(hops, owner, items);
  return {
    id: p.id, client, at: p.at, backend, hops, totalMs,
    title: `A question from ${WHO[client]}`,
    prompt: items.map((it) => (it.type === "turn" ? it.data.prompt : null)).find((p) => p) ?? undefined,
  };
}

/** A step's time is until the next step that has one, split evenly over its hops. */
function timeHops(hops: Hop[], owner: number[], items: Item[]) {
  const elapsed = items.map((it) => (it.type === "step" ? it.data.elapsed_ms : undefined));
  for (let i = 0; i < items.length; i++) {
    const start = elapsed[i];
    if (start === undefined) continue;
    const next = elapsed.slice(i + 1).find((e) => e !== undefined);
    if (next === undefined) continue;
    const mine = owner.flatMap((o, h) => (o === i ? [h] : []));
    for (const h of mine) hops[h] = { ...hops[h], ms: Math.round((next - start) / mine.length) };
  }
}

function fromSummary(t: FeedTurn): FlowRequest {
  const client = clientNode(t.client);
  const hops: Hop[] = [
    hop(client, "api", "POST /chat", `The question leaves ${WHO[client]}`, "From the turn's summary: no times."),
    hop("api", "agent", t.backend, "A turn starts", ""),
  ];
  for (const tool of t.tools ?? []) {
    if (SEARCH_TOOLS.has(tool)) hops.push(hop("agent", "search", tool, "Search the documents", ""), hop("search", "agent", "passages", "Passages come back", ""));
    else if (DEALER_TOOLS.has(tool)) hops.push(hop("agent", "dealer", tool, "Ask the dealer system", ""), hop("dealer", "agent", "facts", "Facts come back", ""));
    else hops.push(hop("agent", null, tool, "A tool runs in the agent", ""));
  }
  hops.push(hop("agent", "api", "answer", "The answer streams", ""), hop("api", client, "answer", `${cap(WHO[client])} shows it`, ""));
  return { id: t.turn_id, client, at: t.at * 1000, title: `A question from ${WHO[client]}`, prompt: t.prompt ?? undefined, backend: t.backend, hops,
    totalMs: t.duration_ms ?? null, fromSummary: true };
}

function fromDoor(d: DoorCall): FlowRequest | null {
  if (d.door === "runa") return null; // a whole turn, drawn from its own events
  const ok = d.result === "done" || d.result === "asked";
  const hops: Hop[] = [
    hop("ai", "doors", d.tool, `${d.app} calls the ${d.door} door`, "Signed in as you through Entra ID. The token opens this door only."),
    hop("doors", null, ok ? "checked" : d.result, "The door checks", "Your role, and what this tool needs. It fails closed."),
  ];
  if (ok && d.door === "car") {
    hops.push(
      hop("doors", "api", "your car's link", "Find your car", "The car page holds a link open while Remote control is on."),
      hop("api", "car", d.tool, "Down to the car", "The car has the last word."),
      hop("car", null, d.tool, "The car does it", "And shows the driver what was done, and by which app."),
      hop("car", "api", "done", "The car answers", ""),
      hop("api", "doors", "done", "Back to the door", ""),
    );
  } else if (ok && d.door === "operations") {
    hops.push(hop("doors", "api", d.tool, "Read the live numbers", "Totals only: no chat text and no user leaves."), hop("api", "doors", "totals", "Back to the door", ""));
  } else if (ok && d.door === "customer" && DOOR_SEARCH.has(d.tool)) {
    hops.push(hop("doors", "search", d.tool, "Search the documents", "The same knowledge base Runa uses."), hop("search", "doors", "passages", "Passages come back", ""));
  } else if (ok && d.door === "customer" && DOOR_DEALER.has(d.tool)) {
    hops.push(
      hop("doors", "dealer", d.tool, "Ask the dealer system", "Live stock and prices."),
      hop("dealer", "dpage", "live log", "The dealer page sees it", ""),
      hop("dealer", "doors", "facts", "Facts come back", ""),
    );
  } else if (ok) {
    hops.push(hop("doors", null, d.tool, "The door answers by itself", ""));
  }
  hops.push({ ...hop("doors", "ai", d.result, `${d.app} gets the answer`, "The other AI does the thinking and pays for its model."), ms: d.elapsed_ms });
  return { id: `door-${d.id}-${d.at}`, client: "ai", at: d.at * 1000, title: `${d.app}: ${d.tool}`, hops, totalMs: d.elapsed_ms };
}

let dealerIds = 0;
function fromDealer(e: DealerFlowEntry): FlowRequest | null {
  if (e.source === "api") return null; // drawn from the API's own steps
  const id = `dealer-${++dealerIds}-${e.at}`;
  if (e.source === "staff") {
    return { id, client: "dpage", at: e.at, title: `Staff: ${e.kind}`, totalMs: null,
      hops: [hop("dpage", "dealer", e.kind, "Staff change something", "On the dealer page, signed in as themselves.")] };
  }
  return {
    id, client: "ai", at: e.at, title: `Dealer door: ${e.kind}`, totalMs: null,
    hops: [
      // The dealer's door is in the dealer service, not in the API with the other doors.
      hop("ai", "ddoor", e.kind, "An AI calls the dealer door", "The dealer service has its own MCP door. The call never passes the API."),
      hop("ddoor", null, "checked", "The dealer door checks", "A person or the dealer's own agent, and its role. The city comes from who it is. It fails closed."),
      hop("ddoor", "dealer", e.kind, "Into the dealer service", "The door is part of the service: this step leaves no network."),
      hop("dealer", "dpage", "live log", "The dealer page sees it", "A changed number flashes."),
      hop("dealer", "ddoor", "done", "Back to the door", ""),
      hop("ddoor", "ai", "done", "The AI gets the answer", ""),
    ],
  };
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
