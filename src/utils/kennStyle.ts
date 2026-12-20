/**
 * "kenn v1": pure (DOM-free, unit-tested) logic.
 *
 * Measured frame by frame on the two reference clips (1000032780 / 1000032781, 1280x720, 29.97 fps):
 *  - Two colours only: deep navy #000127 and pale ice blue #D3DDF2. The background flips between
 *    them on every new word (a word typing onto a line, a lone word, a giant word); the text is
 *    always the other colour. Hard cuts, no gradients. Before the first word the frame is dark.
 *  - Small lines: a heavy geometric grotesk (Onest 800 here), tracking -0.07 em, x-height 55 px at
 *    720 p (7.6 % of the height) whatever the line length, the x-height band centred at 51.7 % of the
 *    height. Words type on one by one and the line re-centres on every word ("build").
 *    Variants seen in the reference, picked per line by a seeded hash:
 *      - scatter: the full line is spread across the frame, only the current word shows in its own
 *        slot ("when" far left ... "to" far right);
 *      - stack: 2-3 centred rows (x-height 45 px, row pitch 103 px), typing on word by word;
 *      - karaoke: an all-caps outline block (cap height 48 px), the sung word filled solid;
 *      - thin: the regular weight (x-height 50 px), one flip for the whole line.
 *  - Giant words: an ultra-condensed heavy all-caps face (League Gothic squeezed to 54 %: stems
 *    44-47 px like the reference), cap height 77.2 % of the height (556 px at 720 p, top at 11.3 %), centred.
 *    Effects: build (the first half of the letters, then the whole word, SENSI -> SENSITIVE), echo
 *    (copies zoom out behind the word in mid tones and settle at 1.35x / 1.75x / 2.3x, GOLD),
 *    outline (the first 40 % of the letters solid, the rest outlined, IMMATURITY), plain, and the
 *    split: the giant word is cut through the middle by a band 11.7 % of the height opening over
 *    0.2 s, and the next line sits in the gap (SENSITIVE / "And Delicate Kinda Like a Tuberose").
 *  - Exits: a horizontal motion-blur smear over the last ~0.24 s of a scene (hard cut after), or a
 *    solid circle in the next background colour growing from the centre over ~0.17 s (ease-in).
 *  - Overlay: water on glass. Drops and drips only show where they cross the letters (refraction of
 *    a flat colour is invisible): they cut background-coloured holes and runs into the text. A few
 *    faint drips and scratch lines show on the background (the two-colour swap P + N - x), and the
 *    text has a slight refraction wobble.
 *  - Watermark "@Ken lyrics" (Onest bold, cap height ~18 px, baseline at 92.8 %) under plain giant words.
 *
 * Everything here is a pure function of the lyrics + time, so the preview and the export match.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';

// ---- Settings ----------------------------------------------------------------------------------

export type KennFlipMode = 'word' | 'scene' | 'off';
export type KennGiantMode = 'auto' | 'list' | 'off';
export type KennWatermarkMode = 'giant' | 'always' | 'off';

export interface KennSettings {
  v: number;
  /** The two colours: the background flips between them, the text is always the other one. */
  dark: string;
  light: string;
  /** The first word lands on the light background (reference) or the dark one. */
  startLight: boolean;
  /** When the background flips: every new word (reference), every scene, or never. */
  flip: KennFlipMode;
  /** Small text size, 100 = the reference (x-height 7.6 % of the height). */
  textSize: number;
  /** Giant word size, 100 = the reference (cap height 77 % of the height). */
  giantSize: number;
  /** Which words go giant: auto (seeded pick + listed + ALL CAPS words), only the list, or none. */
  giantMode: KennGiantMode;
  /** Auto: chance (0-100) that a line's last long word goes giant. */
  giantChance: number;
  /** Comma separated words (or short phrases) that always go giant. */
  giantWords: string;
  /** Giant effects allowed. */
  echo: boolean;
  build: boolean;
  outline: boolean;
  split: boolean;
  /** Chance (0-100) that a giant word is split open with the next line in the gap. */
  splitChance: number;
  /** Chances (0-100) of each small-line layout (the rest type on as one centred line). */
  scatterChance: number;
  stackChance: number;
  karaokeChance: number;
  thinChance: number;
  /** Exit smear (horizontal motion blur). */
  smear: boolean;
  smearMs: number;
  /** Circle wipe between scenes. */
  circle: boolean;
  circleChance: number;
  /** Rain / drips / scratches overlay amount (0 = off). */
  rain: number;
  /** Refraction wobble of the text (0 = off). */
  wobble: number;
  /** Watermark (blank = none). */
  wmText: string;
  wmMode: KennWatermarkMode;
  wmSize: number;
  /** Seed for every random pick (layouts, giant words, positions, rain). */
  seed: number;
}

