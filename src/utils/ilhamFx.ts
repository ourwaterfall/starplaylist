/**
 * "ilham v1 glow" and "ilham v2 flower" lyric styles: pure timing / layout / motion logic.
 *
 * Measured on the reference clips at 30 fps (1280x720):
 *
 * ilham v1 glow (two reference clips, blue and purple versions)
 *  - Didone serif capitals (Playfair Display Bold, ~0.092 H, squeezed to ~92 % width), centred.
 *  - A phrase is split into two rows of balanced length: the top row white, the bottom row in the
 *    accent colour (blue #2F7BFF / purple #A64DFF) with a strong colour glow that tints the frame.
 *    Short phrases ("SO WEAK") stay on one row.
 *  - Smooth text expand: letter spacing grows the whole time the phrase is up, fast at first then
 *    creeping (-0.06 em → +0.14 em over ~2 s), with a small extra burst while it leaves.
 *  - Words land with the colour fade: a top-row word appears tinted / half bright and turns white
 *    in ~0.15 s; a bottom-row word appears dark in its colour and brightens over ~0.4 s.
 *  - The whole block floats up and down (±1.7 % H, period ~0.87 s = 2 beats at 138 bpm).
 *  - Procedural fractal ridges: thin vertical "glass" seams with a ridged-fractal meander that
 *    slice through the letters, smear them sideways and catch a bright edge, then dissolve.
 *  - Phrase exit: ~0.12 s fade + blur + expand. Frame fades in from black at the start.
 *
 * ilham v2 flower (two reference clips: blue lily, white lotus)
 *  - Bold calligraphic lowercase (Berkshire Swash, ~0.09 H, squeezed to 88 %), left aligned in
 *    short stacked rows at ~0.125 W; white with a soft white glow; words fade from grey to white.
 *  - The text block moves and bends like a card in 3D: it bobs (±3 % H, ~0.73 s), sways
 *    (±1.7 % W, ~1.1 s), turns in perspective (rotateY ±11°, rotateX ±6°, roll ±2.5°) and bows.
 *  - A large glowing flower on the right (centre 0.705 W / 0.5 H, ~0.56 H tall) breathes
 *    (±6 %, ~2.1 s), sways and its petals warp gently; it fades / grows in at the start.
 *
 * Everything is a deterministic function of the media time so preview and export match.
 */
import type { IlhamFxSettings, LyricLine, LyricStyleConfig } from '../types/studio';

export type { IlhamFxSettings, IlhamFxFlowerKind } from '../types/studio';

export const ILHAM_V1_GLOW_DEFAULTS: IlhamFxSettings = {
  textColor: '#FFFFFF',
  accentColor: '#2F7BFF',
  glow: 70,
  glowSize: 50,
  expand: 60,
  motion: 50,
  speed: 100,
  ridges: 55,
  bgDim: 30,
  bgDesat: 85,
  flower: 'lily',
  flowerSize: 50,
  flowerCount: 1,
  flowerWarp: 45,
  flowerSide: 'right',
};

export const ILHAM_V2_DEFAULTS: IlhamFxSettings = {
  ...ILHAM_V1_GLOW_DEFAULTS,
  accentColor: '#2F5BFF',
  glow: 55,
  glowSize: 40,
  expand: 0,
  motion: 60,
  ridges: 30,
  bgDim: 30,
  bgDesat: 70,
};

export const ILHAM_FX_ACCENT_SWATCHES: ReadonlyArray<{ label: string; color: string }> = [
  { label: 'Blue', color: '#2F7BFF' },
  { label: 'Purple', color: '#A64DFF' },
  { label: 'Pink', color: '#FF4FA3' },
  { label: 'Red', color: '#FF3B3B' },
  { label: 'Gold', color: '#FFB238' },
  { label: 'Green', color: '#2FE08A' },
  { label: 'Cyan', color: '#2FD6FF' },
  { label: 'White', color: '#F2F2F2' },
];

const HEX6 = /^#[0-9a-fA-F]{6}$/;
const clampN = (v: unknown, lo: number, hi: number, d: number) => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : d;
  return Math.max(lo, Math.min(hi, n));
};

export function isIlhamFxStyle(id: unknown): id is 'ilham-v1-glow' | 'ilham-v2' {
  return id === 'ilham-v1-glow' || id === 'ilham-v2';
}

