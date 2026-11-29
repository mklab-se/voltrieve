import type { Hop } from "./hops";
import { EDGES, edgeKey, NODES, ZONES, type Group, type NodeId } from "./layout";
import { stagesOf, type PlayerView } from "./player";

/** Where the camera looks, how far away it is, and how it tilts. `sx`, `sy` move the picture on screen. */
export interface Camera {
  x: number;
  y: number;
  dist: number;
  pitch: number;
  yaw: number;
  sx: number;
  sy: number;
}

export interface Size {
  w: number;
  h: number;
  dpr: number;
}

/** Colors from the dashboard's own tokens, read when the theme changes. */
export interface Palette {
  groups: Record<Group, string>;
  ink: string;
  muted: string;
  cool: string;
  hot: string;
  chipBg: string;
  dark: boolean;
}

export const OVERVIEW: Camera = { x: -1.2, y: 1, dist: 36, pitch: 0.92, yaw: -0.12, sx: 0, sy: 0 };

export function readPalette(el: Element): Palette {
  const css = getComputedStyle(el);
  const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  const bg = v("--bg", "#f4f1ea");
  return {
    groups: {
      client: v("--f-search", "#0a6ea8"), ext: v("--f-agent", "#0b7a57"), backend: v("--f-model", "#6d3fc0"),
      azure: v("--f-api", "#3f51c7"), dealer: v("--f-auth", "#8a5f00"),
    },
    ink: v("--ink", "#17201c"), muted: v("--ink-3", "#66716a"), cool: v("--f-search", "#0a6ea8"),
    hot: v("--f-tool", "#b34a17"), chipBg: v("--surface", "#fbf9f4"), dark: luminance(bg) < 0.4,
  };
}

/** The camera that shows what is happening now: close on one hop, wide for the flow or nothing. */
export function aim(view: PlayerView, size: Size, now: number): Camera {
  const drift = 0.04 * Math.sin(now / 7000);
  const sx = -Math.min(150, size.w * 0.09), sy = -size.h * 0.07; // into the space the panels leave free
  if (view.flows.length || !view.showing) {
    return { ...OVERVIEW, dist: view.flows.length ? 35 : 38, pitch: view.flows.length ? 0.78 : 0.92, yaw: -0.12 + drift, sx, sy };
  }
  const { request, hop } = view.showing;
  const stage = stagesOf(request)[hop] ?? [0];
  const ends = stage.flatMap((i) => [request.hops[i].from, request.hops[i].to ?? request.hops[i].from]).map((id) => NODES[id]);
  const xs = ends.map((n) => n.x), ys = ends.map((n) => n.y);
  const spread = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  return {
    x: (Math.max(...xs) + Math.min(...xs)) / 2, y: (Math.max(...ys) + Math.min(...ys)) / 2 + 0.6,
    dist: Math.max(19, Math.min(30, 16 + spread * 1.1)), pitch: 0.98, yaw: -0.2 + drift * 1.2,
    sx: -Math.min(60, size.w * 0.04), sy: size.h * 0.02 - 60,
  };
}

export function ease(camera: Camera, goal: Camera, dt: number): Camera {
  const k = 1 - Math.exp(-dt / 650);
  const out = { ...camera };
  for (const p of Object.keys(goal) as (keyof Camera)[]) out[p] = camera[p] + (goal[p] - camera[p]) * k;
  return out;
}

interface Point {
  x: number;
  y: number;
  z: number;
  k: number;
}