export const KENN_VERSION = 1;

export const KENN_DEFAULTS: KennSettings = {
  v: KENN_VERSION,
  dark: '#000127',
  light: '#D3DDF2',
  startLight: true,
  flip: 'word',
  textSize: 100,
  giantSize: 100,
  giantMode: 'auto',
  giantChance: 45,
  giantWords: '',
  echo: true,
  build: true,
  outline: true,
  split: true,
  splitChance: 55,
  scatterChance: 22,
  stackChance: 22,
  karaokeChance: 12,
  thinChance: 8,
  smear: true,
  smearMs: 240,
  circle: true,
  circleChance: 25,
  rain: 60,
  wobble: 35,
  wmText: '@Ken lyrics',
  wmMode: 'giant',
  wmSize: 100,
  seed: 1,
};

const HEX = /^#[0-9a-fA-F]{6}$/;
function num(v: unknown, lo: number, hi: number, d: number): number {
  const n = typeof v === 'number' ? v : Number.NaN;
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
}
function pick<T extends string>(v: unknown, allowed: readonly T[], d: T): T {
  return allowed.includes(v as T) ? (v as T) : d;
}
function hex(v: unknown, d: string): string {
  return typeof v === 'string' && HEX.test(v) ? v.toUpperCase() : d;
}
function bool(v: unknown, d: boolean): boolean {
  return typeof v === 'boolean' ? v : d;
}

/** The style's settings with every field validated; missing fields use the defaults. */
export function kennSettings(style: Pick<LyricStyleConfig, 'kenn'> | null | undefined): KennSettings {
  const r = (style?.kenn && typeof style.kenn === 'object' ? style.kenn : {}) as Record<string, unknown>;
  const D = KENN_DEFAULTS;
  return {
    v: KENN_VERSION,
    dark: hex(r.dark, D.dark),
    light: hex(r.light, D.light),
    startLight: bool(r.startLight, D.startLight),
    flip: pick(r.flip, ['word', 'scene', 'off'] as const, D.flip),
    textSize: num(r.textSize, 40, 200, D.textSize),
    giantSize: num(r.giantSize, 40, 130, D.giantSize),
    giantMode: pick(r.giantMode, ['auto', 'list', 'off'] as const, D.giantMode),
    giantChance: num(r.giantChance, 0, 100, D.giantChance),
    giantWords: typeof r.giantWords === 'string' ? r.giantWords.slice(0, 400) : D.giantWords,
    echo: bool(r.echo, D.echo),
    build: bool(r.build, D.build),
    outline: bool(r.outline, D.outline),
    split: bool(r.split, D.split),
    splitChance: num(r.splitChance, 0, 100, D.splitChance),
    scatterChance: num(r.scatterChance, 0, 100, D.scatterChance),
    stackChance: num(r.stackChance, 0, 100, D.stackChance),
    karaokeChance: num(r.karaokeChance, 0, 100, D.karaokeChance),
    thinChance: num(r.thinChance, 0, 100, D.thinChance),
    smear: bool(r.smear, D.smear),
    smearMs: num(r.smearMs, 60, 800, D.smearMs),
    circle: bool(r.circle, D.circle),
    circleChance: num(r.circleChance, 0, 100, D.circleChance),
    rain: num(r.rain, 0, 100, D.rain),
    wobble: num(r.wobble, 0, 100, D.wobble),
    wmText: typeof r.wmText === 'string' ? r.wmText.slice(0, 64) : D.wmText,
    wmMode: pick(r.wmMode, ['giant', 'always', 'off'] as const, D.wmMode),
    wmSize: num(r.wmSize, 40, 250, D.wmSize),
    seed: Math.round(num(r.seed, 0, 99999, D.seed)),
  };
}

