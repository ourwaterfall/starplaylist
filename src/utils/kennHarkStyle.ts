/**
 * "kenn v1 (draft)" (style id kenn-v1-hark): pure (DOM-free, unit-tested) logic. The renderer is
 * kennHarkRenderer.ts. A reference-measured alternative build that sits beside main's kenn v1.
 *
 * Measured frame by frame on the two reference clips (1000032780 "sugar honey sexy ... GONNA",
 * 1000032781 "i'm no good ... DONT FORGET"; 1280x720, 29.97 fps), see work/review15/kenn:
 *  - Two flat colours only: periwinkle #D3DDF2 (211,221,242) and navy #000127 (0,1,39); no grading,
 *    no gradient (frame std < 1). Text is always the other colour. Accent red #A40901 (script word).
 *  - The background flips colour on every new word/screen ("sugar" light, "sugar honey" dark, ...).
 *  - Small lyrics: a heavy grotesk (Inter ExtraBold class, but with a u-shaped y and a rounded t =
 *    bundled "Kenn Sans"), font size 0.1327 x frame height, tracking -4 % em, x-height centred at
 *    51.7 % of the height, lower case as written. Kinds of small line seen: build-up (words added,
 *    line re-centred), one word at a time (at its slot in the line, or centred), karaoke (upper case
 *    outlines, the sung word filled, 0.79 x size), a whole block at once (2 rows at 0.82 x size),
 *    a narrow 3-row stack, and a thin regular-weight build-up.
 *  - Big words: an ultra-condensed grotesk (Big Shoulders Display ExtraBold squeezed to 49.5 % width,
 *    measured on 11 words), upper case, cap height 0.78 x frame height, centred; long words shrink
 *    to 97 % of the width. A long single word types in by syllable halves (SENSI -> SENSITIVE) or as
 *    outline + fill (IMMA filled, TURITY outlined). Lines of 3-5 words can show one big word at a time.
 *  - Big word extras: zoom-in echo (word lands from 1.9x in 3 frames, a 1.9x ghost fades with
 *    alpha 0.81 -> 0.09 over ~1 s), red script copy of the word (Sacramento-like, 53 % of its width),
 *    and the split: a band through the middle of the word opens over 8 frames (0.27 s) to 12.2 % of
 *    the frame height and the next lyric line appears in it at 77 % of the word's width.
 *  - Transitions: horizontal smear on the outgoing text for 2 frames before a change (longer, 0.2 s,
 *    when a line ends on a hold), vertical smear for a big word; first word of a line after a big
 *    word / pause enters stretched vertically for 2 frames; karaoke / block lines open with a circle
 *    wipe in the new colour (radius 0.14 H + 0.185 H per frame, 5 frames).
 *  - Grunge: dust specks and hair scratches over (and only around) the text, inverted against it
 *    (light inside dark letters, dark next to them), a new pattern every frame.
 *  - Watermark (the user's handle; blank = none; the reference shows "@Ken lyrics"): Kenn Sans, ~3 % of the height, centred under the big word's first
 *    word at 92.8 % of the height, shown with big words only.
 *
 * Everything is a pure function of time, so the preview and the export draw the same frames.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { wordChunks } from './wordChunks';

// ---- settings ----------------------------------------------------------------------------------

export type KennMix = 'auto' | 'build' | 'word' | 'karaoke' | 'block' | 'stack';
export type KennAmount = 'off' | 'some' | 'all';
export type KennBigMode = 'auto' | 'off' | 'all';
export type KennWmPlace = 'big' | 'always';

export interface KennSettings {
  v: number;
  lightColor: string;
  darkColor: string;
  accentColor: string;
  /** First screen light (reference clip 1) or dark (clip 2). */
  startLight: boolean;
  /** Background flips on every new word (reference), on every line, or never. */
  flip: 'word' | 'line' | 'off';
  /** How small lines are shown: the reference's mix, or one kind for every line. */
  mix: KennMix;
  /** Big condensed words: short lines (auto), never, or every line one big word at a time. */
  bigMode: KennBigMode;
  /** auto: lines with at most this many words (and <= 14 letters) are big. */
  bigMaxWords: number;
  /** Long single big words type in by syllables / outline + fill. */
  chunkReveal: boolean;
  split: KennAmount;
  echo: KennAmount;
  script: KennAmount;
  stretchIn: KennAmount;
  circleWipe: boolean;
  /** Smear strength 0-200 % (100 = reference). */
  smear: number;
  /** Dust & scratches 0-200 % (100 = reference). */
  grunge: number;
  /** Small text size 50-160 % (100 = 13.3 % of the frame's short side). */
  textSize: number;
  /** Big word size 50-120 % (100 = cap height 78 % of the short side). */
  bigSize: number;
  /** Big letter width 30-100 % of the font's natural width (reference 49.5). */
  bigWidth: number;
  /** Small text tracking in % of the font size (reference -4). */
  tracking: number;
  /** Vertical position of the lyrics, % of the height (reference 51.7 = x-height centre). */
  position: number;
  wmPlace: KennWmPlace;
}

