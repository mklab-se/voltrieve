import { describe, expect, it } from "vitest";
import type { DoorCall, FeedStep, FeedTurn } from "../dashboard";
import type { DealerFlowEntry } from "./dealer";
import { createCollector, type FlowRequest, type Hop } from "./hops";
import { EDGE_KEYS, edgeKey } from "./layout";

let seq = 0;
const turn = (over: Partial<FeedTurn>): FeedTurn & { seq: number } => ({
  turn_id: "t1", at: 1000, user: "u", backend: "loop", prompt: null, outcome: "running", client: "car",
  kind: "message", seq: ++seq, ...over,
});
const step = (name: string, over: Partial<FeedStep> = {}): FeedStep => ({
  turn_id: "t1", seq: ++seq, at: 1000, step: name, component: "x", ...over,
});
const short = (h: Hop) => `${h.from}>${h.to ?? "."}${h.chip ? `:${h.chip}` : ""}`;
const path = (r: FlowRequest) => r.hops.map((h) => `${h.from}>${h.to ?? "."}`);

function collect() {
  const ready: FlowRequest[] = [];
  const played: boolean[] = [];
  const c = createCollector((r, play) => (ready.push(r), played.push(play)));
  return { c, ready, played };
}

describe("a turn with a tool that only the car has", () => {
  it("is one request: up, down to the car, the car does it, up, and the answer down", () => {
    const { c, ready } = collect();
    c.turn(turn({}));
    c.step(step("backend_selected", { backend: "loop" }));
    c.step(step("model_called"));
    c.step(step("client_tool_requested", { tool: "set_wipers" }));
    c.turn(turn({ outcome: "client_tool" }));
    expect(ready).toEqual([]);
    c.turn(turn({ outcome: "running" }));
    c.step(step("model_called"));
    c.step(step("final_answer_sent"));
    c.turn(turn({ outcome: "answered", duration_ms: 1700 }));
    expect(ready).toHaveLength(1);
    expect(path(ready[0])).toEqual([
      "car>api", "api>agent", "agent>foundry", "foundry>agent", "agent>api", "api>car", "car>.", "car>api",
      "api>agent", "agent>foundry", "foundry>agent", "agent>api", "api>car",
    ]);
    const chips = ready[0].hops.map(short);
    expect(chips[4]).toBe("agent>api:set_wipers");
    expect(chips[6]).toBe("car>.:set_wipers");
    expect(ready[0].hops[1].chip).toContain("loop");
    expect(ready[0].client).toBe("car");
    expect(ready[0].totalMs).toBe(1700);
  });

  it("is handed over with what it has when the car never answers", () => {
    const { c, ready } = collect();
    c.turn(turn({}));
    c.step(step("client_tool_requested", { tool: "honk" }));
    c.turn(turn({ outcome: "client_tool" }));
    c.tick(Date.now() + 29_000);
    expect(ready).toEqual([]);
    c.tick(Date.now() + 31_000);
    expect(ready).toHaveLength(1);
    expect(path(ready[0]).slice(-2)).toEqual(["agent>api", "api>car"]);
  });
});

describe("a website question with search and prices", () => {
  it("draws the two tools at the same time, and the dealer page sees the call", () => {
    const { c, ready } = collect();
    c.turn(turn({ client: "web" }));
    c.step(step("model_called"));
    c.step(step("tools_parallel_started", { tools: ["search_voltrieve_docs", "get_prices"] }));
    c.step(step("server_tool_called", { tool: "search_voltrieve_docs" }));
    c.step(step("server_tool_called", { tool: "get_prices" }));
    c.step(step("knowledge_base_retrieved", { knowledge_base: "voltrieve-kb" }));
    c.step(step("server_tool_returned", { tool: "search_voltrieve_docs" }));
    c.step(step("server_tool_returned", { tool: "get_prices" }));
    c.turn(turn({ client: "web", outcome: "answered" }));
    const hops = ready[0].hops;
    const at = (p: string) => hops.findIndex((h) => `${h.from}>${h.to ?? "."}` === p);
    const out = [hops[at("agent>search")], hops[at("agent>dealer")]];
    expect(out[0].group).toBeDefined();
    expect(out[0].group).toBe(out[1].group);
    expect(at("dealer>dpage")).toBeGreaterThan(at("agent>dealer"));
    const back = [hops[at("search>agent")], hops[at("dealer>agent")]];
    expect(back[0].group).toBe(back[1].group);
    expect(back[0].group).not.toBe(out[0].group);
    expect(hops[at("agent>search")].chip).toBe("voltrieve-kb");
  });

  it("draws a knowledge base the model reached by itself", () => {
    const { c, ready } = collect();
    c.turn(turn({ client: "web" }));
    c.step(step("mcp_tool_called", { server: "voltrieve-kb" }));
    c.turn(turn({ client: "web", outcome: "answered" }));
    expect(path(ready[0])).toContain("foundry>search");
    expect(path(ready[0])).toContain("search>foundry");
  });

  it("draws a tool nobody listed in place at the Agent", () => {
    const { c, ready } = collect();
    c.turn(turn({ client: "cli" }));
    c.step(step("server_tool_called", { tool: "other" }));
    c.step(step("server_tool_returned", { tool: "other" }));
    c.step(step("server_tool_called", { tool: "get_current_date" }));
    c.turn(turn({ client: "cli", outcome: "answered" }));
    expect(ready[0].hops.map(short)).toEqual([
      "cli>api:POST /chat", expect.stringMatching(/^api>agent/), "agent>.:other", "agent>.:get_current_date",
      expect.stringMatching(/^agent>api/), expect.stringMatching(/^api>cli/),
    ]);
  });

  it("splits the time of a step evenly over its hops", () => {
    const { c, ready } = collect();
    c.turn(turn({ client: "web" }));
    c.step(step("model_called", { elapsed_ms: 10 }));
    c.step(step("final_answer_sent", { elapsed_ms: 110 }));
    c.turn(turn({ client: "web", outcome: "answered" }));
    const model = ready[0].hops.filter((h) => h.from === "agent" && h.to === "foundry" || h.from === "foundry");
    expect(model.map((h) => h.ms)).toEqual([50, 50]);
  });
});

