/**
 * "Electric" for ourplaylist v2: the frame-by-frame logic of the React ElectricLogo component,
 * made a pure function of the song time so preview == export:
 *  - arcs (source spawnArc: an arc between two edge points 8 - 30 % of the shape apart, bowed to
 *    the outside) spawn on fixed time slots with hashed randomness at the source's rate
 *    (2.2 x arcs per unit of shader time), at most 5 at once;
 *  - the source's pointer is replaced by a hot spot: on each trigger (new line / word step / every N s)
 *    it lands on a point of the outline, heats it (cursorIntensity, cursorRadius), sends a ripple ring
 *    (the click pulse) and a burst of up to 3 arcs there; or ('roam') it travels round the outline;
 *  - the strands grow in when an element appears (source `presence`, 1.4 s) and, for text, the old
 *    shape melts into the new one when a word is added (source morph).
 * The GPU side is electricGl.ts (the source fragment shader); `drawElectric2d` is a Canvas 2D stand-in
 * for devices without WebGL2.
 */
import { sampleField, shapeOutlines, type EdgeShape } from './edgeShape';
import { hash01, rng, type ElectricSettings } from './op2EdgeFx';

export const ELECTRIC_ARCS = 5;
export const ELECTRIC_PULSES = 3;

/** An arc in field px of its shape (source spark). */
export interface ElArc {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  bow: number;
  seed: number;
  born: number;
  life: number;
}

/**
 * Source spawnArc with a seeded generator. `focus` (field px) limits the start point to near it.
 * `hug` (Distance, 1 = the source) shrinks the arc's span (8 - 30 % of the shape) and so its bow, down
 * to a quarter, so a close Distance keeps the arcs as short sparks along the edge.
 */
export function spawnArc(shape: EdgeShape, time: number, rand: () => number, focus: { x: number; y: number; radius: number } | null, hug = 1): ElArc | null {
  const span = Math.max(0.25, Math.min(1, hug));
  const { edges, logoWidth, logoHeight } = shape;
  const count = edges.length / 2;
  if (count < 2) return null;
  // the source uses the logo's long side; a long line of text uses its working size (edgeSize)
  const size = Math.min(Math.max(logoWidth, logoHeight), shape.size);
  let i = Math.floor(rand() * count);
  if (focus) {
    let found = false;
    for (let attempt = 0; attempt < 40 && !found; attempt++) {
      const j = Math.floor(rand() * count);
      if (Math.hypot(edges[j * 2] - focus.x, edges[j * 2 + 1] - focus.y) < focus.radius) {
        i = j;
        found = true;
      }
    }
    if (!found) return null;
  }
  const ax = edges[i * 2];
  const ay = edges[i * 2 + 1];
  for (let attempt = 0; attempt < 24; attempt++) {
    const j = Math.floor(rand() * count);
    const bx = edges[j * 2];
    const by = edges[j * 2 + 1];
    const len = Math.hypot(bx - ax, by - ay);
    if (len < size * 0.08 * span || len > size * 0.3 * span) continue;
    const nx = -(by - ay) / len;
    const ny = (bx - ax) / len;
    const bow = len * (0.2 + rand() * 0.3) * (span < 1 ? Math.max(0.15, hug / span) : 1);
    const mx = (ax + bx) / 2;
    const my = (ay + by) / 2;
    const left = sampleField(shape, mx + nx * bow, my + ny * bow);
    const right = sampleField(shape, mx - nx * bow, my - ny * bow);
    if (Math.max(left, right) <= 0) continue;
    return { ax, ay, bx, by, bow: left >= right ? bow : -bow, seed: 1 + rand() * 60, born: time, life: 0.35 + rand() * 0.45 };
  }
  return null;
}

/** Hot spot (source pointer) in field px with its power, and the ripple pulses (field px, age s). */
export interface ElHover {
  x: number;
  y: number;
  power: number;
}

/** A point on the shape's outline for a trigger (hashed) or for the roaming spot (share of the way round). */
function outlinePoint(shape: EdgeShape, frac: number): { x: number; y: number } {
  const loops = shapeOutlines(shape, 0, 1, 0, 0);
  if (!loops.length) return { x: shape.cx, y: shape.cy };
  let best = loops[0];
  for (const l of loops) if (l.total > best.total) best = l;
  const p = best.pointAt(frac * best.total, { x: 0, y: 0, nx: 0, ny: 0 });
  return { x: p.x, y: p.y };
}

