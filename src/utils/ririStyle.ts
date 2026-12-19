/**
 * "riri v1" lyric style: pure timing / layout logic (no DOM, no randomness), so the live preview
 * and the export always produce the same frame for the same time. Drawing lives in
 * ririPlayer.ts (the CD player / disc bitmaps) and ririRenderer.ts (per-frame compositing).
 *
 * All positions are in a 1920x1080 DESIGN space measured on the reference clips at the moment the
 * camera is at rest (scale 1, no tilt). The renderer maps design space to the real frame.
 *
 * Measured on the references (see the PR description for the method):
 *  - pure black frame; a Discman-style clear CD player right of centre (shell 630x625 px at 1080p,
 *    i.e. 58% of the frame height), disc centre (1333, 537), disc radius 292 px
 *  - disc spins CLOCKWISE at 26.7 deg/s = 4.45 rpm (clip 1; 35.3 deg/s = 5.9 rpm in clip 3)
 *  - lyrics: Arial Narrow Regular, em 160 px, line pitch 178 px, left edge x = 242, 1-3 rows
 *    vertically centred on the player (single row baseline y = 622)
 *  - vertical watermark, bold italic, ~84 px em, centred at (1695, 527), reading top to bottom
 *  - the whole composition moves as one group (see data/ririCamera.ts)
 *  - intro: a glowing ring grows from a dot at the frame centre and fills the frame (0-0.38 s), white
 *    flash, then a horizontal white scan bar sweeps over the player while it fades in (0.40-0.50 s);
 *    the outro is the same played backwards
 *  - instrumental gaps: "." ".." "..." stepping every ~1.07 s in the lyric font
 */
import type { LyricLine, LyricStyleConfig, RiriSettings } from '../types/studio';
import {
  RIRI_CAM_DX,
  RIRI_CAM_DY,
  RIRI_CAM_PERIOD_SEC,
  RIRI_CAM_ROT_DEG,
  RIRI_CAM_SCALE,
  RIRI_CAM_STEP_SEC,
} from '../data/ririCamera';

// ---- Design-space layout (1920x1080, camera at rest) -----------------------------------------

export const RIRI_DESIGN_W = 1920;
export const RIRI_DESIGN_H = 1080;
/** Camera pivot: the point the measured camera offsets refer to. */
export const RIRI_PIVOT = { x: 1315, y: 549 };
/** Player shell box (hinge rail included). */
export const RIRI_SHELL = { x: 1003, y: 230, w: 630, h: 625 };
/** Disc centre and outer radius. */
export const RIRI_DISC = { cx: 1333, cy: 537, r: 292 };
/** Lyric block: left edge, em size, row pitch, baseline of a single row, max row width. */
export const RIRI_TEXT = { left: 242, em: 160, pitch: 178, baseline1: 622, maxRowW: 660, maxRows: 3 };
/** Vertical watermark: centre of the text column, em at the default size (28). */
export const RIRI_WM = { cx: 1695, cy: 527, em: 84, defaultSize: 28 };
/** Default lyric size setting that maps to the measured 160 px em. */
export const RIRI_DEFAULT_TEXT_SIZE = 70;

// ---- Settings ----------------------------------------------------------------------------------

export const RIRI_MEASURED_RPM = 4.45;

export const RIRI_DEFAULTS: RiriSettings = {
  player: 'discman',
  tint: 'purple',
  tintColor: '#B07CC6',
  spinRpm: RIRI_MEASURED_RPM,
  spinDirection: 'cw',
  ornament: 'ornate',
  cameraMotion: 100,
  intro: true,
};

const clampNum = (v: unknown, lo: number, hi: number, d: number) => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : d;
  return Math.max(lo, Math.min(hi, n));
};

/** The style's riri settings with every field filled in and clamped. */
export function ririSettings(style: Pick<LyricStyleConfig, 'riri'> | null | undefined): RiriSettings {
  const r = (style?.riri ?? {}) as Partial<RiriSettings>;
  const pick = <T extends string>(v: unknown, allowed: readonly T[], d: T): T => (allowed.includes(v as T) ? (v as T) : d);
  return {
    player: pick(r.player, ['discman', 'jewel'] as const, RIRI_DEFAULTS.player),
    tint: pick(r.tint, ['none', 'purple', 'mono-red', 'gold', 'custom'] as const, RIRI_DEFAULTS.tint),
    tintColor: typeof r.tintColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(r.tintColor) ? r.tintColor : RIRI_DEFAULTS.tintColor,
    spinRpm: clampNum(r.spinRpm, 0, 40, RIRI_DEFAULTS.spinRpm),
    spinDirection: pick(r.spinDirection, ['cw', 'ccw'] as const, RIRI_DEFAULTS.spinDirection),
    ornament: pick(r.ornament, ['ornate', 'sleigh', 'crown', 'none'] as const, RIRI_DEFAULTS.ornament),
    cameraMotion: clampNum(r.cameraMotion, 0, 100, RIRI_DEFAULTS.cameraMotion),
    intro: r.intro !== false,
  };
}

