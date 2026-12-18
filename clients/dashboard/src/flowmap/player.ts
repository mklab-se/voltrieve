import type { FlowRequest } from "./hops";
import { edgeKey, NODES } from "./layout";

/** On screen, not in reality: how long a hop, a step in place and a finished request are shown. */
export const HOP_MS = 1700, LOCAL_MS = 1500, HOLD_MS = 2200, FLOW_HOP_MS = 430, FLOW_AT = 4;
const DELAYED_MS = 20_000;
const RECENT = 30;
const FLOW_STAGGER_MS = 120;

export type Mode = "waiting" | "live" | "delayed" | "replay" | "paused" | "flow";

/** `hop` is the index of a stage: hops of one group move together. */
export interface Showing {
  request: FlowRequest;
  hop: number;
  t: number;
  replay: boolean;
}

export interface Flowing {
  request: FlowRequest;
  hop: number;
  t: number;
}

export interface PlayerView {
  mode: Mode;
  showing: Showing | null;
  flows: Flowing[];
  /** By edge key "a|b", a < b. */
  heat: Record<string, number>;
  /** Newest first. */
  recent: FlowRequest[];
  /** Arrived while the page was hidden, not yet announced. */
  away: number;
  flowCount: { inFlight: number; done: number; busiest: string | null };
}

export interface Player {
  arrive(r: FlowRequest, hidden: boolean): void;
  /** List it, to replay, without playing it now. */
  remember(r: FlowRequest): void;
  tick(dt: number, now: number): void;
  toggle(): void;
  step(delta: 1 | -1): void;
  replay(id?: string): void;
  seek(hop: number): void;
  /** The presenter came back to the map. Of what waited, the newest plays now: the others stay in the list. */
  shown(): void;
  view(): PlayerView;
}

/** The hops of a request in stages: consecutive hops with the same group are one stage. */
export function stagesOf(r: FlowRequest): number[][] {
  const stages: number[][] = [];
  r.hops.forEach((hop, i) => {
    const last = stages.at(-1);
    if (last && hop.group !== undefined && r.hops[last[0]].group === hop.group) last.push(i);
    else stages.push([i]);
  });
  return stages;
}

const stageMs = (r: FlowRequest, stage: number[]) => (stage.some((i) => r.hops[i].to) ? HOP_MS : LOCAL_MS);

