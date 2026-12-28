/**
 * "Lightning" for ourplaylist v2 (2026-12-27): the frame-by-frame logic of the React Lightning
 * component, made a pure function of the song time (preview == export):
 *  - the phase is `0.21 + t x speed / 10` (wrapping at 1), the source's own clock (paused holds it);
 *  - the source's click strike becomes an optional strike on each trigger (new line / every word /
 *    timer): a bolt comes down onto a point of the outline along its normal, with the source's
 *    leader (0.11 s), return strokes and flash, over its 1.3 s life; off by default;
 *  - the source's pointer heat becomes an optional hot spot on the outline (heat, wider glow, extra
 *    branches); off by default;
 *  - `intro`: the bolts sweep in round each loop when an element appears (0.42 s).
 * The GPU side is boltGl.ts (the source shader); `drawLightning2d` is the Canvas 2D stand-in.
 */
import type { Outline } from './edgeShape';
import { arcAt, type ArcMap } from './edgeArcMap';
import { LT_STRIKES } from './boltGl';
import { engagePower, noiseP } from './electricBorderFx';
import { hash01 } from './op2EdgeFx';
import type { LightningSettings } from './op2BoltFx';

export const LT_LEADER = 0.11;
export const LT_LIFE = 1.3;
const TAU = Math.PI * 2;

const smootherstep = (t: number) => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * x * (x * (x * 6 - 15) + 10);
};

/** The source's phase at song time t. */
export const lightningPhase = (s: Pick<LightningSettings, 'speed' | 'paused'>, t: number) => (s.paused ? 0.21 : (((0.21 + (t * Math.max(0, s.speed)) / 10) % 1) + 1) % 1);

/** The source's strike envelope at `age` s: the leader's front (share of the reach left), brightness, flash, and whether the return stroke has hit. */
export function strikeEnvelope(age: number): { front: number; env: number; flash: number; hit: boolean } | null {
  if (age < 0 || age > LT_LIFE) return null;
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
  return { front: 1 - progress ** 1.6, env, flash, hit: since >= 0 };
}

/** The source's per-bolt flicker at a phase. */
export function lightningFlicker(phase: number, seed: number, amount: number): number {
  const fract = (x: number) => x - Math.floor(x);
  const h11 = (p: number) => {
    p = fract(p * 0.1031);
    p *= p + 33.33;
    p *= p + p;
    return fract(p);
  };
  const steady = 0.82 + 0.18 * Math.sin(TAU * (phase * 13 + seed)) * Math.sin(TAU * (phase * 7 + seed * 1.7));
  let burst = 0;
  for (let j = 0; j < 3; j++) {
    const at = h11(seed * 17 + j * 5.3);
    const since = fract(phase - at) * 10;
    burst += Math.exp(-since * 7) * (0.75 + 0.45 * Math.sin(since * 70));
  }
  return 1 + (steady + burst * 0.9 - 1) * amount;
}

const pt = () => ({ x: 0, y: 0, nx: 0, ny: -1 });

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

export interface LtStrike {
  x: number;
  y: number;
  nx: number;
  ny: number;
  front: number;
  env: number;
  seed: number;
  reach: number;
  hit: boolean;
}

export interface LtState {
  phase: number;
  /** Hot spot: share of the way round its loop, presence, strength, and the loop's index (-1 = none). */
  pointer: [number, number, number, number];
  pointerLoop: number;
  strikes: LtStrike[];
  flash: number;
}

/**
 * Everything the shader needs that changes over time, for one piece. `outlines` are its loops at the
 * bolts' level (CSS px), `map` / (k, ox, oy) its arc-length map (field px -> CSS px).
 */
export function lightningState(s: LightningSettings, outlines: Outline[], map: ArcMap | null, k: number, ox: number, oy: number, t: number, triggers: readonly number[], salt: number): LtState {
  const phase = lightningPhase(s, t);
  let pointer: [number, number, number, number] = [0, 0, 0, Math.max(0, s.hotStrength)];
  let pointerLoop = -1;
  if (s.hotSpot && triggers.length && map) {
    const pl = placeOn(outlines, hash01(triggers[triggers.length - 1], salt, 7));
    if (pl) {
      const p = pl.o.pointAt(pl.s, pt());
      const a = arcAt(map, (p.x - ox) / k, (p.y - oy) / k);
      pointer = [a.P > 0 ? a.s / a.P : 0, 0, engagePower(triggers, t), Math.max(0, s.hotStrength)];
      pointerLoop = a.loop;
    }
  }
  const strikes: LtStrike[] = [];
  let flash = 0;
  if (s.strikes) {
    for (const tr of triggers) {
      const e = strikeEnvelope(t - tr);
      if (!e) continue;
      const pl = placeOn(outlines, hash01(tr, salt, 13));
      if (!pl) continue;
      const p = pl.o.pointAt(pl.s, pt());
      // the source's reach: from the click to just past the top of the canvas; here 1.2 units out (+0.2)
      const reach = 1.4;
      strikes.push({ x: p.x, y: p.y, nx: p.nx, ny: p.ny, front: reach * e.front, env: e.env, seed: hash01(tr, salt, 17) * 100, reach, hit: e.hit });
      flash += e.flash;
    }
    while (strikes.length > LT_STRIKES) strikes.shift();
  }
  return { phase, pointer, pointerLoop, strikes, flash: Math.min(1, flash) };
}