/** Source hover power: rises (0.3 s) while engaged, falls (0.55 s) after; engaged 0.4 s from each trigger. */
function hoverPower(triggers: readonly number[], t: number): number {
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

export interface ElPieceState {
  arcs: ElArc[];
  hover: ElHover;
  pulses: Array<{ x: number; y: number; age: number }>;
  /** Strongest pulse (source uPulseBoost) and the summed flash. */
  boost: number;
  flash: number;
}

/**
 * Everything the shader needs that changes over time, for one piece. `salt` tells pieces apart,
 * `presence` gates new arcs (source: presence > 0.8), `fieldPx` = frame CSS px per field px.
 */
export function electricPieceState(s: ElectricSettings, shape: EdgeShape, t: number, triggers: readonly number[], salt: number, presence: number, fieldPx: number, hug = 1): ElPieceState {
  const speed = Math.max(0, s.speed);
  // Speed-ups & bursts off: no hot spot, ripples, surges or arc bursts (React counts as Off)
  const react: ElectricSettings['react'] = s.bursts ? s.react : 'off';
  const tau = t * speed;
  // hot spot
  let hover: ElHover = { x: shape.cx, y: shape.cy, power: 0 };
  const spotAt = (tr: number) => outlinePoint(shape, hash01(tr, salt, 7));
  if (react === 'roam') {
    const p = outlinePoint(shape, t * 0.08 + hash01(salt, 3));
    hover = { x: p.x, y: p.y, power: 1 };
  } else if (react === 'change' && triggers.length) {
    const last = triggers[triggers.length - 1];
    const p = spotAt(last);
    hover = { x: p.x, y: p.y, power: hoverPower(triggers, t) };
  }
  const radius = Math.max(1, s.cursorRadius) / fieldPx;
  // ripples (the click) and the burst of arcs on each trigger
  const pulses: ElPieceState['pulses'] = [];
  let boost = 0;
  let flash = 0;
  const bursts: Array<{ born: number; x: number; y: number }> = [];
  if (react !== 'off') {
    for (const tr of triggers) {
      const age = t - tr;
      if (age < 0 || age > 2) continue;
      const p = react === 'roam' ? outlinePoint(shape, tr * 0.08 + hash01(salt, 3)) : spotAt(tr);
      if (s.pulses) {
        pulses.push({ x: p.x, y: p.y, age });
        boost = Math.max(boost, Math.exp(-age * 1.7));
        flash += Math.exp(-age * 7);
      }
      bursts.push({ born: tr * speed, x: p.x, y: p.y });
    }
  }
  if (pulses.length > ELECTRIC_PULSES) pulses.splice(0, pulses.length - ELECTRIC_PULSES);
  // arcs: candidates from the last 1.6 time units, accepted oldest first while fewer than 5 are alive
  const cands: Array<{ born: number; seed: number; focus: { x: number; y: number; radius: number } | null; life: number }> = [];
  const w = 0.05;
  if (s.arcs > 0 && speed > 0 && presence > 0.8) {
    const k0 = Math.floor((tau - 1.6) / w);
    const k1 = Math.floor(tau / w);
    for (let k = k0; k <= k1; k++) {
      const born = (k + hash01(k, salt, 1)) * w;
      if (born > tau || born < 0) continue;
      const life = 0.35 + hash01(k, salt, 4) * 0.45;
      // the source's two chances per frame: near the pointer (6 x power x cursorIntensity), else anywhere (2.2)
      const bt = born / speed;
      const pw = react === 'roam' ? 1 : react === 'change' ? hoverPower(triggers, bt) : 0;
      const pNear = Math.min(1, w * s.arcs * 6 * pw * s.cursorIntensity);
      const pAny = Math.min(1, w * s.arcs * 2.2);
      const r1 = hash01(k, salt, 2);
      if (r1 < pNear) {
        const spot = react === 'roam' ? outlinePoint(shape, bt * 0.08 + hash01(salt, 3)) : triggers.length ? spotAt(triggers.filter((x) => x <= bt).pop() ?? triggers[0]) : hover;
        cands.push({ born, seed: hash01(k, salt, 5), focus: { x: spot.x, y: spot.y, radius }, life });
      } else if (hash01(k, salt, 3) < pAny) cands.push({ born, seed: hash01(k, salt, 5), focus: null, life });
    }
    for (const b of bursts) {
      if (b.born > tau) continue;
      for (let i = 0; i < 3; i++) cands.push({ born: b.born, seed: hash01(b.born, salt, 11 + i), focus: { x: b.x, y: b.y, radius }, life: 0.35 + hash01(b.born, salt, 21 + i) * 0.45 });
    }
  }
  cands.sort((a, b) => a.born - b.born || a.seed - b.seed);
  const accepted: ElArc[] = [];
  for (const c of cands) {
    const alive = accepted.filter((a) => a.born + a.life > c.born).length;
    if (alive >= ELECTRIC_ARCS) continue;
    const arc = spawnArc(shape, c.born, rng(c.seed), c.focus, hug);
    if (!arc) continue;
    arc.life = c.life;
    accepted.push(arc);
  }
  const arcs = accepted.filter((a) => tau - a.born <= a.life && tau >= a.born).slice(0, ELECTRIC_ARCS);
  return { arcs, hover, pulses, boost, flash };
}

// ---- Canvas 2D stand-in (no WebGL2) ---------------------------------------------------------------

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function noise1(x: number, seed: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  const a = hash01(i, seed) * 2 - 1;
  const b = hash01(i + 1, seed) * 2 - 1;
  return a + (b - a) * u;
}

export interface Electric2dInput {
  ctx: Ctx;
  shape: EdgeShape;
  /** field px -> frame CSS px: x * k + dx. */
  k: number;
  dx: number;
  dy: number;
  s: ElectricSettings;
  st: ElPieceState;
  t: number;
  unit: number;
  presence: number;
  light: boolean;
  color: string;
  glowColor: string;
  /** Distance (electricHug): wander scale and the strands' offset from the outline (CSS px). */
  hug?: number;
  level?: number;
}

/**
 * Electric without WebGL2: a few jittering strands along the shape's edge (bend + crackle noise),
 * the arcs as bowed jagged lines and the ripple rings, glow as wider faint strokes. Cheaper and
 * rougher than the shader, but the same colours, timing and settings.
 */
export function drawElectric2d(o: Electric2dInput): void {
  const { ctx, shape, k, dx, dy, s, st, t, unit, presence, light } = o;
  const tau = t * s.speed;
  const hug = o.hug ?? 1;
  const loops = shapeOutlines(shape, (o.level ?? 0) / k, k, dx, dy);
  if (!loops.length || presence <= 0) return;
  ctx.save();
  ctx.globalCompositeOperation = light ? 'source-over' : 'lighter';
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const gain = Math.min(1, s.intensity) * presence * (1 + s.flicker * 0.3 * noise1(t * 2.1 * s.speed, 3));
  const strands = Math.max(1, Math.min(6, Math.round(s.strands)));
  const p = { x: 0, y: 0, nx: 0, ny: 0 };
  for (let i = 0; i < strands; i++) {
    const lead = i === 0;
    const amp = (s.bend * 8 * unit * (lead ? 0.35 : 0.6 + i * 0.2) + s.crackle * 1.2) * presence * hug;
    const vis = lead ? 1 : 0.3 + 0.45 * (0.5 + 0.5 * noise1(tau * 0.21 + i * 3.7, 50 + i));
    for (const loop of loops) {
      const n = Math.max(12, Math.min(600, Math.ceil(loop.total / 3)));
      ctx.beginPath();
      for (let j = 0; j <= n; j++) {
        const d = (j / n) * loop.total;
        loop.pointAt(d, p);
        const q = d / Math.max(1, unit * 10);
        const off = noise1(q * 0.9 + tau * (1 + i * 0.19), 10 + i) * amp + noise1(q * 6 + tau * 2.7, 20 + i) * s.crackle * 1.5 * hug;
        const x = p.x + p.nx * off;
        const y = p.y + p.ny * off;
        if (j === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.globalAlpha = Math.min(1, 0.22 * s.glow * vis * gain);
      ctx.strokeStyle = o.glowColor;
      ctx.lineWidth = s.thickness * 5;
      ctx.stroke();
      ctx.globalAlpha = Math.min(1, vis * gain * (lead ? 0.9 : 0.45));
      ctx.strokeStyle = o.color;
      ctx.lineWidth = s.thickness * (lead ? 0.9 : 0.55);
      ctx.stroke();
    }
  }
  for (const a of st.arcs) {
    const life = Math.sin(Math.PI * Math.min(1, Math.max(0, (tau - a.born) / a.life))) * presence;
    if (life < 0.01) continue;
    const ax = a.ax * k + dx;
    const ay = a.ay * k + dy;
    const bx = a.bx * k + dx;
    const by = a.by * k + dy;
    const len = Math.hypot(bx - ax, by - ay) || 1;
    const nx = -(by - ay) / len;
    const ny = (bx - ax) / len;
    ctx.beginPath();
    for (let j = 0; j <= 24; j++) {
      const u = j / 24;
      const off = (a.bow * k + noise1(u * 6 + a.seed * 3, Math.floor(a.seed * 131)) * s.crackle * (1.5 + len * 0.05) * Math.max(0.3, hug)) * Math.sin(Math.PI * u);
      const x = ax + (bx - ax) * u + nx * off;
      const y = ay + (by - ay) * u + ny * off;
      if (j === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.globalAlpha = 0.25 * s.glow * life;
    ctx.strokeStyle = o.glowColor;
    ctx.lineWidth = s.thickness * 5;
    ctx.stroke();
    ctx.globalAlpha = life;
    ctx.strokeStyle = o.color;
    ctx.lineWidth = s.thickness * 0.9;
    ctx.stroke();
  }
  // the ripple: the shader bends the strands with it; here a faint expanding ring
  for (const pu of st.pulses) {
    if (pu.age > 0.9) continue;
    const r = pu.age * unit * 150;
    ctx.globalAlpha = Math.exp(-pu.age * 3) * 0.22 * presence;
    ctx.strokeStyle = o.glowColor;
    ctx.lineWidth = Math.max(1, unit * 2);
    ctx.beginPath();
    ctx.arc(pu.x * k + dx, pu.y * k + dy, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}
