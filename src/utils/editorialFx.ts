/**
 * Primo v1 (editorial) + riri v4 lyric effects (2026-12-29), settings in ONE top-level field
 * `style.editorialFx` (Firestore 80-key style cap). Pure (no DOM): the drawing is in canvasRenderer's
 * editorial engine, which both styles share.
 *
 * Measured on the user's clips (work/frames/dec29):
 *  - Primo v1 (1000039826, 960x720 @ 30 fps): each word FADES IN as it is sung (about 0.27 s, from about
 *    a quarter strength), the whole line fades out over about 0.25 s before the next line's colours flip;
 *    a narrow white chrome glint sweeps across the words (on top of a light top-to-bottom sheen);
 *    rows centred, row pitch 14.9 % of the frame height (the old size was about half of that).
 *  - riri v4 (1000039829 / 1000039830, 1440x1080 and 960x720 @ 30 fps): the whole line shows at once as
 *    an OUTLINE (the letters' edges only, in the text colour) and each word FILLS IN as it is sung
 *    (about 0.27 s); every letter has a soft drop shadow down-right (an embossed look); the first word of
 *    a line starts with a capital ("When you", "Would your"), the rest lower case; Berkshire Swash; the
 *    line fades out over about 0.2 s and the next one lands on the swapped colours; an outlined planet
 *    spins at the bottom middle; the whole frame gently warps (fractal warp) and the block floats.
 *  - riri v4 glint (2026-12-29, re-measured frame by frame on 1000039829 at 1440x1080): ONE straight
 *    diagonal white band crosses the whole block, its line leaning like "/" at 52.4 degrees from upright
 *    (x + 1.30 * y = const), about 40 px wide across the band (soft edges, pure white core), travelling
 *    at ~705 px/s = 0.49 frame widths a second (sweepSec 2.0), starting 0.60 - 0.90 s after the line
 *    appears and scheduled backward so it always leaves the block just before the line fades out (about
 *    0.3 s before the next line arrives).
 */
import type { LyricAnimationStyle, LyricStyleConfig } from '../types/studio';

export type EdFxSweep = 'off' | 'line' | 'word' | 'both' | 'read';
/** Capital mode: off (as typed), first word of each line, every word, or all lowercase. */
export type EdFxCapFirst = 'off' | 'line' | 'every' | 'lower';
export type EdFxFillMode = 'fade' | 'wipe';

export interface EditorialFxSettings {
  v: 1;
  /** Words fade in as they are sung (Primo v1 reference). */
  fadeIn: boolean;
  /** Fade-in time, s. */
  fadeInSec: number;
  /** Strength a word starts its fade at, %. */
  fadeFrom: number;
  /** The line fades out over this long before the next one, s (0 = cut). */
  fadeOutSec: number;
  /** riri v4: the whole line shows as an outline and each word fills in as it is sung. */
  fill: boolean;
  fillMode: EdFxFillMode;
  /** Fill-in time, s. */
  fillSec: number;
  /** Strength of the waiting words' outline, %. */
  ghost: number;
  /** Outline thickness, % of the default. */
  ghostWidth: number;
  /** Light sweep: a white glint across the line, across each word as it lands, or both. */
  sweep: EdFxSweep;
  /** Glint strength, %. */
  sweepStrength: number;
  /** Glint width, % of the default. */
  sweepWidth: number;
  /** How long a glint takes to cross, s. */
  sweepSec: number;
  /** Soft drop shadow down-right on every letter (embossed), % (0 = off). */
  emboss: number;
  /** Light top-to-bottom sheen on the letters, % (0 = flat colour). */
  sheen: number;
  /** Font A / font B (a font family as the font picker names it; '' = the style's font). */
  fontA: string;
  fontB: string;
  /** Switch between font A and font B every time the colours invert. */
  fontSwitch: boolean;
  /** Capital first letter: off, the first word of each line, or every word. */
  capFirst: EdFxCapFirst;
  /** Bottom symbol turns in 3D (around its upright axis) instead of spinning flat. */
  symbol3d: boolean;
  /** Bottom symbol drawn as an outline. */
  symbolOutline: boolean;
  /** Bottom symbol height on screen, % from the top. */
  symbolY: number;
  /** Text float: the whole block drifts gently (a hand-held wobble, never a shake), 0 = still. */
  float: number;
  /** Capital letters on font B (inverted) lines: off, the first word, or every word (riri v4: every). */
  capFontB: EdFxCapFirst | 'same';
  /** At most this many rows a screen (1 - 3); a longer line widens, then shrinks to fit. */
  maxRows: number;
  /** The line glint crosses again every this many s (0 = once a line). */
  sweepEvery: number;
}

