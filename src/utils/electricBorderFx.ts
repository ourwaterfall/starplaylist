/**
 * "Electric border" for ourplaylist v2 (2026-12-27): the frame-by-frame logic of the React
 * ElectricBorder component, made a pure function of the song time so the preview and the export draw
 * the same frames:
 *  - the shader clock is `t x speed` (the source integrates dt x speed);
 *  - arcs (source spawnArc: an arc between two points 60 - 150 px apart along the border, bowed
 *    outward, living 0.35 - 0.8 time units) spawn on fixed slots with hashed randomness at the
 *    source's rate (arcs x (0.6 + perimeter / 2400) per time unit), at most 4 at once;
 *  - the source's hover heat becomes an optional hot spot that lands on the outline on each trigger
 *    (new line / every word / timer), and its click becomes an optional surge (a pulse running both
 *    ways round the loop at 560 px/s, with an arc); both are off by default;
 *  - `intro`: the strands run in from the top of each loop when an element appears (0.9 s).
 * The GPU side is boltGl.ts (the source shader); `drawElectricBorder2d` is the Canvas 2D stand-in.
 */
import { boxOutline, type Outline } from './edgeShape';
import { arcAt, type ArcMap } from './edgeArcMap';
import { EB_ARCS, EB_PULSES, type EbBox } from './boltGl';
import { hash01, rng } from './op2EdgeFx';
import type { ElectricBorderSettings } from './op2BoltFx';

const HALF_PI = Math.PI / 2;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** Where a point of the border is, for the surges: arc length round its loop (CSS px) and the loop's index. */
export interface EbPath {
  /** The border's loops (CSS px), for arcs and the hot spot. */
  outlines: Outline[];
  locate(x: number, y: number): { s: number; loop: number };
}

/** The source's pathOf: the rounded rect of a w x h box grown by `offset`, with its virtual corner radius. */
export function ebBox(cx: number, cy: number, width: number, height: number, radius: number, offset: number): EbBox {
  const hx = Math.max(1, width / 2 + offset);
  const hy = Math.max(1, height / 2 + offset);
  const r = clamp(radius + offset, 0, Math.min(hx, hy));
  const vr = Math.min(r + 48, Math.min(hx, hy));
  const ax = hx - vr;
  const ay = hy - vr;
  const quarter = ax + ay + HALF_PI * vr;
  return { cx, cy, hx, hy, r, vr, ax, ay, quarter, perimeter: quarter * 4 };
}

/** The source's nearestOn: arc length of the border point nearest (x, y) (relative to the box centre). */
export function ebNearestOn(b: EbBox, x: number, y: number): number {
  const qx = Math.abs(x) - b.ax;
  const qy = Math.abs(y) - b.ay;
  let t: number;
  if (qx > 0 && qy > 0) t = b.ax + b.vr * Math.atan2(qx, qy);
  else if (qx > qy) t = b.ax + HALF_PI * b.vr + b.ay - Math.abs(y);
  else t = Math.abs(x);
  t = clamp(t, 0, b.quarter);
  if (x >= 0) return y < 0 ? t : 2 * b.quarter - t;
  return y < 0 ? 4 * b.quarter - t : 2 * b.quarter + t;
}

export function boxPath(b: EbBox): EbPath {
  const o = boxOutline(b.cx - b.hx, b.cy - b.hy, b.hx * 2, b.hy * 2, b.r);
  return { outlines: [o], locate: (x, y) => ({ s: ebNearestOn(b, x - b.cx, y - b.cy), loop: 0 }) };
}

/** An element's own shape: its loops (CSS px) and its arc-length map (field px -> CSS px: x * k + ox). */
export function shapePath(outlines: Outline[], map: ArcMap, k: number, ox: number, oy: number): EbPath {
  return {
    outlines,
    locate: (x, y) => {
      const a = arcAt(map, (x - ox) / k, (y - oy) / k);
      return { s: a.s * k, loop: a.loop };
    },
  };
}

export interface EbArc {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  bow: number;
  seed: number;
  born: number;
  life: number;
}

const pt = () => ({ x: 0, y: 0, nx: 0, ny: -1 });