// ---- Measured geometry (fractions of the reference 1280x720 frame) ------------------------------

/** Small text x-height / unit (55 px at 720 p). */
export const KENN_XH = 55 / 720;
/** Stacked rows: x-height and row pitch / unit (45 px, 103 px). */
export const KENN_STACK_XH = 45 / 720;
export const KENN_STACK_PITCH = 103 / 720;
/** Thin line x-height / unit (50 px). */
export const KENN_THIN_XH = 50 / 720;
/** Karaoke caps: cap height and row pitch / unit. */
export const KENN_KARA_CAP = 48 / 720;
export const KENN_KARA_PITCH = 105 / 720;
/** Centre of the x-height band of a single line (fraction of the height). */
export const KENN_TEXT_CY = 372 / 720;
/** Tracking of the small text, em. */
export const KENN_TRACK_EM = -0.07;
/** Giant: cap height and its centre (fractions of the height), horizontal squeeze. */
export const KENN_GIANT_CAP = 556 / 720;
export const KENN_GIANT_CY = 359 / 720;
export const KENN_GIANT_SQUEEZE = 0.54;
/** Giant words never get wider than this fraction of the frame width. */
export const KENN_GIANT_MAX_W = 0.965;
/** Split: gap height (fraction of the height) and opening time. */
export const KENN_SPLIT_GAP = 84 / 720;
export const KENN_SPLIT_OPEN_SEC = 0.2;
/** Split companion line: x-height / unit, grown until the line is 69 % of the width, at most 42 px
 * ("And Delicate Kinda Like a Tuberose" 31 px, "be until we're old" 42 px). */
export const KENN_SPLIT_XH = 31 / 720;
export const KENN_SPLIT_XH_MAX = 42 / 720;
export const KENN_SPLIT_FILL = 0.69;
/** Scatter: the line is spread between these x fractions. */
export const KENN_SCATTER_L = 0.035;
export const KENN_SCATTER_R = 0.915;
/** Circle wipe: duration and starting radius (fraction of the height). */
export const KENN_CIRCLE_SEC = 0.17;
export const KENN_CIRCLE_R0 = 0.07;
/** Echo ghost (GOLD, measured on 30 frames): one copy of the word behind it that zooms out from
 * 1.2x to ~1.9x (scale = 1.18 + 0.75 (1 - e^(-t/0.33))) while sliding from +8 % to -7 % of the
 * width, and fades from the text colour towards the background in 4-frame steps
 * (mix = 0.15 + 0.8 (1 - e^(-t/0.5))). It is gone after 1 s. Two darker trailing copies show
 * during the first 0.2 s. */
export const KENN_ECHO_LIFE = 1.0;
export const KENN_ECHO_STEP = 4 / 30;
/** Build: the first part of the giant word shows for this share of the word's time (min 0.25 s). */
export const KENN_BUILD_SHARE = 0.5;
/** Outline: share of the letters drawn solid. */
export const KENN_OUTLINE_SOLID = 0.4;
/** A scene stays this long after its last word when nothing follows sooner. */
export const KENN_HOLD_SEC = 1.0;
/** Watermark: cap height and baseline (fractions of the height). */
export const KENN_WM_CAP = 18 / 720;
export const KENN_WM_BASELINE = 668 / 720;

/** Layout unit: 720 at 1280x720; tall or narrow frames scale down so 16:9 layouts still fit. */
export function kennUnit(width: number, height: number): number {
  return Math.min(height, width * 0.5625);
}

// ---- Seeded randomness --------------------------------------------------------------------------