/** Disc angle in radians at time t (positive = clockwise on screen). */
export function ririDiscAngle(t: number, s: Pick<RiriSettings, 'spinRpm' | 'spinDirection'>): number {
  const dir = s.spinDirection === 'ccw' ? -1 : 1;
  return dir * ((s.spinRpm * 2 * Math.PI) / 60) * t;
}

// ---- Camera ------------------------------------------------------------------------------------

export interface RiriCamera {
  scale: number;
  /** Clockwise tilt, radians. */
  rot: number;
  /** Pivot offset in design px. */
  dx: number;
  dy: number;
}

/** Where the camera loop starts (end of the intro on the reference). */
export const RIRI_CAM_START_SEC = 0.45;

function sampleLoop(table: readonly number[], phase: number): number {
  const n = table.length;
  const f = phase / RIRI_CAM_STEP_SEC;
  const i0 = Math.floor(f);
  const u = f - i0;
  const p = (k: number) => table[((k % n) + n) % n];
  // Catmull-Rom through the measured samples (the table is already smooth; this keeps velocity continuous)
  const a = p(i0 - 1);
  const b = p(i0);
  const c = p(i0 + 1);
  const d = p(i0 + 2);
  return b + 0.5 * u * (c - a + u * (2 * a - 5 * b + 4 * c - d + u * (3 * (b - c) + d - a)));
}

/**
 * The measured group camera at time t. `intensity` 0..1 scales every term toward rest
 * (scale 1, no tilt, no drift). Before the loop start the camera holds the loop's first sample.
 */
export function computeRiriCamera(t: number, intensity = 1): RiriCamera {
  const k = Math.max(0, Math.min(1, intensity));
  const tt = Math.max(0, t - RIRI_CAM_START_SEC);
  const phase = tt % RIRI_CAM_PERIOD_SEC;
  const s = sampleLoop(RIRI_CAM_SCALE, phase);
  const r = sampleLoop(RIRI_CAM_ROT_DEG, phase);
  const dx = sampleLoop(RIRI_CAM_DX, phase);
  const dy = sampleLoop(RIRI_CAM_DY, phase);
  return {
    scale: 1 + (s - 1) * k,
    rot: ((r * Math.PI) / 180) * k,
    dx: dx * RIRI_DESIGN_H * k,
    dy: dy * RIRI_DESIGN_H * k,
  };
}

// ---- Intro / outro -----------------------------------------------------------------------------

/** Ring radius (px at 1080p) every 20 ms from t = 0, measured frame by frame (clip 1, 50 fps). */
const RING_R = [13, 14, 15, 16, 20, 24, 29, 34, 42, 52, 62, 75, 88, 105, 125, 152, 188, 261, 422, 641];
export const RIRI_INTRO_RING_END = 0.38;
export const RIRI_INTRO_FLASH_END = 0.42;
export const RIRI_INTRO_END = 0.52;

export interface RiriIntroState {
  /** 0..1 how much of the normal frame (player, lyrics) is visible. */
  content: number;
  /** Ring peak radius as a fraction of the frame height (0 = no ring). */
  ringR: number;
  /** 0..1 full-frame white flash. */
  white: number;
  /** Horizontal scan bar: 0..1 strength, height as a fraction of the frame height. */
  bar: number;
  barH: number;
  /** 0..1 white glow creeping in from the frame edges right after the flash. */
  edgeGlow: number;
}

const NO_INTRO: RiriIntroState = { content: 1, ringR: 0, white: 0, bar: 0, barH: 0, edgeGlow: 0 };

