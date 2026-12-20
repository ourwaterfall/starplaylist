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
 *  - Text expand: the phrase lands and holds for a moment, then the words expand out on a smooth
 *    ease-in / ease-out and settle (no continuous growth), then spread out (accelerating, ~0.35 s)
 *    just before the phrase leaves, fading out over the user's Fade-out time (0–0.8 s).
 *    Layout is a closed-form function of time (no per-frame re-layout), drawn at sub-pixel positions.
 *  - Words land with the colour fade (measured frame by frame): a top-row word lands in the accent
 *    colour and turns white in ~0.2 s; a bottom-row word lands deep and saturated, is full colour
 *    after ~0.1 s and keeps warming for ~0.4 s.
 *  - The block stays still (the float was removed on request).
 *  - Soft light blobs and fine specks drift inside the letters of the colour row.
 *  - Procedural fractal ridges: thin vertical "glass" seams with a ridged-fractal meander that
 *    slice through the letters, smear them sideways and catch a bright edge, then dissolve.
 *  - A phrase leaves ~0.2 s before the next one starts. Frame fades in from black at the start.
 *
 * ilham v2 flower (two reference clips: blue lily, white lotus)
 *  - Bold calligraphic serif (Mickten, condensed), left aligned in short stacked rows at ~0.12 W,
 *    each row starting with a capital; white with a soft white glow; words fade grey → white.
 *  - Text motion is the reference's own, recovered by tracking the text block frame by frame
 *    (homography per frame, 1,100 frames over both clips) and fitted with two periods, 0.741 s
 *    (bob) and 1.132 s (perspective turn / sway), on the media clock: see V2_MOTION.
 *  - A large glowing flower on the right (centre 0.705 W / 0.5 H, ~0.56 H tall) breathes
 *    (±6 %, ~2.1 s), sways and its petals warp gently; it fades / grows in at the start.
 *
 * Everything is a deterministic function of the media time so preview and export match.
 */
import type { IlhamFxSettings, LyricLine, LyricStyleConfig } from '../types/studio';

import { FRACTAL_RIDGES_DEFAULTS, normalizeFractalRidges } from './fractalRidges';

export type { IlhamFxSettings, IlhamFxFlowerKind } from '../types/studio';

export const ILHAM_V1_GLOW_DEFAULTS: IlhamFxSettings = {
  textColor: '#FFFFFF',
  accentColor: '#2F7BFF',
  glow: 70,
  glowSize: 50,
  expand: 60,
  speed: 100,
  ridges: 55,
  particles: 35,
  bgDim: 30,
  bgDesat: 0,
  flower: 'lily',
  flowerSize: 50,
  flowerCount: 1,
  flowerWarp: 45,
  flowerSide: 'right',
  fractal: FRACTAL_RIDGES_DEFAULTS,
  fadeOut: 0.3,
  bgMediaId: '',
  bgMediaKind: '',
  bgMediaName: '',
};