export function ilhamFxSettings(style: Pick<LyricStyleConfig, 'animationStyle' | 'ilhamFx'> | null | undefined): IlhamFxSettings {
  const d = style?.animationStyle === 'ilham-v2' ? ILHAM_V2_DEFAULTS : ILHAM_V1_GLOW_DEFAULTS;
  const r = (style?.ilhamFx ?? {}) as Partial<IlhamFxSettings>;
  const hex = (v: unknown, def: string) => (typeof v === 'string' && HEX6.test(v.trim()) ? v.trim().toUpperCase() : def);
  return {
    textColor: hex(r.textColor, d.textColor),
    accentColor: hex(r.accentColor, d.accentColor),
    glow: clampN(r.glow, 0, 100, d.glow),
    glowSize: clampN(r.glowSize, 0, 100, d.glowSize),
    expand: clampN(r.expand, 0, 100, d.expand),
    motion: clampN(r.motion, 0, 100, d.motion),
    speed: clampN(r.speed, 50, 200, d.speed),
    ridges: clampN(r.ridges, 0, 100, d.ridges),
    bgDim: clampN(r.bgDim, 0, 100, d.bgDim),
    bgDesat: clampN(r.bgDesat, 0, 100, d.bgDesat),
    flower: r.flower === 'lotus' ? 'lotus' : r.flower === 'lily' ? 'lily' : d.flower,
    flowerSize: clampN(r.flowerSize, 0, 100, d.flowerSize),
    flowerCount: Math.round(clampN(r.flowerCount, 1, 5, d.flowerCount)),
    flowerWarp: clampN(r.flowerWarp, 0, 100, d.flowerWarp),
    flowerSide: r.flowerSide === 'left' ? 'left' : r.flowerSide === 'right' ? 'right' : d.flowerSide,
  };
}

// ---------------------------------------------------------------------------------------------
// Words, phrases, rows
// ---------------------------------------------------------------------------------------------

export interface FxToken {
  text: string;
  start: number;
  end: number;
}

/** Timed words of a line (word timing when the line has it, else spread evenly). */
export function fxTokens(line: LyricLine): FxToken[] {
  const s = Number.isFinite(line.start) ? line.start : 0;
  const e = Number.isFinite(line.end) && line.end > s ? line.end : s + 0.5;
  const words = Array.isArray(line.words)
    ? line.words.filter((w) => w && String(w.text || '').trim() && Number.isFinite(w.start))
    : [];
  if (words.length) {
    return words.map((w) => ({
      text: String(w.text).trim(),
      start: w.start,
      end: Number.isFinite(w.end) && w.end >= w.start ? w.end : w.start + 0.3,
    }));
  }
  const parts = String(line.text || '').split(/\s+/).filter(Boolean);
  const span = Math.max(0.05, e - s) / Math.max(1, parts.length);
  return parts.map((text, i) => ({ text, start: s + i * span, end: s + (i + 1) * span }));
}

/**
 * v1 split: index of the first bottom-row word. Phrases of one or two short words, or under 12
 * characters, stay on one row (returns tokens.length). Otherwise the split that best balances the
 * two rows (character difference + 2 × word-count difference), preferring the earlier split on a tie
 * ("BUT I'D | RATHER", "AND I COULD | SAY I WANT YOU", "THE KIND THAT | MAKES YOU WEAK").
 */
export function splitV1Rows(words: string[]): number {
  const n = words.length;
  const chars = words.join(' ').length;
  if (n < 2 || (n === 2 && chars < 12) || chars < 12) return n;
  let best = n;
  let bestDiff = Infinity;
  for (let k = 1; k < n; k++) {
    const top = words.slice(0, k).join(' ').length;
    const bot = words.slice(k).join(' ').length;
    // characters balance first, word counts break near-ties ("CAUSE YOU'VE GOT | A HOLD OF ME")
    const diff = Math.abs(top - bot) + 2 * Math.abs(k - (n - k));
    if (diff < bestDiff - 1e-9) {
      bestDiff = diff;
      best = k;
    }
  }
  return best;
}

/** Greedy wrap into rows no wider than `maxWidth` (v2 left column). Never leaves a row empty. */
export function wrapRows(words: string[], measure: (s: string) => number, maxWidth: number): number[][] {
  const rows: number[][] = [];
  let cur: number[] = [];
  let curText = '';
  words.forEach((w, i) => {
    const next = curText ? `${curText} ${w}` : w;
    if (cur.length && measure(next) > maxWidth) {
      rows.push(cur);
      cur = [i];
      curText = w;
    } else {
      cur.push(i);
      curText = next;
    }
  });
  if (cur.length) rows.push(cur);
  return rows;
}