export const KENN_VERSION = 1;

export const KENN_DEFAULTS: KennSettings = {
  v: KENN_VERSION,
  lightColor: '#D3DDF2',
  darkColor: '#000127',
  accentColor: '#A40901',
  startLight: true,
  flip: 'word',
  mix: 'auto',
  bigMode: 'auto',
  bigMaxWords: 2,
  chunkReveal: true,
  split: 'some',
  echo: 'some',
  script: 'some',
  stretchIn: 'some',
  circleWipe: true,
  smear: 100,
  grunge: 100,
  textSize: 100,
  bigSize: 100,
  bigWidth: 49.5,
  tracking: -4,
  position: 51.7,
  wmPlace: 'big',
};

function num(v: unknown, lo: number, hi: number, d: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
}
function pick<T extends string>(v: unknown, opts: readonly T[], d: T): T {
  return typeof v === 'string' && (opts as readonly string[]).includes(v) ? (v as T) : d;
}
function hex(v: unknown, d: string): string {
  return typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v.toUpperCase() : d;
}
function bool(v: unknown, d: boolean): boolean {
  return typeof v === 'boolean' ? v : d;
}

const AMOUNTS = ['off', 'some', 'all'] as const;

/** The style's settings with every missing / bad value replaced by its default. */
export function kennHarkSettings(style: Pick<LyricStyleConfig, 'kennHark'> | null | undefined): KennSettings {
  const r = (style?.kennHark ?? {}) as Partial<KennSettings>;
  const D = KENN_DEFAULTS;
  return {
    v: KENN_VERSION,
    lightColor: hex(r.lightColor, D.lightColor),
    darkColor: hex(r.darkColor, D.darkColor),
    accentColor: hex(r.accentColor, D.accentColor),
    startLight: bool(r.startLight, D.startLight),
    flip: pick(r.flip, ['word', 'line', 'off'] as const, D.flip),
    mix: pick(r.mix, ['auto', 'build', 'word', 'karaoke', 'block', 'stack'] as const, D.mix),
    bigMode: pick(r.bigMode, ['auto', 'off', 'all'] as const, D.bigMode),
    bigMaxWords: Math.round(num(r.bigMaxWords, 1, 3, D.bigMaxWords)),
    chunkReveal: bool(r.chunkReveal, D.chunkReveal),
    split: pick(r.split, AMOUNTS, D.split),
    echo: pick(r.echo, AMOUNTS, D.echo),
    script: pick(r.script, AMOUNTS, D.script),
    stretchIn: pick(r.stretchIn, AMOUNTS, D.stretchIn),
    circleWipe: bool(r.circleWipe, D.circleWipe),
    smear: num(r.smear, 0, 200, D.smear),
    grunge: num(r.grunge, 0, 200, D.grunge),
    textSize: num(r.textSize, 50, 160, D.textSize),
    bigSize: num(r.bigSize, 50, 120, D.bigSize),
    bigWidth: num(r.bigWidth, 30, 100, D.bigWidth),
    tracking: num(r.tracking, -10, 10, D.tracking),
    position: num(r.position, 20, 80, D.position),
    wmPlace: pick(r.wmPlace, ['big', 'always'] as const, D.wmPlace),
  };
}

// ---- measured constants ------------------------------------------------------------------------