describe("the order of events", () => {
  it("drops steps of a turn it never sees", () => {
    const { c, ready } = collect();
    c.step(step("model_called", { turn_id: "ghost" }));
    c.tick(Date.now() + 60_000);
    expect(ready).toEqual([]);
  });

  it("keeps steps that came before their turn, in sequence order", () => {
    const { c, ready } = collect();
    const first = turn({ client: "web" });
    const a = step("model_called");
    const b = step("server_tool_called", { tool: "search_voltrieve_docs" });
    c.step(b);
    c.step(a);
    c.turn(first);
    c.turn(turn({ client: "web", outcome: "answered" }));
    expect(path(ready[0]).slice(2, 5)).toEqual(["agent>foundry", "foundry>agent", "agent>search"]);
  });

  it("lists an ended turn from before the page opened, without playing it", () => {
    const { c, ready, played } = collect();
    const old = { ...turn({ outcome: "answered", tools: ["search_voltrieve_docs", "get_prices"] }) } as Partial<FeedTurn>;
    delete (old as { seq?: number }).seq;
    c.turn(old as FeedTurn);
    expect(played).toEqual([false]);
    expect(path(ready[0])).toEqual(["car>api", "api>agent", "agent>search", "search>agent", "agent>dealer",
      "dealer>agent", "agent>api", "api>car"]);
    expect(ready[0].hops.every((h) => h.ms === null)).toBe(true);
  });
});

const door = (over: Partial<DoorCall>): DoorCall => ({
  id: 1, at: 1000, door: "car", tool: "honk", app: "ChatGPT", result: "done", elapsed_ms: 380, ...over,
});

describe("door calls", () => {
  it("draws the car door down to the car and back", () => {
    const { c, ready } = collect();
    c.door(door({}));
    expect(path(ready[0])).toEqual(["ai>doors", "doors>.", "doors>api", "api>car", "car>.", "car>api", "api>doors", "doors>ai"]);
    expect([0, 4, 7].map((i) => short(ready[0].hops[i]))).toEqual(["ai>doors:honk", "car>.:honk", "doors>ai:done"]);
    expect(ready[0].hops.map((h) => h.ms)).toEqual([null, null, null, null, null, null, null, 380]);
    expect(ready[0].client).toBe("ai");
  });

  it("stops at the door when it says no", () => {
    const { c, ready } = collect();
    c.door(door({ result: "refused" }));
    expect(path(ready[0])).toEqual(["ai>doors", "doors>.", "doors>ai"]);
  });

  it("leaves the Runa door to its turn", () => {
    const { c, ready } = collect();
    c.door(door({ door: "runa", tool: "ask_runa" }));
    expect(ready).toEqual([]);
  });

  it("draws the operations door through the API", () => {
    const { c, ready } = collect();
    c.door(door({ door: "operations", tool: "service_health" }));
    expect(path(ready[0])).toEqual(["ai>doors", "doors>.", "doors>api", "api>doors", "doors>ai"]);
    expect(short(ready[0].hops[2])).toBe("doors>api:service_health");
  });

  it("draws the customer door to search and to the dealer", () => {
    const { c, ready } = collect();
    c.door(door({ door: "customer", tool: "search_documents" }));
    c.door(door({ id: 2, door: "customer", tool: "car_prices" }));
    expect(path(ready[0])).toContain("doors>search");
    expect(path(ready[1])).toEqual(expect.arrayContaining(["doors>dealer", "dealer>dpage", "dealer>doors"]));
  });
});

const dealer = (over: Partial<DealerFlowEntry>): DealerFlowEntry => ({ kind: "stock_changed", source: "door", at: 1000, ...over });

