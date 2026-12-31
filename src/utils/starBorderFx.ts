/**
 * "Star border" for ourplaylist v2: a port of the React StarBorder component (canvas comet light
 * running round a border with a fading trail, a radial bloom, an optional sparkle head with a cross
 * of light and drifting dust, a ring flash and two-way sparks on a "click", dark / light themes and
 * lap / brighten / reveal hover modes).
 *
 * The source integrates its state every animation frame and reacts to the pointer. Here everything is
 * a pure function of the song time `t` (so preview == export):
 *  - the star's position is a share of a lap (t / duration), so when the outline changes (a new word,
 *    a turning symbol) the star keeps its place along it instead of jumping;
 *  - "hover" is a trigger (each new line, each word step or every N seconds, op2EdgeFx.ts) that lasts
 *    `engageSec`: Lap = one extra eased lap (source LAP 0.9 s), Brighten = the glow boost,
 *    Reveal = the light fades in and out with it;
 *  - "click" (clickPulse) fires on the same triggers from the star's position (the source's keyboard
 *    click), with the ring flash;
 *  - the sparkle dust is emitted on fixed time slots with hashed randomness, each mote moving on its
 *    closed-form path (the source's velocity * exp(-2.2 t) decay).
 * Drawing (trail segments, bloom, sparkle head, pulses, dust) is the source's own code.
 */
import type { Outline } from './edgeShape';
import { edgeFxColor, edgeFxIsLight, hash01, parseColor, type EdgeFxScreen, type StarBorderSettings } from './op2EdgeFx';

type RGB = [number, number, number];
const LAP = 0.9;
const TAU = Math.PI * 2;
const WHITE: RGB = [255, 255, 255];

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (2 - 2 * t) ** 3 / 2);
const easeD = (t: number) => (t < 0.5 ? 12 * t * t : 3 * (2 - 2 * t) ** 2);
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const rgba = (rgb: RGB, alpha: number) => `rgba(${Math.round(rgb[0])}, ${Math.round(rgb[1])}, ${Math.round(rgb[2])}, ${clamp(alpha, 0, 1).toFixed(3)})`;

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** The star's analytic state at time t (shared by every outline of a target). */
export interface StarState {
  /** Head position as a share of a lap (any real; wraps). */
  frac: number;
  /** Laps per second (signed). */
  motion: number;
  /** The extra fast lap's share of a lap (signed; 0 outside a lap / with Speed-ups & bursts off) and its laps per second. */
  lap: number;
  lapMotion: number;
  reveal: number;
  boost: number;
  flash: number;
  /** Click pulses: origin (share of a lap), the trigger time and the lap share then, and age (s). */
  pulses: Array<{ origin: number; at: number; lap: number; age: number }>;
}

/** Exponential approach through engaged windows [tr, tr + len] (the source's per-frame smoothing, solved). */
function approach(triggers: readonly number[], t: number, len: number, up: number, down: number, from: number): number {
  let v = 0;
  let at = from;
  const step = (to: number, target: number) => {
    if (to <= at) return;
    const tau = target > v ? up : down;
    v = target + (v - target) * Math.exp(-(to - at) / tau);
    at = to;
  };
  for (let i = 0; i < triggers.length; i++) {
    const tr = triggers[i];
    if (tr > t) break;
    step(Math.max(at, tr), 0);
    const end = Math.min(t, tr + len, i + 1 < triggers.length ? Math.max(tr, triggers[i + 1]) : Infinity);
    step(end, 1);
  }
  step(t, 0);
  return v;
}

function lapState(s: StarBorderSettings, triggers: readonly number[], t: number): { extra: number; speed: number } {
  if (!s.bursts || s.anim !== 'lap' || s.still) return { extra: 0, speed: 0 };
  let last = -Infinity;
  for (const tr of triggers) {
    if (tr > t) break;
    if (tr >= last + LAP) last = tr;
  }
  const dir = s.direction === 'counterclockwise' ? -1 : 1;
  const x = (t - last) / LAP;
  if (!(x >= 0 && x < 1)) return { extra: 0, speed: 0 };
  return { extra: dir * ease(x), speed: (dir * easeD(x)) / LAP };
}