const BASE: EditorialFxSettings = {
  v: 1,
  fadeIn: true,
  fadeInSec: 0.27,
  fadeFrom: 25,
  fadeOutSec: 0.25,
  fill: false,
  fillMode: 'fade',
  fillSec: 0.27,
  ghost: 70,
  ghostWidth: 100,
  sweep: 'both',
  sweepStrength: 100,
  sweepWidth: 100,
  sweepSec: 0.55,
  emboss: 0,
  sheen: 35,
  fontA: '',
  fontB: '',
  fontSwitch: false,
  capFirst: 'off',
  symbol3d: false,
  symbolOutline: false,
  symbolY: 91,
  float: 0,
  capFontB: 'same',
  maxRows: 3,
  sweepEvery: 0,
};

/** Primo v1 (editorial) defaults: fade in + glint, measured on 1000039826. */
export const EDITORIAL_FX_DEFAULTS: EditorialFxSettings = { ...BASE };

/** riri v4 defaults: outline -> fill in, embossed Berkshire Swash, font switch on invert, capital first word. */
export const RIRI4_FX_DEFAULTS: EditorialFxSettings = {
  ...BASE,
  fadeIn: false,
  fill: true,
  fadeOutSec: 0.2,
  // 2026-12-29 (the user: "it's only showing on each word and not sweeping across all the words"): one
  // diagonal glint crosses the whole block, again and again, as in 1000039830
  // 2026-12-29 v3 (the user: "the light sweep angle is still incorrectly and needs to be brighter ...
  // and the light sweep should finish before it moves on to the next line"; re-measured on 1000039829):
  // ONE straight white band across the whole block, leaning like "/" at 52.4 degrees from upright
  // (x + 1.30 * y = const - the old 78 degree near-upright per-row glint was wrong), pure white core
  // (sweepStrength 100 = full white over the cream letters), moving 0.49 frame widths a second
  // (sweepSec 2.0 = the time it takes to cross one frame width, 705 px/s at 1440 wide). readGlintPlan
  // schedules it backward from the fade-out, so it always finishes before the line moves on (0.60 - 0.90 s
  // after the line appears on the reference lines).
  sweep: 'read',
  sweepSec: 2,
  sweepEvery: 0,
  sweepWidth: 100,
  // the block rocks diagonally back and forth, ~1.5 times a second, ~0.35 % of the height
  float: 50,
  // "the mickten font ... each first letter capital for all the lyrics words"
  capFontB: 'every',
  emboss: 60,
  sheen: 30,
  fontA: 'Berkshire Swash',
  fontB: 'Mickten',
  fontSwitch: true,
  // 2026-12-29 (the user: "when on Berkshire swash it should have all lowercase letters"): font A lines are
  // all lowercase; the Mickten (font B) lines keep every word capitalised (capFontB 'every').
  capFirst: 'lower',
  // the reference planet spins flat with its moon orbiting the ring (no edge-on 3D flip)
  symbol3d: false,
  symbolOutline: true,
  symbolY: 92,
};

