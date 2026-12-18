import { describe, expect, it } from "vitest";
import type { FlowRequest, Hop } from "./hops";
import { edgeKey, type NodeId } from "./layout";
import { createPlayer, FLOW_AT, FLOW_HOP_MS, HOLD_MS, HOP_MS, LOCAL_MS, stagesOf } from "./player";

const NOW = 1_000_000;
const h = (from: NodeId, to: NodeId | null, group?: number): Hop => ({ from, to, chip: "", title: "", detail: "", ms: null, group });
let n = 0;
const req = (hops: Hop[] = [h("car", "api"), h("api", "agent"), h("agent", "foundry"), h("foundry", "agent")], at = NOW): FlowRequest =>
  ({ id: `r${++n}`, client: "car", at, title: "t", hops, totalMs: 100 });

describe("one request", () => {
  it("plays its hops in order and warms each path it takes", () => {
    const p = createPlayer();
    const r = req();
    p.arrive(r, false);
    p.tick(0, NOW);
    expect(p.view().showing).toMatchObject({ request: r, hop: 0 });
    p.tick(HOP_MS, NOW);
    expect(p.view().showing?.hop).toBe(1);
    expect(p.view().heat[edgeKey("car", "api")]).toBeCloseTo(1, 1);
    expect(p.view().mode).toBe("live");
  });

  it("gives a step in place its own time, holds the end, then waits", () => {
    const p = createPlayer();
    p.arrive(req([h("car", null), h("car", "api")]), false);
    p.tick(0, NOW);
    p.tick(LOCAL_MS - 1, NOW);
    expect(p.view().showing?.hop).toBe(0);
    p.tick(1 + HOP_MS, NOW);
    expect(p.view().showing?.hop).toBe(1);
    p.tick(HOLD_MS - 10, NOW);
    expect(p.view().showing).not.toBeNull();
    p.tick(20, NOW);
    expect(p.view().showing).toBeNull();
    expect(p.view().mode).toBe("waiting");
  });

  it("moves hops of one group together", () => {
    const r = req([h("agent", "search", 1), h("agent", "dealer", 1), h("dealer", "dpage"), h("search", "agent", 2), h("dealer", "agent", 2)]);
    expect(stagesOf(r)).toEqual([[0, 1], [2], [3, 4]]);
  });
});

describe("several requests", () => {
  it("plays a second one after the first", () => {
    const p = createPlayer();
    const [a, b] = [req(), req()];
    p.arrive(a, false);
    p.arrive(b, false);
    p.tick(0, NOW);
    expect(p.view().showing?.request).toBe(a);
    p.tick(HOP_MS * 4 + HOLD_MS + 1, NOW);
    p.tick(0, NOW);
    expect(p.view().showing?.request).toBe(b);
  });

  it("goes to flow mode when four wait, and back when they are done", () => {
    const p = createPlayer();
    for (let i = 0; i < FLOW_AT; i++) p.arrive(req(), false);
    p.tick(0, NOW);
    const v = p.view();
    expect(v.mode).toBe("flow");
    expect(v.showing).toBeNull();
    expect(v.flows).toHaveLength(4);
    expect(v.flowCount.inFlight).toBe(4);
    p.tick(FLOW_HOP_MS * 4 + 1000, NOW);
    expect(p.view().mode).toBe("waiting");
    expect(p.view().flowCount.done).toBe(4);
    expect(p.view().flowCount.busiest).not.toBeNull();
  });

  it("sends a newcomer to the flow while it runs", () => {
    const p = createPlayer();
    for (let i = 0; i < FLOW_AT; i++) p.arrive(req(), false);
    p.tick(0, NOW);
    p.arrive(req(), false);
    expect(p.view().flows).toHaveLength(5);
  });
});

