/**
 * "ourplaylist v2": pure (DOM-free, unit-tested) logic. A separate style from ourplaylist v1.
 *
 * Measured frame by frame on the reference clips 1000032849 / 1000032850 (1280x720, 29.96 fps):
 *  - Flat background in two colours, hard cut between them: purple (mean #734199, flickering in
 *    brightness every frame, 2nd-98th percentile 0.75x-1.15x, smooth: lag-1 correlation ~0.7) and
 *    navy #00001E (steady). The text is always the OTHER colour: navy #000226 on purple, a brighter
 *    purple #8F51C4 on navy (the text never flickers).
 *  - The colours swap on EVERY reveal step (each word, and each syllable of a word that is typed in
 *    syllables: "Pa" -> "Papa-" -> "Papa-pa" -> ... , "PRO" -> "PROMISE"). While a line holds with no
 *    new word the colours keep swapping about every 0.43-0.9 s (median ~0.55 s, the beat).
 *  - Normal lines: a heavy condensed grotesk (Archivo ExtraCondensed ExtraBold here, squeezed to
 *    87 %, word gaps 1.3x), centred and re-centred as it grows, cap height 9.9 % of the frame height, the cap middle on
 *    the frame centre (cap 322-393 px of 720, x-height 0.73 of the cap).
 *  - Big lines (about every other line, short ones): ONE word at a time, upper case, an ultra
 *    condensed grotesk (Anton, squeezed to 52 %), cap height 55.5 % of the frame height, centred.
 *  - A small 7-point star (outer radius 2.0 % of the height, inner 0.6 of that, soft tips) under the
 *    text at 93.8 % of the height, spinning clockwise ~73 deg/s: always the bright purple with a
 *    dark outline (so it reads filled on navy and as an outlined star on purple); it grows in over
 *    the first ~0.35 s of the video.
 *  - Watermark "- handle -" in a small bold sans (em 3.1 % of the height) tucked under the line
 *    (baseline 3.5 % below the line's baseline) on every 3rd normal line once it is complete; it
 *    jumps with the colour: right-aligned under the end of the line on navy, starting 27 % into the
 *    line on purple.
 *  - A grunge print texture (specks, thin scratches) eats into the letters; it stays put on screen.
 *    (v2: only on the normal lines by default; the big words are drawn clean, see `bigGrunge`.)
 *  - Font (v2): Coolvetica Rg (Typodermic) for the lines and the big words, the user's reference
 *    face. It is not bundled (its licence does not allow it): it comes from the device, the
 *    Coolvetica web font the app links in index.html, or the user's upload. The bundled condensed
 *    faces of v1 (Archivo ExtraCondensed / Anton) stay as the "Condensed" option.
 *  - The last ~0.45 s fades to black.
 *
 * Everything here is a pure function of the lyrics + time, so the preview and the export match.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { wordChunks } from './wordChunks';

// ---- Settings ----------------------------------------------------------------------------------

export interface Op2Palette {
  id: string;
  label: string;
  bgDark: string;
  bgLight: string;
  textOnDark: string;
  textOnLight: string;
}

/** 'purple' is the reference; the rest keep its contrast (dark ink on the light colour, a brighter tint on the dark one). */
export const OP2_PALETTES: Op2Palette[] = [
  { id: 'purple', label: 'Purple / Navy', bgDark: '#00001E', bgLight: '#74429C', textOnDark: '#8F51C4', textOnLight: '#000226' },
  { id: 'red', label: 'Red / Black', bgDark: '#120003', bgLight: '#B0202E', textOnDark: '#E2384A', textOnLight: '#160004' },
  { id: 'blue', label: 'Blue / Ink', bgDark: '#000A1C', bgLight: '#2F5FC4', textOnDark: '#4F82EE', textOnLight: '#000A20' },
  { id: 'green', label: 'Green / Forest', bgDark: '#001408', bgLight: '#2F9A55', textOnDark: '#47C673', textOnLight: '#00160A' },
  { id: 'pink', label: 'Pink / Plum', bgDark: '#1A0014', bgLight: '#C2479A', textOnDark: '#EE63C0', textOnLight: '#1C0016' },
  { id: 'orange', label: 'Orange / Brown', bgDark: '#170800', bgLight: '#D06A1E', textOnDark: '#F58A36', textOnLight: '#1A0900' },
  { id: 'teal', label: 'Teal / Deep sea', bgDark: '#001416', bgLight: '#1E8C8C', textOnDark: '#33BABA', textOnLight: '#001618' },
  { id: 'yellow', label: 'Yellow / Black', bgDark: '#0E0C00', bgLight: '#C9A818', textOnDark: '#EBCB2E', textOnLight: '#121000' },
  { id: 'mono', label: 'Grey / Black', bgDark: '#050505', bgLight: '#7A7A7A', textOnDark: '#A8A8A8', textOnLight: '#060606' },
  { id: 'lilac', label: 'Lilac / Wine', bgDark: '#1C0010', bgLight: '#9B7BD0', textOnDark: '#B898EE', textOnLight: '#1E0012' },
];

