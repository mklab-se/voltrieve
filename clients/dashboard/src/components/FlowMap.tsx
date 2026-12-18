import { useEffect, useMemo, useRef, useState } from "react";
import type { Auth } from "../auth";
import { streamLive } from "../dashboard";
import { streamDealer, type Place } from "../flowmap/dealer";
import { aim, draw, ease, OVERVIEW, readPalette, type Camera, type Palette } from "../flowmap/draw";
import { createCollector } from "../flowmap/hops";
import { NODES } from "../flowmap/layout";
import { createPlayer, stagesOf, type Mode, type PlayerView } from "../flowmap/player";

interface Props {
  apiUrl: string;
  auth: Auth;
  dealerUrl?: string;
  dealerScope?: string;
  /** False while another tab of the dashboard is shown. The map keeps listening, and draws nothing. */
  active?: boolean;
}

const MIN_WIDTH = 1024;
// A stream that ended by itself comes back at once. One that failed waits, so a service that is down is not hammered.
const AGAIN_MS = 1000, AGAIN_FAILED_MS = 5000;
const PANEL_MS = 100; // how often the panels catch up with the canvas

const MODE: Record<Mode, string> = {
  waiting: "Live · waiting", live: "Live", delayed: "Delayed", replay: "Replay", paused: "Paused", flow: "Flow",
};
const ago = (at: number) => {
  const s = Math.max(0, Math.round((Date.now() - at) / 1000));
  return s < 60 ? `${s} s ago` : `${Math.round(s / 60)} min ago`;
};
const real = (ms: number | null) => (ms === null ? null : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(2)} s`);

/** Every request that happens while it is open, drawn across a map of Voltrieve, slowed down to be followed. */
export function FlowMap({ apiUrl, auth, dealerUrl, dealerScope, active = true }: Props) {
  const player = useMemo(() => createPlayer(), []);
  const onScreen = useRef(active);
  onScreen.current = active;
  const collector = useMemo(
    () => createCollector((r, play) => (play ? player.arrive(r, document.hidden || !onScreen.current) : player.remember(r))),
    [player],
  );
  const dealerPlace = useMemo<Place>(() => ({}), []);
  const [view, setView] = useState<PlayerView>(() => player.view());
  const [showPrompts, setShowPrompts] = useState(false);
  const [connected, setConnected] = useState(false);
  const [dealer, setDealer] = useState<"off" | "on" | "needs" | "failed">(dealerUrl ? "needs" : "off");
  const [dealerTry, setDealerTry] = useState(0);
  const [banner, setBanner] = useState<string>();
  const [wide, setWide] = useState(() => window.innerWidth >= MIN_WIDTH);
  const canvas = useRef<HTMLCanvasElement>(null);

  // The API's live feed: turns, steps and door calls.
  useEffect(() => {
    const ctrl = new AbortController();
    let retry: ReturnType<typeof setTimeout> | undefined;
    async function connect() {
      let again = AGAIN_MS;
      try {
        const token = await auth.getToken();
        setConnected(true);
        let first = true;
        for await (const m of streamLive(apiUrl, token, showPrompts, ctrl.signal)) {
          if (first) collector.opened(); // only a stream that answered: it starts with a summary
          first = false;
          if (m.event === "turn") collector.turn(m.data);
          else if (m.event === "step") collector.step(m.data);
          else if (m.event === "door") collector.door(m.data);
        }
      } catch {
        if (ctrl.signal.aborted) return;
        again = AGAIN_FAILED_MS;
      }
      setConnected(false);
      if (!ctrl.signal.aborted) retry = setTimeout(() => void connect(), again);
    }
    void connect();
    return () => {
      ctrl.abort();
      clearTimeout(retry);
    };
  }, [apiUrl, auth, showPrompts, collector]);

  // The dealer's live log, for calls through its own door. Never in the way of the rest.
  useEffect(() => {
    if (!dealerUrl || !dealerScope) return;
    const ctrl = new AbortController();
    let retry: ReturnType<typeof setTimeout> | undefined;
    async function connect(interactive: boolean) {
      let token: string;
      try {
        token = await auth.getTokenFor(dealerScope!, interactive);
      } catch {
        if (!ctrl.signal.aborted) setDealer("needs");
        return;
      }
      let again = AGAIN_MS; // the service ends the stream with the token: come back at once, from where it stopped
      try {
        setDealer("on");
        for await (const e of streamDealer(dealerUrl!, token, ctrl.signal, dealerPlace)) collector.dealer(e);
      } catch {
        if (ctrl.signal.aborted) return;
        setDealer("failed");
        again = AGAIN_FAILED_MS;
      }
      if (!ctrl.signal.aborted) retry = setTimeout(() => void connect(false), again);
    }
    void connect(dealerTry > 0);
    return () => {
      ctrl.abort();
      clearTimeout(retry);
    };
  }, [dealerUrl, dealerScope, auth, collector, dealerTry, dealerPlace]);

  // The canvas: one loop that moves time, the camera and the picture.
  useEffect(() => {
    const el = canvas.current;
    if (!el || !wide || !active) return;
    const ctx = el.getContext("2d");
    if (!ctx) return;
    let cam: Camera = { ...OVERVIEW };
    let palette: Palette = readPalette(document.documentElement);
    const theme = new MutationObserver(() => (palette = readPalette(document.documentElement)));
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const dark = matchMedia("(prefers-color-scheme: dark)");
    const repaint = () => (palette = readPalette(document.documentElement));
    dark.addEventListener("change", repaint);
    let last = performance.now(), panel = 0, frame = 0;
    const loop = (t: number) => {
      frame = requestAnimationFrame(loop); // first, so one bad frame never stops the map
      const dt = Math.min(100, t - last);
      last = t;
      const size = { w: el.clientWidth, h: el.clientHeight, dpr: devicePixelRatio || 1 };
      if (el.width !== Math.round(size.w * size.dpr) || el.height !== Math.round(size.h * size.dpr)) {
        el.width = Math.round(size.w * size.dpr);
        el.height = Math.round(size.h * size.dpr);
      }
      const now = Date.now();
      collector.tick(now);
      player.tick(dt, now);
      const v = player.view();
      cam = ease(cam, aim(v, size, t), dt);
      draw(ctx, v, cam, size, t, palette);
      if ((panel += dt) >= PANEL_MS) {
        panel = 0;
        setView(v);
      }
    };
    frame = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(frame);
      theme.disconnect();
      dark.removeEventListener("change", repaint);
    };
  }, [player, collector, wide, active]);

  // The presenter's keys, and coming back to the map: from another browser tab, or from another tab of the dashboard.
  useEffect(() => {
    if (!active) return;
    const back = () => {
      const away = player.view().away;
      if (away > 1) setBanner(`${away} requests happened while you were away. This is the latest. The others are in the list.`);
      else if (away) setBanner("1 request happened while you were away.");
      player.shown();
      setView(player.view());
    };
    back();
    const keys = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "BUTTON", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      if (e.code === "Space") {
        e.preventDefault();
        player.toggle();
      } else if (e.key === "ArrowRight") player.step(1);
      else if (e.key === "ArrowLeft") player.step(-1);
      else if (e.key === "r" || e.key === "R") player.replay();
      else return;
      setView(player.view());
    };
    const visible = () => {
      if (!document.hidden) back();
    };
    const resize = () => setWide(window.innerWidth >= MIN_WIDTH);
    addEventListener("keydown", keys);
    document.addEventListener("visibilitychange", visible);
    addEventListener("resize", resize);
    return () => {
      removeEventListener("keydown", keys);
      document.removeEventListener("visibilitychange", visible);
      removeEventListener("resize", resize);
    };
  }, [player, active]);

  useEffect(() => {
    if (!banner) return;
    const timer = setTimeout(() => setBanner(undefined), 5000);
    return () => clearTimeout(timer);
  }, [banner]);

  if (!wide) return <p className="flow-narrow" hidden={!active}>The flow map needs a screen at least {MIN_WIDTH} pixels wide.</p>;

  const showing = view.showing;
  const stages = showing ? stagesOf(showing.request) : [];
  const hop = showing ? showing.request.hops[stages[showing.hop]?.[0] ?? 0] : undefined;
  const stageMs = showing && stages[showing.hop]
    ? stages[showing.hop].reduce<number | null>((sum, i) => (showing.request.hops[i].ms === null ? sum : (sum ?? 0) + showing.request.hops[i].ms!), null)
    : null;

  return (
    <section className="flow" aria-label="Flow map" hidden={!active}>
      <canvas ref={canvas} className="flow-canvas" aria-hidden="true" />
      <div className="flow-top">
        <span className={`flow-badge flow-${view.mode}`}>
          {MODE[view.mode]}
          {view.mode === "delayed" && showing ? ` · happened ${ago(showing.request.at)}` : ""}
          {view.mode === "flow" ? ` · ${view.flowCount.inFlight} in flight` : ""}
        </span>
        <span className={`live-dot ${connected ? "on" : ""}`}>{connected ? "Connected" : "Reconnecting"}</span>
        <label className="switch" title="Prompts are masked. Off by default for screens in front of an audience.">
          <input type="checkbox" checked={showPrompts} onChange={(e) => setShowPrompts(e.target.checked)} /> Show prompts
        </label>
        {dealer === "needs" || dealer === "failed" ? (
          <span className="flow-note">
            Dealer door calls are not drawn.{" "}
            <button type="button" className="link" onClick={() => setDealerTry((n) => n + 1)}>Connect the dealer log</button>
          </span>
        ) : null}
      </div>

      <aside className="flow-recent" aria-label="Recent requests">
        <h3>Recent requests</h3>
        {view.recent.length === 0 ? <p className="flow-muted">Nothing yet. Requests show up here as they happen.</p> : null}
        {view.recent.map((r) => (
          <button type="button" key={r.id} className={`flow-item ${showing?.request.id === r.id ? "on" : ""}`} onClick={() => (player.replay(r.id), setView(player.view()))}>
            <span className="flow-item-title">{showPrompts && r.prompt ? r.prompt : r.title}</span>
            <span className="flow-muted">
              {NODES[r.client].label} · {r.hops.length} hops{real(r.totalMs) ? ` · ${real(r.totalMs)} real` : ""} · {ago(r.at)}
              {r.fromSummary ? " · from the summary" : ""}
            </span>
          </button>
        ))}
      </aside>

      <div className="flow-caption" aria-live="polite">
        {view.mode === "flow" ? (
          <>
            <div className="flow-who"><span>Many at once</span></div>
            <h2>{view.flowCount.inFlight + view.flowCount.done} requests, {view.flowCount.inFlight} in flight</h2>
            <p>Too many to follow one by one, so the map shows where the traffic goes. The warmer a path, the more it is used.</p>
            {view.flowCount.busiest ? <p className="flow-real">Busiest path now: <b>{view.flowCount.busiest}</b></p> : null}
          </>
        ) : showing && hop ? (
          <>
            <div className="flow-who">
              <span>{showing.request.backend ? `${NODES[showing.request.client].label} · ${showing.request.backend}` : NODES[showing.request.client].label}</span>
              <span>Step {showing.hop + 1} of {stages.length}</span>
            </div>
            {showing.hop === 0 && showPrompts && showing.request.prompt ? <p className="flow-prompt">{showing.request.prompt}</p> : null}
            <h2>{hop.title}</h2>
            {hop.detail ? <p>{hop.detail}</p> : null}
            <p className="flow-real">
              {real(stageMs) ? <>In reality this step took <b>{real(stageMs)}</b>. </> : null}
              {real(showing.request.totalMs) ? <>The whole request: <b>{real(showing.request.totalMs)}</b>, shown here slowed down.</> : "Shown here slowed down."}
            </p>
          </>
        ) : (
          <>
            <h2>Everything that happens shows here</h2>
            <p>Ask the car, the website or your own AI something. Press <kbd>R</kbd> to see the last request again.</p>
          </>
        )}
      </div>

      <div className="flow-timeline">
        <div className="flow-segs">
          {stages.map((_, i) => (
            <button type="button" key={i} aria-label={`Step ${i + 1}`} className={`flow-seg ${showing && i < showing.hop ? "done" : ""}`}
              onClick={() => (player.seek(i), setView(player.view()))}>
              <span className="flow-fill" style={{ width: `${showing && i === showing.hop ? Math.round(showing.t * 100) : 0}%` }} />
            </button>
          ))}
        </div>
        <span className="flow-keys"><kbd>Space</kbd> pause · <kbd>←</kbd> <kbd>→</kbd> step · <kbd>R</kbd> replay last</span>
      </div>

      {banner ? <div className="flow-banner" role="status">{banner}</div> : null}
    </section>
  );
}
