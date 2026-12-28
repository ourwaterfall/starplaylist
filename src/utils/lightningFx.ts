/**
 * "Lightning" for ourplaylist v2 (2026-12-27): a port of the React Bits Lightning component
 * (src/vendor/reactbits-pasted/Lightning.jsx) striking out from the outline of each picked element.
 *
 * The source draws bolts in a fragment shader: each bolt is the line x + warp(p) = 0, its warp a
 * domain-warped fbm of periodic gradient noise (`gnoise`, PERIOD 8, WARP 2.1) drifting with `uPhase`
 * (speed / 10 a second, wrapping every 10 / speed s), with up to six branches hanging off it (hashed
 * start / span / side / slope, blinking in and out), a flicker made of a steady shimmer and three
 * hashed bursts per period, and a glow of width / (d + ...) falloff. Clicks fire "strikes": a pinned
 * bolt whose leader races down to the click point in LEADER s and then flashes (LIFE 1.3 s).
 *
 * Here every bolt is pinned to a point of the element's outline (the source's pinned strike maths)
 * and runs outwards (along the outline's normal, or up) for `reach` x the element's size. The same
 * noise gives each bolt's centre line and branches, walked in small steps and stroked with Canvas 2D
 * (halo, glow and core), so the preview, the export and devices without WebGL draw the same bolts.
 * Everything is a function of the song time. Clicks / the pointer become triggers that only run with
 * "Speed-ups & bursts" on (off by default): a strike races in on each trigger and heats the bolts.
 */
import { hash01, type LightningSettings } from './op2EdgeFx';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export const LT_LEADER = 0.11;
export const LT_LIFE = 1.3;
export const LT_PERIOD = 8;
const WARP = 2.1;
const TAU = Math.PI * 2;

const fract = (x: number) => x - Math.floor(x);
const mod = (a: number, n: number) => a - n * Math.floor(a / n);

/** Source hash22 (-1..1). */
function hash22(x: number, y: number, out: [number, number]): void {
  let p0 = fract(x * 0.1031);
  let p1 = fract(y * 0.103);
  let p2 = fract(x * 0.0973);
  const d = p0 * (p1 + 33.33) + p1 * (p2 + 33.33) + p2 * (p0 + 33.33);
  p0 += d;
  p1 += d;
  p2 += d;
  out[0] = fract((p0 + p1) * p2) * 2 - 1;
  out[1] = fract((p0 + p2) * p1) * 2 - 1;
}

/** Source hash11. */
export function hash11(p: number): number {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}

const h0: [number, number] = [0, 0];
const h1: [number, number] = [0, 0];
const h2: [number, number] = [0, 0];
const h3: [number, number] = [0, 0];

/** Source gnoise(p, period). */
export function gnoise(x: number, y: number, period: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  hash22(mod(ix, period), mod(iy, period), h0);
  hash22(mod(ix + 1, period), mod(iy, period), h1);
  hash22(mod(ix, period), mod(iy + 1, period), h2);
  hash22(mod(ix + 1, period), mod(iy + 1, period), h3);
  const a = h0[0] * fx + h0[1] * fy;
  const b = h1[0] * (fx - 1) + h1[1] * fy;
  const c = h2[0] * fx + h2[1] * (fy - 1);
  const d = h3[0] * (fx - 1) + h3[1] * (fy - 1);
  const ab = a + (b - a) * ux;
  const cd = c + (d - c) * ux;
  return ab + (cd - ab) * uy;
}

/** Source fbm(p, octaves). */
export function fbm(x: number, y: number, octaves: number): number {
  let value = 0;
  let amplitude = 0.5;
  let period = LT_PERIOD;
  for (let i = 0; i < octaves; i++) {
    value += amplitude * gnoise(x, y, period);
    x = x * 2 + 17;
    y = y * 2 + 31;
    period *= 2;
    amplitude *= 0.5;
  }
  return value;
}

/** Source warpField(q, base, reach, octaves): the fine octaves fade out away from the bolt. */
export function warpField(x: number, y: number, base: number, reach: number, octaves: number): number {
  let value = 0;
  let amplitude = 0.5;
  let period = LT_PERIOD;
  for (let i = 0; i < octaves; i++) {
    let weight = 1;
    if (i >= 3) {
      const estimate = Math.abs(base + value * WARP);
      const e0 = reach * 0.6;
      const t = Math.min(1, Math.max(0, (estimate - e0) / (reach - e0)));
      weight = 1 - t * t * (3 - 2 * t);
      if (weight <= 0) break;
      reach *= 0.62;
    }
    value += amplitude * gnoise(x, y, period) * weight;
    x = x * 2 + 17;
    y = y * 2 + 31;
    period *= 2;
    amplitude *= 0.5;
  }
  return value * WARP;
}