/** v2: target row length in em of the squeezed font (fitted to the reference's own wraps). */
export const V2_ROW_EM = 4.75;

/**
 * v2 wrap, fitted to the reference: the row count is ceil(total / 4.75 em) ("Oh, you're my
 * everything" 9.3 em → 2 rows, "Infect me with your loving" 9.9 em → 3), then the split that keeps
 * rows even and bottom-heavy (a row longer than the one below costs extra), so it reads
 * "Oh, you're / my everything", "For you, / i'll risk it all", "Somebody / could feel / like this".
 * `widths` are the word widths, `spaceW` a space, `em` the font size; returns rows of word indices.
 */
export function balanceRows(widths: number[], spaceW: number, em: number, maxRowWidth = Infinity): number[][] {
  const n = widths.length;
  if (!n) return [];
  const total = widths.reduce((a, b) => a + b, 0) + spaceW * (n - 1);
  let k = Math.max(1, Math.ceil(total / (V2_ROW_EM * em) - 0.02));
  k = Math.min(n, Math.max(k, Math.ceil(total / Math.max(1, maxRowWidth) - 0.02)));
  if (k === 1) return [widths.map((_, i) => i)];
  const rowW = (a: number, b: number) => {
    let w = 0;
    for (let i = a; i < b; i++) w += widths[i];
    return w + spaceW * (b - a - 1);
  };
  let best: number[] | null = null;
  let bestCost = Infinity;
  // enumerate split points (n is a lyric line: small)
  const cuts: number[] = [];
  const walk = (from: number, left: number) => {
    if (left === 1) {
      const bounds = [0, ...cuts, n];
      const ws = bounds.slice(1).map((b, i) => rowW(bounds[i], b));
      const mean = ws.reduce((a, b) => a + b, 0) / ws.length;
      let cost = 0;
      for (let i = 0; i < ws.length; i++) {
        cost += Math.abs(ws[i] - mean);
        if (i < ws.length - 1) cost += Math.max(0, ws[i] - ws[i + 1]) * 1.0;
        if (ws[i] > maxRowWidth) cost += (ws[i] - maxRowWidth) * 10;
      }
      if (cost < bestCost - 1e-9) {
        bestCost = cost;
        best = [...cuts];
      }
      return;
    }
    for (let c = from + 1; c <= n - left + 1; c++) {
      cuts.push(c);
      walk(c, left - 1);
      cuts.pop();
    }
  };
  if (n > 16) {
    // very long line: greedy fallback
    const out: number[][] = [];
    let cur: number[] = [];
    let w = 0;
    const target = total / k;
    widths.forEach((ww, i) => {
      if (cur.length && w + spaceW + ww > target * 1.08) {
        out.push(cur);
        cur = [];
        w = 0;
      }
      w += (cur.length ? spaceW : 0) + ww;
      cur.push(i);
    });
    if (cur.length) out.push(cur);
    return out;
  }
  walk(0, k);
  const bounds = [0, ...(best ?? []), n];
  return bounds.slice(1).map((b, i) => Array.from({ length: b - bounds[i] }, (_, j) => bounds[i] + j));
}

export interface FxPhrase {
  lineIndex: number;
  start: number;
  /** When the phrase is fully gone. */
  goneAt: number;
  /** 0 visible … 1 gone (exit animation progress). */
  exitT: number;
  visible: boolean;
}

/** Exit (fade + blur + expand) duration, measured: 3–4 frames at 30 fps. */
export const FX_EXIT_SEC = 0.12;
/** A phrase lingers this long after its last word when nothing follows straight away. */
export const FX_HOLD_SEC = 0.6;