export const EDFX_RANGES = {
  fadeInSec: [0.05, 1.5, 0.01],
  fadeFrom: [0, 90, 1],
  fadeOutSec: [0, 1, 0.01],
  fillSec: [0.05, 1.5, 0.01],
  ghost: [0, 100, 1],
  ghostWidth: [30, 300, 5],
  sweepStrength: [0, 200, 5],
  sweepWidth: [30, 300, 5],
  sweepSec: [0.2, 2.5, 0.05],
  emboss: [0, 100, 1],
  sheen: [0, 100, 1],
  symbolY: [60, 97, 0.5],
  float: [0, 100, 1],
  maxRows: [1, 3, 1],
  sweepEvery: [0, 6, 0.05],
} as const;

/** Styles drawn by the editorial engine (Primo v1 and riri v4). */
export const EDITORIAL_ENGINE_STYLES: readonly LyricAnimationStyle[] = ['editorial', 'riri-v4'];
export const isEditorialEngine = (id: string | undefined): boolean => id === 'editorial' || id === 'riri-v4';

export function editorialFxDefaults(styleId: string | undefined): EditorialFxSettings {
  return styleId === 'riri-v4' ? RIRI4_FX_DEFAULTS : EDITORIAL_FX_DEFAULTS;
}

const num = (v: unknown, d: number, r: readonly [number, number, number]) => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : d;
  return Math.min(r[1], Math.max(r[0], n));
};
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
const pick = <T extends string>(v: unknown, opts: readonly T[], d: T): T => (opts.includes(v as T) ? (v as T) : d);
const str = (v: unknown, d: string) => (typeof v === 'string' ? v.slice(0, 80) : d);

/** Normalised settings for a style (missing / bad values = that style's defaults). */
export function editorialFxSettings(raw: unknown, styleId?: string): EditorialFxSettings {
  const D = editorialFxDefaults(styleId);
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const R = EDFX_RANGES;
  return {
    v: 1,
    fadeIn: bool(r.fadeIn, D.fadeIn),
    fadeInSec: num(r.fadeInSec, D.fadeInSec, R.fadeInSec),
    fadeFrom: num(r.fadeFrom, D.fadeFrom, R.fadeFrom),
    fadeOutSec: num(r.fadeOutSec, D.fadeOutSec, R.fadeOutSec),
    fill: bool(r.fill, D.fill),
    fillMode: pick(r.fillMode, ['fade', 'wipe'] as const, D.fillMode),
    fillSec: num(r.fillSec, D.fillSec, R.fillSec),
    ghost: num(r.ghost, D.ghost, R.ghost),
    ghostWidth: num(r.ghostWidth, D.ghostWidth, R.ghostWidth),
    sweep: pick(r.sweep, ['off', 'line', 'word', 'both', 'read'] as const, D.sweep),
    sweepStrength: num(r.sweepStrength, D.sweepStrength, R.sweepStrength),
    sweepWidth: num(r.sweepWidth, D.sweepWidth, R.sweepWidth),
    sweepSec: num(r.sweepSec, D.sweepSec, R.sweepSec),
    emboss: num(r.emboss, D.emboss, R.emboss),
    sheen: num(r.sheen, D.sheen, R.sheen),
    fontA: str(r.fontA, D.fontA),
    fontB: str(r.fontB, D.fontB),
    fontSwitch: bool(r.fontSwitch, D.fontSwitch),
    capFirst: pick(r.capFirst, ['off', 'line', 'every', 'lower'] as const, D.capFirst),
    symbol3d: bool(r.symbol3d, D.symbol3d),
    symbolOutline: bool(r.symbolOutline, D.symbolOutline),
    symbolY: num(r.symbolY, D.symbolY, R.symbolY),
    float: num(r.float, D.float, R.float),
    capFontB: pick(r.capFontB, ['same', 'off', 'line', 'every'] as const, D.capFontB),
    maxRows: Math.round(num(r.maxRows, D.maxRows, R.maxRows)),
    sweepEvery: num(r.sweepEvery, D.sweepEvery, R.sweepEvery),
  };
}