/** Which lines are shown as big words. */
export type Op2BigRule = 'alternate' | 'short' | 'all' | 'none';
export const OP2_BIG_RULES: Op2BigRule[] = ['alternate', 'short', 'all', 'none'];
/** How a word comes in: in syllable steps (reference) or whole. */
export type Op2Reveal = 'syllable' | 'word';
/** Where the watermark sits under the line. 'jump' = the reference (end on dark, inside on light). */
export type Op2WmPlace = 'jump' | 'right' | 'centre' | 'left';
export const OP2_WM_PLACES: Op2WmPlace[] = ['jump', 'right', 'centre', 'left'];
/** Face of the lines: Coolvetica Rg (default since v2) or the bundled condensed grotesk (v1). */
export type Op2Font = 'coolvetica' | 'condensed';
export const OP2_FONTS: Op2Font[] = ['coolvetica', 'condensed'];
/** Face of the big words: the same face as the lines, or the bundled ultra-condensed Anton (v1). */
export type Op2BigFont = 'same' | 'condensed';
export const OP2_BIG_FONTS: Op2BigFont[] = ['same', 'condensed'];
/** Biggest the big word size slider goes, %. */
export const OP2_BIG_SIZE_MAX = 400;

export interface Ourplaylist2Settings {
  v: number;
  palette: string;
  bgDark: string;
  bgLight: string;
  textOnDark: string;
  textOnLight: string;
  /** First reveal lands on the dark colour (reference: the first word is on purple). */
  startDark: boolean;
  /** Normal line size, 100 = reference (cap 9.9 % of the height). */
  lineSize: number;
  /** Horizontal squeeze of the line font, % (reference 89). */
  lineSqueeze: number;
  /** Extra word spacing, % of a normal space (100 = font's own). */
  wordSpace: number;
  /** Line face (v2: Coolvetica Rg). An uploaded font (style.customFontFamily) still goes first. */
  font: Op2Font;
  /** Big word face: the line face, or the bundled ultra-condensed Anton. */
  bigFont: Op2BigFont;
  /** Big word size, 100 = reference (cap 55.5 % of the height), up to OP2_BIG_SIZE_MAX. */
  bigSize: number;
  /** Keep big words inside the frame (shrink to the width / height limit). Off = they may run off the edges. */
  bigFit: boolean;
  /** Widest a big word may get when kept inside the frame, % of the frame width. */
  bigMaxWidth: number;
  /** Horizontal squeeze of the big word font, % (reference 55). */
  bigSqueeze: number;
  bigRule: Op2BigRule;
  /** Lines with more words than this are never big. */
  bigMaxWords: number;
  /** Big words in CAPITALS (reference). */
  bigCaps: boolean;
  reveal: Op2Reveal;
  /** Colours swap on every reveal step. */
  flipOnWords: boolean;
  /** While a line holds, the colours keep swapping every this many seconds (0 = off). */
  idleFlipSec: number;
  /** Brightness flicker of the light background, % (100 = reference). */
  flicker: number;
  /** How long a finished line stays after its last word ends when nothing follows, s. */
  holdSec: number;
  symbol: boolean;
  symbolSize: number;
  /** Spin speed in degrees per second (reference 73, clockwise). Negative = anticlockwise. */
  symbolSpin: number;
  symbolPoints: number;
  /** Distance of the symbol below the centre, % of the reference. */
  symbolDistance: number;
  /** Grunge print texture on the normal lines, % (100 = reference). */
  grunge: number;
  /** Grunge print texture on the big words, % (v2 default 0: clean big words). */
  bigGrunge: number;
  /** Fine grain over the frame, % (reference has almost none). */
  grain: number;
  endFade: boolean;
  wmText: string;
  /** Draw the watermark at all (blank text draws the creator handle; switch this off to hide it). */
  wmShow: boolean;
  /** Watermark on every Nth normal line (1 = every line, 0 = never). */
  wmEvery: number;
  wmDashes: boolean;
  wmPlace: Op2WmPlace;
  wmSize: number;
  seed: number;
}