export const ILHAM_V2_DEFAULTS: IlhamFxSettings = {
  ...ILHAM_V1_GLOW_DEFAULTS,
  accentColor: '#2F5BFF',
  glow: 55,
  glowSize: 40,
  expand: 0,
  ridges: 30,
  particles: 0,
  bgDim: 30,
  bgDesat: 0,
  fractal: { ...FRACTAL_RIDGES_DEFAULTS, enabled: false },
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
    speed: clampN(r.speed, 50, 200, d.speed),
    ridges: clampN(r.ridges, 0, 100, d.ridges),
    particles: clampN(r.particles, 0, 100, d.particles),
    bgDim: clampN(r.bgDim, 0, 100, d.bgDim),
    bgDesat: clampN(r.bgDesat, 0, 100, d.bgDesat),
    flower: r.flower === 'lotus' ? 'lotus' : r.flower === 'lily' ? 'lily' : d.flower,
    flowerSize: clampN(r.flowerSize, 0, 100, d.flowerSize),
    flowerCount: Math.round(clampN(r.flowerCount, 1, 5, d.flowerCount)),
    flowerWarp: clampN(r.flowerWarp, 0, 100, d.flowerWarp),
    flowerSide: r.flowerSide === 'left' ? 'left' : r.flowerSide === 'right' ? 'right' : d.flowerSide,
    fractal: r.fractal ? normalizeFractalRidges(r.fractal, d.fractal) : d.fractal,
    fadeOut: Math.round(clampN(r.fadeOut, 0, FX_FADE_OUT_MAX_SEC, d.fadeOut) * 100) / 100,
    bgMediaId: typeof r.bgMediaId === 'string' ? r.bgMediaId.slice(0, 80) : '',
    bgMediaKind: r.bgMediaKind === 'video' || r.bgMediaKind === 'gif' ? r.bgMediaKind : '',
    bgMediaName: typeof r.bgMediaName === 'string' ? r.bgMediaName.slice(0, 120) : '',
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
  /** 0 visible … 1 gone (exit animation progress over FX_EXIT_SEC). */
  exitT: number;
  /** Seconds left until the phrase is gone (Infinity when not visible). */
  timeLeft: number;
  visible: boolean;
}

/** Exit (accelerating spread, then a cut) duration, measured on the reference: ~0.4 s. */
export const FX_EXIT_SEC = 0.35;
/** A phrase lingers this long after its last word when nothing follows straight away. */
export const FX_HOLD_SEC = 0.6;
/** The reference leaves the frame empty for ~0.2 s (6–7 frames) between phrases. */
export const FX_PHRASE_GAP_SEC = 0.2;
/** Lyric text fade-out control: 0 (cut) to 0.8 s, in 0.05 s steps; 0.3 s by default. */
export const FX_FADE_OUT_MAX_SEC = 0.8;
export const FX_FADE_OUT_STEP_SEC = 0.05;

/**
 * Opacity of a phrase's text as it leaves: 1 until `fadeSec` before it is gone, then a smooth
 * (ease-in-out) fade to 0 exactly when it is gone. `fadeSec` 0 = a clean cut. On short phrases the
 * fade is capped at half the phrase so the words are fully up before they start to fade.
 */
export function fxFadeOutAlpha(timeLeft: number, fadeSec: number, phraseLen = Infinity): number {
  if (!Number.isFinite(timeLeft)) return 1;
  const f = Math.min(Math.max(0, Math.min(FX_FADE_OUT_MAX_SEC, Number.isFinite(fadeSec) ? fadeSec : 0)), Math.max(0, phraseLen) * 0.5);
  if (f <= 1e-6) return timeLeft > 0 ? 1 : 0;
  const x = clamp01(timeLeft / f);
  return x * x * (3 - 2 * x);
}

/** The phrase on screen at `t` (the last line that has started), with its exit progress. */
export function findFxPhrase(lines: LyricLine[], t: number): FxPhrase {
  const none: FxPhrase = { lineIndex: -1, start: 0, goneAt: 0, exitT: 1, timeLeft: Infinity, visible: false };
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
  const lastWordStart = toks.length ? Math.max(...toks.map((k) => k.start)) : line.start;
  const end = Math.max(Number.isFinite(line.end) ? line.end : 0, lastWordEnd);
  let cut = Infinity;
  if (Number.isFinite(nextStart)) {
    // Leave a short empty gap before the next phrase, unless that would cut the last word short.
    cut = nextStart - FX_PHRASE_GAP_SEC;
    if (cut < lastWordStart + 0.35) cut = nextStart - 0.02;
  }
  const goneAt = Math.min(cut, end + FX_HOLD_SEC);
  if (t >= goneAt) return { lineIndex: idx, start: bestStart, goneAt, exitT: 1, timeLeft: 0, visible: false };
  const exitDur = Math.min(FX_EXIT_SEC, Math.max(0.04, (goneAt - bestStart) * 0.3));
  const exitT = Math.max(0, Math.min(1, (t - (goneAt - exitDur)) / exitDur));
  return { lineIndex: idx, start: bestStart, goneAt, exitT, timeLeft: goneAt - t, visible: true };
}