export function starState(s: StarBorderSettings, triggers: readonly number[], t: number): StarState {
  const dir = s.direction === 'counterclockwise' ? -1 : 1;
  const cruise = s.still ? 0 : dir / Math.max(0.3, s.duration);
  const lap = lapState(s, triggers, t);
  const from = triggers.length ? triggers[0] : t;
  // Speed-ups & bursts off: none of the trigger looks (steady cruise only)
  const reveal = s.bursts && s.anim === 'reveal' ? approach(triggers, t, s.engageSec, 0.16, 0.45, from) : 1;
  const boost = s.bursts && s.anim === 'brighten' ? approach(triggers, t, s.engageSec, 0.18, 0.5, from) : 0;
  let flash = 0;
  const pulses: StarState['pulses'] = [];
  if (s.bursts && s.pulse) {
    for (const tr of triggers) {
      if (tr > t) break;
      flash = Math.exp(-(t - tr) / 0.22);
      if (t - tr < 0.65) {
        const lp = lapState(s, triggers, tr);
        pulses.push({ origin: cruise * tr + lp.extra, at: tr, lap: lp.extra, age: t - tr });
      }
    }
    if (pulses.length > 4) pulses.splice(0, pulses.length - 4);
  }
  return { frac: cruise * t + lap.extra, motion: cruise + lap.speed, lap: lap.extra, lapMotion: lap.speed, reveal, boost, flash, pulses };
}

export interface StarColors {
  head: RGB;
  tail: RGB;
  track: RGB;
  light: boolean;
}

/**
 * The star / trail / track colours on a screen: the screen's text colour (Match invert colours, flips
 * with every invert), the own colours as they are (Custom), or the own colours inverted on the
 * inverted screens (Custom, inverted with screen). Light look = the star is darker than the screen.
 */
export function starColors(s: StarBorderSettings, scr: EdgeFxScreen): StarColors {
  const headHex = edgeFxColor(s.colors, s.color, scr);
  const head: RGB = parseColor(headHex) ?? WHITE;
  const tail: RGB = s.colors !== 'match' && s.trailOwn ? parseColor(edgeFxColor(s.colors, s.trailColor, scr)) ?? head : head;
  return { head, tail, track: head, light: edgeFxIsLight(headHex, scr.bg) };
}

export interface StarDrawInput {
  ctx: Ctx;
  /** Outlines in the context's current units (CSS px of the frame). */
  outlines: Outline[];
  s: StarBorderSettings;
  state: StarState;
  colors: StarColors;
  t: number;
  /** Trigger times (for the dust's past positions). */
  triggers: readonly number[];
  /** A number that tells this target apart (dust randomness). */
  salt: number;
  /**
   * Constant speed (2026-12-27, the Star border fix): the stars run `v` CSS px a second along every
   * outline (signed by the direction), counted from `t0` (the start of the line on screen), instead
   * of one lap per Lap time of each outline. Lyric outlines change with every word and every letter
   * has its own perimeter, so a lap-share position made the stars race on big letters, crawl on small
   * ones and change speed as words came in. Counting from the line start keeps the position steady
   * when an outline is re-traced a fraction of a px longer or shorter. Null = laps (one per Lap time).
   */
  pace?: { v: number; t0: number } | null;
  /**
   * An open path (the moving line's "Star line", 2026-12-31): the trail may run the whole path
   * (no closed-loop spacing cap) and the star sits at its end.
   */
  open?: boolean;
  /** Draw the drifting sparkle dust here (default true; the moving line emits its own along the path). */
  dust?: boolean;
}

/** Where a star head is along an outline of `total` px (arc length) and how fast it moves (px / s, signed). */
export function starHead(state: Pick<StarState, 'frac' | 'motion' | 'lap' | 'lapMotion'>, total: number, t: number, pace: { v: number; t0: number } | null | undefined, cruiseDir: number): { at: number; speed: number } {
  if (!pace) return { at: state.frac * total, speed: state.motion * total };
  return { at: cruiseDir * pace.v * Math.max(0, t - pace.t0) + state.lap * total, speed: cruiseDir * pace.v + state.lapMotion * total };
}