/** Intro state at time `u` seconds after the start (or before the end, for the outro). */
export function introAt(u: number): RiriIntroState {
  if (u >= RIRI_INTRO_END || u < 0) return NO_INTRO;
  if (u < RIRI_INTRO_RING_END) {
    const f = u / 0.02;
    const i = Math.min(RING_R.length - 2, Math.floor(f));
    const k = f - i;
    // interpolate in log space: the ring grows exponentially
    const r = Math.exp(Math.log(RING_R[i]) * (1 - k) + Math.log(RING_R[i + 1]) * k);
    return { content: 0, ringR: r / 1080, white: 0, bar: 0, barH: 0, edgeGlow: 0 };
  }
  if (u < RIRI_INTRO_FLASH_END) {
    const k = (u - RIRI_INTRO_RING_END) / (RIRI_INTRO_FLASH_END - RIRI_INTRO_RING_END);
    return { content: 0, ringR: (641 + 600 * k) / 1080, white: 0.55 + 0.45 * k, bar: 0, barH: 0, edgeGlow: 0 };
  }
  // 0.42 .. 0.52: scan bar sweeps over the fading-in player, white glow leaves the frame edges
  const k = (u - RIRI_INTRO_FLASH_END) / (RIRI_INTRO_END - RIRI_INTRO_FLASH_END);
  const ease = 1 - Math.pow(1 - k, 2);
  return {
    content: Math.min(1, 0.25 + 0.75 * ease),
    ringR: 0,
    white: Math.max(0, 0.35 * (1 - k * 3)),
    bar: Math.max(0, 1 - k),
    barH: 0.32 - 0.26 * ease,
    edgeGlow: Math.max(0, 1 - ease),
  };
}

/** Intro at the start, the same played backwards at the end (when enabled). */
export function computeRiriIntro(t: number, durationSec: number | undefined, enabled: boolean): RiriIntroState {
  if (!enabled) return NO_INTRO;
  if (t < RIRI_INTRO_END) return introAt(Math.max(0, t));
  if (durationSec && durationSec > 2 * RIRI_INTRO_END + 0.2 && t > durationSec - RIRI_INTRO_END) {
    return introAt(Math.max(0, durationSec - t));
  }
  return NO_INTRO;
}

// ---- Lyrics: units, rows, phrases --------------------------------------------------------------

/** A revealed piece of text: a whole word or, for a long word, one syllable chunk of it. */
export interface RiriUnit {
  /** Index of the word in the phrase. */
  word: number;
  /** Text of the unit (chunks of one word concatenate to the word). */
  text: string;
  start: number;
}

export interface RiriWord {
  text: string;
  start: number;
  end: number;
}

/** Word reveal: lands from the right with a short horizontal smear and a grey-to-white fade. */
export const RIRI_WORD_IN_SEC = 0.1;
/** Horizontal smear length at the first frame of a word, in em. */
export const RIRI_WORD_SMEAR_EM = 0.32;
/** Fresh text is a little brighter / bolder (soft bloom) and relaxes over this long. */
export const RIRI_BLOOM_SEC = 0.36;
/** Block re-centring when a row is added, and phrase swaps: fast vertical move with motion smear. */
export const RIRI_SHIFT_SEC = 0.08;
/** Phrase swap: the old block smears and fades while the new one drops in. */
export const RIRI_SWAP_SEC = 0.09;
/** A phrase stays this long after its last word when the next phrase is not right behind it. */
export const RIRI_HOLD_SEC = 0.7;
/** Gaps at least this long show the "." ".." "..." dots. */
export const RIRI_DOTS_MIN_GAP = 1.2;
/** Dot step (measured 1.05-1.15 s; two beats at 112 bpm). */
export const RIRI_DOTS_STEP_SEC = 1.07;

export function ririWords(line: LyricLine): RiriWord[] {
  const ws = (line.words ?? []).filter((w) => String(w.text || '').trim().length > 0);
  if (ws.length > 0) return ws.map((w) => ({ text: String(w.text).trim(), start: w.start, end: w.end }));
  const parts = line.text.split(/\s+/).filter(Boolean);
  const span = Math.max(0.05, line.end - line.start) / Math.max(1, parts.length);
  return parts.map((text, i) => ({ text, start: line.start + i * span, end: line.start + (i + 1) * span }));
}

const VOWEL = /[aeiouyAEIOUY]/;

/**
 * Splits a long word the way the reference types it ("mtha" + "fckas", "dino" + "saur",
 * "be-" + "beez"): at hyphens, and words of 8+ letters after a vowel group, chunks of 3+ letters.
 */
export function splitChunks(word: string): string[] {
  if (word.includes('-') && word.length > 2) {
    const parts = word.split(/(?<=-)/).filter(Boolean);
    if (parts.length > 1) return parts;
  }
  const letters = word.replace(/[^A-Za-z]/g, '');
  if (letters.length < 8) return [word];
  const chunks: string[] = [];
  let cur = '';
  const chars = Array.from(word);
  for (let i = 0; i < chars.length; i++) {
    cur += chars[i];
    const next = chars[i + 1];
    const remaining = chars.length - i - 1;
    if (cur.length >= 3 && VOWEL.test(chars[i]) && next && !VOWEL.test(next) && remaining >= 3 && chunks.length < 2) {
      chunks.push(cur);
      cur = '';
    }
  }
  if (cur) chunks.push(cur);
  return chunks.length > 1 ? chunks : [word];
}