/** A loop and a place on it: `frac` of the way round all the loops (by length). */
function placeOn(outlines: Outline[], frac: number): { o: Outline; s: number } | null {
  const total = outlines.reduce((a, o) => a + o.total, 0);
  if (!(total > 0)) return null;
  let at = (((frac % 1) + 1) % 1) * total;
  for (const o of outlines) {
    if (at <= o.total) return { o, s: at };
    at -= o.total;
  }
  return { o: outlines[outlines.length - 1], s: 0 };
}

/** The loop and arc length nearest a point (sampled every ~3 px). */
export function nearestPlace(outlines: Outline[], x: number, y: number): { o: Outline; s: number } | null {
  let best: { o: Outline; s: number } | null = null;
  let bd = Infinity;
  const p = pt();
  for (const o of outlines) {
    const n = Math.max(8, Math.min(400, Math.ceil(o.total / 3)));
    for (let i = 0; i < n; i++) {
      const s = (i / n) * o.total;
      o.pointAt(s, p);
      const d = (p.x - x) ** 2 + (p.y - y) ** 2;
      if (d < bd) {
        bd = d;
        best = { o, s };
      }
    }
  }
  return best;
}

/** Source spawnArc on a loop, seeded. `near` = start there; `hug` (Distance) shrinks the bow (never below a fifth). */
export function ebSpawnArc(outlines: Outline[], born: number, rand: () => number, near: { o: Outline; s: number } | null, hug: number): EbArc | null {
  const place = near ?? placeOn(outlines, rand());
  if (!place) return null;
  const { o } = place;
  const span = Math.min(o.total * 0.3, 60 + rand() * 90);
  const start = near ? near.s : place.s;
  const from = start - span * (0.2 + rand() * 0.6);
  const to = from + span;
  const a = o.pointAt(from, pt());
  const b = o.pointAt(to, pt());
  const mid = o.pointAt((from + to) / 2, pt());
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy) || 1;
  const side = (-dy / length) * mid.nx + (dx / length) * mid.ny;
  const bow = Math.min(34, length * (0.14 + rand() * 0.16) + 5) * Math.max(0.2, Math.min(1, hug));
  return { ax: a.x, ay: a.y, bx: b.x, by: b.y, bow: side >= 0 ? bow : -bow, seed: 1 + rand() * 60, born, life: 0.35 + rand() * 0.45 };
}

/** The source's hover power: rises (0.3 s) while engaged, falls (0.55 s) after; engaged `engage` s from each trigger. */
export function engagePower(triggers: readonly number[], t: number, engage = 0.6): number {
  let v = 0;
  let at = triggers.length ? triggers[0] : t;
  const step = (to: number, target: number) => {
    if (to <= at) return;
    v = target + (v - target) * Math.exp(-(to - at) / (target > v ? 0.3 : 0.55));
    at = to;
  };
  for (let i = 0; i < triggers.length; i++) {
    const tr = triggers[i];
    if (tr > t) break;
    step(tr, 0);
    step(Math.min(t, tr + engage, i + 1 < triggers.length ? Math.max(tr, triggers[i + 1]) : Infinity), 1);
  }
  step(t, 0);
  return v;
}

export interface EbState {
  time: number;
  arcs: EbArc[];
  hover: { x: number; y: number; power: number };
  /** s, age, on, loop (x up to 3). */
  pulses: number[];
}

/**
 * Everything the shader needs that changes over time, for one piece's border. `salt` tells pieces
 * apart, `hug` = Distance's wander scale (electricBorderHug).
 */