/** One frame of the reference (29.97 fps). */
export const KENN_FRAME = 1 / 29.97;
/** Small font size / frame short side. */
export const KENN_TEXT_PX = 0.1327;
/** Kenn Sans metrics (em). */
export const KENN_SANS_XH = 0.5459;
export const KENN_SANS_CAP = 0.7275;
/** Big Shoulders Display cap height (em). */
export const KENN_BIG_CAP = 0.8;
/** Big word cap height / frame short side. */
export const KENN_BIG_CAP_H = 0.78;
/** Big words may use this much of the width. */
export const KENN_BIG_MAX_W = 0.97;
/** Line pitch (em) of multi-row small text (0.179 H at 0.1327 H). */
export const KENN_LINE_PITCH = 1.35;
/** Size factors of the other small kinds (measured). */
export const KENN_KARAOKE_SIZE = 0.79;
export const KENN_BLOCK2_SIZE = 0.82;
export const KENN_THIN_SIZE = 0.96;
/** Max row width (fraction of the frame width) per small kind. */
export const KENN_ROW_W = { build: 0.94, word: 0.94, karaoke: 0.62, block: 0.6, stack: 0.45, thin: 0.98 } as const;
/** Split: band open time, final half-height (frame short side), subline width share. */
export const KENN_SPLIT_SEC = 8 * KENN_FRAME;
export const KENN_SPLIT_HALF = 0.061;
export const KENN_SPLIT_SUB_W = 0.77;
/** Echo zoom (measured on GOLD). */
export const KENN_ECHO_FROM = 1.9;
export const KENN_ECHO_GROW = 0.1;
export const KENN_ECHO_LAND = 3 * KENN_FRAME;
export const KENN_ECHO_ALPHA0 = 0.85;
export const KENN_ECHO_TAU = 0.47;
export const KENN_ECHO_LIFE = 1.1;
/** Circle wipe: frames and radius model r = H * (R0 + RS * frame). */
export const KENN_WIPE_FRAMES = 5;
export const KENN_WIPE_R0 = 0.14;
export const KENN_WIPE_RS = 0.185;
/** Gap between the end of the wipe and the line's first word (measured 0.2-0.4 s). */
export const KENN_WIPE_LEAD = 0.2;
/** Smears. */
export const KENN_SMEAR_SEC = 2 * KENN_FRAME;
export const KENN_SMEAR_LONG_SEC = 0.2;
export const KENN_SMEAR_PX = 0.03; // of the width, word change
export const KENN_SMEAR_LONG_PX = 0.07; // of the width, line exit
export const KENN_VSMEAR_PX = 0.05; // of the height, big word exit
/** Stretch-in: 2 frames, vertical scale per frame, horizontal squeeze. */
export const KENN_STRETCH_Y = [9, 4] as const;
export const KENN_STRETCH_X = 0.7;
/** A line holds this long after its last word when nothing follows straight away. */
export const KENN_HOLD = 1.0;
/** Watermark. */
export const KENN_WM_Y = 0.928;
export const KENN_WM_PX = 0.03;

// ---- plan ---------------------------------------------------------------------------------------

export type KennSmallKind = 'build' | 'word' | 'wordc' | 'karaoke' | 'block' | 'stack' | 'thin';
export type KennShotKind = KennSmallKind | 'big' | 'bigword' | 'blank';

export interface KennWord {
  text: string;
  start: number;
  end: number;
}

export interface KennChunk {
  /** Visible prefix (type mode) or filled prefix (outline mode). */
  text: string;
  at: number;
}

export interface KennShot {
  kind: KennShotKind;
  t0: number;
  t1: number;
  dark: boolean;
  lineIndex: number;
  /** The line's display words (all of them; build shots show the first `count`). */
  words: KennWord[];
  /** build / stack / thin: words shown; word / wordc / bigword: the word index. */
  count: number;
  /** big: the words shown together, upper case. */
  bigText?: string;
  chunks?: KennChunk[];
  chunkStyle?: 'type' | 'outline';
  echo?: boolean;
  script?: boolean;
  split?: { at: number; text: string };
  stretchIn?: boolean;
  wipe?: boolean;
  /** How this shot leaves: 'h' short smear, 'hl' long smear (hold), 'v' vertical (big), none. */
  exit: 'h' | 'hl' | 'v' | 'none';
}

const SMALL_CYCLE: KennSmallKind[] = ['build', 'word', 'build', 'karaoke', 'block', 'build', 'wordc', 'build', 'thin', 'block', 'stack'];

function letters(s: string): number {
  return (s.match(/\p{L}|\p{N}/gu) ?? []).length;
}