/** Reveal units of a phrase: one per word, or one per chunk for long words (spread over ~40% of it). */
export function buildRiriUnits(words: RiriWord[]): RiriUnit[] {
  const out: RiriUnit[] = [];
  words.forEach((w, wi) => {
    const chunks = splitChunks(w.text);
    if (chunks.length === 1) {
      out.push({ word: wi, text: w.text, start: w.start });
      return;
    }
    const dur = Math.max(0.12, Math.min(0.8, (w.end - w.start) * 0.45));
    chunks.forEach((c, ci) => out.push({ word: wi, text: c, start: w.start + (dur * ci) / chunks.length }));
  });
  return out;
}

/**
 * Splits the phrase into at most `maxRows` rows, using as few rows as fit `maxW` and then the most
 * balanced split (smallest widest row): "can't tell / me nothing", "I beez in / the trap,".
 * Returns word indices per row. Words wider than maxW get their own row (the renderer shrinks them).
 */
export function layoutRiriRows(widths: number[], spaceW: number, maxW: number, maxRows = RIRI_TEXT.maxRows): number[][] {
  const n = widths.length;
  if (n === 0) return [];
  const rowW = (a: number, b: number) => {
    let w = 0;
    for (let i = a; i < b; i++) w += widths[i] + (i > a ? spaceW : 0);
    return w;
  };
  let best: { rows: number[][]; worst: number; over: number } | null = null;
  const consider = (cuts: number[]) => {
    const bounds = [0, ...cuts, n];
    const rows: number[][] = [];
    let worst = 0;
    let over = 0;
    for (let r = 0; r < bounds.length - 1; r++) {
      const w = rowW(bounds[r], bounds[r + 1]);
      worst = Math.max(worst, w);
      over += Math.max(0, w - maxW);
      rows.push(Array.from({ length: bounds[r + 1] - bounds[r] }, (_, k) => bounds[r] + k));
    }
    if (!best || over < best.over - 0.5 || (Math.abs(over - best.over) <= 0.5 && worst < best.worst - 0.5)) {
      best = { rows, worst, over };
    }
  };
  for (let rows = 1; rows <= Math.min(maxRows, n); rows++) {
    best = null;
    const rec = (start: number, left: number, cuts: number[]) => {
      if (left === 1) {
        consider(cuts);
        return;
      }
      for (let c = start + 1; c <= n - left + 1; c++) rec(c, left - 1, [...cuts, c]);
    };
    rec(0, rows, []);
    const b = best as { rows: number[][]; worst: number; over: number } | null;
    if (b && b.over <= 0.5) return b.rows;
    if (rows === Math.min(maxRows, n) && b) return b.rows;
  }
  return [Array.from({ length: n }, (_, i) => i)];
}

/** Baseline of row `i` of a block of `n` rows (design px), rows centred on the single-row baseline. */
export function rowBaseline(i: number, n: number, pitch = RIRI_TEXT.pitch, baseline1 = RIRI_TEXT.baseline1): number {
  return baseline1 + (i - (n - 1) / 2) * pitch;
}

export interface RiriPhraseWindow {
  /** Index of the lyric line shown as the main block (-1 none). */
  lineIndex: number;
  /** Previous phrase still smearing out during a swap (-1 none) and its exit progress 0..1. */
  prevIndex: number;
  prevExit: number;
  /** Instrumental dots: count 0..3 (0 = none). */
  dots: number;
  /** 0..1 fade of the block when it leaves on its own (no next phrase right behind). */
  fadeOut: number;
}

