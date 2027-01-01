/**
 * "thunderclouds v2": pure (DOM-free, unit-tested) logic.
 *
 * Measured frame by frame on the three reference clips (1000032846 / 47 / 48, 1280x720 at 30 fps;
 * analysis scripts and numbers in work/review16/thunder2/):
 *  - Look: black & white only. One centred line of an elegant script (Italianno is the closest free
 *    face: normalised correlation 0.80 against the reference line, the next best 0.45). 100 px at
 *    720 p (13.9 % of the short side), Italianno at its natural width (measured ink width 0.965x of the reference at 97 %, so 100 %), never wrapped.
 *  - Reveal: the line builds by syllables / words, always re-centred ("I-" -> "Ima-" -> "Imagi-" ->
 *    "Imagina-" -> "Imagination"); a part word carries a hyphen.
 *  - The first piece of every line slams in big and shrinks to its size in 4-5 frames (linear in the
 *    reference; drawn eased here, see t2SlamScale):
 *    measured scale 2.86 / 2.37 / 1.95 / 1.47 / 1.00 (and 2.76 / 2.34 / 1.88 / 1.43 / 1.03,
 *    2.60 / 2.18 / 1.70 / 1.23 / 1.0) = about -13.5x per second from ~2.85x.
 *  - Flip sections: the background is FLAT and hard-cuts between black (#000) and a light grey that
 *    shimmers every frame (229 / 238 / 253 / 240 / 229 / 243 / 252 / 236 ... = 228-253), the text
 *    always the opposite (pure black on light, pure white on black). It flips on every new piece of
 *    text, and long holds are cut again (b: flips every 12.4 frames on average, a: every 6.9).
 *  - Video sections: a dark, crushed black & white night clip (median pixel 0, 95th pct 20, lamps
 *    still 255 = levels with a ~27 % black point), white text; it fades in from black over ~0.5 s.
 *    Each clip opens with a flip section of 2-4 lines, then the video.
 *  - Text motion: the line sways on a smooth loop, the same through text changes and flips: period
 *    45.8 frames (1.527 s; residual 0.10 px/frame), x +-26 px / 1280, y +-14.6 px / 720 in phase
 *    (right+down, then left+up), and a zoom of +-2.8 % a quarter period later (largest while it
 *    passes the centre going right) - a little 3D orbit. Table below, phase-locked to the clip.
 *  - Watermark: a small bold old-style serif (Cormorant Garamond is the free match), ~26 px at
 *    720 p, right-aligned under the end of the line (or under its start), baseline 0.28 em below the
 *    lyric baseline, overlapping the descenders; the text colour; it shows once the line is complete,
 *    on the light / video background (not on the black flips). It sways with the line.
 *
 * Everything here is a pure function of the lyrics, the settings and the time (randomness is seeded),
 * so the preview and the export match frame for frame. "Re-roll" changes the seed.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { sharedFont } from './fontCatalogue';
import { hash01 } from './kennStyle';
import { wordChunks } from './wordChunks';
import { syllableSteps } from './syllableTiming';
import type { OurClip } from './ourplaylistStyle';

// ---- Settings ----------------------------------------------------------------------------------

export type T2Reveal = 'syllable' | 'word' | 'line';
export type T2Sections = 'alternate' | 'random' | 'flip' | 'video';
export type T2ColorMode = 'auto' | 'difference' | 'white' | 'black';
export type T2WmSpot = 'both' | 'right' | 'left';
export type T2WmWhen = 'complete' | 'line';
// 2026-12-31 'script' / 'serif-italic' / 'signature' / 'custom' stay this style's own faces; every id of the
// one shared list (fontCatalogue.ts) is accepted too.
export type T2Font = string;

export interface Thunder2Settings {
  v: number;
  seed: number;
  // type
  font: T2Font;
  /** Family name for font = 'custom' (an uploaded or installed font). */
  customFont: string;
  /** 100 = reference (13.9 % of the frame's short side). */
  textSize: number;
  /** Lines never get wider than this share of the frame (they shrink to fit). */
  maxWidth: number;
  /** Letter width, 100 = the font as drawn; the reference is ~97 %. */
  widthPct: number;
  /** Vertical position of the line, % of the height (50 = centre). */
  posY: number;
  reveal: T2Reveal;
  /** The first piece of a line slams in big and shrinks. */
  slam: boolean;
  /** Slam start size, % (285 = reference). */
  slamScale: number;
  /** Slam duration, ms (135 = reference: 4-5 frames). */
  slamMs: number;
  // motion
  /** Slow drift of a held line (push-in + glide), % (100 = reference-like). */
  drift: number;
  /** Sway amount, % (100 = reference +-2 % of the frame). */
  sway: number;
  /** One sway loop, seconds (1.53 = reference). */
  swayPeriod: number;
  /** Depth zoom of the sway, % (100 = reference +-2.8 %). */
  swayZoom: number;
  /** Where in its loop the sway is at 0 s (s). */
  swayPhase: number;
  // backgrounds
  sections: T2Sections;
  /** alternate: lines per flip section / per video section. */
  flipLines: number;
  videoLines: number;
  /** alternate: the song opens with the flip section. */
  startWithFlip: boolean;
  /** random: chance (%) that a line is a flip line. */
  flipChance: number;
  /** Flip the background on every new piece of text (else only on the line start + long holds). */
  flipOnText: boolean;
  /** A piece held longer than this flips again (s; 0 = never). */
  holdFlipSec: number;
  /** Shortest time between two flips (s). */
  minFlipSec: number;
  /** Light background grey (0-255; the reference averages ~240). */
  lightLevel: number;
  /** Light background shimmer, % (100 = reference 228-253 every frame). */
  shimmer: number;
  /** Dark flip colour (reference pure black). */
  darkLevel: number;
  /** Video: black & white. */
  videoMono: boolean;
  /** Video: black point, % (27 = reference crushed shadows). */
  videoCrush: number;
  /** Video: brightness, % (100 = reference). */
  videoBright: number;
  /** Video: fade in from black at the start of a video section (s). */
  videoFadeSec: number;
  /** Background videos / photos uploaded for this style (this device only). */
  clips: OurClip[];
  // colour
  colorMode: T2ColorMode;
  // watermark
  wmText: string;
  /** Draw the watermark at all (blank text draws the creator handle; switch this off to hide it). */
  wmShow: boolean;
  /** 100 = reference (~26 px at 720 p). */
  wmSize: number;
  wmSpot: T2WmSpot;
  wmWhen: T2WmWhen;
  /** Also on the black flips (the reference hides it there). */
  wmOnDark: boolean;
  /** Chance (%) that the watermark sits somewhere on the background instead of by the words. */
  wmBgChance: number;
}