export const styleEditorialFx = (style: Pick<LyricStyleConfig, 'animationStyle'> & { editorialFx?: unknown }) =>
  editorialFxSettings(style.editorialFx, style.animationStyle);

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (x: number) => {
  const q = clamp01(x);
  return q * q * (3 - 2 * q);
};

/**
 * A word's fill / fade state at `t`: 0 = waiting (not sung yet), 1 = fully in. `start` = the word's start.
 * Smoothstep over the fade (fill) time, so it eases in and out of the change (no pop).
 */
export function wordInAt(t: number, start: number, sec: number): number {
  if (t < start) return 0;
  return smooth((t - start) / Math.max(0.01, sec));
}

/** Alpha of a word with Fade in on: fadeFrom -> 1 over fadeInSec from its start; 0 before. */
export function fadeInAlpha(fx: Pick<EditorialFxSettings, 'fadeIn' | 'fadeInSec' | 'fadeFrom'>, t: number, start: number): number {
  if (t < start) return 0;
  if (!fx.fadeIn) return 1;
  const a0 = fx.fadeFrom / 100;
  return a0 + (1 - a0) * wordInAt(t, start, fx.fadeInSec);
}

/** The whole line's fade-out multiplier near its end (1 = full, 0 = gone at `end`). */
export function lineFadeOut(fadeOutSec: number, t: number, end: number, lineDur: number): number {
  if (fadeOutSec <= 0) return 1;
  const d = Math.min(fadeOutSec, Math.max(0.04, lineDur * 0.3));
  return smooth((end - t) / d);
}

/** Glint position across a span, 0..1 (eased), or null when no glint is crossing at `t`. */
export function glintProgress(t: number, start: number, sec: number): number | null {
  const x = (t - start) / Math.max(0.05, sec);
  if (x < 0 || x > 1) return null;
  return 0.5 - 0.5 * Math.cos(Math.PI * x);
}

/** Repeating glint: progress of the crossing under way at `t` (every `every` s from `start`), else null. */
export function repeatGlintProgress(t: number, start: number, sec: number, every: number): number | null {
  if (t < start) return null;
  if (!(every > 0)) return glintProgress(t, start, sec);
  const period = Math.max(sec + 0.05, every);
  return glintProgress(t, start + Math.floor((t - start) / period) * period, sec);
}

/**
 * Text float at `t`: a slow drift of the whole block (px offsets in frame px for a frame `h` high, and a
 * tiny turn in radians). Sums of slow incommensurate sines (0.5 - 1.3 Hz): smooth, never a jitter.
 */
export function textFloat(t: number, amount: number, h: number): { dx: number; dy: number; rot: number } {
  const k = Math.max(0, amount) / 50;
  if (k <= 0) return { dx: 0, dy: 0, rot: 0 };
  // 2026-12-29 v2, measured on 1000039830 (960 x 720, 30 fps): the block rocks back and forth along a
  // diagonal (down-right <-> up-left) about 1.5 times a second: +-2.2 px across, +-2.5 px up / down
  const TAU = Math.PI * 2;
  const ph = TAU * FLOAT_HZ * t;
  const dx = h * 0.0031 * k * Math.sin(ph);
  const dy = h * 0.0035 * k * Math.sin(ph + 0.22);
  return { dx, dy, rot: 0 };
}

/** Text float rate, Hz (1000039830: one back-and-forth every ~0.65 s). */
export const FLOAT_HZ = 1.5;

/**
 * riri v4 reading glint geometry (measured on 1000039829, 1440x1080): the band is the straight line
 * x + READ_GLINT_SLOPE * y = u, leaning like "/" at 52.4 degrees from upright; u grows ~705 px/s.
 */
export const READ_GLINT_SLOPE = 1.3;
/** The band never starts later than this after the line appears, s (1000039829 lines 3-6: 0.87 - 0.90 s in). */
export const READ_GLINT_DELAY = 0.85;
/** The band's trailing edge leaves the block this long before the fade-out starts, s (1000039829: ~0.3 s before the flip). */
export const READ_GLINT_END_MARGIN = 0.12;
/** The band never starts earlier than this after the line appears, s (1000039829: 0.60 - 0.77 s in on the longest lines). */
export const READ_GLINT_EARLY_START = 0.35;