describe("the presenter's keys", () => {
  it("pauses and resumes", () => {
    const p = createPlayer();
    p.arrive(req(), false);
    p.tick(0, NOW);
    p.toggle();
    p.tick(HOP_MS * 3, NOW);
    expect(p.view().showing?.hop).toBe(0);
    expect(p.view().mode).toBe("paused");
    p.toggle();
    p.tick(HOP_MS, NOW);
    expect(p.view().showing?.hop).toBe(1);
  });

  it("steps back and forth, and stays on the last hop", () => {
    const p = createPlayer();
    p.arrive(req(), false);
    p.tick(0, NOW);
    p.seek(3);
    p.step(-1);
    expect(p.view().showing).toMatchObject({ hop: 2, t: 0 });
    expect(p.view().mode).toBe("paused");
    p.step(1);
    p.step(1);
    expect(p.view().showing?.hop).toBe(3);
  });

  it("replays the last request, or the one asked for", () => {
    const p = createPlayer();
    const [a, b] = [req(), req()];
    p.arrive(a, false);
    p.tick(0, NOW);
    p.tick(HOP_MS * 4 + HOLD_MS + 1, NOW);
    p.replay();
    expect(p.view().showing).toMatchObject({ request: a, hop: 0, replay: true });
    expect(p.view().mode).toBe("replay");
    p.arrive(b, false);
    p.tick(HOP_MS * 4 + HOLD_MS + 1, NOW);
    p.tick(0, NOW);
    expect(p.view().showing?.request).toBe(b);
    p.replay(a.id);
    expect(p.view().showing?.request).toBe(a);
    p.tick(HOP_MS * 4 + HOLD_MS + 1, NOW);
    p.tick(0, NOW);
    expect(p.view().showing?.request).toBe(b); // the one that was cut off comes back
  });

  it("steps back into the last request when nothing is showing", () => {
    const p = createPlayer();
    const a = req();
    p.arrive(a, false);
    p.tick(0, NOW);
    p.tick(HOP_MS * 4 + HOLD_MS + 1, NOW);
    p.step(-1);
    expect(p.view().showing).toMatchObject({ request: a, hop: 3 });
  });
});

describe("while away", () => {
  it("marks a request that happened long ago as delayed", () => {
    const p = createPlayer();
    p.arrive(req(undefined, NOW - 25_000), true);
    expect(p.view().away).toBe(1);
    p.tick(0, NOW);
    expect(p.view().mode).toBe("delayed");
    p.shown();
    expect(p.view().away).toBe(0);
  });

  it("shows the newest at once when the presenter comes back, and lists the others", () => {
    const p = createPlayer();
    const [a, b, c] = [req(), req(), req()];
    p.arrive(a, false);
    p.tick(HOP_MS, NOW); // a is on screen when the tab is hidden
    p.arrive(b, true);
    p.arrive(c, true);
    p.shown();
    p.tick(0, NOW);
    expect(p.view().showing).toMatchObject({ request: c, hop: 0 });
    expect(p.view().recent).toEqual([c, b, a]);
    p.tick(HOP_MS * 4 + HOLD_MS + 1, NOW);
    p.tick(0, NOW);
    expect(p.view().showing).toBeNull(); // the older ones do not play afterwards
    p.replay(b.id);
    expect(p.view().showing?.request).toBe(b); // but a click still plays one
  });

  it("goes on with the one on screen when nothing newer came", () => {
    const p = createPlayer();
    const a = req();
    p.arrive(a, false);
    p.tick(HOP_MS, NOW);
    p.shown();
    p.tick(0, NOW);
    expect(p.view().showing).toMatchObject({ request: a, hop: 1 });
  });

  it("leaves a paused request alone", () => {
    const p = createPlayer();
    const [a, b, c] = [req(), req(), req()];
    p.arrive(a, false);
    p.tick(0, NOW);
    p.toggle();
    p.arrive(b, true);
    p.arrive(c, true);
    p.shown();
    expect(p.view().showing?.request).toBe(a);
  });

  it("lists a remembered request without playing it", () => {
    const p = createPlayer();
    const old = req();
    p.remember(old);
    p.tick(0, NOW);
    expect(p.view().showing).toBeNull();
    expect(p.view().recent[0]).toBe(old);
  });
});

describe("heat", () => {
  it("cools when nothing moves", () => {
    const p = createPlayer();
    p.arrive(req([h("car", "api")]), false);
    p.tick(0, NOW);
    p.tick(HOP_MS + HOLD_MS + 1, NOW);
    const before = p.view().heat[edgeKey("car", "api")];
    p.tick(14_000, NOW);
    expect(p.view().heat[edgeKey("car", "api")]).toBeLessThan(before * 0.4);
  });
});

describe("a request without hops", () => {
  it("is not played, and breaks nothing", () => {
    const p = createPlayer();
    p.arrive(req([]), false);
    expect(() => p.tick(100, NOW)).not.toThrow();
    expect(p.view().showing).toBeNull();
  });
});