export const THUNDER2_VERSION = 1;

export const THUNDER2_DEFAULTS: Thunder2Settings = {
  v: THUNDER2_VERSION,
  seed: 1,
  font: 'script',
  customFont: '',
  textSize: 100,
  maxWidth: 92,
  widthPct: 100,
  posY: 50,
  reveal: 'syllable',
  slam: true,
  slamScale: 285,
  slamMs: 135,
  drift: 100,
  sway: 100,
  swayPeriod: 1.53,
  swayZoom: 100,
  swayPhase: 0,
  sections: 'alternate',
  flipLines: 2,
  videoLines: 4,
  startWithFlip: true,
  flipChance: 40,
  flipOnText: true,
  holdFlipSec: 0.55,
  minFlipSec: 0.15,
  lightLevel: 240,
  shimmer: 100,
  darkLevel: 0,
  videoMono: true,
  videoCrush: 27,
  videoBright: 100,
  videoFadeSec: 0.5,
  clips: [],
  colorMode: 'auto',
  wmText: '',
  wmShow: true,
  wmSize: 100,
  wmSpot: 'both',
  wmWhen: 'complete',
  wmOnDark: false,
  wmBgChance: 0,
};

function num(v: unknown, lo: number, hi: number, d: number): number {
  const n = typeof v === 'number' ? v : Number.NaN;
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
}
function bool(v: unknown, d: boolean): boolean {
  return typeof v === 'boolean' ? v : d;
}
function pick<T extends string>(v: unknown, list: readonly T[], d: T): T {
  return list.includes(v as T) ? (v as T) : d;
}
function clipList(v: unknown): OurClip[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((c) => c && typeof c === 'object' && typeof (c as OurClip).id === 'string' && ((c as OurClip).kind === 'video' || (c as OurClip).kind === 'photo'))
    .slice(0, 12)
    .map((c) => {
      const o = c as OurClip;
      return { id: o.id, kind: o.kind, name: typeof o.name === 'string' ? o.name.slice(0, 80) : '', dur: num(o.dur, 0, 36000, 0) };
    });
}