/** v2: Coolvetica Rg default face, big words without the grunge texture, bigger big-word sizes. */
export const OP2_VERSION = 2;

export const OP2_DEFAULTS: Ourplaylist2Settings = {
  v: OP2_VERSION,
  palette: 'purple',
  bgDark: '#00001E',
  bgLight: '#74429C',
  textOnDark: '#8F51C4',
  textOnLight: '#000226',
  startDark: false,
  lineSize: 100,
  lineSqueeze: 87,
  wordSpace: 130,
  font: 'coolvetica',
  bigFont: 'same',
  bigSize: 100,
  bigFit: true,
  bigMaxWidth: 90,
  bigSqueeze: 52,
  bigRule: 'alternate',
  bigMaxWords: 5,
  bigCaps: true,
  reveal: 'syllable',
  flipOnWords: true,
  idleFlipSec: 0.55,
  flicker: 100,
  holdSec: 4.0,
  symbol: true,
  symbolSize: 100,
  symbolSpin: 73,
  symbolPoints: 7,
  symbolDistance: 100,
  grunge: 100,
  bigGrunge: 0,
  grain: 0,
  endFade: true,
  wmText: '',
  wmShow: true,
  wmEvery: 3,
  wmDashes: true,
  wmPlace: 'jump',
  wmSize: 100,
  seed: 7,
};

function num(v: unknown, lo: number, hi: number, d: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
}
function hex(v: unknown, d: string): string {
  return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toUpperCase() : d;
}
function bool(v: unknown, d: boolean): boolean {
  return typeof v === 'boolean' ? v : d;
}
function pick<T extends string>(v: unknown, all: readonly T[], d: T): T {
  return typeof v === 'string' && (all as readonly string[]).includes(v) ? (v as T) : d;
}