/** Source flicker(seed) at phase (steady shimmer + three hashed bursts per period), mixed by `amount`. */
export function lightningFlicker(phase: number, seed: number, amount: number): number {
  const steady = 0.82 + 0.18 * Math.sin(TAU * (phase * 13 + seed)) * Math.sin(TAU * (phase * 7 + seed * 1.7));
  let burst = 0;
  for (let j = 0; j < 3; j++) {
    const at = hash11(seed * 17 + j * 5.3);
    const since = fract(phase - at) * 10;
    burst += Math.exp(-since * 7) * (0.75 + 0.45 * Math.sin(since * 70));
  }
  return 1 + (steady + burst * 0.9 - 1) * amount;
}

const smootherstep = (t: number) => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * x * (x * (x * 6 - 15) + 10);
};

/** A strike's envelope at `age` s (source draw(): leader, return stroke, restrikes, fade) and its flash. */
export function strikeEnvelope(age: number): { env: number; progress: number; flash: number; landed: boolean } {
  if (age < 0 || age > LT_LIFE) return { env: 0, progress: 0, flash: 0, landed: false };
  const progress = Math.min(1, age / LT_LEADER);
  const since = age - LT_LEADER;
  let env = 0.45 + 0.35 * progress;
  let flash = 0;
  if (since >= 0) {
    env = 1.8 * Math.exp(-since * 5.5) * (0.85 + 0.2 * Math.sin(since * 70));
    if (since > 0.17) env += Math.exp(-(since - 0.17) * 9);
    if (since > 0.33) env += 0.7 * Math.exp(-(since - 0.33) * 10);
    flash += 0.5 * Math.exp(-since * 9);
    if (since > 0.17) flash += 0.25 * Math.exp(-(since - 0.17) * 12);
  }
  env *= 1 - smootherstep((age - (LT_LIFE - 0.4)) / 0.4);
  return { env, progress, flash, landed: since >= 0 };
}

/** Source phase at song time t (speed / 10 a second, from 0.21; paused holds it). */
export const lightningPhase = (s: Pick<LightningSettings, 'speed' | 'paused'>, t: number) => fract(0.21 + (s.paused ? 0 : (t * Math.max(0, s.speed)) / 10));

/** One bolt to draw, in CSS px: its root on the outline, its direction (unit), length and kind. */
export interface LtBolt {
  x: number;
  y: number;
  dx: number;
  dy: number;
  /** CSS px per source uv unit (the bolt runs 0 .. 2 units). */
  unit: number;
  /** CSS px per uv unit for the glow / core widths (the source's are sized for a screen-tall bolt). */
  glowUnit: number;
  seed: number;
  /** Steady bolt (blinking branches) or a strike (pinned leader, from `front` up). */
  strike: boolean;
  strength: number;
  /** Strikes: the leader's front (uv units from the root; 0 = landed). */
  front: number;
  /** Strikes: where its branches may start (uv units). */
  rangeTop: number;
  heat: number;
}

const rgba = (c: [number, number, number], a: number) => `rgba(${Math.round(c[0] * 255)}, ${Math.round(c[1] * 255)}, ${Math.round(c[2] * 255)}, ${Math.max(0, Math.min(1, a)).toFixed(3)})`;

/**
 * Draws one bolt (the source's bolt(): pinned centre line + branches), walked in steps of `step` CSS
 * px. `phase` is the source uPhase; colours as in the source (light mode = ink + white core).
 */