/** The phrase on screen at `t` (the last line that has started), with its exit progress. */
export function findFxPhrase(lines: LyricLine[], t: number): FxPhrase {
  const none: FxPhrase = { lineIndex: -1, start: 0, goneAt: 0, exitT: 1, visible: false };
  if (!Array.isArray(lines) || !lines.length || !Number.isFinite(t)) return none;
  let idx = -1;
  let bestStart = -Infinity;
  let nextStart = Infinity;
  for (let i = 0; i < lines.length; i++) {
    const ls = lines[i]?.start;
    if (!Number.isFinite(ls)) continue;
    if (ls <= t) {
      if (ls >= bestStart) {
        bestStart = ls;
        idx = i;
      }
    } else if (ls < nextStart) nextStart = ls;
  }
  if (idx < 0) return none;
  const line = lines[idx];
  const toks = fxTokens(line);
  const lastWordEnd = toks.length ? Math.max(...toks.map((k) => k.end)) : line.start + 0.5;
  const end = Math.max(Number.isFinite(line.end) ? line.end : 0, lastWordEnd);
  const goneAt = Math.min(Number.isFinite(nextStart) ? nextStart - 0.02 : Infinity, end + FX_HOLD_SEC);
  if (t >= goneAt) return { lineIndex: idx, start: bestStart, goneAt, exitT: 1, visible: false };
  const exitDur = Math.min(FX_EXIT_SEC, Math.max(0.04, (goneAt - bestStart) * 0.25));
  const exitT = Math.max(0, Math.min(1, (t - (goneAt - exitDur)) / exitDur));
  return { lineIndex: idx, start: bestStart, goneAt, exitT, visible: true };
}

// ---------------------------------------------------------------------------------------------
// v1 motion curves
// ---------------------------------------------------------------------------------------------

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const easeOutCubic = (v: number) => 1 - Math.pow(1 - clamp01(v), 3);
const smooth = (v: number) => {
  const x = clamp01(v);
  return x * x * (3 - 2 * x);
};

/**
 * Letter spacing (em) of a v1 phrase `age` seconds after it starts, at expand 0..100 (60 =
 * reference). Fitted to the reference ("IGNORE ALL" ink width at 0.43 / 0.93 / 1.27 / 1.6 / 1.93 s):
 * -0.06 + 0.14·(1−e^(−age/0.6)) + 0.17·(1−e^(−age/3.5)) em. The exit adds a quick extra spread.
 */
export function v1Tracking(age: number, expand: number, exitT = 0): number {
  const a = Math.max(0, age);
  const k = Math.max(0, Math.min(100, expand)) / 60;
  const base = -0.06 + 0.14 * (1 - Math.exp(-a / 0.6)) + 0.17 * (1 - Math.exp(-a / 3.5));
  return base * k + easeOutCubic(exitT) * 0.07 * Math.max(0.3, k);
}

/** Bob period: two beats of the song when its tempo is known, else the reference's 0.87 s. */
export function fxBeatPeriod(bpm?: number): number {
  if (bpm && Number.isFinite(bpm) && bpm >= 60 && bpm <= 220) return 120 / bpm;
  return 0.87;
}

/** v1 vertical float in units of the frame height (±0.017 at motion 50). */
export function v1Bob(t: number, motion: number, speed: number, bpm?: number): number {
  const amp = 0.017 * (Math.max(0, Math.min(100, motion)) / 50);
  const period = fxBeatPeriod(bpm) / (Math.max(50, Math.min(200, speed)) / 100);
  return amp * Math.sin((2 * Math.PI * t) / period);
}

export interface FxWordLook {
  /** 0..1 opacity. */
  alpha: number;
  /** 0..1: 0 = landing colour, 1 = final colour. */
  color: number;
  /** 0..1 blur while landing / leaving. */
  blur: number;
  /** 0..1 glow amount. */
  glow: number;
}

/** v1 top-row word: lands half bright and tinted, white after ~0.15 s. */
export function v1TopWordLook(age: number): FxWordLook {
  if (age < 0) return { alpha: 0, color: 0, blur: 1, glow: 0 };
  const p = easeOutCubic(age / 0.16);
  return { alpha: 0.45 + 0.55 * p, color: p, blur: 0.6 * (1 - p), glow: 0.5 + 0.5 * p };
}

/** v1 bottom-row word: lands dark in its colour, brightens and glows up over ~0.4 s. */
export function v1BottomWordLook(age: number): FxWordLook {
  if (age < 0) return { alpha: 0, color: 0, blur: 1, glow: 0 };
  const p = smooth(age / 0.42);
  return { alpha: 0.35 + 0.65 * Math.min(1, p * 1.4), color: p, blur: 0.5 * (1 - easeOutCubic(age / 0.2)), glow: p };
}

/** v2 word: grey at ~45 % then white after ~0.25 s. */
export function v2WordLook(age: number): FxWordLook {
  if (age < 0) return { alpha: 0, color: 0, blur: 1, glow: 0 };
  const p = easeOutCubic(age / 0.26);
  return { alpha: 0.5 + 0.5 * p, color: p, blur: 0.35 * (1 - p), glow: p };
}

