/**
 * "Electric border" for ourplaylist v2 (2026-12-27): a port of the React Bits ElectricBorder component
 * (src/vendor/reactbits-pasted/ElectricBorder.jsx) onto the outline of each picked element.
 *
 * The source shades a rounded box in (arc length s, signed distance d) coordinates: every strand is a
 * curve d = offset(s, t) built from periodic gradient noise (`ring`, its `uCells` / `uSoft` periods
 * taken from the perimeter), drawn with a core + halo glow, plus a bloom along the border, arcs that
 * jump along it, surges racing round it from a click (SURGE_SPEED px / s) and a heated hot spot under
 * the pointer. Here the same curves are walked along each traced outline (edgeShape.ts: arc length +
 * outward normal) and stroked with Canvas 2D, so the strands follow the letters / symbol exactly and
 * the preview, the export and devices without WebGL draw the same thing. The noise, amplitudes, cell
 * counts, glow weights, arc spawning and surge maths are the source's; time is the song time.
 *
 * The pointer and the click become triggers (new line / word step / timer) and only run with the
 * effect's "Speed-ups & bursts" switched on (off by default): no surges, hot spots or arc bursts then.
 */
import type { Outline } from './edgeShape';
import { hash01, rng, type ElectricBorderSettings } from './op2EdgeFx';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export const EB_ARCS = 4;
export const EB_PULSES = 3;
/** Source SURGE_SPEED: a surge races round the border at 560 px / s (only with Speed-ups & bursts). */
export const EB_SURGE_SPEED = 560;

// ---- the source's noise (scramble / slant / ring / wobble), in 32-bit integer maths ------------------

function scramble(x: number): number {
  x >>>= 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d) >>> 0;
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b) >>> 0;
  x ^= x >>> 16;
  return x >>> 0;
}

function slant(x: number, y: number, seed: number, out: [number, number]): void {
  const h = scramble((Math.imul(x >>> 0, 0x8da6b343) + Math.imul(y >>> 0, 0xd8163841) + Math.imul(seed >>> 0, 0xcb1ab31f)) >>> 0);
  out[0] = (h & 255) / 127.5 - 1;
  out[1] = ((h >>> 8) & 255) / 127.5 - 1;
}

const ga: [number, number] = [0, 0];
const gb: [number, number] = [0, 0];
const gc: [number, number] = [0, 0];
const gd: [number, number] = [0, 0];
const mod = (a: number, n: number) => a - n * Math.floor(a / n);

/** Source `ring(p, period, seed)`: periodic-in-x gradient noise and its x derivative. */
export function ring(px: number, py: number, period: number, seed: number): [number, number] {
  const ix = Math.floor(px);
  const iy = Math.floor(py);
  const fx = px - ix;
  const fy = py - iy;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const du = 30 * fx * fx * (fx * (fx - 2) + 1);
  const x0 = Math.floor(mod(ix, period));
  const x1 = Math.floor(mod(ix + 1, period));
  const y0 = (iy + 65536) >>> 0;
  slant(x0, y0, seed, ga);
  slant(x1, y0, seed, gb);
  slant(x0, y0 + 1, seed, gc);
  slant(x1, y0 + 1, seed, gd);
  const va = ga[0] * fx + ga[1] * fy;
  const vb = gb[0] * (fx - 1) + gb[1] * fy;
  const vc = gc[0] * fx + gc[1] * (fy - 1);
  const vd = gd[0] * (fx - 1) + gd[1] * (fy - 1);
  const k = va - vb - vc + vd;
  const value = va + ux * (vb - va) + uy * (vc - va) + ux * uy * k;
  const gx = ga[0] + ux * (gb[0] - ga[0]) + uy * (gc[0] - ga[0]) + ux * uy * (ga[0] - gb[0] - gc[0] + gd[0]);
  return [value, gx + du * (vb - va + uy * k)];
}

export const wobble = (x: number, seed: number) => ring(x, 0.5, 1048576, seed)[0];

const smoothstep = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

// ---- time state (pure functions of the song time) ----------------------------------------------------

/** A spark (source spawnArc) along one outline: arc-length span, bow, seed, birth and life in shader time. */
export interface EbArc {
  from: number;
  to: number;
  bow: number;
  seed: number;
  born: number;
  life: number;
}

export interface EbState {
  /** Shader time (source `time`: speed x seconds). */
  time: number;
  /** Hot spot: arc position (px), power 0..1. */
  hover: { at: number; power: number };
  /** Surges: arc position (px) and age (s). */
  pulses: Array<{ at: number; age: number }>;
  arcs: EbArc[];
}