export function electricBorderState(s: ElectricBorderSettings, path: EbPath, t: number, triggers: readonly number[], salt: number, hug: number, reveal: number): EbState {
  const speed = Math.max(0, s.speed);
  // the source starts its clock at a random point; here a fixed one per piece
  const time = t * speed + hash01(salt, 41) * 100;
  const total = path.outlines.reduce((a, o) => a + o.total, 0);
  const spot = (tr: number) => placeOn(path.outlines, hash01(tr, salt, 7));
  let hover = { x: 0, y: 0, power: 0 };
  if (s.hotSpot && triggers.length) {
    const pl = spot(triggers[triggers.length - 1]);
    if (pl) {
      const p = pl.o.pointAt(pl.s, pt());
      hover = { x: p.x, y: p.y, power: engagePower(triggers, t) };
    }
  }
  const pulses: number[] = [];
  const clicks: Array<{ born: number; place: { o: Outline; s: number } }> = [];
  if (s.surges) {
    for (const tr of triggers) {
      const age = t - tr;
      if (age < 0 || age > 2.2) continue;
      const pl = spot(tr);
      if (!pl) continue;
      const p = pl.o.pointAt(pl.s, pt());
      const at = path.locate(p.x, p.y);
      pulses.push(at.s, age, 1, at.loop);
      clicks.push({ born: tr * speed + hash01(salt, 41) * 100, place: pl });
    }
    while (pulses.length > EB_PULSES * 4) pulses.splice(0, 4);
  }
  // arcs: candidates over the last 1.6 time units, accepted oldest first while fewer than 4 are alive
  const arcs: EbArc[] = [];
  if (s.arcs > 0 && speed > 0 && total > 0 && reveal >= 1) {
    const w = 0.05;
    const cands: Array<{ born: number; seed: number; near: { o: Outline; s: number } | null }> = [];
    const k0 = Math.floor((time - 1.6) / w);
    const k1 = Math.floor(time / w);
    const t0 = hash01(salt, 41) * 100;
    for (let k = k0; k <= k1; k++) {
      const born = (k + hash01(k, salt, 1)) * w;
      if (born > time) continue;
      const bt = (born - t0) / speed;
      // the source's two chances per frame: near the pointer (5 x hover power), else anywhere
      const pw = s.hotSpot ? engagePower(triggers, bt) : 0;
      const pNear = Math.min(1, w * s.arcs * 5 * pw);
      const pAny = Math.min(1, w * s.arcs * (0.6 + total / 2400));
      if (pw > 0.001 && hash01(k, salt, 2) < pNear) {
        const last = triggers.filter((x) => x <= bt).pop();
        const near = last !== undefined ? spot(last) : null;
        cands.push({ born, seed: hash01(k, salt, 5), near });
      } else if (hash01(k, salt, 3) < pAny) cands.push({ born, seed: hash01(k, salt, 5), near: null });
    }
    for (const c of clicks) if (c.born <= time) cands.push({ born: c.born, seed: hash01(c.born, salt, 11), near: c.place });
    cands.sort((a, b) => a.born - b.born || a.seed - b.seed);
    const accepted: EbArc[] = [];
    for (const c of cands) {
      if (accepted.filter((a) => a.born + a.life > c.born).length >= EB_ARCS) continue;
      const arc = ebSpawnArc(path.outlines, c.born, rng(c.seed), c.near, hug);
      if (arc) accepted.push(arc);
    }
    for (const a of accepted) if (time >= a.born && time - a.born <= a.life) arcs.push(a);
  }
  return { time, arcs: arcs.slice(-EB_ARCS), hover, pulses };
}

/** The arc's strength now (source: sin(pi x life share) x power). */
export const ebArcStrength = (a: EbArc, time: number, power: number) => Math.sin(Math.PI * clamp((time - a.born) / a.life, 0, 1)) * power;

/** Source colours: the core is the colour lifted 55 % toward white; the glow is its own colour or the same. */
export function ebColors(base: [number, number, number], glow: [number, number, number] | null): { core: [number, number, number]; glow: [number, number, number] } {
  return { core: base.map((c) => c + (1 - c) * 0.55) as [number, number, number], glow: glow ?? base };
}

// ---- Canvas 2D stand-in ------------------------------------------------------------------------------------

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Periodic value noise (-1..1) with `period` cells, smooth. */
export function noiseP(x: number, period: number, seed: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * f * (f * (f * 6 - 15) + 10);
  const p = Math.max(1, Math.round(period));
  const a = hash01(((i % p) + p) % p, seed) * 2 - 1;
  const b = hash01((((i + 1) % p) + p) % p, seed) * 2 - 1;
  return a + (b - a) * u;
}

export interface Eb2dInput {
  ctx: Ctx;
  /** The border's loops at the strands' level (CSS px). */
  outlines: Outline[];
  s: ElectricBorderSettings;
  st: EbState;
  hug: number;
  reveal: number;
  light: boolean;
  core: string;
  glow: string;
}