// ---------------------------------------------------------------------------------------------
// Procedural fractal ridges
// ---------------------------------------------------------------------------------------------

export function fxHash(a: number, b = 0, c = 0): number {
  let h = Math.imul((a | 0) ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ ((b | 0) + 0x632be5ab), 0xc2b2ae35);
  h = Math.imul(h ^ ((c | 0) + 0x27d4eb2f), 0x165667b1);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  return ((h >>> 0) % 1000003) / 1000003;
}

/** Smooth 1D value noise in [-1, 1]. */
export function noise1(x: number, seed: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * f * (f * (f * 6 - 15) + 10);
  const a = fxHash(i, seed) * 2 - 1;
  const b = fxHash(i + 1, seed) * 2 - 1;
  return a + (b - a) * u;
}

/** Ridged multifractal (1 − |noise|, squared, 4 octaves) in [0, 1]: sharp crests, soft valleys. */
export function ridgedFbm(x: number, seed: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  let weight = 1;
  for (let o = 0; o < octaves; o++) {
    let n = 1 - Math.abs(noise1(x * freq, seed + o * 131));
    n *= n;
    n *= weight;
    weight = clamp01(n * 2);
    sum += n * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.07;
  }
  return sum / norm;
}

/** Plain fbm in [-1, 1] (meander of a ridge seam). */
export function fbm1(x: number, seed: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += noise1(x * freq, seed + o * 71) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return sum / norm;
}

export interface FxRidge {
  /** Stable id (seed). */
  seed: number;
  /** Horizontal position of the seam in the text block, 0..1 of its width. */
  u: number;
  /** 0..1 envelope strength right now. */
  strength: number;
  /** Seconds since the ridge was born (drives its fractal evolution). */
  age: number;
}

/**
 * The ridges alive at `t` for a phrase that started at `phraseStart` (index `lineIndex`).
 * Each phrase gets 1–2 seams at seeded moments (0.25–1.1 s in), each lasting 0.6–1.6 s with
 * smooth 0.15 s fades, at seeded positions across the block. `amount` 0 disables them.
 */
export function fxRidgesAt(lineIndex: number, phraseStart: number, t: number, amount: number): FxRidge[] {
  if (amount <= 0 || lineIndex < 0) return [];
  const out: FxRidge[] = [];
  const count = amount >= 70 ? 2 : fxHash(lineIndex, 7) < 0.35 + amount / 200 ? (fxHash(lineIndex, 8) < amount / 100 ? 2 : 1) : 1;
  for (let k = 0; k < count; k++) {
    const seed = lineIndex * 17 + k * 5 + 3;
    const born = phraseStart + 0.25 + fxHash(seed, 1) * 0.85 + k * 0.45;
    const life = 0.6 + fxHash(seed, 2) * 1.0;
    const age = t - born;
    if (age < 0 || age > life) continue;
    const env = smooth(age / 0.15) * smooth((life - age) / 0.2);
    out.push({ seed, u: 0.12 + fxHash(seed, 3) * 0.76, strength: env * Math.min(1, amount / 55), age });
  }
  return out;
}

/**
 * Horizontal displacement (px) of the ridge at vertical position `y` (0..1 down the band) and
 * horizontal offset `dx` (px) from the seam centre, for a seam `widthPx` wide. A derivative-of-
 * gaussian profile pulls pixels into the seam from both sides (the thin sliced look), modulated
 * along the seam by a ridged fractal so it breaks into crests and gaps.
 */
export function ridgeDisplacement(ridge: FxRidge, y: number, dx: number, widthPx: number): number {
  const s = dx / Math.max(1, widthPx);
  const prof = s * Math.exp(-s * s * 0.9) * 1.6;
  const along = ridgedFbm(y * 3.2 + ridge.age * 0.9, ridge.seed);
  const amp = widthPx * 1.3 * (0.35 + along * 1.2);
  return -prof * amp * ridge.strength;
}

/** Seam meander: horizontal offset (px) of the seam centre at vertical position `y` (0..1). */
export function ridgeMeander(ridge: FxRidge, y: number, widthPx: number): number {
  return fbm1(y * 2.6 + ridge.age * 1.3, ridge.seed + 999) * widthPx * 1.4;
}

// ---------------------------------------------------------------------------------------------
// v2 card motion, flower motion
// ---------------------------------------------------------------------------------------------