/** Source hover power (rises 0.3 s while engaged, falls 0.55 s), engaged 0.4 s from each trigger. */
export function ebHoverPower(triggers: readonly number[], t: number): number {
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
    step(Math.min(t, tr + 0.4, i + 1 < triggers.length ? Math.max(tr, triggers[i + 1]) : Infinity), 1);
  }
  step(t, 0);
  return v;
}

/**
 * The state of one outline at song time t: the source's per-frame spark spawning (a chance of
 * dt x speed x arcs x (0.6 + perimeter / 2400) a frame, near the pointer 5 x its power) on fixed time
 * slots with hashed randomness, at most 4 alive; and, with Speed-ups & bursts on, the hot spot and the
 * surges of the recent triggers (each also spawns a spark there, as the source's click does).
 */
export function ebState(s: ElectricBorderSettings, perimeter: number, t: number, triggers: readonly number[], salt: number, fit = 1): EbState {
  const speed = Math.max(0, s.speed);
  const time = t * speed;
  const bursts = s.bursts;
  const spotAt = (tr: number) => hash01(tr, salt, 7) * perimeter;
  const last = triggers.length ? triggers[triggers.length - 1] : -Infinity;
  const hover = bursts && triggers.length ? { at: spotAt(last), power: ebHoverPower(triggers, t) } : { at: 0, power: 0 };
  const pulses: EbState['pulses'] = [];
  if (bursts) for (const tr of triggers) if (t - tr >= 0 && t - tr < 2.2) pulses.push({ at: spotAt(tr), age: t - tr });
  if (pulses.length > EB_PULSES) pulses.splice(0, pulses.length - EB_PULSES);
  const arcs: EbArc[] = [];
  if (s.arcs > 0 && speed > 0) {
    const w = 0.05;
    const cands: Array<{ born: number; seed: number; near: number | null }> = [];
    const k0 = Math.floor((time - 1) / w);
    const k1 = Math.floor(time / w);
    for (let k = k0; k <= k1; k++) {
      const born = (k + hash01(k, salt, 1)) * w;
      if (born > time || born < 0) continue;
      const chance = w * s.arcs;
      const bt = born / speed;
      const pw = bursts ? ebHoverPower(triggers, bt) : 0;
      if (hash01(k, salt, 2) < chance * 5 * pw) {
        const tr = triggers.filter((x) => x <= bt).pop();
        cands.push({ born, seed: hash01(k, salt, 5), near: tr !== undefined ? spotAt(tr) : null });
      } else if (hash01(k, salt, 3) < chance * (0.6 + perimeter / 2400)) cands.push({ born, seed: hash01(k, salt, 5), near: null });
    }
    if (bursts) for (const p of pulses) cands.push({ born: (t - p.age) * speed, seed: hash01(t - p.age, salt, 11), near: p.at });
    cands.sort((a, b) => a.born - b.born || a.seed - b.seed);
    const alive: EbArc[] = [];
    for (const c of cands) {
      if (alive.filter((a) => a.born + a.life > c.born).length >= EB_ARCS) continue;
      const r = rng(c.seed);
      // source spawnArc: a span of 60 - 150 px (at most 30 % of the border) round a start point, bowed outwards
      const span = Math.min(perimeter * 0.3, (60 + r() * 90) * fit);
      const start = c.near ?? r() * perimeter;
      const from = start - span * (0.2 + r() * 0.6);
      const bow = Math.min(34, span * (0.14 + r() * 0.16) * 0.85 + 5) * fit;
      alive.push({ from, to: from + span, bow, seed: 1 + r() * 60, born: c.born, life: 0.35 + r() * 0.45 });
    }
    for (const a of alive) if (time >= a.born && time - a.born <= a.life) arcs.push(a);
  }
  return { time, hover, pulses, arcs: arcs.slice(-EB_ARCS) };
}

// ---- drawing ---------------------------------------------------------------------------------------

export interface EbDraw {
  ctx: Ctx;
  outline: Outline;
  s: ElectricBorderSettings;
  st: EbState;
  /** Core / glow colours (CSS colour strings) and whether it paints dark ink (the source's light theme). */
  core: [number, number, number];
  glowColor: [number, number, number];
  ink: boolean;
  /** Size factor (small elements get smaller wander, as the source's px sizes are for a card). */
  fit: number;
  /** Intro reveal 0..1 (source uReveal) and the element's presence. */
  reveal: number;
  /** Sample spacing along the outline (CSS px): the preview quality. */
  step: number;
  /** Source cursorRadius in CSS px. */
  hoverRadius: number;
}