export function drawBolt(ctx: Ctx, b: LtBolt, s: LightningSettings, phase: number, color: [number, number, number], ink: boolean, step: number, octaves: number): void {
  const L = 2; // uv units of length
  const drift = LT_PERIOD * phase;
  const ox = b.seed * 0.731;
  const oy = b.seed * 1.377;
  const size = Math.max(0.05, s.size);
  // pinned: the warp at the root is subtracted, so the bolt starts exactly on the outline
  const pin = fbm(drift + ox, drift + oy, octaves) * WARP;
  const reach = 1.3 * Math.max(1, s.glow);
  const n = Math.max(16, Math.ceil((L * b.unit) / Math.max(0.75, step)));
  const pts: number[] = [];
  const centre = (y: number) => {
    const qx = 0 * size + drift + ox;
    const qy = y * size + drift + oy;
    return -(warpField(qx, qy, -pin, reach, octaves) - pin);
  };
  // the centre line (x(y) in uv units, y from the root outwards)
  const fromY = b.strike ? Math.max(0, b.front) : 0;
  for (let i = 0; i <= n; i++) {
    const y = fromY + ((L - fromY) * i) / n;
    pts.push(centre(y), y);
  }
  const px = (x: number, y: number) => b.x + (-b.dy * x + b.dx * y) * b.unit;
  const py = (x: number, y: number) => b.y + (b.dx * x + b.dy * y) * b.unit;
  const gWidth = 0.07 * s.glow * b.glowUnit * 0.6 * (1 + b.heat * 0.6);
  const gCore = Math.max(0.6, 0.0032 * Math.max(0, s.thickness) * b.glowUnit * 4);
  const k = Math.max(0, s.intensity) * Math.max(0, s.opacity) * b.strength;
  if (k <= 0.002) return;
  const strokeLine = (list: number[], taper: (u: number) => number, widthMul: number, gainMul: number) => {
    const m = list.length / 2;
    if (m < 2) return;
    const run = 3;
    for (let i = 0; i < m - 1; i += run) {
      const j = Math.min(m - 1, i + run);
      const u = (i + j) / 2 / (m - 1);
      const tp = taper(u) * gainMul;
      if (tp <= 0.004) continue;
      ctx.beginPath();
      ctx.moveTo(px(list[i * 2], list[i * 2 + 1]), py(list[i * 2], list[i * 2 + 1]));
      for (let q = i + 1; q <= j; q++) ctx.lineTo(px(list[q * 2], list[q * 2 + 1]), py(list[q * 2], list[q * 2 + 1]));
      if (ink) {
        ctx.strokeStyle = rgba([color[0] * 0.82, color[1] * 0.82, color[2] * 0.82], 0.16 * k * tp);
        ctx.lineWidth = gWidth * 2.5 * widthMul;
        ctx.stroke();
        ctx.strokeStyle = rgba([color[0] * 0.82, color[1] * 0.82, color[2] * 0.82], Math.min(1, 0.9 * k * tp));
        ctx.lineWidth = Math.max(0.5, gCore * 1.6 * widthMul);
        ctx.stroke();
      } else {
        ctx.strokeStyle = rgba(color, 0.1 * k * tp);
        ctx.lineWidth = gWidth * 7 * widthMul;
        ctx.stroke();
        ctx.strokeStyle = rgba(color, 0.3 * k * tp);
        ctx.lineWidth = gWidth * 2.2 * widthMul;
        ctx.stroke();
        ctx.strokeStyle = rgba(color, Math.min(1, 0.85 * k * tp));
        ctx.lineWidth = Math.max(0.8, gCore * 3 * widthMul);
        ctx.stroke();
        ctx.strokeStyle = `rgba(255, 255, 255, ${Math.min(1, 0.9 * k * tp).toFixed(3)})`;
        ctx.lineWidth = Math.max(0.35, gCore * widthMul);
        ctx.stroke();
      }
    }
  };
  // the main bolt fades out towards its far end (the source's runs to the edge of the screen)
  strokeLine(pts, (u) => 1 - smootherstep((u - 0.55) / 0.45), 1, 1);

  // branches (source: up to branches x 6 (+ heat x 2), hashed start / span / side / slope, jagged, tapering)
  const branches = Math.max(0, s.branches) * 6;
  for (let kk = 0; kk < 6; kk++) {
    const order = kk + 0.5;
    if (order > branches + b.heat * 2) break;
    const h = b.seed * 31 + kk * 13.7;
    const r0 = b.strike ? 0.12 : 0.2;
    const r1 = b.strike ? b.rangeTop : 1.7;
    const start = r0 + (r1 - r0) * hash11(h);
    let span = 0.22 + (0.7 - 0.22) * hash11(h + 3);
    span = Math.min(span, Math.max(start - 0.04, 0.06));
    const side = hash11(h + 1) > 0.5 ? 1 : -1;
    const slope = 0.35 + (1.15 - 0.35) * hash11(h + 2);
    let gain = 1;
    if (!b.strike) {
      const win = fract(phase * 3 + hash11(h + 4));
      const shownB = Math.min(1, Math.max(0, win / 0.03)) * (1 - Math.min(1, Math.max(0, (win - 0.3) / 0.12)));
      gain *= Math.max(shownB, b.heat * 0.8);
      if (gain <= 0.001) continue;
      gain *= lightningFlicker(phase, b.seed + order, s.flicker);
    }
    if (start < fromY) continue;
    const bp: number[] = [];
    const m = Math.max(6, Math.ceil((span * b.unit) / Math.max(0.75, step)));
    for (let i = 0; i <= m; i++) {
      const along = i / m;
      const y = start - along * span;
      const x0 = centre(y);
      const jx = (0 * size + drift + ox) * 3 + order * 11;
      const jy = (y * size + drift + oy) * 3 + order * 5;
      const jag = (gnoise(jx, jy, LT_PERIOD * 3) * 0.12 + gnoise(jx * 3 + 5, jy * 3 + 9, LT_PERIOD * 9) * 0.035) * along;
      bp.push(x0 + side * slope * (start - y) + jag, y);
    }
    strokeLine(bp, (u) => Math.pow(1 - u, 1.6) * Math.min(1, u / 0.2 + 0.15), 0.55, gain);
  }
}