/** Draws the star border on every outline (the source's draw()). */
export function drawStarBorder(o: StarDrawInput): void {
  const { ctx, outlines, state, colors, t, s: base } = o;
  if (!outlines.length) return;
  const s = state.boost > 0.001 ? { ...base, glow: Math.min(1.5, base.glow + 0.4 * state.boost) } : base;
  const light = colors.light;
  const thickness = Math.max(0.5, s.thickness);
  const point = { x: 0, y: 0, nx: 0, ny: -1 };

  ctx.save();
  // the track: the button's own faint border under the light
  if (s.track && s.trackOpacity > 0) {
    ctx.globalCompositeOperation = 'source-over';
    ctx.lineWidth = thickness;
    ctx.strokeStyle = rgba(colors.track, (s.trackOpacity / 100) * (light ? 1.2 : 1));
    ctx.beginPath();
    for (const sh of outlines) sh.trace(ctx);
    ctx.stroke();
  }
  ctx.globalCompositeOperation = light ? 'source-over' : 'lighter';
  ctx.lineCap = 'butt';

  const drawTrail = (shape: Outline, head: number, length: number, sign: number, intensity: number, tip = true) => {
    drawStarTrail(ctx, shape, head, length, sign, intensity, s, colors, light, tip);
  };

  const drawHead = (x: number, y: number, intensity: number, twinkle: number) => {
    drawStarHead(ctx, x, y, intensity, twinkle, s, colors, light);
  };

  const stars = clamp(Math.round(s.stars), 1, 6);
  const dur = Math.max(0.3, s.duration);
  const intensity = state.reveal * (1 + 0.4 * state.boost + 0.6 * state.flash);
  const cruiseDir = s.still ? 0 : s.direction === 'counterclockwise' ? -1 : 1;

  outlines.forEach((shape, si) => {
    const total = shape.total;
    const spacing = total / stars;
    const head = starHead(state, total, t, o.pace, cruiseDir);
    const sign = head.speed > 0 || (head.speed === 0 && cruiseDir >= 0) ? 1 : -1;
    const speed = Math.abs(head.speed);
    const span = s.trailLength * dur;
    const length = o.open ? Math.min(speed * span, total * 0.98) : Math.min(speed * span, spacing * 0.92, total * 0.6);
    const phase = head.at;
    // the speed a still star is measured against: the cruise (constant px / s, or one lap per Lap time)
    const cruise = o.pace ? o.pace.v : total / dur;

    const ring = state.flash * (light ? 0.18 : 0.32) + state.boost * state.reveal * (light ? 0.07 : 0.12);
    if (ring > 0.005) {
      ctx.lineWidth = thickness + 2 * s.glow;
      ctx.strokeStyle = rgba(colors.head, ring);
      ctx.beginPath();
      shape.trace(ctx);
      ctx.stroke();
    }
    const still = clamp(1 - speed / Math.max(1, cruise * 0.6), 0, 1) * Math.min(1, intensity);
    const rest = (10 + 14 * s.glow + thickness * 2) * still;
    for (let i = 0; i < stars; i++) {
      const head = phase + i * spacing;
      drawTrail(shape, head, length, sign, Math.min(1, intensity));
      if (still > 0.01) {
        drawTrail(shape, head, rest, 1, still, false);
        drawTrail(shape, head, rest, -1, still, false);
      }
    }
    for (const pulse of state.pulses) {
      const progress = pulse.age / 0.65;
      const fade = (1 - progress) ** 2;
      const travel = (total / 2) * (1 - (1 - Math.min(1, pulse.age / 0.5)) ** 2);
      const tail = Math.min(travel, total * 0.16);
      for (const way of [1, -1]) {
        const front = (o.pace ? cruiseDir * o.pace.v * Math.max(0, pulse.at - o.pace.t0) + pulse.lap * total : pulse.origin * total) + way * travel;
        drawTrail(shape, front, tail, way, fade);
        shape.pointAt(front, point);
        drawHead(point.x, point.y, fade * 0.8, 0.8);
      }
    }
    for (let i = 0; i < stars; i++) {
      shape.pointAt(phase + i * spacing, point);
      const twinkle = 0.82 + 0.18 * Math.sin(t * 6.1 + i * 2.3) * Math.sin(t * 2.7 + i);
      drawHead(point.x, point.y, Math.min(1.3, intensity), twinkle);
    }
    if (s.sparkle && !s.still && state.reveal > 0.05 && o.dust !== false) drawDust(ctx, shape, s, o, si, light, colors, state.reveal);
  });
  ctx.restore();
}