export interface ReadGlintPlan {
  /** The band's leading edge enters the block at t0 and its trailing edge leaves it at t1, s. */
  t0: number;
  t1: number;
  /** u = x + SLOPE * y of the band when it starts, and the u it travels (px). */
  u0: number;
  uSpan: number;
}

/**
 * Reading glint timing for one line (riri v4, 1000039829): one straight diagonal band crosses the whole
 * block once at `width / sweepSec` px a second (sweepSec 2.0 = 0.49 frame widths a second = 720 px/s at
 * 1440 wide). It is scheduled BACKWARD from the end of the line: the band leaves the block just before
 * the fade-out (lineEnd - fade - READ_GLINT_END_MARGIN), so it always finishes before the line moves on
 * and the crossing is as long as the block needs (measured on 1000039829: starts 0.60 - 0.90 s in, ends
 * ~0.3 s before the flip). On a short line the start stops at READ_GLINT_DELAY (it just finishes early);
 * on a very long block the start stops at READ_GLINT_EARLY_START and the band speeds up to fit.
 * `uMin` / `uMax` are the block's u extent including the band's full width.
 * null = the line is too short for a glint (less than 0.3 s of room before the fade-out).
 */
export function readGlintPlan(opts: {
  lineStart: number;
  lineEnd: number;
  lineDur: number;
  fadeOutSec: number;
  sweepSec: number;
  width: number;
  uMin: number;
  uMax: number;
}): ReadGlintPlan | null {
  const { lineStart, lineEnd, lineDur, fadeOutSec, sweepSec, width, uMin, uMax } = opts;
  const uSpan = Math.max(1, uMax - uMin);
  const speed = Math.max(1, width) / Math.max(0.2, sweepSec);
  let dur = uSpan / speed;
  // the same fade-out the line uses (lineFadeOut): the glint is done before it starts
  const fadeSec = fadeOutSec > 0 ? Math.min(fadeOutSec, Math.max(0.04, lineDur * 0.3)) : 0;
  const endBy = lineEnd - fadeSec - READ_GLINT_END_MARGIN;
  const naturalStart = lineStart + Math.min(READ_GLINT_DELAY, lineDur * 0.32);
  const earliestStart = lineStart + Math.min(READ_GLINT_EARLY_START, lineDur * 0.1);
  // Backward from the fade: the band needs `dur` to cross the block, so start it that long before endBy.
  let t0 = endBy - dur;
  if (t0 > naturalStart) t0 = naturalStart; // short block: keep the natural start and finish early
  if (t0 < earliestStart) {
    t0 = earliestStart;
    const avail = endBy - t0;
    if (avail < 0.3) return null;
    dur = Math.min(dur, avail);
  }
  return { t0, t1: t0 + dur, u0: uMin, uSpan };
}

/** u = x + SLOPE * y of the glint band at `t`, or null when no glint is crossing (constant speed). */
export function readGlintU(t: number, plan: ReadGlintPlan): number | null {
  if (t < plan.t0 || t > plan.t1) return null;
  return plan.u0 + plan.uSpan * ((t - plan.t0) / Math.max(1e-6, plan.t1 - plan.t0));
}

/** Capital mode for a line: font B (inverted) lines may have their own. */
/** The LINE's invert parity (0-based line index): even line = font A colours, odd line = font B. This is
 *  the only thing the editorial face and letter case follow, never the per-word colour beat. */
export function editorialLineInverted(lineIndex: number): boolean {
  return lineIndex % 2 === 1;
}

/**
 * Capital mode for a line: font B (inverted) lines may have their own.
 * `inverted` is the LINE's invert parity (the line index), never the per-word colour beat: the face and
 * letter case of a line stay fixed while the colours flip per word.
 */