// ---- Canvas 2D stand-in ----------------------------------------------------------------------------------------

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export interface Lt2dInput {
  ctx: Ctx;
  /** The piece's loops at the bolts' level (CSS px). */
  outlines: Outline[];
  s: LightningSettings;
  st: LtState;
  /** CSS px per source unit, Distance hug. */
  unit: number;
  hug: number;
  intro: number;
  light: boolean;
  color: string;
  salt: number;
}

/** Lightning without WebGL2: a jagged bolt along each loop (big swings x hug + fine jag), outward branches that blink, the strikes. */
export function drawLightning2d(o: Lt2dInput): void {
  const { ctx, outlines, s, st, unit, hug, light } = o;
  if (!outlines.length || s.opacity <= 0) return;
  ctx.save();
  ctx.globalCompositeOperation = light ? 'source-over' : 'lighter';
  ctx.lineJoin = 'miter';
  ctx.lineCap = 'round';
  const phase = st.phase;
  const drift = phase * 8;
  const p = pt();
  const glowW = Math.max(2, 0.07 * s.glow * Math.min(320, Math.max(90, unit * 6)) * 0.6);
  const core = Math.max(0.6, s.thickness);
  const stroke = (alpha: number, width: number, color: string) => {
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha * s.opacity));
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  };
  const bolts = Math.max(1, Math.min(4, Math.round(s.bolts)));
  outlines.forEach((loop, li) => {
    const P = loop.total;
    const cells = Math.max(1, Math.round((P / unit) * s.size));
    const n = Math.max(24, Math.min(800, Math.ceil(P / 1.5)));
    for (let b = 0; b < bolts; b++) {
      const seed = b * 7.13 + 0.37;
      const strength = lightningFlicker(phase, seed, s.flicker) * (1 + st.flash);
      const lane = (s.xOffset + (b - 0.5 * (bolts - 1)) * s.spread * 0.15) * unit;
      ctx.beginPath();
      for (let j = 0; j <= n; j++) {
        const d = (j / n) * P;
        const u = d / P;
        if (o.intro < 1 && 1 - 2 * u < 1.1 - 2.4 * o.intro) break;
        const x = u * cells;
        const big = (noiseP(x + drift, cells, 70 + b) * 0.5 + noiseP(x * 2 + drift * 2, cells * 2, 80 + b) * 0.25 + noiseP(x * 4, cells * 4, 90 + b) * 0.125) * 2.1 * hug;
        const fine = (noiseP(x * 8 + drift * 3, cells * 8, 100 + b) * 0.0625 + noiseP(x * 16, cells * 16, 110 + b) * 0.03) * 2.1;
        const off = lane + (big + fine) * unit;
        loop.pointAt(d, p);
        if (j === 0) ctx.moveTo(p.x + p.nx * off, p.y + p.ny * off);
        else ctx.lineTo(p.x + p.nx * off, p.y + p.ny * off);
      }
      stroke(0.18 * s.intensity * strength, glowW, o.color);
      stroke(0.45 * s.intensity * strength, Math.max(1, glowW * 0.3), o.color);
      stroke(Math.min(1, strength), core, light ? o.color : '#ffffff');
      // branches: outward, blinking (source window), at hashed places
      const count = Math.floor(s.branches * 6 + 0.5);
      for (let kk = 0; kk < count; kk++) {
        const h = (seed * 31 + kk * 13.7 + li * 3.1) * 1000;
        const window = (((phase * 3 + hash01(h, 4)) % 1) + 1) % 1;
        const shown = window < 0.03 ? window / 0.03 : window < 0.3 ? 1 : window < 0.42 ? 1 - (window - 0.3) / 0.12 : 0;
        if (shown <= 0.01) continue;
        const start = hash01(h, 0) * P;
        const span = (0.22 + hash01(h, 3) * 0.48) * unit;
        const slope = 0.35 + hash01(h, 2) * 0.8;
        ctx.beginPath();
        for (let j = 0; j <= 10; j++) {
          const a = j / 10;
          loop.pointAt(start - a * span, p);
          const out = slope * a * span + noiseP(a * 5 + h, 1e6, 7) * 0.12 * unit * a;
          if (j === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x + p.nx * out, p.y + p.ny * out);
        }
        stroke(0.35 * shown * s.intensity, Math.max(1, glowW * 0.25), o.color);
        stroke(0.8 * shown, core * 0.6, light ? o.color : '#ffffff');
      }
    }
  });
  for (const k of st.strikes) {
    const len = (k.reach - k.front) * unit;
    if (len <= 0) continue;
    const tx = -k.ny;
    const ty = k.nx;
    ctx.beginPath();
    for (let j = 0; j <= 18; j++) {
      const a = j / 18;
      const out = k.front * unit + len * (1 - a);
      const jag = (noiseP(a * 6 + k.seed, 1e6, 5) * 0.25 + noiseP(a * 18 + k.seed, 1e6, 6) * 0.08) * unit * Math.min(1, a * 4);
      const x = k.x + k.nx * out + tx * jag;
      const y = k.y + k.ny * out + ty * jag;
      if (j === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    stroke(0.25 * Math.min(1, k.env), glowW, o.color);
    stroke(Math.min(1, k.env), core, light ? o.color : '#ffffff');
  }
  ctx.restore();
}