export function ourplaylist2Settings(style: Pick<LyricStyleConfig, 'ourplaylist2'> | null | undefined): Ourplaylist2Settings {
  const r = (style?.ourplaylist2 && typeof style.ourplaylist2 === 'object' ? style.ourplaylist2 : {}) as Record<string, unknown>;
  const D = OP2_DEFAULTS;
  const palette = typeof r.palette === 'string' && (r.palette === 'custom' || OP2_PALETTES.some((p) => p.id === r.palette)) ? r.palette : D.palette;
  return {
    v: OP2_VERSION,
    palette,
    bgDark: hex(r.bgDark, D.bgDark),
    bgLight: hex(r.bgLight, D.bgLight),
    textOnDark: hex(r.textOnDark, D.textOnDark),
    textOnLight: hex(r.textOnLight, D.textOnLight),
    startDark: bool(r.startDark, D.startDark),
    lineSize: num(r.lineSize, 40, 250, D.lineSize),
    lineSqueeze: num(r.lineSqueeze, 40, 140, D.lineSqueeze),
    wordSpace: num(r.wordSpace, 40, 300, D.wordSpace),
    font: pick(r.font, OP2_FONTS, D.font),
    bigFont: pick(r.bigFont, OP2_BIG_FONTS, D.bigFont),
    bigSize: num(r.bigSize, 30, OP2_BIG_SIZE_MAX, D.bigSize),
    bigFit: bool(r.bigFit, D.bigFit),
    bigMaxWidth: num(r.bigMaxWidth, 40, 100, D.bigMaxWidth),
    bigSqueeze: num(r.bigSqueeze, 30, 140, D.bigSqueeze),
    bigRule: pick(r.bigRule, OP2_BIG_RULES, D.bigRule),
    bigMaxWords: Math.round(num(r.bigMaxWords, 1, 6, D.bigMaxWords)),
    bigCaps: bool(r.bigCaps, D.bigCaps),
    reveal: pick(r.reveal, ['syllable', 'word'] as const, D.reveal),
    flipOnWords: bool(r.flipOnWords, D.flipOnWords),
    idleFlipSec: num(r.idleFlipSec, 0, 5, D.idleFlipSec),
    flicker: num(r.flicker, 0, 300, D.flicker),
    holdSec: num(r.holdSec, 0, 10, D.holdSec),
    symbol: bool(r.symbol, D.symbol),
    symbolSize: num(r.symbolSize, 30, 300, D.symbolSize),
    symbolSpin: num(r.symbolSpin, -720, 720, D.symbolSpin),
    symbolPoints: Math.round(num(r.symbolPoints, 4, 12, D.symbolPoints)),
    symbolDistance: num(r.symbolDistance, 30, 150, D.symbolDistance),
    grunge: num(r.grunge, 0, 200, D.grunge),
    // saves from before v2 had no big-word setting: their big words come out clean too
    bigGrunge: num(r.bigGrunge, 0, 200, D.bigGrunge),
    grain: num(r.grain, 0, 100, D.grain),
    endFade: bool(r.endFade, D.endFade),
    wmText: typeof r.wmText === 'string' ? r.wmText.slice(0, 64) : D.wmText,
    wmShow: bool(r.wmShow, D.wmShow),
    wmEvery: Math.round(num(r.wmEvery, 0, 8, D.wmEvery)),
    wmDashes: bool(r.wmDashes, D.wmDashes),
    wmPlace: pick(r.wmPlace, OP2_WM_PLACES, D.wmPlace),
    wmSize: num(r.wmSize, 40, 250, D.wmSize),
    seed: Math.round(num(r.seed, 0, 99999, D.seed)),
  };
}

export function op2Colors(s: Ourplaylist2Settings): Omit<Op2Palette, 'id' | 'label'> {
  const p = OP2_PALETTES.find((x) => x.id === s.palette);
  if (p) return { bgDark: p.bgDark, bgLight: p.bgLight, textOnDark: p.textOnDark, textOnLight: p.textOnLight };
  return { bgDark: s.bgDark, bgLight: s.bgLight, textOnDark: s.textOnDark, textOnLight: s.textOnLight };
}

// ---- Measured geometry (fractions of the layout unit; the unit is the height on 16:9) -------------

/** Normal line cap height. */
export const OP2_LINE_CAP = 0.099;
/** Big word cap height. */
export const OP2_BIG_CAP = 0.555;
/** Star: outer radius, inner/outer ratio, centre below the frame centre. */
export const OP2_STAR_R = 0.0201;
export const OP2_STAR_INNER = 0.6;
export const OP2_STAR_DY = 0.438;
/** Watermark em, its baseline below the line baseline, inset from the line end, start inside the line. */
export const OP2_WM_EM = 0.0306;
export const OP2_WM_DROP = 0.0347;
export const OP2_WM_INSET = 0.008;
export const OP2_WM_INNER = 0.27;
/** Widest a line / big word may get, share of the frame width. */
export const OP2_MAX_W = 0.9;
/** Tallest a big word's cap height may get when kept inside the frame, share of the frame height. */
export const OP2_BIG_MAX_CAP_H = 0.9;