const stroke = (ctx: Ctx, x1: number, y1: number, x2: number, y2: number, width: number, style: string | CanvasGradient) => {
  ctx.lineWidth = width;
  ctx.strokeStyle = style;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
};

/**
 * The star's glowing trail behind a head along `shape` (the Star border's own trail drawing, shared
 * with the moving line's "Star line"). The caller has saved the context and set its composite mode
 * and line cap, as drawStarBorder does.
 */
export function drawStarTrail(ctx: Ctx, shape: Outline, head: number, length: number, sign: number, intensity: number, s: StarBorderSettings, colors: StarColors, light: boolean, tip = true): void {
  if (length < 0.5 || intensity <= 0) return;
  const thickness = Math.max(0.5, s.thickness);
  const point = { x: 0, y: 0, nx: 0, ny: -1 };
  const steps = clamp(Math.ceil(length / 2), 2, 90);
  shape.pointAt(head, point);
  let px = point.x;
  let py = point.y;
  for (let i = 1; i <= steps; i++) {
    shape.pointAt(head - sign * length * (i / steps), point);
    const u = 1 - (i - 0.5) / steps;
    const fade = u * u * intensity;
    let tone = mix(colors.tail, colors.head, u);
    if (!light) tone = mix(tone, WHITE, u ** 6 * 0.65);
    ctx.lineCap = tip && i === 1 ? 'round' : 'butt';
    stroke(ctx, px, py, point.x, point.y, 2 + 6 * s.glow, rgba(tone, fade * (light ? 0.1 : 0.2) * s.glow));
    stroke(ctx, px, py, point.x, point.y, thickness, rgba(tone, fade));
    px = point.x;
    py = point.y;
  }
}

/**
 * The star's sparkle head: radial bloom, white-hot core and cross of light (the Star border's own head
 * drawing, shared with the moving line's "Star line").
 */
export function drawStarHead(ctx: Ctx, x: number, y: number, intensity: number, twinkle: number, s: StarBorderSettings, colors: StarColors, light: boolean): void {
  if (intensity <= 0) return;
  const thickness = Math.max(0.5, s.thickness);
  const tone = colors.head;
  const reach = (12 + 40 * s.glow) * (light ? 0.6 : 1);
  const bloom = ctx.createRadialGradient(x, y, 0, x, y, reach);
  const strength = (light ? 0.08 : 0.4) * s.glow * intensity;
  bloom.addColorStop(0, rgba(tone, strength));
  bloom.addColorStop(0.2, rgba(tone, strength * 0.4));
  bloom.addColorStop(0.5, rgba(tone, strength * 0.1));
  bloom.addColorStop(1, rgba(tone, 0));
  ctx.fillStyle = bloom;
  ctx.fillRect(x - reach, y - reach, reach * 2, reach * 2);
  if (!s.sparkle) return;
  const size = (1 + thickness * 0.6) * (light ? 0.85 : 1);
  const core = ctx.createRadialGradient(x, y, 0, x, y, size * 2.2);
  core.addColorStop(0, rgba(light ? tone : WHITE, intensity));
  core.addColorStop(light ? 0.3 : 0.4, rgba(light ? tone : mix(tone, WHITE, 0.5), intensity * 0.9));
  core.addColorStop(light ? 0.55 : 1, rgba(tone, light ? intensity * 0.12 : 0));
  core.addColorStop(1, rgba(tone, 0));
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(x, y, size * 2.2, 0, TAU);
  ctx.fill();
  const spike = (3 + 4 * s.glow + thickness * 1.5) * twinkle;
  const center = light ? tone : WHITE;
  const horizontal = ctx.createLinearGradient(x - spike, y, x + spike, y);
  horizontal.addColorStop(0, rgba(tone, 0));
  horizontal.addColorStop(0.5, rgba(center, intensity * 0.95));
  horizontal.addColorStop(1, rgba(tone, 0));
  stroke(ctx, x - spike, y, x + spike, y, light ? 0.75 : 1, horizontal);
  const vertical = ctx.createLinearGradient(x, y - spike, x, y + spike);
  vertical.addColorStop(0, rgba(tone, 0));
  vertical.addColorStop(0.5, rgba(center, intensity * 0.95));
  vertical.addColorStop(1, rgba(tone, 0));
  stroke(ctx, x, y - spike, x, y + spike, light ? 0.75 : 1, vertical);
}