export function thunder2Settings(style: Pick<LyricStyleConfig, 'thunder2'> | null | undefined): Thunder2Settings {
  const r = (style?.thunder2 && typeof style.thunder2 === 'object' ? style.thunder2 : {}) as Record<string, unknown>;
  const D = THUNDER2_DEFAULTS;
  return {
    v: THUNDER2_VERSION,
    seed: Math.round(num(r.seed, 0, 99999, D.seed)),
    font: typeof r.font === 'string' && (['script', 'serif-italic', 'signature', 'custom'].includes(r.font) || sharedFont(r.font)) ? (sharedFont(r.font)?.id ?? r.font) : D.font,
    customFont: typeof r.customFont === 'string' ? r.customFont.replace(/["\\]/g, '').slice(0, 80) : D.customFont,
    textSize: num(r.textSize, 40, 220, D.textSize),
    maxWidth: num(r.maxWidth, 50, 100, D.maxWidth),
    widthPct: num(r.widthPct, 70, 130, D.widthPct),
    posY: num(r.posY, 15, 85, D.posY),
    reveal: pick(r.reveal, ['syllable', 'word', 'line'] as const, D.reveal),
    slam: bool(r.slam, D.slam),
    slamScale: num(r.slamScale, 100, 500, D.slamScale),
    slamMs: num(r.slamMs, 0, 800, D.slamMs),
    drift: num(r.drift, 0, 300, D.drift),
    sway: num(r.sway, 0, 300, D.sway),
    swayPeriod: num(r.swayPeriod, 0.4, 6, D.swayPeriod),
    swayZoom: num(r.swayZoom, 0, 300, D.swayZoom),
    swayPhase: num(r.swayPhase, -60, 60, D.swayPhase),
    sections: pick(r.sections, ['alternate', 'random', 'flip', 'video'] as const, D.sections),
    flipLines: Math.round(num(r.flipLines, 1, 16, D.flipLines)),
    videoLines: Math.round(num(r.videoLines, 1, 16, D.videoLines)),
    startWithFlip: bool(r.startWithFlip, D.startWithFlip),
    flipChance: num(r.flipChance, 0, 100, D.flipChance),
    flipOnText: bool(r.flipOnText, D.flipOnText),
    holdFlipSec: num(r.holdFlipSec, 0, 3, D.holdFlipSec),
    minFlipSec: num(r.minFlipSec, 0.03, 1, D.minFlipSec),
    lightLevel: num(r.lightLevel, 120, 255, D.lightLevel),
    shimmer: num(r.shimmer, 0, 200, D.shimmer),
    darkLevel: num(r.darkLevel, 0, 120, D.darkLevel),
    videoMono: bool(r.videoMono, D.videoMono),
    videoCrush: num(r.videoCrush, 0, 70, D.videoCrush),
    videoBright: num(r.videoBright, 20, 200, D.videoBright),
    videoFadeSec: num(r.videoFadeSec, 0, 3, D.videoFadeSec),
    clips: clipList(r.clips),
    colorMode: pick(r.colorMode, ['auto', 'difference', 'white', 'black'] as const, D.colorMode),
    wmText: typeof r.wmText === 'string' ? r.wmText.slice(0, 64) : D.wmText,
    wmShow: bool(r.wmShow, D.wmShow),
    wmSize: num(r.wmSize, 40, 300, D.wmSize),
    wmSpot: pick(r.wmSpot, ['both', 'right', 'left'] as const, D.wmSpot),
    wmWhen: pick(r.wmWhen, ['complete', 'line'] as const, D.wmWhen),
    wmOnDark: bool(r.wmOnDark, D.wmOnDark),
    wmBgChance: num(r.wmBgChance, 0, 100, D.wmBgChance),
  };
}

// ---- Fonts -------------------------------------------------------------------------------------

/** Bundled faces (public/fonts, SIL OFL): Italianno as "Thunder Script", Cormorant Garamond 700 as "Thunder Serif". */
export const T2_SCRIPT_STACK = '"Thunder Script", "Italianno", "Great Vibes", "Snell Roundhand", "Apple Chancery", cursive';
export const T2_WM_STACK = '"Thunder Serif", "Cormorant Garamond", "EB Garamond", Garamond, "Palatino Linotype", Georgia, serif';

export function t2FontStack(s: Pick<Thunder2Settings, 'font' | 'customFont'>): { family: string; italic: boolean; scale: number } {
  // 2026-12-31 any face of the one shared list (fontCatalogue.ts)
  const shared = sharedFont(s.font);
  if (shared) return { family: shared.stack, italic: false, scale: 1 };
  if (s.font === 'serif-italic') return { family: '"Vibey Serif", "Instrument Serif", Georgia, serif', italic: true, scale: 0.62 };
  if (s.font === 'signature') return { family: '"Allison", "Great Vibes", cursive', italic: false, scale: 0.9 };
  if (s.font === 'custom' && s.customFont) return { family: `"${s.customFont}", ${T2_SCRIPT_STACK}`, italic: false, scale: 1 };
  return { family: T2_SCRIPT_STACK, italic: false, scale: 1 };
}

// ---- Layout units ------------------------------------------------------------------------------

/**
 * 720 at 1280x720 (wide frames: the height, capped by the width for very wide ones). Tall frames
 * (9:16) use 75 % of the width so the one-line lyric stays readable on a phone; long lines still
 * shrink to the max width.
 */
export function t2Unit(width: number, height: number): number {
  if (height > width) return width * 0.75;
  return Math.min(height, width * 0.5625);
}
/** Lyric font px per unit (100 px at 720 p). */
export const T2_FONT_PER_UNIT = 100 / 720;
/** Watermark font px per unit (26 px at 720 p: "@thunderclouds"-length handle 167 px wide, reference 168). */
export const T2_WM_PER_UNIT = 26 / 720;
/** Lyric baseline below the line's centre, in em (matched to the reference ink centre: 0.52 H at 720 p). */
export const T2_BASELINE_EM = 0.25;
/** Watermark baseline below the lyric baseline, em of the lyric font. */
export const T2_WM_DROP_EM = 0.28;
/** Watermark right edge past the lyric's right edge (units). */
export const T2_WM_RIGHT_PAD = 12 / 720;

// ---- Sway (measured, phase-locked table) -------------------------------------------------------

/**
 * One sway loop, 24 samples (clip 1000032847, 1280x720, bins of 1.91 frames over 9 loops):
 * x in px / 720 (+ = right), y in px / 720 (+ = down), zoom in % (+ = bigger).
 */
const SWAY_X = [24.3, 20.7, 16.9, 12.5, 6.3, -0.4, -7.4, -13.5, -18.0, -21.7, -25.1, -25.7, -25.5, -22.5, -18.7, -13.9, -7.0, 0.4, 7.7, 14.7, 19.5, 23.4, 26.3, 26.6];
const SWAY_Y = [14.6, 13.7, 10.7, 7.1, 3.8, 0.3, -3.2, -6.6, -10.2, -13.0, -14.1, -14.6, -14.5, -13.7, -11.2, -7.6, -4.1, -0.3, 3.4, 7.0, 10.6, 13.5, 14.0, 14.3];
const SWAY_Z = [-1.71, -2.02, -2.37, -2.61, -2.61, -2.69, -2.39, -2.07, -1.67, -1.34, -0.74, -0.02, 0.7, 1.34, 1.86, 2.45, 2.71, 2.86, 2.81, 2.61, 2.21, 1.51, 0.96, 0.22];

function catmull(arr: number[], u: number): number {
  const n = arr.length;
  const f = ((u % 1) + 1) % 1;
  const p = f * n;
  const i = Math.floor(p);
  const t = p - i;
  const p0 = arr[(i - 1 + n) % n];
  const p1 = arr[i % n];
  const p2 = arr[(i + 1) % n];
  const p3 = arr[(i + 2) % n];
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t);
}

/** Sway offset at song time t: dx / dy in units (multiply by t2Unit) and the zoom factor. */
export function t2Sway(t: number, s: Pick<Thunder2Settings, 'sway' | 'swayPeriod' | 'swayZoom' | 'swayPhase'>): { dx: number; dy: number; zoom: number } {
  if (s.sway <= 0 && s.swayZoom <= 0) return { dx: 0, dy: 0, zoom: 1 };
  // sample k of the table is the position at the END of bin k (phase (k + 1) / 24)
  const u = (t - s.swayPhase) / Math.max(0.1, s.swayPeriod) - 1 / 24;
  const a = s.sway / 100;
  return {
    dx: (catmull(SWAY_X, u) / 720) * a,
    dy: (catmull(SWAY_Y, u) / 720) * a,
    zoom: 1 + (catmull(SWAY_Z, u) / 100) * (s.swayZoom / 100),
  };
}

/** The eased slam runs this many times `slamMs` (it lands visually, within 3 %, at ~slamMs). */
export const T2_SLAM_TAIL = 1.5;

/**
 * Slam scale for a piece shown `dt` seconds ago. The reference shrinks linearly from ~2.85x in 4-5
 * frames (2.86 / 2.37 / 1.95 / 1.47 / 1.0), which reads as a hard stop. This keeps its start size
 * and timing but eases the landing: the scale moves in log space (equal ratios per step, so the
 * shrink looks even to the eye) along an expo-out curve normalised to reach exactly 1 at the end,
 * so there is no step or jitter when it settles. At 30 fps with the default 135 ms:
 * 2.85 / 1.78 / 1.37 / 1.18 / 1.08 / 1.03 / 1.0 (the reference: 2.86 / 2.37 / 1.95 / 1.47 / 1.0).
 */
export function t2SlamScale(dt: number, s: Pick<Thunder2Settings, 'slam' | 'slamScale' | 'slamMs'>): number {
  if (!s.slam || s.slamMs <= 0 || dt < 0) return 1;
  const d = (s.slamMs / 1000) * T2_SLAM_TAIL;
  if (dt >= d) return 1;
  const x = dt / d;
  const K = 3.5;
  const e = (1 - Math.exp(-K * x)) / (1 - Math.exp(-K));
  return Math.exp(Math.log(Math.max(1, s.slamScale / 100)) * (1 - e));
}

/**
 * Word drift: while a line holds, it floats slowly (on top of the measured sway): a gentle push-in
 * (+1.6 % over 2 s, easing off) and a small sideways glide whose direction alternates per line, as
 * in the references' held lines. Continuous within a line, restarts with the next line's slam.
 * dx / dy in units (multiply by t2Unit), zoom factor.
 */
export function t2Drift(age: number, lineIdx: number, s: Pick<Thunder2Settings, 'drift'>): { dx: number; dy: number; zoom: number } {
  const a = s.drift / 100;
  if (!(a > 0) || !(age > 0)) return { dx: 0, dy: 0, zoom: 1 };
  // smooth, never-stopping approach (1 - e^-t/tau), so the drift never halts abruptly
  const f = 1 - Math.exp(-age / 1.6);
  const dir = lineIdx % 2 === 0 ? 1 : -1;
  return {
    dx: dir * (9 / 720) * f * a,
    dy: (-4 / 720) * f * a,
    zoom: 1 + 0.016 * f * a,
  };
}

/** Light background grey for this frame (30 fps steps, seeded shimmer 228-253 at the defaults). */
export function t2LightLevel(t: number, s: Pick<Thunder2Settings, 'lightLevel' | 'shimmer' | 'seed'>): number {
  const f = Math.floor(t * 30 + 1e-6);
  const j = hash01(s.seed + 7, f, 3) - 0.5;
  return Math.max(0, Math.min(255, Math.round(s.lightLevel + j * 25 * (s.shimmer / 100))));
}

// ---- Plan --------------------------------------------------------------------------------------

export interface T2Step {
  t: number;
  /** The revealed text (whole line so far, part words with a hyphen). */
  text: string;
}

export interface T2Line {
  idx: number;
  /** Visible from steps[0].t to `end`. */
  start: number;
  end: number;
  steps: T2Step[];
  /** The full line text (for sizing). */
  full: string;
  /** Time the last piece shows (line complete). */
  completeAt: number;
  mode: 'flip' | 'video';
  section: number;
  wm: { spot: 'right' | 'left' | 'bg'; bx: number; by: number };
}

export interface T2Section {
  idx: number;
  mode: 'flip' | 'video';
  start: number;
  end: number;
  /** Which uploaded clip a video section shows (index into the clip list; -1 = none). */
  clip: number;
}

export interface T2Plan {
  lines: T2Line[];
  sections: T2Section[];
  /** Flip times (sorted) and the background after each (true = light). */
  flips: number[];
  flipLight: boolean[];
}

interface Piece {
  t: number;
  word: number;
  text: string;
  last: boolean;
}

function lineWords(line: LyricLine): Array<{ text: string; start: number; end: number }> {
  const ws = Array.isArray(line.words) ? line.words.filter((w) => w && typeof w.text === 'string' && w.text.trim()) : [];
  let out: Array<{ text: string; start: number; end: number }>;
  if (ws.length && ws.every((w) => Number.isFinite(w.start))) {
    // the sung end (not the display hold): syllables are timed by the voice
    out = ws.map((w) => ({ text: w.text.trim(), start: Math.max(line.start, w.start), end: Number.isFinite(w.sungEnd ?? w.end) ? (w.sungEnd ?? w.end) : Number.NaN }));
  } else {
    const parts = (line.text || '').split(/\s+/).filter(Boolean);
    const span = Math.max(0.05, line.end - line.start);
    out = parts.map((text, i) => ({ text, start: line.start + (span * i) / Math.max(1, parts.length), end: Number.NaN }));
  }
  out.sort((a, b) => a.start - b.start);
  for (let i = 0; i < out.length; i++) {
    const next = out[i + 1]?.start ?? Math.max(line.end, out[i].start + 0.3);
    if (!Number.isFinite(out[i].end) || out[i].end <= out[i].start) out[i].end = Math.max(out[i].start + 0.05, next);
    if (out[i + 1] && out[i].end > out[i + 1].start) out[i].end = out[i + 1].start;
  }
  return out;
}

/** Shortest time a piece shows, s (~2 frames); closer pieces merge. */
export const T2_MIN_PIECE_SEC = 0.06;

/** Pieces of a line in time order (syllables / words / whole line). */
export function t2Pieces(line: LyricLine, reveal: T2Reveal, applyCase: (s: string) => string = (x) => x): T2Step[] {
  const words = lineWords(line).map((w) => ({ ...w, text: applyCase(w.text) }));
  if (!words.length) return [];
  if (reveal === 'line') return [{ t: words[0].start, text: words.map((w) => w.text).join(' ') }];
  const pieces: Piece[] = [];
  words.forEach((w, wi) => {
    const chunks = reveal === 'syllable' ? wordChunks(w.text) : [{ text: w.text, share: 1 }];
    // the shared syllable timing (syllableTiming.ts) over the word's sung span: before 2026-12-23 the
    // pieces were spread evenly over min(sung time, 0.6 s), so a held word ran ahead of the voice
    const st = chunks.length > 1
      ? syllableSteps(chunks.map((c) => c.text), w.start, w.end, { minGap: T2_MIN_PIECE_SEC, shares: chunks.map((c) => c.share) })
      : { idx: [0], times: [w.start] };
    const lastIdx = chunks.length - 1;
    st.idx.forEach((ci, k) => {
      const c = chunks[ci];
      const last = ci === lastIdx;
      pieces.push({ t: st.times[k], word: wi, text: last ? c.text : `${c.text.replace(/[-–]+$/, '')}-`, last });
    });
  });
  // a piece never shows for less than ~2 frames: merge pieces that come too close together
  const out: T2Step[] = [];
  const done: string[] = [];
  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i];
    while (done.length > p.word) done.pop();
    const text = [...done, p.text].join(' ');
    if (p.last) done.push(p.text);
    const prev = out[out.length - 1];
    if (prev && p.t - prev.t < T2_MIN_PIECE_SEC - 1e-9) {
      prev.text = text;
    } else out.push({ t: p.t, text });
  }
  return out;
}