/**
 * Scale (<= 1) that keeps a big word inside the frame: `width` is its drawn width and `cap` its cap
 * height at the requested size. 1 when fitting is off (the word may run off the edges).
 */
export function op2BigFitScale(width: number, cap: number, W: number, H: number, fit: boolean, maxWidthPct: number): number {
  if (!fit) return 1;
  let f = 1;
  const maxW = W * (maxWidthPct / 100);
  if (width > maxW && width > 0) f = Math.min(f, maxW / width);
  const maxCap = H * OP2_BIG_MAX_CAP_H;
  if (cap > maxCap && cap > 0) f = Math.min(f, maxCap / cap);
  return f;
}

/** End fade length, s. */
export const OP2_END_FADE = 0.45;

/**
 * Layout unit: the frame height on landscape frames (as measured), and 0.75 x the width on narrow
 * ones, so a 9:16 phone frame gets type sized for its width instead of overflowing.
 */
export function op2Unit(width: number, height: number): number {
  return Math.max(1, Math.min(height, width * 0.75));
}

// ---- Plan --------------------------------------------------------------------------------------

export interface Op2Step {
  /** Time this step appears. */
  t: number;
  /** Word index in the line. */
  w: number;
  /** Text of that word shown so far ("Pa", "Papa-", ...). */
  part: string;
}

export interface Op2Line {
  index: number;
  big: boolean;
  words: string[];
  steps: Op2Step[];
  start: number;
  /** When the line leaves the screen. */
  end: number;
  /** Time the line is complete (its last step). */
  doneAt: number;
  /** Watermark shown under this line once complete. */
  wm: boolean;
}

export interface Op2Plan {
  lines: Op2Line[];
  /** Colour swap times (sorted). */
  flips: number[];
}

function cleanWords(line: LyricLine): Array<{ text: string; start: number; end: number }> {
  const ws = Array.isArray(line?.words) ? line.words : [];
  const out: Array<{ text: string; start: number; end: number }> = [];
  for (const w of ws) {
    const text = typeof w?.text === 'string' ? w.text.trim() : '';
    if (!text) continue;
    const start = Number.isFinite(w.start) ? w.start : line.start;
    const end = Number.isFinite(w.end) && w.end > start ? w.end : start + 0.3;
    out.push({ text, start, end });
  }
  if (!out.length && typeof line?.text === 'string' && line.text.trim()) {
    // a line without word timing: spread its words over the line
    const parts = line.text.trim().split(/\s+/);
    const dur = Math.max(0.2, (line.end ?? line.start + parts.length * 0.3) - line.start);
    parts.forEach((p, i) => out.push({ text: p, start: line.start + (dur * i) / parts.length, end: line.start + (dur * (i + 1)) / parts.length }));
  }
  return out;
}

/** Whether line `i` (among `count`) with `nWords` words is a big-word line. */
export function op2IsBig(rule: Op2BigRule, i: number, nWords: number, maxWords: number): boolean {
  if (rule === 'none' || nWords < 1) return false;
  if (nWords > maxWords) return false;
  if (rule === 'all' || rule === 'short') return true;
  // alternate: the reference opens on a normal line, then big, normal, big...
  return i % 2 === 1;
}

/** Shortest syllable step, s: a word sung faster than this per step comes in whole. */
export const OP2_MIN_STEP = 0.09;