const rgba = (c: [number, number, number], a: number) => `rgba(${Math.round(c[0] * 255)}, ${Math.round(c[1] * 255)}, ${Math.round(c[2] * 255)}, ${Math.max(0, Math.min(1, a)).toFixed(3)})`;

/** Heat along the border at arc position `at` (source: hover heat, surges, intro flare). */
function heatAt(d: EbDraw, at: number, x: number, y: number, hx: number, hy: number, front: number, along: number): number {
  const P = d.outline.total;
  let heat = 0;
  if (d.st.hover.power > 0) {
    const dx = x - hx;
    const dy = y - hy;
    heat = d.st.hover.power * Math.exp(-(dx * dx + dy * dy) / (d.hoverRadius * d.hoverRadius));
  }
  let surge = 0;
  for (const p of d.st.pulses) {
    let gap = Math.abs(at - p.at);
    gap = Math.min(gap % P, P - (gap % P));
    const wave = (gap - p.age * EB_SURGE_SPEED) / 46;
    surge += Math.exp(-wave * wave) * Math.exp(-p.age * 1.2);
  }
  const flare = d.reveal < 1 ? Math.exp(-(((along - front + 30) / 26) ** 2)) : 0;
  return Math.min(heat * 0.7 + surge * 0.8 + flare * 0.6, 1.2);
}