/** Splits lines longer than `maxWords` words (the reference shows up to ~9 words on one line). */
export const T2_MAX_WORDS = 9;

export function buildT2Plan(lyrics: LyricLine[], s: Thunder2Settings, applyCase: (x: string) => string = (x) => x): T2Plan {
  const src = (Array.isArray(lyrics) ? lyrics : []).filter((l) => l && Number.isFinite(l.start));
  const lines: T2Line[] = [];
  src.forEach((l) => {
    const steps = t2Pieces(l, s.reveal, applyCase);
    if (!steps.length) return;
    lines.push({
      idx: lines.length,
      start: steps[0].t,
      end: Math.max(l.end, steps[steps.length - 1].t + 0.3),
      steps,
      full: steps[steps.length - 1].text,
      completeAt: steps[steps.length - 1].t,
      mode: 'flip',
      section: 0,
      wm: { spot: 'right', bx: 0.5, by: 0.8 },
    });
  });
  lines.sort((a, b) => a.start - b.start);
  // a line stays until the next one starts (when the gap is short), as in the reference
  for (let i = 0; i < lines.length; i++) {
    const L = lines[i];
    const next = lines[i + 1];
    if (next) {
      const gap = next.start - L.end;
      L.end = gap <= 2.5 ? next.start : L.end + 0.5;
      if (L.end > next.start) L.end = next.start;
    } else L.end = L.end + 0.8;
    L.end = Math.max(L.end, L.start + 0.1);
  }
  // modes
  lines.forEach((L, i) => {
    let flip: boolean;
    if (s.sections === 'flip') flip = true;
    else if (s.sections === 'video') flip = false;
    else if (s.sections === 'random') flip = hash01(s.seed, i, 11) * 100 < s.flipChance;
    else {
      const cyc = s.flipLines + s.videoLines;
      const k = i % cyc;
      flip = s.startWithFlip ? k < s.flipLines : k >= s.videoLines;
    }
    L.mode = flip ? 'flip' : 'video';
  });
  // sections (runs of lines with the same mode)
  const sections: T2Section[] = [];
  let videoCount = 0;
  lines.forEach((L) => {
    const cur = sections[sections.length - 1];
    if (cur && cur.mode === L.mode) {
      cur.end = L.end;
    } else {
      const clip = L.mode === 'video' ? videoCount++ : -1;
      sections.push({ idx: sections.length, mode: L.mode, start: L.start, end: L.end, clip });
    }
    L.section = sections.length - 1;
  });
  for (let i = 0; i < sections.length; i++) {
    if (sections[i + 1]) sections[i].end = sections[i + 1].start;
    else sections[i].end = Math.max(sections[i].end, sections[i].start) + 1e6;
  }
  if (sections.length) sections[0].start = Math.min(0, sections[0].start);
  // watermark placement per line (seeded)
  lines.forEach((L, i) => {
    const r = hash01(s.seed, i, 21);
    const bg = hash01(s.seed, i, 22) * 100 < s.wmBgChance;
    const side: 'right' | 'left' = s.wmSpot === 'right' ? 'right' : s.wmSpot === 'left' ? 'left' : r < 0.62 ? 'right' : 'left';
    // a background spot away from the centre band (top or bottom third, anywhere across)
    const top = hash01(s.seed, i, 23) < 0.5;
    L.wm = bg
      ? { spot: 'bg', bx: 0.12 + 0.76 * hash01(s.seed, i, 24), by: top ? 0.1 + 0.18 * hash01(s.seed, i, 25) : 0.74 + 0.18 * hash01(s.seed, i, 25) }
      : { spot: side, bx: 0, by: 0 };
  });
  // flips (flip sections only)
  const times: number[] = [];
  for (const L of lines) {
    if (L.mode !== 'flip') continue;
    const sec = sections[L.section];
    const lineEnd = Math.min(L.end, sec.end);
    const marks = s.flipOnText ? L.steps.map((st) => st.t) : [L.start];
    for (let k = 0; k < marks.length; k++) {
      const a = marks[k];
      const b = k + 1 < marks.length ? marks[k + 1] : lineEnd;
      times.push(a);
      if (s.holdFlipSec > 0 && b - a > s.holdFlipSec * 1.15) {
        const n = Math.ceil((b - a) / s.holdFlipSec);
        for (let j = 1; j < n; j++) times.push(a + ((b - a) * j) / n);
      }
    }
  }
  times.sort((a, b) => a - b);
  const flips: number[] = [];
  const flipLight: boolean[] = [];
  let light = false;
  let lastSection = -1;
  for (const t of times) {
    if (flips.length && t - flips[flips.length - 1] < s.minFlipSec) continue;
    const sec = sectionAt(sections, t);
    if (sec && sec.idx !== lastSection) {
      // every flip section opens on the light background (as all three references do)
      light = true;
      lastSection = sec.idx;
    } else light = !light;
    flips.push(t);
    flipLight.push(light);
  }
  return { lines, sections, flips, flipLight };
}