describe("dealer log entries", () => {
  it("draws a door call to the dealer", () => {
    const { c, ready } = collect();
    c.dealer(dealer({}));
    expect(ready[0].hops.map(short)).toEqual(["ai>ddoor:stock_changed", "ddoor>.:checked", "ddoor>dealer:stock_changed",
      expect.stringMatching(/^dealer>dpage/), "dealer>ddoor:done", "ddoor>ai:done"]);
  });

  it("shows the dealer's own door and its check", () => {
    const { c, ready } = collect();
    c.dealer(dealer({}));
    const [call, check] = ready[0].hops;
    expect(call.detail).toContain("never passes the API");
    expect(check.title).toBe("The dealer door checks");
  });

  it("draws a change on the staff page", () => {
    const { c, ready } = collect();
    c.dealer(dealer({ source: "staff", kind: "delivered" }));
    expect(ready[0].hops.map(short)).toEqual(["dpage>dealer:delivered"]);
  });

  it("leaves Runa's calls to the API's own steps", () => {
    const { c, ready } = collect();
    c.dealer(dealer({ source: "api" }));
    expect(ready).toEqual([]);
  });
});

describe("every hop that travels", () => {
  it("takes a path on the map", () => {
    const { c, ready } = collect();
    c.door(door({}));
    c.door(door({ id: 2, door: "customer", tool: "car_prices" }));
    c.dealer(dealer({}));
    c.turn(turn({ turn_id: "t9", client: "web" }));
    for (const name of ["conversation_created", "model_called", "mcp_tool_called"]) {
      c.step(step(name, { turn_id: "t9", server: "voltrieve-kb" }));
    }
    c.step(step("server_tool_called", { turn_id: "t9", tool: "place_car_order" }));
    c.step(step("server_tool_returned", { turn_id: "t9", tool: "place_car_order" }));
    c.turn(turn({ turn_id: "t9", client: "web", outcome: "error" }));
    for (const r of ready) for (const h of r.hops) if (h.to) expect(EDGE_KEYS.has(edgeKey(h.from, h.to)), short(h)).toBe(true);
  });
});

describe("joining in the middle of a turn", () => {
  it("still gives the request a time, when the first entry seen lacks one", () => {
    const { c, ready } = collect();
    c.step(step("model_called"));
    c.turn({ turn_id: "t1", seq: ++seq, outcome: "answered" } as unknown as FeedTurn);
    expect(Number.isFinite(ready[0].at)).toBe(true);
  });
});

describe("what the review found", () => {
  it("lists the door calls sent when the stream opens, without playing them", () => {
    const { c, played } = collect();
    const old = door({}) as DoorCall & { seq?: number };
    c.door(old);
    c.door({ ...door({ id: 2 }), seq: ++seq } as DoorCall);
    expect(played).toEqual([false, true]);
  });

  it("keeps the prompt apart from the title", () => {
    const { c, ready } = collect();
    c.turn(turn({ client: "web", prompt: "Which Fjord versions are there?" }));
    c.turn(turn({ client: "web", outcome: "answered", prompt: "Which Fjord versions are there?" }));
    expect(ready[0].title).toBe("A question from the website");
    expect(ready[0].prompt).toBe("Which Fjord versions are there?");
  });

  it("puts an entry sent again after a reconnect after what it already holds", () => {
    const { c, ready } = collect();
    c.turn(turn({ client: "web" }));
    c.step(step("model_called"));
    const again = turn({ client: "web", outcome: "answered" }) as FeedTurn & { seq?: number };
    delete again.seq;
    c.turn(again);
    expect(path(ready[0])).toEqual(["web>api", "api>agent", "agent>foundry", "foundry>agent", "agent>api", "api>web"]);
  });

  it("hands over nothing for a turn without a single hop", () => {
    const { c, ready } = collect();
    c.turn({ turn_id: "t1", seq: ++seq, outcome: "client_tool" } as unknown as FeedTurn);
    c.tick(Date.now() + 31_000);
    expect(ready).toEqual([]);
  });
});

describe("after the stream was gone for a while", () => {
  const ended = (id: string): FeedTurn => ({ turn_id: id, at: 1000, user: "u", backend: "loop", prompt: null, outcome: "answered", client: "web", tools: ["get_prices"] });
  const call = (id: number): DoorCall => ({ id, at: 2000 + id, door: "car", tool: "honk", app: "Claude", result: "done", elapsed_ms: 5 });

  it("plays what happened meanwhile, and only that", () => {
    const { c, ready, played } = collect();
    c.opened();
    c.turn(ended("old")); // from before the page opened
    c.door(call(1));
    c.turn(turn({ turn_id: "seen" }));
    c.turn(turn({ turn_id: "seen", outcome: "answered" }));
    expect(played).toEqual([false, false, true]);
    c.opened(); // the stream came back: the API sends its recent turns and door calls again
    for (const id of ["old", "seen", "missed"]) c.turn(ended(id));
    c.door(call(1));
    c.door(call(2));
    const again = ready.slice(3).map((r, i) => [r.id, played[3 + i]]);
    expect(again).toEqual([["old", false], ["seen", false], ["missed", true], [`door-1-${2001}`, false], [`door-2-${2002}`, true]]);
    expect(path(ready[5])).toEqual(["web>api", "api>agent", "agent>dealer", "dealer>agent", "agent>api", "api>web"]);
  });
});