// ---------------------------------------------------------------------------------------------
// v1 motion curves (all closed-form in time: smooth at any frame rate, no stepping)
// ---------------------------------------------------------------------------------------------

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const smooth = (v: number) => {
  const x = clamp01(v);
  return x * x * (3 - 2 * x);
};
/** 1 − e^(−x/τ), 0 for x ≤ 0. */
const easeOutCubic = (v: number) => 1 - Math.pow(1 - clamp01(v), 3);
const rise = (x: number, tau: number) => (x <= 0 ? 0 : 1 - Math.exp(-x / tau));

/**
 * Letter-spacing curve (em). The text no longer expands the whole time it is up: it lands and
 * holds still for `hold` seconds, then the words expand out by `amount` over `dur` seconds on a
 * smootherstep ease (zero speed and zero acceleration at the start and at the end, so it eases in
 * without a pop and settles without a stop), then stays put.
 */
export const V1_TRACK = { base: -0.07, hold: 0.3, dur: 1.1, amount: 0.2 } as const;
/** Exit spread: up to +0.1 em over the last FX_EXIT_SEC, easing in (cubic) and accelerating into the cut. */
export const V1_EXIT_TRACK = { amount: 0.1 } as const;

/** Smootherstep 0..1 (C2: no jump in speed or acceleration at either end). */
export function smootherStep(v: number): number {
  const x = clamp01(v);
  return x * x * x * (x * (x * 6 - 15) + 10);
}

/**
 * Letter spacing (em) of a v1 phrase `age` seconds after it starts, at expand 0..100 (60 = the
 * reference amount). Hold → eased expand → settle (see V1_TRACK). `timeLeft` is the time until the
 * phrase cuts away: over the last FX_EXIT_SEC the letters spread out, starting at zero speed and
 * accelerating into the cut. Smooth everywhere.
 */
export function v1Tracking(age: number, expand: number, timeLeft = Infinity): number {
  const a = Math.max(0, age);
  const k = Math.max(0, Math.min(100, expand)) / 60;
  const T = V1_TRACK;
  const base = T.base + T.amount * smootherStep((a - T.hold) / T.dur);
  let exit = 0;
  if (Number.isFinite(timeLeft) && timeLeft < FX_EXIT_SEC) {
    const x = clamp01(1 - Math.max(0, timeLeft) / FX_EXIT_SEC);
    exit = V1_EXIT_TRACK.amount * x * x * x;
  }
  return base * k + exit * Math.max(0.3, k);
}