export function draw(ctx: CanvasRenderingContext2D, view: PlayerView, cam: Camera, size: Size, now: number, pal: Palette): void {
  const { w: W, h: H } = size;
  const F = Math.min(W * 0.82, H * 1.45);
  const project = (x: number, y: number, z: number): Point => {
    const dx = x - cam.x, dy = y - cam.y, c = Math.cos(cam.yaw), s = Math.sin(cam.yaw);
    const rx = dx * c - dy * s, ry = dx * s + dy * c, cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
    const Y = ry * cp - z * sp, Z = cam.dist - (ry * sp + z * cp), k = F / Math.max(Z, 0.5);
    return { x: W / 2 + cam.sx + rx * k, y: H / 2 + cam.sy + Y * k, z: Z, k };
  };
  const poly = (pts: Point[]) => {
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
  };
  const glow = pal.dark ? 1 : 0.45; // glows read on a dark stage, and are kept quiet on a light one

  ctx.setTransform(size.dpr, 0, 0, size.dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);

  // The floor.
  ctx.lineWidth = 1;
  for (let i = -16; i <= 16; i += 2) {
    for (const [a, b] of [[[i, -10], [i, 12]], [[-16, i], [16, i]]]) {
      const p = project(a[0], a[1], 0), q = project(b[0], b[1], 0);
      const g = ctx.createLinearGradient(p.x, p.y, q.x, q.y);
      g.addColorStop(0, rgba(pal.muted, 0));
      g.addColorStop(0.5, rgba(pal.muted, 0.12));
      g.addColorStop(1, rgba(pal.muted, 0));
      ctx.strokeStyle = g;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(q.x, q.y);
      ctx.stroke();
    }
  }

  // The zones.
  for (const z of ZONES) {
    const col = pal.groups[z.group];
    poly([project(z.x0, z.y0, 0), project(z.x1, z.y0, 0), project(z.x1, z.y1, 0), project(z.x0, z.y1, 0)]);
    ctx.fillStyle = rgba(col, 0.04);
    ctx.fill();
    ctx.setLineDash([4, 6]);
    ctx.strokeStyle = rgba(col, 0.3);
    ctx.stroke();
    ctx.setLineDash([]);
    const p = project(z.x0 + 0.25, z.y0 + 0.35, 0);
    ctx.font = `600 ${clamp(p.k * 0.28, 9, 13)}px ui-sans-serif, system-ui, sans-serif`;
    ctx.fillStyle = rgba(col, 0.75);
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(z.label, p.x, p.y);
  }

  // The paths, warmer with use.
  for (const [a, b] of EDGES) {
    const p = project(NODES[a].x, NODES[a].y, 0.02), q = project(NODES[b].x, NODES[b].y, 0.02);
    const h = Math.min(1, (view.heat[edgeKey(a, b)] ?? 0) / 5);
    const col = mix(pal.cool, pal.hot, h);
    ctx.strokeStyle = rgba(col, 0.18 + h * 0.6);
    ctx.lineWidth = 1.2 + h * 6;
    ctx.shadowColor = col;
    ctx.shadowBlur = h * 24 * glow;
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(q.x, q.y);
    ctx.stroke();
    ctx.shadowBlur = 0;
  }

  // What lights up now.
  const lit = new Map<NodeId, number>();
  const active = new Set<NodeId>();
  if (view.showing) {
    const { request, hop } = view.showing;
    for (const i of stagesOf(request)[hop] ?? []) {
      const { from, to } = request.hops[i];
      active.add(from);
      if (to) active.add(to);
      lit.set(to ?? from, Math.max(lit.get(to ?? from) ?? 0, view.showing.t));
    }
  }
  for (const f of view.flows) {
    if (f.t < 0) continue;
    for (const i of stagesOf(f.request)[f.hop] ?? []) {
      const { from, to } = f.request.hops[i];
      lit.set(to ?? from, Math.max(lit.get(to ?? from) ?? 0, f.t * 0.6));
    }
  }

  // The parts, far ones first.
  const ids = (Object.keys(NODES) as NodeId[]).sort((a, b) => project(NODES[b].x, NODES[b].y, 0).z - project(NODES[a].x, NODES[a].y, 0).z);
  for (const id of ids) {
    const n = NODES[id], col = pal.groups[n.group], g = lit.get(id) ?? 0, on = active.has(id);
    const hw = n.w / 2, hd = n.d / 2, top = n.h + g * 0.25;
    const corner = (sx: number, sy: number, z: number) => project(n.x + sx * hw, n.y + sy * hd, z);
    const base = [corner(-1, -1, 0), corner(1, -1, 0), corner(1, 1, 0), corner(-1, 1, 0)];
    const roof = [corner(-1, -1, top), corner(1, -1, top), corner(1, 1, top), corner(-1, 1, top)];
    const fc = project(n.x, n.y, 0), r = fc.k * (n.w * 0.9 + g * 1.2);
    const floor = ctx.createRadialGradient(fc.x, fc.y, 0, fc.x, fc.y, r);
    floor.addColorStop(0, rgba(col, (0.14 + g * 0.3 + (on ? 0.12 : 0)) * (pal.dark ? 1 : 0.7)));
    floor.addColorStop(1, rgba(col, 0));
    ctx.fillStyle = floor;
    ctx.beginPath();
    ctx.ellipse(fc.x, fc.y, r, r * 0.55, 0, 0, Math.PI * 2);
    ctx.fill();
    const sides = [[0, 1], [1, 2], [2, 3], [3, 0]]
      .map(([i, j]) => ({ pts: [base[i], base[j], roof[j], roof[i]], z: (base[i].z + base[j].z) / 2 }))
      .sort((a, b) => b.z - a.z);
    for (const s of sides) {
      poly(s.pts);
      ctx.fillStyle = rgba(col, 0.08 + g * 0.12);
      ctx.fill();
      ctx.strokeStyle = rgba(col, 0.4);
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    poly(roof);
    const fill = ctx.createLinearGradient(roof[0].x, roof[0].y, roof[2].x, roof[2].y);
    fill.addColorStop(0, rgba(col, 0.3 + g * 0.4));
    fill.addColorStop(1, rgba(col, 0.12 + g * 0.25));
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = rgba(col, 0.8);
    ctx.lineWidth = 1.2 + g * 1.5;
    ctx.shadowColor = col;
    ctx.shadowBlur = (8 + g * 30) * glow;
    ctx.stroke();
    ctx.shadowBlur = 0;
  }

  // Their names.
  for (const id of ids) {
    const n = NODES[id], p = project(n.x, n.y, n.h + 0.1), size = clamp(p.k * 0.42, 11, 22);
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    ctx.font = `600 ${size}px ui-sans-serif, system-ui, sans-serif`;
    ctx.fillStyle = pal.ink;
    ctx.fillText(n.label, p.x, p.y - size * 0.9);
    ctx.font = `${size * 0.66}px ui-sans-serif, system-ui, sans-serif`;
    ctx.fillStyle = pal.groups[n.group];
    ctx.fillText(n.sub, p.x, p.y - size * 0.15);
  }

  const along = (h: Hop, t: number): Point => {
    const a = NODES[h.from], b = NODES[h.to ?? h.from];
    const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    const z = a.h + (b.h - a.h) * e + Math.sin(Math.PI * e) * (1 + Math.hypot(a.x - b.x, a.y - b.y) * 0.12);
    return project(a.x + (b.x - a.x) * e, a.y + (b.y - a.y) * e, z);
  };
  const packet = (h: Hop, t: number, big: boolean, col: string): Point => {
    if (!h.to) {
      const n = NODES[h.from], p = project(n.x, n.y, n.h);
      for (let k = 0; k < (big ? 3 : 1); k++) {
        const u = (now / 1500 + k * 0.33) % 1;
        ctx.strokeStyle = rgba(col, (1 - u) * 0.8);
        ctx.lineWidth = big ? 2.5 : 1.5;
        ctx.beginPath();
        ctx.ellipse(p.x, p.y, p.k * (0.6 + u * 2.4), p.k * (0.6 + u * 2.4) * 0.55, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      return p;
    }
    const trail = big ? 14 : 6;
    for (let k = trail; k >= 0; k--) {
      const p = along(h, Math.max(0, t - k * 0.018)), r = (big ? 6 : 3) * (1 - (k / trail) * 0.8) * Math.min(1.6, p.k / 45);
      ctx.fillStyle = rgba(col, (1 - k / trail) * (big ? 0.9 : 0.7));
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    const p = along(h, t);
    ctx.shadowColor = col;
    ctx.shadowBlur = (big ? 30 : 12) * glow;
    ctx.fillStyle = pal.dark ? "#ffffff" : col;
    ctx.beginPath();
    ctx.arc(p.x, p.y, (big ? 4 : 2) * Math.min(1.6, p.k / 45), 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    return p;
  };

  for (const f of view.flows) {
    if (f.t < 0) continue;
    const col = pal.groups[NODES[f.request.client].group];
    for (const i of stagesOf(f.request)[f.hop] ?? []) packet(f.request.hops[i], Math.min(1, f.t), false, col);
  }
  if (view.showing) {
    const { request, hop, t } = view.showing;
    const col = pal.groups[NODES[request.client].group];
    for (const i of stagesOf(request)[hop] ?? []) {
      const h = request.hops[i];
      const p = packet(h, h.to ? Math.min(1, t) : t, true, col);
      if (h.chip) chip(ctx, p, h.chip, col, pal);
    }
  }
}

function chip(ctx: CanvasRenderingContext2D, p: Point, text: string, col: string, pal: Palette) {
  ctx.font = "600 13px ui-sans-serif, system-ui, sans-serif";
  const w = ctx.measureText(text).width + 20, x = p.x - w / 2, y = p.y - 44;
  ctx.fillStyle = rgba(pal.chipBg, 0.92);
  ctx.strokeStyle = rgba(col, 0.8);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(x, y, w, 26, 13);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = pal.ink;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, p.x, y + 13);
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

function rgb(color: string): [number, number, number] {
  const hex = color.trim().replace("#", "");
  if (/^[0-9a-f]{6}$/i.test(hex)) {
    const n = parseInt(hex, 16);
    return [n >> 16, (n >> 8) & 255, n & 255];
  }
  if (/^[0-9a-f]{3}$/i.test(hex)) return [0, 1, 2].map((i) => parseInt(hex[i] + hex[i], 16)) as [number, number, number];
  const m = color.match(/\d+(\.\d+)?/g);
  return m && m.length >= 3 ? [Number(m[0]), Number(m[1]), Number(m[2])] : [128, 128, 128];
}

function rgba(color: string, a: number): string {
  const [r, g, b] = rgb(color);
  return `rgba(${r},${g},${b},${a})`;
}

function mix(a: string, b: string, t: number): string {
  const [x, y] = [rgb(a), rgb(b)];
  return `rgb(${x.map((v, i) => Math.round(v + (y[i] - v) * t)).join(",")})`;
}

function luminance(color: string): number {
  const [r, g, b] = rgb(color);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}