/** The line's words with times (lines without word timing spread their words over the line). */
export function kennLineWords(line: LyricLine): KennWord[] {
  const ws = (line.words ?? []).filter((w) => w && typeof w.text === 'string' && w.text.trim());
  if (ws.length) {
    return ws.map((w, i) => {
      const start = Number.isFinite(w.start) ? w.start : line.start;
      const next = ws[i + 1];
      const end = Number.isFinite(w.end) && w.end > start ? w.end : next && Number.isFinite(next.start) ? next.start : line.end;
      return { text: w.text.trim(), start, end: Math.max(start, end) };
    });
  }
  const toks = (line.text || '').split(/\s+/).filter(Boolean);
  const dur = Math.max(0.05, line.end - line.start);
  return toks.map((t, i) => ({ text: t, start: line.start + (dur * i) / toks.length, end: line.start + (dur * (i + 1)) / toks.length }));
}

/** Is this line a big-word line? */
export function isBigLine(words: KennWord[], s: KennSettings): boolean {
  if (!words.length || s.bigMode === 'off') return false;
  if (s.bigMode === 'all') return true;
  return words.length <= s.bigMaxWords && letters(words.map((w) => w.text).join('')) <= 14;
}

/** The kind of a small line: the reference mix cycles through the kinds, with fallbacks by length. */
export function smallKind(words: KennWord[], s: KennSettings, k: number): KennSmallKind | 'bigwords' {
  const n = words.length;
  let kind: KennSmallKind | 'bigwords';
  if (s.mix === 'auto') {
    // a fast 3-5 word line (words < 0.25 s apart on average): one giant word at a time
    // (reference "SCARED / OF / MY / OWN / IMAGE", 0.2 s apart)
    if (s.bigMode !== 'off' && n >= 3 && n <= 5 && (words[n - 1].start - words[0].start) / (n - 1) < 0.25) return 'bigwords';
    kind = SMALL_CYCLE[k % SMALL_CYCLE.length];
  } else if (s.mix === 'word') kind = k % 2 ? 'wordc' : 'word';
  else kind = s.mix;
  if (s.bigMode === 'all') return 'bigwords';
  if ((kind === 'word' || kind === 'wordc') && n > 8) kind = 'build';
  if (kind === 'karaoke' && n > 9) kind = 'build';
  if (kind === 'stack' && (n < 3 || n > 9)) kind = 'build';
  if (kind === 'block' && n > 10) kind = 'build';
  return kind;
}

/** Split a long big word into two reveal steps at the syllable boundary nearest its middle. */
export function bigChunks(word: KennWord): KennChunk[] | null {
  const up = word.text.toUpperCase();
  if (letters(up) < 7) return null;
  const ch = wordChunks(up);
  if (ch.length < 2) return null;
  const firstSteps = Math.ceil(ch.length / 2);
  const first = ch[firstSteps - 1].text;
  if (!first || first.length >= up.length) return null;
  const dur = Math.max(0.2, word.end - word.start);
  const at2 = word.start + Math.min(1.1, Math.max(0.25, dur * 0.5));
  return [
    { text: first, at: word.start },
    { text: up, at: at2 },
  ];
}

function amountHit(a: KennAmount, k: number, mod: number, rem: number): boolean {
  return a === 'all' || (a === 'some' && k % mod === rem);
}

/**
 * The whole video as a list of shots (one screen each). Shots never overlap; t1 of a shot is the
 * t0 of the next (or the end of its hold).
 */