/** v1 exit opacity: the user's fade-out (0–0.8 s, smooth) into the moment the phrase is gone. */
export function v1ExitAlpha(timeLeft: number, fadeSec = ILHAM_V1_GLOW_DEFAULTS.fadeOut, phraseLen = Infinity): number {
  return fxFadeOutAlpha(timeLeft, fadeSec, phraseLen);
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

/**
 * v1 top-row word, measured on the reference (core colour of "I'D" per frame at 30 fps): it lands
 * in the accent colour at ~half opacity and turns white along 1 − e^(−age/0.07)
 * ((132,181,254) → (168,210,255) → (191,226,255) → (218,241,255) → (240,252,255) for blue).
 */
export function v1TopWordLook(age: number): FxWordLook {
  if (age < 0) return { alpha: 0, color: 0, blur: 1, glow: 0 };
  const alpha = rise(age + 0.004, 0.022);
  const color = rise(age - 0.012, 0.07);
  return { alpha, color, blur: 0.35 * (1 - rise(age, 0.03)), glow: 1 - 0.55 * color };
}

/**
 * v1 bottom-row word: lands deep and saturated ((24,51,103) → (9,66,175) → (9,90,253) at 30 fps),
 * is at full strength after ~0.1 s, then keeps warming towards the accent over ~0.4 s.
 */
export function v1BottomWordLook(age: number): FxWordLook {
  if (age < 0) return { alpha: 0, color: 0, blur: 1, glow: 0 };
  const alpha = rise(age + 0.004, 0.032);
  return { alpha, color: rise(age - 0.03, 0.16), blur: 0.3 * (1 - rise(age, 0.035)), glow: rise(age, 0.06) };
}

/** v2 word: grey at ~45 % then white after ~0.25 s. */
export function v2WordLook(age: number): FxWordLook {
  if (age < 0) return { alpha: 0, color: 0, blur: 1, glow: 0 };
  const p = 1 - Math.pow(1 - clamp01(age / 0.26), 3);
  return { alpha: 0.5 + 0.5 * p, color: p, blur: 0.35 * (1 - p), glow: p };
}

/**
 * v1 colour-row particles (deterministic, on the media clock so they never jump between phrases):
 * soft light blobs ~0.2–0.5 em that drift right through the glyphs and breathe, plus fine specks
 * that twinkle. Positions are in em relative to the row's left edge / cap top; `spanEm` is the
 * row width in em. `amount` 0..100 (60 = reference).
 */
export interface FxParticle {
  x: number;
  y: number;
  r: number;
  alpha: number;
  speck: boolean;
}

export function v1Particles(t: number, spanEm: number, amount: number, seed = 0): FxParticle[] {
  if (amount <= 0 || !(spanEm > 0)) return [];
  const k = Math.min(100, amount) / 60;
  const out: FxParticle[] = [];
  const span = spanEm + 1.2;
  const blobs = Math.max(1, Math.round(spanEm * 1.15 * Math.min(1.6, k)));
  for (let i = 0; i < blobs; i++) {
    const h = (n: number) => fxHash(seed * 131 + i, n + 11);
    const vx = 0.35 + 0.55 * h(2); // em / s, drifting right
    const x = ((h(1) * span + vx * t) % span) - 0.6;
    const y = 0.15 + 0.7 * h(3) + 0.12 * Math.sin(t * (0.6 + 0.9 * h(4)) + h(5) * 6.283);
    const r = 0.17 + 0.3 * h(6);
    const breathe = 0.55 + 0.45 * Math.sin(t * (1.1 + 1.6 * h(7)) + h(8) * 6.283);
    out.push({ x, y, r, alpha: Math.min(1, (0.3 + 0.3 * h(9)) * breathe * Math.min(1.4, k)), speck: false });
  }
  const specks = Math.round(spanEm * 5 * Math.min(1.6, k));
  for (let i = 0; i < specks; i++) {
    const h = (n: number) => fxHash(seed * 977 + i, n + 51);
    const vx = 0.1 + 0.25 * h(2);
    const vy = -(0.05 + 0.12 * h(3));
    const x = ((h(1) * span + vx * t) % span) - 0.6;
    const y = ((((h(4) + vy * t) % 1) + 1) % 1) * 1.1 - 0.05;
    const tw = Math.max(0, Math.sin(t * (2.2 + 3.5 * h(5)) + h(6) * 6.283));
    out.push({ x, y, r: 0.012 + 0.02 * h(7), alpha: Math.min(1, tw * tw * (0.5 + 0.5 * h(8)) * Math.min(1.3, k)), speck: true });
  }
  return out;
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

/**
 * The v2 text motion, measured on the reference (white lotus clip, 1280x720 @ 30 fps): the text
 * block was tracked frame by frame (ECC homography, 700+ frames over 12 phrases), each frame's
 * homography decomposed around the block centre in units of the frame height, and each parameter
 * fitted with the same two periods on the media clock (continuous across phrases):
 *   A = 0.7411 s (vertical bob) and B = 1.1323 s (perspective turn, sway, roll and shear),
 * fundamental and 2nd harmonic. Per parameter: [A1 sin, A1 cos, A2 sin, A2 cos, B1 sin, B1 cos,
 * B2 sin, B2 cos]. tx / ty in frame heights, sx / sy scale offsets, rz radians, k shear,
 * gx / gy projective terms (per frame height). R² of the fit: ty 0.92, tx 0.76, sx 0.71.
 */
export const V2_MOTION = {
  periods: [0.7411, 1.1323] as const,
  tx: [-0.00031, -0.00004, 0.00015, 0.00004, -0.00924, 0.00769, -0.00023, 0.00044],
  ty: [-0.01444, 0.01077, 0.00019, 0.00019, -0.01138, -0.00058, 0.00005, -0.00000],
  sx: [0.00002, -0.00095, 0.00149, -0.00054, -0.03630, -0.02179, -0.00228, -0.00191],
  sy: [-0.00945, -0.00109, 0.00128, 0.00191, 0.02257, 0.01346, 0.00585, 0.00050],
  rz: [0.00267, -0.00076, 0.00106, 0.00022, -0.01647, -0.01428, -0.00235, -0.00437],
  k: [0.00090, -0.00037, 0.00216, 0.00194, 0.04439, 0.02748, 0.00811, -0.00112],
  gx: [0.00094, 0.01249, -0.00260, -0.00037, -0.02276, 0.04649, 0.00110, -0.00379],
  gy: [-0.00197, 0.01690, -0.00886, -0.01238, 0.05896, -0.23190, -0.02377, 0.00700],
} as const;

export interface V2Pose {
  tx: number;
  ty: number;
  sx: number;
  sy: number;
  rz: number;
  k: number;
  gx: number;
  gy: number;
}

const V2_KEYS = ['tx', 'ty', 'sx', 'sy', 'rz', 'k', 'gx', 'gy'] as const;

/** The reference's text pose at media time `t` (seconds). Smooth, deterministic, never loops visibly. */
export function v2Pose(t: number): V2Pose {
  const T = Number.isFinite(t) ? t : 0;
  const trig: number[] = [];
  for (const per of V2_MOTION.periods) {
    for (let h = 1; h <= 2; h++) {
      const w = (2 * Math.PI * h * T) / per;
      trig.push(Math.sin(w), Math.cos(w));
    }
  }
  const out = {} as Record<(typeof V2_KEYS)[number], number>;
  for (const key of V2_KEYS) {
    const c = V2_MOTION[key];
    let v = 0;
    for (let i = 0; i < 8; i++) v += c[i] * trig[i];
    out[key] = v;
  }
  return { ...out, sx: 1 + out.sx, sy: 1 + out.sy };
}

/**
 * 3x3 homography (row-major) for the pose: maps a point of the flat text block, relative to the
 * block centre and in frame heights, to its place on screen (same units).
 */
export function v2Homography(p: V2Pose): number[] {
  const c = Math.cos(p.rz);
  const s = Math.sin(p.rz);
  const a = c * p.sx;
  const b = c * p.k - s * p.sy;
  const d = s * p.sx;
  const e = s * p.k + c * p.sy;
  return [a, b, p.tx, d, e, p.ty, p.gx, p.gy, 1];
}

/** Applies a row-major homography to (x, y). */
export function applyHomography(h: number[], x: number, y: number): [number, number] {
  const w = h[6] * x + h[7] * y + h[8];
  const iw = Math.abs(w) < 1e-6 ? 1e6 : 1 / w;
  return [(h[0] * x + h[1] * y + h[2]) * iw, (h[3] * x + h[4] * y + h[5]) * iw];
}

/** Sentence case per displayed row: the first letter of the row's first word becomes a capital. */
export function capitalizeFirst(word: string): string {
  const chars = Array.from(word);
  const i = chars.findIndex((ch) => /\p{L}/u.test(ch));
  if (i < 0) return word;
  chars[i] = chars[i].toLocaleUpperCase();
  return chars.join('');
}

/**
 * Capitalises the first word of every displayed row (rows are lists of word indices). Returns a
 * new array; words that do not start a row are left as typed.
 */
export function capitalizeRowStarts(words: string[], rows: number[][]): string[] {
  const out = words.slice();
  for (const r of rows) if (r.length && r[0] >= 0 && r[0] < out.length) out[r[0]] = capitalizeFirst(out[r[0]]);
  return out;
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