/** The steps a word is revealed in (syllables when the word is long enough in time). */
export function op2WordSteps(text: string, start: number, end: number, reveal: Op2Reveal, w: number): Op2Step[] {
  if (reveal === 'word') return [{ t: start, w, part: text }];
  const chunks = wordChunks(text);
  const dur = Math.max(0, end - start);
  if (chunks.length <= 1 || dur / chunks.length < OP2_MIN_STEP) return [{ t: start, w, part: text }];
  const out: Op2Step[] = [];
  let acc = 0;
  for (const c of chunks) {
    out.push({ t: start + acc * dur, w, part: c.text });
    acc += c.share;
  }
  return out;
}

export function buildOp2Plan(lines: LyricLine[], s: Ourplaylist2Settings, durationSec = 0): Op2Plan {
  const src = (Array.isArray(lines) ? lines : []).filter((l) => l && Number.isFinite(l.start)).slice().sort((a, b) => a.start - b.start);
  const out: Op2Line[] = [];
  let normalCount = 0;
  src.forEach((l) => {
    const words = cleanWords(l);
    if (!words.length) return;
    const idx = out.length;
    const big = op2IsBig(s.bigRule, idx, words.length, s.bigMaxWords);
    const steps: Op2Step[] = [];
    words.forEach((w, k) => steps.push(...op2WordSteps(w.text, w.start, w.end, s.reveal, k)));
    steps.sort((a, b) => a.t - b.t);
    const lastEnd = Math.max(words[words.length - 1].end, l.end ?? 0);
    let wm = false;
    if (!big) {
      normalCount++;
      wm = s.wmEvery > 0 && normalCount % s.wmEvery === 0;
    }
    out.push({ index: idx, big, words: words.map((w) => w.text), steps, start: steps[0].t, end: lastEnd + s.holdSec, doneAt: steps[steps.length - 1].t, wm });
  });
  // a line leaves when the next one starts
  for (let i = 0; i + 1 < out.length; i++) out[i].end = Math.min(out[i].end, out[i + 1].start);
  if (durationSec > 0 && out.length) out[out.length - 1].end = Math.max(out[out.length - 1].end, Math.min(durationSec, out[out.length - 1].end + 60));
  for (const l of out) l.end = Math.max(l.end, l.doneAt + 0.05);

  // colour swaps: every reveal step, and on the beat while a line holds
  const flips: number[] = [];
  for (const l of out) {
    const times = s.flipOnWords ? l.steps.map((x) => x.t) : [l.start];
    let last = -Infinity;
    for (let k = 0; k < times.length; k++) {
      const t = times[k];
      if (t - last < 1 / 30) continue; // never two swaps in one frame
      // idle swaps in the gap before this step
      if (s.idleFlipSec > 0 && Number.isFinite(last)) {
        for (let x = last + s.idleFlipSec; x < t - s.idleFlipSec * 0.6; x += s.idleFlipSec) flips.push(x);
      }
      flips.push(t);
      last = t;
    }
    // after the last word: on the beat until the line leaves (not right before the next line's first swap)
    const next = out[l.index + 1];
    const stop = next && next.start <= l.end + 1e-6 ? l.end - s.idleFlipSec * 0.6 : l.end - 0.05;
    if (s.idleFlipSec > 0) for (let x = last + s.idleFlipSec; x < stop; x += s.idleFlipSec) flips.push(x);
  }
  flips.sort((a, b) => a - b);
  return { lines: out, flips };
}

/** Number of swaps at or before `t` (binary search). */
export function op2FlipCount(flips: number[], t: number): number {
  let lo = 0;
  let hi = flips.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (flips[m] <= t) lo = m + 1;
    else hi = m;
  }
  return lo;
}

/** True when the background is the light colour at `t`. Before the first swap it is dark (so the first word lands on light). */
export function op2IsLight(plan: Op2Plan, t: number, startDark: boolean): boolean {
  const odd = op2FlipCount(plan.flips, t) % 2 === 1;
  return startDark ? !odd : odd;
}