/** Draws the Electric border on one outline (CSS px units in the context). */
export function drawElectricBorder(d: EbDraw): void {
  const { ctx, outline, s, st, fit } = d;
  const P = outline.total;
  if (!(P > 4)) return;
  const t = st.time;
  const n = Math.max(12, Math.ceil(P / Math.max(0.6, d.step)));
  const ds = P / n;
  // the source's cell counts along the perimeter
  const cells = [Math.max(1, Math.round(P / 75)), Math.max(2, Math.round(P / 25)), Math.max(3, Math.round(P / 9)), Math.max(4, Math.round(P / 4))];
  const soft = [Math.max(1, Math.round(P / 150)), Math.max(1, Math.round(P / 50))];
  const front = d.reveal * (P * 0.5 + 80);
  const hp = outline.pointAt(st.hover.at, { x: 0, y: 0, nx: 0, ny: 0 });
  const point = { x: 0, y: 0, nx: 0, ny: -1 };
  const xs = new Float32Array(n + 1);
  const ys = new Float32Array(n + 1);
  const nxs = new Float32Array(n + 1);
  const nys = new Float32Array(n + 1);
  const shown = new Float32Array(n + 1);
  const heat = new Float32Array(n + 1);
  for (let i = 0; i <= n; i++) {
    const at = i * ds;
    outline.pointAt(at, point);
    xs[i] = point.x;
    ys[i] = point.y;
    nxs[i] = point.nx;
    nys[i] = point.ny;
    const along = Math.min(at, P - at);
    shown[i] = smoothstep(front, front - 70, along);
    heat[i] = heatAt(d, at, point.x, point.y, hp.x, hp.y, front, along);
  }
  const breath = 1 + s.flicker * 0.5 * wobble(t * 4.6 + 7, 3);
  const gain = Math.max(0, s.intensity) * breath * 1.4;
  const glow = Math.max(0, s.glow);
  const thickness = Math.max(0.25, s.thickness) * Math.max(0.5, fit);
  ctx.save();
  ctx.globalCompositeOperation = d.ink ? 'source-over' : 'lighter';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // the bloom along the border (source: exp(-edge / 3) x 0.1 + exp(-edge / 16) x 0.05, x glow), in a few weight buckets
  if (glow > 0) {
    const chunk = 12;
    const KB = 5;
    const buckets: Array<Array<[number, number]>> = Array.from({ length: KB }, () => []);
    const kmax = gain * glow * 1.6 * (d.ink ? 0.35 : 1);
    for (let i = 0; i < n; i += chunk) {
      const j = Math.min(n, i + chunk);
      let sh = 0;
      let he = 0;
      for (let q = i; q <= j; q++) {
        sh += shown[q];
        he += heat[q];
      }
      sh /= j - i + 1;
      he /= j - i + 1;
      if (sh <= 0.01) continue;
      const k = sh * gain * glow * (1 + he * 0.6) * (d.ink ? 0.35 : 1);
      buckets[Math.min(KB - 1, Math.floor((k / Math.max(1e-6, kmax)) * KB))].push([i, j]);
    }
    buckets.forEach((list, b) => {
      if (!list.length) return;
      const k = ((b + 0.5) / KB) * kmax;
      ctx.beginPath();
      for (const [i, j] of list) {
        ctx.moveTo(xs[i], ys[i]);
        for (let q = i + 1; q <= j; q++) ctx.lineTo(xs[q], ys[q]);
      }
      ctx.strokeStyle = rgba(d.glowColor, 0.05 * k);
      ctx.lineWidth = 32 * Math.max(0.4, fit);
      ctx.stroke();
      ctx.strokeStyle = rgba(d.glowColor, 0.1 * k);
      ctx.lineWidth = 6 * Math.max(0.5, fit);
      ctx.stroke();
    });
  }

  // the strands (source main(): offset = (a bend + b ripple) range + (c + e 0.35) crinkle, squeezed to fit)
  const spread = s.spread * fit;
  const chaos = s.chaos * fit;
  let heatMax = 0;
  for (let q = 0; q <= n; q++) heatMax = Math.max(heatMax, heat[q]);
  // the source adds up to heat x 1.2 strands where it is hot (only near a surge / hot spot / the intro flare)
  const strandsMax = Math.min(6, Math.ceil(s.strands + heatMax * 1.2));
  for (let i = 0; i < strandsMax; i++) {
    const seed = i * 7 + 3;
    const lead = i === 0;
    const range = lead ? 0.7 : 1.35 + i * 0.18;
    const drift = lead ? 0 : wobble(i * 7.3, seed + 9) * 2.5 * spread;
    const px = new Float32Array(n + 1);
    const py = new Float32Array(n + 1);
    const wt = new Float32Array(n + 1);
    const wd = new Float32Array(n + 1);
    let any = false;
    for (let q = 0; q <= n; q++) {
      const h = heat[q];
      const count = Math.min(s.strands + h * 1.2, 6);
      const present = Math.min(1, Math.max(0, count - i));
      if (present <= 0 || shown[q] <= 0) continue;
      let bendAmp = spread * 16 * (1 + h * 0.35);
      let rippleAmp = spread * 6 * (1 + h * 0.3);
      let crinkleAmp = chaos * 4.5 * (1 + h * 0.3);
      const squeeze = Math.min(1, 34 / Math.max((bendAmp + rippleAmp) * 1.6 + crinkleAmp, 1e-3));
      bendAmp *= squeeze;
      rippleAmp *= squeeze;
      crinkleAmp *= squeeze;
      const x = (q * ds) / P;
      const a = ring(x * cells[0], t * 0.7 + i * 3.1, cells[0], seed)[0];
      const b = ring(x * cells[1], t * 1.9 + i * 1.7, cells[1], seed + 1)[0];
      const c = ring(x * cells[2], t * 4.6 + i * 0.9, cells[2], seed + 2)[0];
      const e = ring(x * cells[3], t * 6.8, cells[3], seed + 3)[0];
      const off = (a * bendAmp + b * rippleAmp) * range + (c + e * 0.35) * crinkleAmp + drift;
      const swell = 0.5 + 0.5 * ring(x * soft[1], t * 2 + i * 5.1, soft[1], seed + 8)[0];
      const vis = lead ? 1 : 0.3 + 0.45 * smoothstep(-0.25, 0.2, ring(x * soft[0], t * 0.5 + i * 3.7, soft[0], seed + 5)[0]);
      const spark = 1 - s.flicker * 0.3 * (0.5 + 0.5 * wobble(t * 13 + i * 2.3, seed + 6));
      px[q] = xs[q] + nxs[q] * off;
      py[q] = ys[q] + nys[q] * off;
      wt[q] = Math.max(vis, h * 0.6) * spark * present * (0.7 + 0.6 * swell) * shown[q];
      wd[q] = thickness * (lead ? 1 : 0.55) * (0.5 + swell);
      any = true;
    }
    if (!any) continue;
    // stroked in short runs (width / weight averaged per run), batched into a few weight / width
    // buckets so a whole strand is a handful of strokes (halo, body, core) instead of one per run
    const run = 4;
    const KB = 6;
    const WB = 3;
    const paths = new Map<number, Array<[number, number]>>();
    let wMax = 0;
    for (let q = 0; q <= n; q++) wMax = Math.max(wMax, wd[q]);
    for (let q = 0; q < n; q += run) {
      const j = Math.min(n, q + run);
      let w = 0;
      let wdt = 0;
      let cnt = 0;
      let gap = false;
      for (let r = q; r <= j; r++) {
        if (wd[r] <= 0) gap = true;
        w += wt[r];
        wdt += wd[r];
        cnt++;
      }
      // a run touching a hidden sample (not revealed yet / no strand there) is skipped
      if (gap) continue;
      w /= cnt;
      wdt /= cnt;
      const k = Math.min(1.6, w * gain);
      if (k <= 0.01) continue;
      const kb = Math.min(KB - 1, Math.floor((k / 1.6) * KB));
      const wb = Math.min(WB - 1, Math.floor((wdt / Math.max(1e-6, wMax)) * WB));
      const key = kb * WB + wb;
      let list = paths.get(key);
      if (!list) paths.set(key, (list = []));
      list.push([q, j]);
    }
    for (const [key, list] of paths) {
      const k = ((Math.floor(key / WB) + 0.5) / KB) * 1.6;
      const wdt = ((key % WB) + 0.5) / WB * wMax;
      ctx.beginPath();
      for (const [q, j] of list) {
        ctx.moveTo(px[q], py[q]);
        for (let r = q + 1; r <= j; r++) ctx.lineTo(px[r], py[r]);
      }
      // halo (source g.y = exp(-|spread| / (w 4.5)) x 0.5 x glow)
      if (glow > 0) {
        ctx.strokeStyle = rgba(d.glowColor, 0.11 * k * glow * (d.ink ? 0.4 : 1));
        ctx.lineWidth = wdt * 7;
        ctx.stroke();
      }
      ctx.strokeStyle = rgba(d.core, 0.35 * k);
      ctx.lineWidth = wdt * 2.2;
      ctx.stroke();
      ctx.strokeStyle = rgba(d.core, Math.min(1, 0.95 * k));
      ctx.lineWidth = Math.max(0.35, wdt * 0.9);
      ctx.stroke();
      if (lead && !d.ink) {
        // the hot white centre of the lead strand
        ctx.strokeStyle = `rgba(255, 255, 255, ${Math.min(1, 0.55 * k).toFixed(3)})`;
        ctx.lineWidth = Math.max(0.3, wdt * 0.35);
        ctx.stroke();
      }
    }
  }

  // arcs (source addArc: two jagged strands between the ends, bowed, tapering)
  for (const arc of st.arcs) {
    const life = Math.min(1, Math.max(0, (t - arc.born) / arc.life));
    const amt = Math.sin(Math.PI * life) * Math.min(1, d.reveal * 1.2);
    if (amt < 0.002) continue;
    const a = outline.pointAt(arc.from, { x: 0, y: 0, nx: 0, ny: 0 });
    const b = outline.pointAt(arc.to, { x: 0, y: 0, nx: 0, ny: 0 });
    const m = outline.pointAt((arc.from + arc.to) / 2, { x: 0, y: 0, nx: 0, ny: 0 });
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.max(1, Math.hypot(dx, dy));
    const ux = dx / len;
    const uy = dy / len;
    // bow to the outside of the border
    const side = -uy * m.nx + ux * m.ny >= 0 ? 1 : -1;
    const bow = arc.bow * side;
    for (let c = 0; c < 2; c++) {
      const seed = Math.floor(arc.seed * 131) + c * 29 + 7;
      const segs = Math.max(8, Math.ceil(len / 2));
      ctx.beginPath();
      for (let q = 0; q <= segs; q++) {
        const u = q / segs;
        const along = u * len;
        let jag = 0;
        let wave = Math.max(len * 0.3, 14);
        let weight = (0.6 + chaos) * (1.5 + len * 0.05) * (c === 0 ? 1 : 1.5);
        for (let o = 0; o < 3; o++) {
          jag += ring(along / wave + arc.seed * 3, t * (1.4 + o * 1.1), 1048576, seed + o)[0] * weight;
          wave *= 0.42;
          weight *= 0.4;
        }
        const off = (bow + jag) * Math.sin(Math.PI * u);
        const x = a.x + ux * along - uy * off;
        const y = a.y + uy * along + ux * off;
        if (q === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      const k = amt * (c === 0 ? 1 : 0.45) * gain;
      const w = thickness * (c === 0 ? 0.9 : 0.6);
      if (glow > 0) {
        ctx.strokeStyle = rgba(d.glowColor, 0.12 * k * glow);
        ctx.lineWidth = w * 6;
        ctx.stroke();
      }
      ctx.strokeStyle = rgba(d.core, Math.min(1, 0.9 * k));
      ctx.lineWidth = Math.max(0.35, w);
      ctx.stroke();
    }
  }
  ctx.restore();
}