export function sectionAt(sections: T2Section[], t: number): T2Section | null {
  if (!sections.length) return null;
  let lo = 0;
  let hi = sections.length - 1;
  if (t < sections[0].start) return sections[0];
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (sections[mid].start <= t) lo = mid;
    else hi = mid - 1;
  }
  return sections[lo];
}

export function lineAt(plan: T2Plan, t: number): T2Line | null {
  const ls = plan.lines;
  let lo = 0;
  let hi = ls.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (ls[mid].start <= t) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (found < 0) return null;
  const L = ls[found];
  return t < L.end ? L : null;
}

export function stepAt(L: T2Line, t: number): { step: T2Step; index: number } | null {
  let idx = -1;
  for (let i = 0; i < L.steps.length; i++) {
    if (L.steps[i].t <= t + 1e-6) idx = i;
    else break;
  }
  return idx < 0 ? null : { step: L.steps[idx], index: idx };
}

/** Light (true) / dark (false) state of a flip section at t; null before its first flip. */
export function flipStateAt(plan: T2Plan, t: number): boolean | null {
  const i = flipIndexAt(plan, t);
  return i < 0 ? null : plan.flipLight[i];
}

/** Index of the last flip at or before t (-1 = none). */
export function flipIndexAt(plan: T2Plan, t: number): number {
  const f = plan.flips;
  let lo = 0;
  let hi = f.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (f[mid] <= t + 1e-6) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

export interface T2Background {
  kind: 'light' | 'dark' | 'video';
  /** 0-255 grey for light / dark. */
  level: number;
  /** Video: section, its start, and how far the fade-in from black is (0-1). */
  section: T2Section | null;
  fade: number;
}

export function t2BackgroundAt(plan: T2Plan, t: number, s: Thunder2Settings): T2Background {
  const sec = sectionAt(plan.sections, t);
  if (!sec || sec.mode === 'video') {
    const st = sec ? Math.max(0, sec.start) : 0;
    const fade = s.videoFadeSec > 0 ? Math.max(0, Math.min(1, (t - st) / s.videoFadeSec)) : 1;
    // ease-out (the reference rises fast, then settles)
    return { kind: 'video', level: 0, section: sec, fade: 1 - (1 - fade) * (1 - fade) };
  }
  const fi = flipIndexAt(plan, t);
  // before the first flip of the section (an intro before the words): dark
  const inSection = fi >= 0 && plan.flips[fi] >= sec.start - 1e-6;
  if (!inSection || !plan.flipLight[fi]) return { kind: 'dark', level: s.darkLevel, section: sec, fade: 1 };
  return { kind: 'light', level: t2LightLevel(t, s), section: sec, fade: 1 };
}

/** Watermark visible on this line at t? (`onDark` = the background is a black flip). */
export function t2WmVisible(L: T2Line, t: number, s: Thunder2Settings, onDark: boolean): boolean {
  if (!s.wmText.trim()) return false;
  if (onDark && !s.wmOnDark) return false;
  if (s.wmWhen === 'line') return t >= L.start && t < L.end;
  return t >= L.completeAt && t < L.end;
}

/** Clip time inside a video section (videos run from the section start and loop). */
export function t2ClipTime(sec: T2Section, t: number): number {
  return Math.max(0, t - Math.max(0, sec.start));
}