/** Deterministic hash -> [0, 1). */
export function hash01(seed: number, a: number, b = 0): number {
  let h = Math.imul((seed | 0) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul((a | 0) + 0x632be5ab, 0xc2b2ae35) ^ Math.imul((b | 0) + 0x27d4eb2f, 0x165667b1);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

// ---- Words --------------------------------------------------------------------------------------

export interface KennWord {
  text: string;
  start: number;
  end: number;
}

/** Words of a line with usable times (a line without word timing is spread evenly). */
export function kennLineWords(line: LyricLine): KennWord[] {
  const ws = Array.isArray(line.words) ? line.words.filter((w) => w && typeof w.text === 'string' && w.text.trim()) : [];
  let out: KennWord[];
  if (ws.length && ws.every((w) => Number.isFinite(w.start))) {
    out = ws.map((w) => ({ text: w.text.trim(), start: Math.max(line.start, w.start), end: Number.isFinite(w.end) ? w.end : Number.NaN }));
  } else {
    const parts = (line.text || '').split(/\s+/).filter(Boolean);
    const span = Math.max(0.05, line.end - line.start);
    out = parts.map((text, i) => ({ text, start: line.start + (span * i) / Math.max(1, parts.length), end: Number.NaN }));
  }
  out.sort((a, b) => a.start - b.start);
  for (let i = 0; i < out.length; i++) {
    const next = out[i + 1]?.start ?? Math.max(line.end, out[i].start + 0.2);
    if (!Number.isFinite(out[i].end) || out[i].end <= out[i].start) out[i].end = Math.max(out[i].start + 0.05, next);
  }
  return out;
}

const STOP = new Set(
  'a an the and or but so of to in on at by for with from up down out off is am are was were be been being i im i\'m me my mine you your yours we our us he him his she her it its it\'s they them their this that these those just not no yes oh ah yeah like as if then than when what who how do does did dont don\'t can can\'t cant will would could should into onto too very all'
    .split(' ')
);

/** Letters of a word for giant display: upper case, punctuation and apostrophes dropped (DONT FORGET). */
export function giantText(text: string): string {
  return text
    .toUpperCase()
    .replace(/[’'`]/g, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim();
}

function letters(text: string): number {
  return (text.match(/\p{L}/gu) || []).length;
}

function bare(text: string): string {
  return text.toLowerCase().replace(/[’`]/g, "'").replace(/[^\p{L}\p{N}']/gu, '');
}

/** The user's giant list, normalised (each entry one word or a short phrase). */
export function giantList(raw: string): string[][] {
  return raw
    .split(/[,\n;]/)
    .map((p) => p.trim().split(/\s+/).map(bare).filter(Boolean))
    .filter((p) => p.length > 0 && p.length <= 4);
}

function isAllCaps(text: string): boolean {
  const l = text.replace(/[^\p{L}]/gu, '');
  return l.length >= 2 && l === l.toUpperCase() && l !== l.toLowerCase();
}

// ---- Scene plan ---------------------------------------------------------------------------------

export type KennKind = 'giant' | 'build' | 'scatter' | 'stack' | 'karaoke' | 'thin';
export type KennGiantFx = 'plain' | 'echo' | 'build' | 'outline';
export type KennExit = 'smear' | 'circle' | 'cut';

export interface KennScene {
  kind: KennKind;
  words: KennWord[];
  /** First word time. */
  start: number;
  /** The scene is drawn until here (exclusive). */
  end: number;
  /** Giant only. */
  fx: KennGiantFx;
  /** Giant only: the next line shown in the split gap, and when it opens. */
  companion: KennWord[] | null;
  companionStart: number;
  exit: KennExit;
  /** Stack: number of words in each row. */
  rows: number[];
  /** Index of the source lyric line. */
  line: number;
}

export interface KennPlan {
  scenes: KennScene[];
  /** Sorted background flip times. */
  flips: number[];
  startLight: boolean;
}

interface Segment {
  words: KennWord[];
  giant: boolean;
  line: number;
}

function giantIndexes(words: KennWord[], lineIdx: number, s: KennSettings): Set<number> {
  const out = new Set<number>();
  if (s.giantMode === 'off' || !words.length) return out;
  const list = giantList(s.giantWords);
  const b = words.map((w) => bare(w.text));
  // listed words / phrases
  for (const phrase of list) {
    for (let i = 0; i + phrase.length <= b.length; i++) {
      if (phrase.every((p, k) => b[i + k] === p)) for (let k = 0; k < phrase.length; k++) out.add(i + k);
    }
  }
  if (s.giantMode === 'list') return out;
  // words written in ALL CAPS
  words.forEach((w, i) => {
    if (isAllCaps(w.text)) out.add(i);
  });
  if (out.size) return out;
  // seeded pick: the line's last long content word (one per line at most)
  let cand = -1;
  for (let i = words.length - 1; i >= Math.max(0, words.length - 2); i--) {
    if (letters(words[i].text) >= 4 && !STOP.has(b[i])) {
      cand = i;
      break;
    }
  }
  if (cand < 0) return out;
  const chance = words.length === 1 ? Math.min(100, s.giantChance * 1.4) : s.giantChance;
  if (hash01(s.seed, lineIdx, 11) * 100 < chance) out.add(cand);
  return out;
}

function segmentLine(words: KennWord[], lineIdx: number, s: KennSettings): Segment[] {
  const g = giantIndexes(words, lineIdx, s);
  const segs: Segment[] = [];
  let cur: KennWord[] = [];
  const flush = () => {
    if (cur.length) segs.push({ words: cur, giant: false, line: lineIdx });
    cur = [];
  };
  for (let i = 0; i < words.length; i++) {
    if (g.has(i)) {
      flush();
      // consecutive giant words form one giant scene (at most 3: "DONT FORGET")
      const run: KennWord[] = [words[i]];
      while (g.has(i + 1) && run.length < 3) run.push(words[++i]);
      segs.push({ words: run, giant: true, line: lineIdx });
    } else {
      cur.push(words[i]);
    }
  }
  flush();
  return segs;
}

/**
 * Rows for a stack: 2 rows up to 7 words, else 3, split where the longest row (in letters) is
 * shortest ("it's pure perfection / when we kiss and").
 */
export function stackRowsBalanced(words: string[]): number[] {
  const n = words.length;
  if (n <= 1) return [n];
  const len = words.map((w) => Array.from(w).length + 1);
  const span = (a: number, b: number) => len.slice(a, b).reduce((x, y) => x + y, 0);
  if (n <= 7 || n < 3) {
    let best = [Math.ceil(n / 2), Math.floor(n / 2)];
    let bestMax = Infinity;
    for (let k = 1; k < n; k++) {
      const m = Math.max(span(0, k), span(k, n));
      if (m < bestMax - 1e-9) {
        bestMax = m;
        best = [k, n - k];
      }
    }
    return best;
  }
  let best = stackRows(n);
  let bestMax = Infinity;
  for (let a = 1; a < n - 1; a++) {
    for (let b = a + 1; b < n; b++) {
      const m = Math.max(span(0, a), span(a, b), span(b, n));
      if (m < bestMax - 1e-9) {
        bestMax = m;
        best = [a, b - a, n - b];
      }
    }
  }
  return best;
}

/** Rows for a stack by word count only: 2 rows up to 5 words, else 3 rows. */
export function stackRows(n: number): number[] {
  if (n <= 1) return [n];
  const rows = n <= 5 ? 2 : 3;
  const out: number[] = [];
  let left = n;
  for (let r = rows; r > 0; r--) {
    const k = Math.round(left / r);
    out.push(k);
    left -= k;
  }
  return out.filter((k) => k > 0);
}

function giantFxFor(seg: Segment, idx: number, prev: KennGiantFx | null, s: KennSettings, splitting: boolean): KennGiantFx {
  const text = giantText(seg.words.map((w) => w.text).join(' '));
  const len = letters(text);
  const opts: KennGiantFx[] = [];
  const single = seg.words.length === 1;
  if (s.build && single && len >= 6) opts.push('build');
  if (s.outline && len >= 7) opts.push('outline');
  if (s.echo && !splitting && len <= 6) opts.push('echo');
  opts.push('plain');
  const pool = opts.length > 1 && prev ? opts.filter((o) => o !== prev) : opts;
  // prefer the effects over plain
  const weighted: KennGiantFx[] = [];
  for (const o of pool) {
    weighted.push(o);
    if (o !== 'plain') weighted.push(o, o);
  }
  return weighted[Math.floor(hash01(s.seed, idx, 23) * weighted.length)] ?? 'plain';
}

function smallKind(seg: Segment, idx: number, s: KennSettings): KennKind {
  const n = seg.words.length;
  if (n <= 1) return 'build';
  const r = hash01(s.seed, idx, 31) * 100;
  let acc = 0;
  const longest = Math.max(...seg.words.map((w) => letters(w.text)));
  if (n <= 7 && longest <= 8 && r < (acc += s.scatterChance)) return 'scatter';
  if (n >= 4 && r < (acc += s.stackChance)) return 'stack';
  if (n >= 3 && r < (acc += s.karaokeChance)) return 'karaoke';
  if (r < (acc += s.thinChance)) return 'thin';
  return 'build';
}

/** Builds the scene plan (pure). Lines are the on-screen lines (already split to at most ~6 words). */
export function buildKennPlan(lines: LyricLine[], s: KennSettings): KennPlan {
  const segs: Segment[] = [];
  lines.forEach((line, li) => {
    if (!line || !Number.isFinite(line.start) || !Number.isFinite(line.end) || typeof line.text !== 'string') return;
    const words = kennLineWords(line);
    if (!words.length) return;
    segs.push(...segmentLine(words, li, s));
  });
  segs.sort((a, b) => a.words[0].start - b.words[0].start);

  const scenes: KennScene[] = [];
  let prevFx: KennGiantFx | null = null;
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    const start = seg.words[0].start;
    if (seg.giant) {
      // split: the next small segment opens inside the giant word
      const next = segs[i + 1];
      const lastEnd = seg.words[seg.words.length - 1].end;
      const canSplit =
        s.split &&
        next &&
        !next.giant &&
        next.words.length >= 2 &&
        next.words.length <= 8 &&
        next.words[0].start - lastEnd < 1.6 &&
        next.words[0].start > start + 0.3 &&
        hash01(s.seed, i, 41) * 100 < s.splitChance;
      const fx = giantFxFor(seg, i, prevFx, s, Boolean(canSplit));
      prevFx = fx;
      scenes.push({
        kind: 'giant',
        words: seg.words,
        start,
        end: Number.NaN,
        fx,
        companion: canSplit ? next.words : null,
        companionStart: canSplit ? next.words[0].start : Number.NaN,
        exit: 'cut',
        rows: [],
        line: seg.line,
      });
      if (canSplit) i++;
    } else {
      const kind = smallKind(seg, i, s);
      scenes.push({
        kind,
        words: seg.words,
        start,
        end: Number.NaN,
        fx: 'plain',
        companion: null,
        companionStart: Number.NaN,
        exit: 'cut',
        rows: kind === 'stack' ? stackRowsBalanced(seg.words.map((w) => w.text)) : [seg.words.length],
        line: seg.line,
      });
    }
  }

  // karaoke uses at most 2 rows
  for (const sc of scenes) {
    if (sc.kind === 'karaoke') {
      const n = sc.words.length;
      sc.rows = n >= 4 ? [Math.ceil(n / 2), Math.floor(n / 2)] : [n];
    }
  }

  // ends + exits
  for (let i = 0; i < scenes.length; i++) {
    const sc = scenes[i];
    const all = sc.companion ? sc.companion : sc.words;
    const lastEnd = all[all.length - 1].end;
    const next = scenes[i + 1];
    const hold = lastEnd + KENN_HOLD_SEC;
    sc.end = next ? Math.max(sc.start + 0.05, Math.min(next.start, hold)) : hold;
    const adjoining = next && next.start - sc.end < 0.05;
    if (s.circle && s.flip !== 'off' && adjoining && i > 0 && hash01(s.seed, i, 53) * 100 < s.circleChance) sc.exit = 'circle';
    else sc.exit = s.smear ? 'smear' : 'cut';
  }

  // background flips
  const flips: number[] = [];
  for (const sc of scenes) {
    if (s.flip === 'off') break;
    if (s.flip === 'scene' || sc.kind === 'giant' || sc.kind === 'karaoke' || sc.kind === 'thin') flips.push(sc.start);
    else for (const w of sc.words) flips.push(w.start);
  }
  flips.sort((a, b) => a - b);
  // merge flips closer than one frame at 60 fps (two words at the same instant flip once)
  const merged: number[] = [];
  for (const f of flips) if (!merged.length || f - merged[merged.length - 1] > 1 / 60) merged.push(f);
  return { scenes, flips: merged, startLight: s.startLight };
}

/** Number of flips at or before t. */
export function flipCount(plan: Pick<KennPlan, 'flips'>, t: number): number {
  const f = plan.flips;
  let lo = 0;
  let hi = f.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (f[mid] <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Light background at t? Before the first flip the frame is dark (the reference opens on black). */
export function kennBgLight(plan: KennPlan, t: number, flipOff = false): boolean {
  if (flipOff) return plan.startLight && plan.scenes.length > 0 && t >= plan.scenes[0].start;
  const n = flipCount(plan, t);
  if (n === 0) return false;
  return (n % 2 === 1) === plan.startLight;
}

export function kennSceneIndexAt(plan: KennPlan, t: number): number {
  const sc = plan.scenes;
  let lo = 0;
  let hi = sc.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (sc[mid].start <= t) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (found < 0) return -1;
  return t < sc[found].end ? found : -1;
}

// ---- Timing curves ------------------------------------------------------------------------------

export function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x));
}
export function easeOutCubic(x: number): number {
  return 1 - (1 - clamp01(x)) ** 3;
}
export function easeInQuad(x: number): number {
  const c = clamp01(x);
  return c * c;
}

/** Smear progress 0..1 over the scene's last smearMs (0 = not smearing). */
export function smearProgress(sc: Pick<KennScene, 'start' | 'end' | 'exit'>, t: number, smearMs: number): number {
  if (sc.exit !== 'smear' && sc.exit !== 'circle') return 0;
  const len = Math.min(smearMs / 1000, Math.max(0, (sc.end - sc.start) * 0.45));
  if (len <= 0) return 0;
  return clamp01((t - (sc.end - len)) / len);
}

/** Circle wipe radius as a fraction of the half-diagonal (0 = none, 1 = covers the frame). */
export function circleProgress(sc: Pick<KennScene, 'end' | 'exit'>, t: number): number {
  if (sc.exit !== 'circle') return 0;
  const p = (t - (sc.end - KENN_CIRCLE_SEC)) / KENN_CIRCLE_SEC;
  if (p < 0 || p >= 1) return 0;
  return easeInQuad(p);
}

export interface KennGhost {
  scale: number;
  /** Horizontal offset of the ghost's centre, fraction of the frame width. */
  dx: number;
  /** Mix of the text colour towards the background (0 = text colour, 1 = background). */
  mix: number;
}

/** Echo ghosts at time dt since the giant word appeared (farthest first). Empty once they are gone. */
export function echoGhosts(dt: number): KennGhost[] {
  if (dt < 0 || dt >= KENN_ECHO_LIFE) return [];
  const step = Math.floor(dt / KENN_ECHO_STEP) * KENN_ECHO_STEP;
  const one = (t: number, extraMix = 0): KennGhost => ({
    scale: 1.18 + 0.75 * (1 - Math.exp(-Math.max(0, t) / 0.33)),
    dx: 0.08 - 0.23 * Math.max(0, t),
    mix: Math.min(0.97, 0.15 + 0.8 * (1 - Math.exp(-step / 0.5)) + extraMix),
  });
  const out: KennGhost[] = [one(dt)];
  if (dt < 0.2) {
    // trailing copies between the word and the ghost (darker)
    const k = 1 - dt / 0.2;
    out.push({ scale: 1 + (out[0].scale - 1) * 0.6, dx: out[0].dx * 0.6, mix: 0.08 * k + 0.1 });
    out.push({ scale: 1 + (out[0].scale - 1) * 0.3, dx: out[0].dx * 0.3, mix: 0.05 });
  }
  return out;
}

/** Build: how many letters of the giant word show at t. */
export function buildLetters(word: KennWord, t: number, text: string): number {
  const n = Array.from(text).length;
  const dur = Math.max(0.25, (word.end - word.start) * KENN_BUILD_SHARE);
  if (t >= word.start + dur) return n;
  return Math.max(1, Math.min(n, Math.ceil(n * 0.55)));
}

/** Split gap opening 0..1. */
export function splitOpen(sc: Pick<KennScene, 'companion' | 'companionStart'>, t: number): number {
  if (!sc.companion) return 0;
  return easeOutCubic((t - sc.companionStart) / KENN_SPLIT_OPEN_SEC);
}

/** Words of a scene visible at t (the build types word by word). */
export function visibleWords(sc: Pick<KennScene, 'words'>, t: number): number {
  let n = 0;
  for (const w of sc.words) if (w.start <= t + 1e-6) n++;
  return n;
}

/** Index of the word being sung at t (karaoke / scatter), -1 before the first. */
export function currentWord(sc: Pick<KennScene, 'words'>, t: number): number {
  return visibleWords(sc, t) - 1;
}

/** Watermark visible during this scene? ('giant': under plain giant words, as BABY / DONT FORGET in the reference). */
export function kennWatermarkOn(s: Pick<KennSettings, 'wmText' | 'wmMode'>, sc: Pick<KennScene, 'kind' | 'fx' | 'companion'> | null): boolean {
  if (!s.wmText.trim() || s.wmMode === 'off') return false;
  if (s.wmMode === 'always') return true;
  return Boolean(sc && sc.kind === 'giant' && sc.fx === 'plain' && !sc.companion);
}

/** The two-colour swap used by the rain overlay: difference with `diff`, then add `add` (per channel P + N - x). */
export function swapOps(dark: string, light: string): { diff: [number, number, number]; add: [number, number, number] } {
  const p = [1, 3, 5].map((k) => parseInt(dark.slice(k, k + 2), 16));
  const q = [1, 3, 5].map((k) => parseInt(light.slice(k, k + 2), 16));
  const sum = p.map((v, i) => v + q[i]);
  return {
    diff: sum.map((v) => Math.min(255, v)) as [number, number, number],
    add: sum.map((v) => Math.max(0, v - 255)) as [number, number, number],
  };
}

// ---- Rain overlay (deterministic particles) ------------------------------------------------------

export interface KennDrop {
  x: number; // fraction of width
  y: number; // fraction of height
  r: number; // px at 720 p
  a: number; // 0..1 strength
}
export interface KennDrip {
  x: number;
  y0: number;
  len: number; // fraction of height
  w: number; // px at 720 p
  phase: number;
  a: number;
}

const DROP_SLOT = 0.1;
const DRIP_SLOT = 0.35;

/** Drops on screen at t (fractions of the frame). `amount` 0-100. */
export function kennDrops(seed: number, t: number, amount: number): KennDrop[] {
  if (amount <= 0) return [];
  const out: KennDrop[] = [];
  const per = (amount / 100) * 9;
  const now = Math.floor(t / DROP_SLOT);
  for (let slot = now - 32; slot <= now; slot++) {
    const k = Math.floor(per + hash01(seed, slot, 101));
    for (let j = 0; j < k; j++) {
      const birth = (slot + hash01(seed, slot, 200 + j)) * DROP_SLOT;
      const life = 1.2 + 2.0 * hash01(seed, slot, 300 + j);
      const age = t - birth;
      if (age < 0 || age > life) continue;
      const slide = hash01(seed, slot, 400 + j) < 0.35 ? 0.05 * age * hash01(seed, slot, 450 + j) : 0;
      out.push({
        x: hash01(seed, slot, 500 + j),
        y: hash01(seed, slot, 600 + j) + slide,
        r: 1.8 + 4.2 * hash01(seed, slot, 700 + j) ** 2,
        a: 0.55 + 0.45 * hash01(seed, slot, 800 + j),
      });
    }
  }
  return out;
}

/** Thin wiggly drips at t. */
export function kennDrips(seed: number, t: number, amount: number): KennDrip[] {
  if (amount <= 0) return [];
  const out: KennDrip[] = [];
  const per = (amount / 100) * 1.1;
  const now = Math.floor(t / DRIP_SLOT);
  for (let slot = now - 6; slot <= now; slot++) {
    const k = Math.floor(per + hash01(seed, slot, 901));
    for (let j = 0; j < k; j++) {
      const birth = (slot + hash01(seed, slot, 910 + j)) * DRIP_SLOT;
      const life = 0.5 + 1.3 * hash01(seed, slot, 920 + j);
      const age = t - birth;
      if (age < 0 || age > life) continue;
      out.push({
        x: hash01(seed, slot, 930 + j),
        y0: -0.05 + 0.8 * hash01(seed, slot, 940 + j) + 0.08 * age,
        len: 0.06 + 0.22 * hash01(seed, slot, 950 + j),
        w: 0.8 + 1.1 * hash01(seed, slot, 960 + j),
        phase: hash01(seed, slot, 970 + j) * 6.283,
        a: 0.5 + 0.5 * hash01(seed, slot, 980 + j),
      });
    }
  }
  return out;
}