export function planKenn(lines: LyricLine[], s: KennSettings): KennShot[] {
  const src = (lines ?? [])
    .map((line, i) => ({ line, i, words: kennLineWords(line) }))
    .filter((x) => x.words.length > 0)
    .sort((a, b) => a.words[0].start - b.words[0].start);
  type Pending = Omit<KennShot, 't1' | 'dark' | 'exit'> & { flips: boolean };
  const shots: Pending[] = [];
  let smallK = 0;
  let bigK = 0;
  let splitEligibleK = 0;
  let prevWasBig = true; // the first line counts as "after a pause"
  let prevEnd = -Infinity;
  for (let li = 0; li < src.length; li++) {
    const { line, i, words } = src[li];
    const first = words[0];
    const afterPause = first.start - prevEnd >= 0.4;
    if (isBigLine(words, s)) {
      const text = words.map((w) => w.text).join(' ').toUpperCase();
      const chunks = s.chunkReveal && words.length === 1 ? bigChunks(words[0]) : null;
      const shot: Pending = {
        kind: 'big',
        t0: first.start,
        lineIndex: i,
        words,
        count: words.length,
        bigText: text,
        flips: true,
        echo: amountHit(s.echo, bigK, 3, 1),
        script: s.script === 'all',
      };
      if (chunks) {
        shot.chunks = chunks;
        shot.chunkStyle = bigK % 2 === 0 ? 'type' : 'outline';
      }
      // split: the next lyric line appears inside the word
      const nx = src[li + 1];
      if (s.split !== 'off' && nx) {
        const nw = nx.words;
        const eligible = !isBigLine(nw, s) && nw.length <= 8 && nw[0].start - first.start >= 0.6;
        if (eligible) {
          const take = s.split === 'all' || splitEligibleK % 2 === 1;
          splitEligibleK++;
          if (take) {
            shot.split = { at: nw[0].start, text: nw.map((w) => w.text).join(' ') };
            shots.push(shot);
            bigK++;
            prevWasBig = true;
            prevEnd = nw[nw.length - 1].end;
            li++; // the next line is shown inside this shot
            continue;
          }
        }
      }
      shots.push(shot);
      bigK++;
      prevWasBig = true;
      prevEnd = words[words.length - 1].end;
      continue;
    }
    const kind = smallKind(words, s, smallK);
    smallK++;
    const stretch = s.stretchIn === 'all' || (s.stretchIn === 'some' && (prevWasBig || afterPause));
    if (kind === 'bigwords') {
      words.forEach((w, wi) => {
        shots.push({
          kind: 'bigword',
          t0: w.start,
          lineIndex: i,
          words,
          count: wi,
          bigText: w.text.toUpperCase(),
          flips: true,
          script: s.script !== 'off' && wi === 0,
        });
      });
      bigK++;
      prevWasBig = true;
    } else if (kind === 'karaoke' || kind === 'block') {
      shots.push({ kind, t0: first.start, lineIndex: i, words, count: words.length, flips: true, wipe: s.circleWipe });
      prevWasBig = false;
    } else {
      // build / stack / thin / word / wordc: one shot per word
      words.forEach((w, wi) => {
        shots.push({
          kind,
          t0: w.start,
          lineIndex: i,
          words,
          count: kind === 'word' || kind === 'wordc' ? wi : wi + 1,
          flips: s.flip === 'word' || wi === 0,
          stretchIn: wi === 0 && stretch,
        });
      });
      prevWasBig = false;
    }
    prevEnd = words[words.length - 1].end;
  }

  // times, holds, blanks, colours, exits
  const out: KennShot[] = [];
  let dark = !s.startLight;
  let firstShot = true;
  for (let k = 0; k < shots.length; k++) {
    const p = shots[k];
    const next = shots[k + 1];
    const lineEnd = p.split ? Math.max(...(src.find((x) => x.i === p.lineIndex) ? [p.split.at] : [p.t0]), p.t0) : p.words[p.words.length - 1].end;
    const sameLine = next && next.lineIndex === p.lineIndex;
    let t1: number;
    let exit: KennShot['exit'];
    if (sameLine) {
      t1 = next.t0;
      exit = p.kind === 'bigword' ? 'v' : 'h';
    } else {
      const holdEnd = Math.max(p.t0 + 0.3, (p.split ? splitEnd(p, src) : lineEnd) + KENN_HOLD);
      const nextStart = next ? next.t0 - (next.wipe ? KENN_WIPE_LEAD + KENN_WIPE_FRAMES * KENN_FRAME : 0) : Infinity;
      t1 = Math.min(holdEnd, nextStart);
      const isBig = p.kind === 'big' || p.kind === 'bigword';
      exit = isBig ? 'v' : t1 < nextStart - 1e-6 || next?.wipe ? 'hl' : 'h';
      if (!next) t1 = holdEnd;
    }
    t1 = Math.max(t1, p.t0 + 0.04);
    // colour: flips on every flipping shot (the first shot keeps the start colour)
    const flips = s.flip !== 'off' && p.flips && !(s.flip === 'line' && sameLineAsPrev(shots, k));
    if (!firstShot && flips) dark = !dark;
    firstShot = false;
    out.push({ ...stripFlips(p), t1, dark, exit });
    // a pause before the next line: blank screen in the next line's colour
    if (next && next.t0 - t1 > 0.05 && !next.wipe) {
      const nf = s.flip !== 'off' && next.flips;
      out.push({ kind: 'blank', t0: t1, t1: next.t0, dark: nf ? !dark : dark, lineIndex: next.lineIndex, words: [], count: 0, exit: 'none' });
    }
  }
  return out;
}