export function createPlayer(): Player {
  let showing: (Showing & { hold: number; stages: number[][] }) | null = null;
  let queue: FlowRequest[] = [];
  let flows: (Flowing & { wait: number; stages: number[][] })[] = [];
  let heat: Record<string, number> = {};
  let recent: FlowRequest[] = [];
  let last: FlowRequest | null = null;
  let paused = false, away = 0, flowDone = 0, now = 0;

  const warm = (r: FlowRequest, stage: number[], weight: number) => {
    for (const i of stage) {
      const { from, to } = r.hops[i];
      if (to) heat = { ...heat, [edgeKey(from, to)]: (heat[edgeKey(from, to)] ?? 0) + weight };
    }
  };
  const show = (request: FlowRequest, replay: boolean, hop = 0) => {
    showing = { request, hop, t: 0, hold: 0, replay, stages: stagesOf(request) };
  };
  const addFlow = (request: FlowRequest, hop = 0) => {
    if (!flows.length) flowDone = 0;
    flows.push({ request, hop, t: 0, wait: (flows.length % 6) * FLOW_STAGGER_MS, stages: stagesOf(request) });
  };
  const list = (r: FlowRequest) => {
    recent = [r, ...recent.filter((x) => x.id !== r.id)].slice(0, RECENT);
  };

  function advanceShowing(dt: number) {
    let left = dt;
    while (showing && left > 0) {
      const s = showing;
      const stage = s.stages[s.hop];
      if (s.t < 1) {
        const ms = stageMs(s.request, stage);
        const need = (1 - s.t) * ms;
        if (left < need) {
          s.t += left / ms;
          return;
        }
        left -= need;
        warm(s.request, stage, 1);
        if (s.hop < s.stages.length - 1) {
          s.hop++;
          s.t = 0;
        } else s.t = 1;
      } else {
        s.hold += left;
        if (s.hold <= HOLD_MS) return;
        left = s.hold - HOLD_MS;
        last = s.request;
        showing = null;
        return;
      }
    }
  }

  function advanceFlows(dt: number) {
    for (const f of flows) {
      let left = dt;
      if (f.wait > 0) {
        const used = Math.min(f.wait, left);
        f.wait -= used;
        left -= used;
      }
      f.t += left / FLOW_HOP_MS;
      while (f.t >= 1 && f.hop < f.stages.length) {
        warm(f.request, f.stages[f.hop], 0.4);
        f.hop++;
        f.t -= 1;
      }
    }
    const before = flows.length;
    flows = flows.filter((f) => f.hop < f.stages.length);
    flowDone += before - flows.length;
    if (before && !flows.length) last = recent[0] ?? last;
  }

  return {
    arrive(r, hidden) {
      if (!r.hops.length) return; // nothing to draw
      list(r);
      if (hidden) away++;
      if (flows.length) return addFlow(r);
      queue.push(r);
      if (queue.length + (showing ? 1 : 0) >= FLOW_AT) {
        if (showing) {
          addFlow(showing.request, showing.hop);
          showing = null;
        }
        queue.splice(0).forEach((q) => addFlow(q));
        paused = false;
      }
    },
    remember(r) {
      if (r.hops.length) list(r);
    },
    tick(dt, at) {
      now = at;
      const cool = Math.exp(-dt / (flows.length ? 30_000 : 14_000));
      heat = Object.fromEntries(Object.entries(heat).map(([k, v]) => [k, v * cool]).filter(([, v]) => (v as number) > 0.01));
      if (paused) return;
      if (flows.length) return advanceFlows(dt);
      if (!showing && queue.length) show(queue.shift()!, false);
      advanceShowing(dt);
    },
    toggle() {
      paused = !paused;
    },
    step(delta) {
      if (!showing) {
        if (delta > 0 || !last || flows.length) return;
        show(last, true);
        showing!.hop = showing!.stages.length - 1;
        paused = true;
        return;
      }
      showing.hop = Math.max(0, Math.min(showing.stages.length - 1, showing.hop + delta));
      showing.t = 0;
      showing.hold = 0;
      paused = true;
    },
    replay(id) {
      if (flows.length) return;
      const r = id ? recent.find((x) => x.id === id) : (showing?.request ?? last ?? recent[0]);
      if (!r) return;
      if (showing && showing.request !== r && !showing.replay) queue.unshift(showing.request);
      show(r, true);
      paused = false;
    },
    seek(hop) {
      if (!showing) return;
      showing.hop = Math.max(0, Math.min(showing.stages.length - 1, hop));
      showing.t = 0;
      showing.hold = 0;
      paused = true;
    },
    shown() {
      away = 0;
      if (paused || flows.length || !queue.length) return;
      // Playing a backlog from the first makes the presenter wait for what just happened.
      if (showing && !showing.replay) last = showing.request;
      queue = [queue.at(-1)!];
      showing = null;
    },
    view() {
      const hottest = Object.entries(heat).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
      const busiest = hottest ? hottest.split("|").map((id) => NODES[id as keyof typeof NODES].label).join(" ↔ ") : null;
      let mode: Mode = "waiting";
      if (flows.length) mode = "flow";
      else if (paused && showing) mode = "paused";
      else if (showing?.replay) mode = "replay";
      else if (showing && now - showing.request.at > DELAYED_MS) mode = "delayed";
      else if (showing) mode = "live";
      return {
        mode,
        showing: showing && { request: showing.request, hop: showing.hop, t: showing.t, replay: showing.replay },
        flows: flows.map((f) => ({ request: f.request, hop: f.hop, t: f.wait > 0 ? -1 : f.t })),
        heat, recent, away,
        flowCount: { inFlight: flows.length, done: flowDone, busiest },
      };
    },
  };
}