export interface StarMote {
  x: number;
  y: number;
  /** 1 at birth, 0 at the end of its life. */
  left: number;
  size: number;
  seed: number;
}

/** Draws drifting sparkle dust motes (shared with the moving line's "Star line"). */
export function drawStarMotes(ctx: Ctx, motes: readonly StarMote[], colors: StarColors, light: boolean, reveal: number, t: number): void {
  for (const mote of motes) {
    const shimmer = 0.45 + 0.55 * Math.sin(t * 20 + mote.seed);
    const alpha = mote.left * shimmer * reveal * (light ? 0.35 : 0.9);
    if (alpha <= 0.01) continue;
    ctx.fillStyle = rgba(light ? colors.head : mix(colors.tail, WHITE, 0.6), alpha);
    ctx.beginPath();
    ctx.arc(mote.x, mote.y, mote.size * (0.6 + 0.4 * mote.left), 0, TAU);
    ctx.fill();
  }
}

/** The sparkle dust: motes emitted on fixed slots (hashed), each on its closed-form drift path. */
function drawDust(ctx: Ctx, shape: Outline, s: StarBorderSettings, o: StarDrawInput, si: number, light: boolean, colors: StarColors, reveal: number): void {
  const stars = clamp(Math.round(s.stars), 1, 6);
  const rmax = 14 * stars;
  const w = 1 / rmax;
  const t = o.t;
  const total = shape.total;
  const spacing = total / stars;
  const k0 = Math.floor((t - 0.85) / w);
  const k1 = Math.floor(t / w);
  const point = { x: 0, y: 0, nx: 0, ny: -1 };
  const motes: StarMote[] = [];
  const pace0 = 1 / Math.max(0.3, s.duration);
  for (let k = k0; k <= k1; k++) {
    const h = (n: number) => hash01(k, n, o.salt, si);
    const tb = (k + h(1)) * w;
    if (tb > t || tb < 0) continue;
    const st = starState(s, o.triggers, tb);
    const pace = Math.abs(st.motion) / pace0;
    const rate = (2 + 6 * Math.min(2, pace)) * stars;
    if (h(2) >= rate / rmax) continue;
    const life = 0.35 + h(3) * 0.5;
    const age = t - tb;
    if (age >= life) continue;
    const hd = starHead(st, total, tb, o.pace, s.still ? 0 : s.direction === 'counterclockwise' ? -1 : 1);
    shape.pointAt(hd.at + Math.floor(h(4) * stars) * spacing, point);
    const speed = hd.speed;
    const push = 3 + h(5) * 10;
    const drift = (h(6) - 0.5) * 8;
    const x0 = point.x + point.nx * (h(7) * 3 - 1);
    const y0 = point.y + point.ny * (h(7) * 3 - 1);
    const vx = point.nx * push - point.ny * drift - speed * -point.ny * 0.04;
    const vy = point.ny * push + point.nx * drift - speed * point.nx * 0.04;
    const travel = (1 - Math.exp(-2.2 * age)) / 2.2;
    motes.push({ x: x0 + vx * travel, y: y0 + vy * travel, left: 1 - age / life, size: 0.45 + h(8) * 0.7, seed: h(9) * TAU });
  }
  if (motes.length > 48) motes.splice(0, motes.length - 48);
  drawStarMotes(ctx, motes, colors, light, reveal, t);
}