function splitEnd(p: { split?: { at: number }; lineIndex: number }, src: Array<{ i: number; words: KennWord[] }>): number {
  const idx = src.findIndex((x) => x.i === p.lineIndex);
  const nx = idx >= 0 ? src[idx + 1] : undefined;
  return nx ? nx.words[nx.words.length - 1].end : (p.split?.at ?? 0);
}

function sameLineAsPrev(shots: Array<{ lineIndex: number }>, k: number): boolean {
  return k > 0 && shots[k - 1].lineIndex === shots[k].lineIndex;
}

function stripFlips<T extends { flips: boolean }>(p: T): Omit<T, 'flips'> {
  const { flips: _f, ...rest } = p;
  void _f;
  return rest;
}

/** The shot on screen at time t (null before the first one). Binary search. */
export function shotAt(shots: KennShot[], t: number): number {
  let lo = 0;
  let hi = shots.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (shots[mid].t0 <= t) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (ans < 0) return -1;
  return t < shots[ans].t1 ? ans : -2; // -2: between shots (circle wipe lead / end)
}

// ---- per-frame state helpers (pure) ------------------------------------------------------------

/** Exit smear strength 0..1 and direction at time t for a shot. */
export function exitSmear(shot: KennShot, t: number): { dir: 'h' | 'v' | null; k: number } {
  if (shot.exit === 'none') return { dir: null, k: 0 };
  const len = shot.exit === 'hl' ? KENN_SMEAR_LONG_SEC : KENN_SMEAR_SEC;
  const u = (t - (shot.t1 - len)) / len;
  if (u <= 0) return { dir: null, k: 0 };
  const k = Math.min(1, 0.35 + 0.65 * u);
  return { dir: shot.exit === 'v' ? 'v' : 'h', k };
}

/** Stretch-in vertical / horizontal scale (1, 1 when settled). */
export function stretchScale(shot: KennShot, t: number): { sy: number; sx: number } {
  if (!shot.stretchIn) return { sy: 1, sx: 1 };
  const f = Math.floor((t - shot.t0) / KENN_FRAME);
  if (f < 0 || f >= KENN_STRETCH_Y.length) return { sy: 1, sx: 1 };
  return { sy: KENN_STRETCH_Y[f], sx: KENN_STRETCH_X };
}

/** Circle wipe radius (fraction of the frame height) before a wiped shot, or null when not wiping. */
export function wipeRadius(next: KennShot | undefined, t: number): number | null {
  if (!next || !next.wipe) return null;
  const end = next.t0 - KENN_WIPE_LEAD;
  const start = end - KENN_WIPE_FRAMES * KENN_FRAME;
  if (t < start) return null;
  if (t >= next.t0) return null;
  if (t >= end) return Infinity;
  const f = Math.floor((t - start) / KENN_FRAME);
  return KENN_WIPE_R0 + KENN_WIPE_RS * f;
}

/** Echo zoom: main scale and ghost (scale, alpha) at time t. */
export function echoState(shot: KennShot, t: number): { main: number; ghostScale: number; ghostAlpha: number } {
  const dt = t - shot.t0;
  if (!shot.echo || dt < 0) return { main: 1, ghostScale: 0, ghostAlpha: 0 };
  const land = Math.min(1, dt / KENN_ECHO_LAND);
  const ease = 1 - (1 - land) * (1 - land);
  const main = KENN_ECHO_FROM + (1 - KENN_ECHO_FROM) * ease;
  if (dt > KENN_ECHO_LIFE) return { main, ghostScale: 0, ghostAlpha: 0 };
  const ghostScale = KENN_ECHO_FROM + KENN_ECHO_GROW * Math.min(1, dt / KENN_ECHO_LIFE);
  const ghostAlpha = dt < 2 * KENN_FRAME ? KENN_ECHO_ALPHA0 * 0.6 : KENN_ECHO_ALPHA0 * Math.exp(-(dt - 2 * KENN_FRAME) / KENN_ECHO_TAU);
  return { main, ghostScale, ghostAlpha };
}