export interface V2CardPose {
  /** Translation in units of frame width / height. */
  tx: number;
  ty: number;
  /** Rotations in radians. */
  rotX: number;
  rotY: number;
  rotZ: number;
  /** Cylindrical bow (−1..1): bends the rows into a gentle arc. */
  bend: number;
  /** Scale. */
  scale: number;
}

/**
 * The v2 text card pose at `t` (motion 0..100, 60 = reference). Sums of incommensurate sines so it
 * never visibly loops: bob ±3 % H at ~0.73 s, sway ±1.7 % W at ~1.1 s, rotateY ±11°, rotateX ±6°,
 * roll ±2.5°, and a slow bow.
 */
export function v2CardPose(t: number, motion: number, speed: number): V2CardPose {
  const m = Math.max(0, Math.min(100, motion)) / 60;
  const sp = Math.max(50, Math.min(200, speed)) / 100;
  const T = t * sp;
  const deg = Math.PI / 180;
  const w = (p: number, ph: number) => Math.sin((2 * Math.PI * T) / p + ph);
  return {
    tx: m * 0.017 * (0.75 * w(1.1, 0.4) + 0.25 * w(2.9, 1.7)),
    ty: m * 0.03 * (0.8 * w(0.73, 0) + 0.2 * w(1.9, 2.1)),
    rotY: m * 11 * deg * (0.7 * w(1.45, 0.9) + 0.3 * w(3.3, 0.2)),
    rotX: m * 6 * deg * (0.7 * w(1.17, 2.4) + 0.3 * w(2.6, 1.1)),
    rotZ: m * 2.5 * deg * (0.6 * w(1.9, 0.3) + 0.4 * w(4.1, 2.8)),
    bend: m * (0.6 * w(2.3, 1.3) + 0.4 * w(3.7, 0.5)),
    scale: 1 + m * 0.025 * w(2.1, 0.7),
  };
}

export interface FlowerPose {
  /** Centre in units of the frame (x of W, y of H). */
  cx: number;
  cy: number;
  /** Diameter in units of H. */
  size: number;
  rot: number;
  alpha: number;
  /** 0..1 warp phase driver. */
  time: number;
}

/**
 * Pose of flower `i` (0 = the main one). The main flower sits at (0.705 W, 0.5 H) and is ~0.56 H
 * across at size 50; it breathes ±6 % every ~2.1 s, sways a little, and grows / fades in over the
 * first 0.5 s of the video. Extra flowers (density) are smaller, seeded around it and behind it.
 */
export function flowerPose(i: number, t: number, s: IlhamFxSettings, aspect: number, introT: number): FlowerPose {
  const sp = s.speed / 100;
  const T = t * sp;
  const sizeK = 0.66 * (0.55 + (s.flowerSize / 100) * 0.9);
  const side = s.flowerSide === 'left' ? -1 : 1;
  const intro = easeOutCubic(introT);
  if (i === 0) {
    return {
      cx: (aspect >= 1 ? 0.5 + side * 0.205 : 0.5 + side * 0.12) + 0.004 * Math.sin((2 * Math.PI * T) / 3.1),
      cy: 0.5 + 0.008 * Math.sin((2 * Math.PI * T) / 2.6 + 1.2),
      size: sizeK * (aspect >= 1 ? 1 : 0.8) * (1 + 0.06 * Math.sin((2 * Math.PI * T) / 2.1 + 0.4)) * (0.9 + 0.1 * intro),
      rot: 0.05 * Math.sin((2 * Math.PI * T) / 4.3),
      alpha: intro,
      time: T,
    };
  }
  const a = fxHash(i, 41) * Math.PI * 2;
  const r = 0.16 + fxHash(i, 42) * 0.14;
  const main = flowerPose(0, t, s, aspect, introT);
  return {
    cx: main.cx + (Math.cos(a) * r) / Math.max(0.6, aspect),
    cy: main.cy + Math.sin(a) * r * 1.2,
    size: main.size * (0.32 + fxHash(i, 43) * 0.2) * (1 + 0.05 * Math.sin((2 * Math.PI * T) / (1.7 + i * 0.3) + i)),
    rot: fxHash(i, 44) * Math.PI * 2 + 0.08 * Math.sin((2 * Math.PI * T) / (3 + i)),
    alpha: intro * 0.85,
    time: T + i * 1.7,
  };
}

/** Fade in from black over the first `dur` seconds (reference: ~0.3 s). */
export function fxIntroFade(t: number, dur = 0.3): number {
  return smooth(t / dur);
}