/** Which phrase is on screen at time t (pure). */
export function findRiriPhrase(lines: LyricLine[], t: number, introEnd = RIRI_INTRO_END - 0.07): RiriPhraseWindow {
  const out: RiriPhraseWindow = { lineIndex: -1, prevIndex: -1, prevExit: 0, dots: 0, fadeOut: 0 };
  const starts = lines.map((l) => {
    const ws = ririWords(l);
    return ws.length ? Math.min(l.start, ws[0].start) : l.start;
  });
  let cur = -1;
  for (let i = 0; i < lines.length; i++) if (starts[i] <= t) cur = i;
  if (cur >= 0) {
    const l = lines[cur];
    const nextStart = cur + 1 < lines.length ? starts[cur + 1] : Infinity;
    const lastEnd = Math.max(l.end, ...ririWords(l).map((w) => w.end));
    const holdUntil = Math.min(nextStart, lastEnd + RIRI_HOLD_SEC);
    if (t < holdUntil) {
      out.lineIndex = cur;
    } else if (t < holdUntil + RIRI_SWAP_SEC && nextStart > holdUntil + 0.001) {
      // leaving on its own (a gap follows)
      out.lineIndex = cur;
      out.fadeOut = (t - holdUntil) / RIRI_SWAP_SEC;
    }
    // swap smear: previous phrase overlapping the start of this one
    if (out.lineIndex === cur && cur > 0 && t - starts[cur] < RIRI_SWAP_SEC) {
      const p = lines[cur - 1];
      const pEnd = Math.max(p.end, ...ririWords(p).map((w) => w.end));
      if (pEnd + RIRI_HOLD_SEC >= starts[cur] - 0.001) {
        out.prevIndex = cur - 1;
        out.prevExit = (t - starts[cur]) / RIRI_SWAP_SEC;
      }
    }
  }
  if (out.lineIndex < 0) {
    // instrumental gap: dots when it is long enough
    const prevEnd =
      cur >= 0
        ? Math.max(lines[cur].end, ...ririWords(lines[cur]).map((w) => w.end)) + RIRI_HOLD_SEC + RIRI_SWAP_SEC
        : introEnd;
    const gapStart = Math.max(prevEnd, introEnd);
    const nextStart = cur + 1 < lines.length ? starts[cur + 1] : Infinity;
    if (t >= gapStart && nextStart - gapStart >= RIRI_DOTS_MIN_GAP) {
      const k = Math.floor((t - gapStart) / RIRI_DOTS_STEP_SEC);
      out.dots = k <= 0 ? 0 : ((k - 1) % 3) + 1;
    }
  }
  return out;
}

export interface RiriUnitState {
  /** 0..1 opacity (grey to white on black). */
  alpha: number;
  /** Horizontal offset in em (lands from the right). */
  offsetEm: number;
  /** 0..1 horizontal smear strength. */
  smear: number;
  /** 0..1 bloom strength. */
  bloom: number;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** Reveal of one unit `age` seconds after its start (null = not yet shown). */
export function unitReveal(age: number): RiriUnitState | null {
  if (age < 0) return null;
  const k = clamp01(age / RIRI_WORD_IN_SEC);
  const ease = 1 - Math.pow(1 - k, 3);
  return {
    alpha: 0.15 + 0.85 * ease,
    offsetEm: 0.12 * (1 - ease),
    smear: 1 - ease,
    bloom: Math.max(0, 1 - age / RIRI_BLOOM_SEC),
  };
}

/** Eased 0..1 progress of the vertical block move that starts at `t0`. */
export function shiftProgress(t: number, t0: number): number {
  const k = clamp01((t - t0) / RIRI_SHIFT_SEC);
  return 1 - Math.pow(1 - k, 2);
}

// ---- Frame layout ------------------------------------------------------------------------------

export interface RiriLayout {
  /** Frame px per design px. */
  s: number;
  /** Frame position of design (0, 0). */
  ox: number;
  oy: number;
  /** Extra design offset of the lyric block (portrait stacks it under the player). */
  textDX: number;
  textDY: number;
  portrait: boolean;
}

/**
 * Maps the measured 16:9 design onto any frame. 16:9 is the reference exactly. Other ratios pick the
 * larger of: the landscape layout fitted to the frame, or a stacked layout (player + ornaments on
 * top, lyrics underneath) for tall / square frames.
 */
export function ririLayout(width: number, height: number): RiriLayout {
  const aspect = width / Math.max(1, height);
  const sLand = Math.min(height / RIRI_DESIGN_H, width / (aspect >= 1.7 ? RIRI_DESIGN_W : 1600));
  // stacked: player box 960..1760 x 150..960 (810 tall), 60 gap, 3 lyric rows (~540)
  const sPort = Math.min(width / 840, height / 1450);
  if (aspect >= 1.7 || sLand >= sPort) {
    const ox = aspect >= 1.7 ? (width - RIRI_DESIGN_W * sLand) / 2 : width / 2 - 980 * sLand;
    return { s: sLand, ox, oy: (height - RIRI_DESIGN_H * sLand) / 2, textDX: 0, textDY: 0, portrait: false };
  }
  const top = (height - 1404 * sPort) / 2;
  return { s: sPort, ox: width / 2 - 1360 * sPort, oy: top - 150 * sPort, textDX: 788, textDY: 727, portrait: true };
}