/** Electric border without WebGL2: strands as jittered strokes along each loop, arcs as bowed jagged lines. */
export function drawElectricBorder2d(o: Eb2dInput): void {
  const { ctx, outlines, s, st, hug, reveal, light } = o;
  if (!outlines.length) return;
  const time = st.time;
  ctx.save();
  ctx.globalCompositeOperation = light ? 'source-over' : 'lighter';
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const squeeze = Math.min(1, 34 / Math.max((s.spread * 22) * 1.6 + s.chaos * 4.5, 1e-3));
  const bendAmp = s.spread * 16 * squeeze * hug;
  const rippleAmp = s.spread * 6 * squeeze * hug;
  const crinkleAmp = s.chaos * 4.5 * squeeze * hug;
  const gain = Math.min(1.2, s.intensity * 1.4) * (1 + s.flicker * 0.5 * noiseP(time * 4.6 + 7, 1e6, 3));
  const strands = clamp(Math.round(s.strands), 1, 6);
  const p = pt();
  for (const loop of outlines) {
    const P = loop.total;
    const cells = [Math.max(1, Math.round(P / 75)), Math.max(2, Math.round(P / 25)), Math.max(3, Math.round(P / 9))];
    const front = reveal * (P * 0.5 + 80);
    const n = Math.max(16, Math.min(700, Math.ceil(P / 2)));
    for (let i = 0; i < strands; i++) {
      const lead = i === 0;
      const range = lead ? 0.7 : 1.35 + i * 0.18;
      const vis = lead ? 1 : 0.3 + 0.45 * (0.5 + 0.5 * noiseP(time * 0.5 + i * 3.7, 1e6, 50 + i));
      ctx.beginPath();
      let pen = false;
      for (let j = 0; j <= n; j++) {
        const d = (j / n) * P;
        if (Math.min(d, P - d) > front) {
          pen = false;
          continue;
        }
        const x = d / P;
        const off =
          (noiseP(x * cells[0] + time * 0.7 + i * 3.1, cells[0], 10 + i) * bendAmp + noiseP(x * cells[1] + time * 1.9 + i * 1.7, cells[1], 20 + i) * rippleAmp) * range * 0.6 +
          noiseP(x * cells[2] + time * 4.6 + i * 0.9, cells[2], 30 + i) * crinkleAmp * 0.6;
        loop.pointAt(d, p);
        const px = p.x + p.nx * off;
        const py = p.y + p.ny * off;
        if (!pen) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
        pen = true;
      }
      ctx.globalAlpha = Math.min(1, 0.2 * s.glow * vis * gain);
      ctx.strokeStyle = o.glow;
      ctx.lineWidth = s.thickness * 5;
      ctx.stroke();
      ctx.globalAlpha = Math.min(1, vis * gain * (lead ? 0.95 : 0.5));
      ctx.strokeStyle = o.core;
      ctx.lineWidth = s.thickness * (lead ? 0.9 : 0.55);
      ctx.stroke();
    }
  }
  for (const a of st.arcs) {
    const k = ebArcStrength(a, time, 1);
    if (k < 0.01) continue;
    const len = Math.hypot(a.bx - a.ax, a.by - a.ay) || 1;
    const nx = -(a.by - a.ay) / len;
    const ny = (a.bx - a.ax) / len;
    ctx.beginPath();
    for (let j = 0; j <= 24; j++) {
      const u = j / 24;
      const off = (a.bow + noiseP(u * 6 + a.seed * 3, 1e6, Math.floor(a.seed * 131)) * (0.6 + s.chaos) * (1.5 + len * 0.05) * Math.max(0.3, hug)) * Math.sin(Math.PI * u);
      const x = a.ax + (a.bx - a.ax) * u + nx * off;
      const y = a.ay + (a.by - a.ay) * u + ny * off;
      if (j === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.globalAlpha = 0.25 * s.glow * k;
    ctx.strokeStyle = o.glow;
    ctx.lineWidth = s.thickness * 5;
    ctx.stroke();
    ctx.globalAlpha = k;
    ctx.strokeStyle = o.core;
    ctx.lineWidth = s.thickness * 0.9;
    ctx.stroke();
  }
  ctx.restore();
}