export function op2LineAt(plan: Op2Plan, t: number): Op2Line | null {
  // lines are sorted by start
  let lo = 0;
  let hi = plan.lines.length - 1;
  let best = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (plan.lines[m].start <= t) {
      best = m;
      lo = m + 1;
    } else hi = m - 1;
  }
  if (best < 0) return null;
  const l = plan.lines[best];
  return t < l.end ? l : null;
}

/** What a line shows at `t`: normal lines the words so far, big lines only the current word. */
export function op2Visible(line: Op2Line, t: number): { text: string; part: string; word: number; complete: boolean } {
  let k = -1;
  for (let i = 0; i < line.steps.length; i++) if (line.steps[i].t <= t) k = i;
  if (k < 0) return { text: '', part: '', word: -1, complete: false };
  const st = line.steps[k];
  const complete = k === line.steps.length - 1;
  if (line.big) return { text: st.part, part: st.part, word: st.w, complete };
  const parts = line.words.slice(0, st.w);
  parts.push(st.part);
  return { text: parts.join(' '), part: st.part, word: st.w, complete };
}

// ---- Motion / texture ----------------------------------------------------------------------------

/**
 * Brightness of the light background (1 = palette colour). Two incommensurate waves give the smooth,
 * frame-to-frame flicker of the reference (std ~7.5 %, lag-1 correlation ~0.7 at 30 fps).
 */
export function op2Flicker(t: number, amount: number): number {
  const a = 0.147 * (amount / 100);
  const v = 0.6 * Math.sin(2 * Math.PI * 3.1 * t) + 0.4 * Math.sin(2 * Math.PI * 4.7 * t + 1.3) + 0.25 * Math.sin(2 * Math.PI * 1.3 * t + 0.4);
  return Math.max(0.3, 1 + a * v);
}

/** Star rotation in radians at `t` (positive = clockwise on screen). */
export function op2StarAngle(t: number, degPerSec: number): number {
  return (t * degPerSec * Math.PI) / 180;
}

/** Star outline (n points), centred on 0,0, first tip straight up, rotated by `angle`. */
export function op2StarPoints(n: number, rOut: number, rIn: number, angle: number): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < n * 2; i++) {
    const r = i % 2 === 0 ? rOut : rIn;
    const a = angle - Math.PI / 2 + (i * Math.PI) / n;
    pts.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return pts;
}

/** Star scale during its grow-in at the start of the video (0 -> 1 between 0.1 s and 0.4 s). */
export function op2StarIntro(t: number): number {
  const x = Math.max(0, Math.min(1, (t - 0.1) / 0.3));
  return 1 - (1 - x) * (1 - x);
}

/** Whole-frame fade at the end of the song (1 = full, 0 = black). */
export function op2EndFade(t: number, durationSec: number, on: boolean): number {
  if (!on || !(durationSec > 0)) return 1;
  const left = durationSec - t;
  if (left >= OP2_END_FADE) return 1;
  return Math.max(0, left / OP2_END_FADE);
}

/** Watermark x (left edge) for a line spanning [x0, x1], watermark width `w`. */
export function op2WmX(place: Op2WmPlace, light: boolean, x0: number, x1: number, w: number, inset: number): number {
  const lw = x1 - x0;
  const right = x1 - inset - w;
  const inner = x0 + OP2_WM_INNER * lw;
  if (place === 'right') return right;
  if (place === 'left') return x0 + inset;
  if (place === 'centre') return (x0 + x1) / 2 - w / 2;
  return light ? Math.min(inner, right) : right;
}

export function op2WmLabel(text: string, dashes: boolean): string {
  const t = text.trim();
  if (!t) return '';
  return dashes ? `- ${t} -` : t;
}

/** Simple seeded hash in [0, 1). */
export function op2Hash(seed: number, a: number, b = 0): number {
  let h = (seed * 374761393 + a * 668265263 + b * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return ((h >>> 0) % 100000) / 100000;
}