export function lineCapMode(fx: Pick<EditorialFxSettings, 'capFirst' | 'capFontB' | 'fontSwitch' | 'fontB'>, inverted: boolean): EdFxCapFirst {
  if (inverted && fx.fontSwitch && fx.fontB && fx.capFontB !== 'same') return fx.capFontB;
  return fx.capFirst;
}

/** Capitalises the first letter (after any opening quote / bracket) of a word. */
export function capitalizeWord(w: string): string {
  const m = /^([^\p{L}\p{N}]*)(\p{L})/u.exec(w);
  if (!m) return w;
  return m[1] + m[2].toUpperCase() + w.slice(m[1].length + m[2].length);
}

/** Applies Capital first letter to a line's words (after the style's letter case). */
export function applyCapFirst(words: readonly string[], mode: EdFxCapFirst): string[] {
  if (mode === 'off') return [...words];
  if (mode === 'lower') return words.map((w) => w.toLowerCase());
  return words.map((w, i) => (mode === 'every' || i === 0 ? capitalizeWord(w) : w));
}

/** The font a line uses: font A, or font B on inverted lines when Font switch is on. '' = the style's font. */
/** The font a line uses: font A, or font B on inverted lines when Font switch is on. '' = the style's font.
 *  `inverted` is the LINE's invert parity (line index), so the face never changes on a per-word colour beat. */
export function editorialLineFont(fx: Pick<EditorialFxSettings, 'fontA' | 'fontB' | 'fontSwitch'>, inverted: boolean): string {
  if (fx.fontSwitch && inverted && fx.fontB) return fx.fontB;
  return fx.fontA;
}

/** 3D turn of the bottom symbol: its x-scale at angle `a` (never fully edge-on, so it never vanishes). */
export function symbolTurnScaleX(a: number): number {
  const c = Math.cos(a);
  const s = Math.sign(c) || 1;
  return s * Math.max(0.12, Math.abs(c));
}

/** `a` mixed toward `b` by `t` (0..1), as rgb(); hex in (#RGB / #RRGGBB), bad input = `a` as given. */
export function mixHex(a: string, b: string, t: number, alpha = 1): string {
  const p = (h: string): [number, number, number] | null => {
    const c = h.replace('#', '').trim();
    const f = c.length === 3 ? c.split('').map((x) => x + x).join('') : c;
    if (!/^[0-9a-fA-F]{6}$/.test(f)) return null;
    return [parseInt(f.slice(0, 2), 16), parseInt(f.slice(2, 4), 16), parseInt(f.slice(4, 6), 16)];
  };
  const A = p(a);
  const B = p(b) ?? A;
  if (!A || !B) return a;
  const k = clamp01(t);
  const m = A.map((v, i) => Math.round(v + (B[i] - v) * k));
  return alpha >= 1 ? `rgb(${m[0]},${m[1]},${m[2]})` : `rgba(${m[0]},${m[1]},${m[2]},${clamp01(alpha).toFixed(3)})`;
}

/** Font loads (CSS font shorthands) the Primo v1 / riri v4 faces need before a frame is drawn. */
export function editorialFontLoads(style: Pick<LyricStyleConfig, 'animationStyle' | 'fontFamily'> & { editorialFx?: unknown }): string[] {
  if (!isEditorialEngine(style.animationStyle)) return [];
  const fx = styleEditorialFx(style);
  const out = new Set<string>();
  if (style.animationStyle === 'editorial' && (style.fontFamily || 'Fraunces') === 'Fraunces') out.add('700 48px "VibeyV1 Fade"');
  for (const f of [fx.fontA, fx.fontSwitch ? fx.fontB : '']) {
    if (!f) continue;
    out.add(f === 'Berkshire Swash' || f === 'Mickten' ? `400 48px "${f}"` : `700 48px "${f}"`);
  }
  return [...out];
}
/** riri v4 defaults: outline -> fill in, embossed Berkshire Swash (all lowercase), font switch on invert. */