/** Split band half-height (fraction of the short side) and whether the subline shows. */
export function splitState(shot: KennShot, t: number): { half: number; sub: boolean } {
  if (!shot.split) return { half: 0, sub: false };
  const start = shot.split.at - KENN_SPLIT_SEC;
  if (t <= start) return { half: 0, sub: false };
  const u = Math.min(1, (t - start) / KENN_SPLIT_SEC);
  return { half: KENN_SPLIT_HALF * u, sub: t >= shot.split.at - 0.5 * KENN_FRAME };
}

/** Big chunk reveal: the visible / filled prefix at time t. */
export function chunkText(shot: KennShot, t: number): string {
  const full = shot.bigText ?? '';
  if (!shot.chunks || !shot.chunks.length) return full;
  let cur = shot.chunks[0].text;
  for (const c of shot.chunks) if (t >= c.at) cur = c.text;
  return cur;
}

/** Karaoke: index of the word being sung (filled), -1 before the first. */
export function karaokeActive(words: KennWord[], t: number): number {
  let a = -1;
  for (let i = 0; i < words.length; i++) if (t >= words[i].start) a = i;
  return a;
}

/** Balanced rows: split words into rows that fit maxW (widths given), as evenly as possible. */
export function wrapRows(widths: number[], space: number, maxW: number): number[][] {
  const n = widths.length;
  if (!n) return [];
  const total = widths.reduce((a, b) => a + b, 0) + space * (n - 1);
  const rowsNeeded = Math.max(1, Math.ceil(total / Math.max(1, maxW)));
  const target = total / rowsNeeded;
  const rows: number[][] = [];
  let cur: number[] = [];
  let w = 0;
  for (let i = 0; i < n; i++) {
    const add = (cur.length ? space : 0) + widths[i];
    const over = w + add > maxW;
    const pastTarget = cur.length > 0 && w + add / 2 > target && rows.length < rowsNeeded - 1;
    if (cur.length && (over || pastTarget)) {
      rows.push(cur);
      cur = [];
      w = 0;
    }
    w += (cur.length ? space : 0) + widths[i];
    cur.push(i);
  }
  if (cur.length) rows.push(cur);
  return rows;
}

/** Deterministic PRNG (mulberry32). */
export function kennRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = a;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

export interface KennDust {
  specks: Array<{ x: number; y: number; rx: number; ry: number; rot: number }>;
  scratches: Array<{ pts: Array<[number, number]>; w: number }>;
}

/**
 * Dust and hair scratches for one frame inside a box (all in px). Density measured on the
 * reference: ~1 speck per 0.0174 S^2 and ~1 scratch per 0.077 S^2 of text box (S = short side).
 */
export function kennDust(box: { x: number; y: number; w: number; h: number }, S: number, frame: number, amount: number): KennDust {
  const rnd = kennRng(frame * 7919 + 17);
  const area = Math.max(0, box.w * box.h) / (S * S);
  const a = Math.max(0, amount) / 100;
  const nS = Math.min(400, Math.round((area / 0.0174) * a));
  const nC = Math.min(60, Math.round((area / 0.077) * a + (a > 0 ? rnd() * 1.5 : 0)));
  const specks: KennDust['specks'] = [];
  for (let i = 0; i < nS; i++) {
    const r = S * (0.0016 + 0.0036 * rnd() * rnd());
    specks.push({ x: box.x + rnd() * box.w, y: box.y + rnd() * box.h, rx: r, ry: r * (0.6 + 0.8 * rnd()), rot: rnd() * Math.PI });
  }
  const scratches: KennDust['scratches'] = [];
  for (let i = 0; i < nC; i++) {
    const len = S * (0.04 + 0.14 * rnd());
    const x0 = box.x + rnd() * box.w;
    const y0 = box.y - 0.1 * box.h + rnd() * box.h * 1.1;
    const segs = 6;
    const amp = S * 0.006 * (0.3 + rnd());
    const ph = rnd() * 6.28;
    const slope = (rnd() - 0.5) * 0.25;
    const pts: Array<[number, number]> = [];
    for (let j = 0; j <= segs; j++) {
      const u = j / segs;
      pts.push([x0 + slope * len * u + amp * Math.sin(ph + u * 5.5), y0 + len * u]);
    }
    scratches.push({ pts, w: S * (0.0011 + 0.0012 * rnd()) });
  }
  return { specks, scratches };
}
