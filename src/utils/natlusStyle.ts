/**
 * "natlusmd v1": pure (DOM-free, unit-tested) logic.
 *
 * Measured frame by frame on the four reference clips (1000032782-85; 1080p60 and 720p30):
 *  - Font: Arial Narrow (Liberation Sans Narrow fallback), regular weight, words as written.
 *  - Two colours per song; the background alternates light / dark with a hard cut at every phrase
 *    (and every ~1.25 s while "..." shows in an instrumental gap); the text is the other colour.
 *    Palettes measured: navy #191467 / #E6E5DC (text #EFEEF3 / #120C48), purple #100A30 / #948FBA
 *    (text #A39DC4 / #070229), lilac #1B122E / #9D92A6 (text #A79DB0 / #05011F), plum #2F082F /
 *    #D0B37E (text #DCBE99 / #240110).
 *  - Each phrase is a loose cluster of words of very different sizes ("mind" 183 px at 720 p,
 *    "lost" ~145 px, "my" / "the" / "in" ~75 px), words packed next to / under / over each other
 *    around a point near the centre. Words appear one at a time at their final place: a 0.2 s
 *    fade with a little blur and scale settling.
 *  - The cluster lives on a slowly moving plane: it drifts a few px per second, tightens a little
 *    and leans (shears) over a long phrase.
 *  - Echo: two blurred copies of the cluster sit at (+25.8 % W, +50.7 % H) and (-35.5 % W, -44 % H),
 *    so a piece of the phrase peeks in blurred at the top and bottom edges (depth of field).
 *  - At the end of a phrase it fades out over ~0.25 s, then the next phrase cuts in on the other
 *    background. Instrumental gaps show three small dots "...".
 *  - Watermark "@natlusmd": small, next to the cluster at a random spot, on some phrases only,
 *    appearing with the phrase's second word and fading with it.
 *
 * Everything here is a pure function of the lyrics + time, so the preview and the export match.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { hash01 } from './kennStyle';

// ---- Settings ----------------------------------------------------------------------------------

export type NatlusPaletteId = 'navy' | 'purple' | 'lilac' | 'plum' | 'custom';

export interface NatlusPalette {
  id: Exclude<NatlusPaletteId, 'custom'>;
  label: string;
  bgDark: string;
  bgLight: string;
  textOnDark: string;
  textOnLight: string;
}

export const NATLUS_PALETTES: NatlusPalette[] = [
  { id: 'navy', label: 'Navy / cream', bgDark: '#191467', bgLight: '#E6E5DC', textOnDark: '#EFEEF3', textOnLight: '#120C48' },
  { id: 'purple', label: 'Purple / lavender', bgDark: '#100A30', bgLight: '#948FBA', textOnDark: '#A39DC4', textOnLight: '#070229' },
  { id: 'lilac', label: 'Dusk / lilac', bgDark: '#1B122E', bgLight: '#9D92A6', textOnDark: '#A79DB0', textOnLight: '#05011F' },
  { id: 'plum', label: 'Plum / tan', bgDark: '#2F082F', bgLight: '#D0B37E', textOnDark: '#DCBE99', textOnLight: '#240110' },
];

export interface NatlusSettings {
  v: number;
  palette: NatlusPaletteId;
  /** Custom palette (used when palette = 'custom'). */
  bgDark: string;
  bgLight: string;
  textOnDark: string;
  textOnLight: string;
  /** The first phrase lands on the light background. */
  startLight: boolean;
  /** Word size, 100 = the reference (a big word is 25 % of the height). */
  textSize: number;
  /** How loosely the words are scattered (100 = reference). */
  spread: number;
  /** Blurred echo copies of the cluster at the edges. */
  echo: boolean;
  /** Echo blur, 100 = reference (~7 px at 720 p). */
  echoBlur: number;
  /** Echo strength 0-100. */
  echoStrength: number;
  /** Slow drift / tighten of the cluster (0 = still). */
  drift: number;
  /** Lean (shear) building up over long phrases (0 = upright). */
  lean: number;
  /** Word fade-in, ms. */
  fadeMs: number;
  /** Phrase fade-out, ms. */
  outMs: number;
  /** "..." in instrumental gaps. */
  dots: boolean;
  /** Shortest gap that shows "..." (s). */
  gapMin: number;
  /** While "..." shows, the background flips every this many seconds (0 = never). */
  gapFlipSec: number;
  /** Slight softness of the sharp words (0 = crisp). */
  softness: number;
  /** Brightness flicker (0 = steady). */
  flicker: number;
  /** Watermark (blank = none). */
  wmText: string;
  /** Chance (0-100) that a phrase carries the watermark. */
  wmChance: number;
  wmSize: number;
  seed: number;
}

export const NATLUS_VERSION = 1;

export const NATLUS_DEFAULTS: NatlusSettings = {
  v: NATLUS_VERSION,
  palette: 'plum',
  bgDark: '#2F082F',
  bgLight: '#D0B37E',
  textOnDark: '#DCBE99',
  textOnLight: '#240110',
  startLight: true,
  textSize: 100,
  spread: 100,
  echo: true,
  echoBlur: 100,
  echoStrength: 75,
  drift: 100,
  lean: 70,
  fadeMs: 220,
  outMs: 250,
  dots: true,
  gapMin: 1.5,
  gapFlipSec: 1.25,
  softness: 30,
  flicker: 25,
  wmText: '@natlusmd',
  wmChance: 50,
  wmSize: 100,
  seed: 1,
};

const HEX = /^#[0-9a-fA-F]{6}$/;
function num(v: unknown, lo: number, hi: number, d: number): number {
  const n = typeof v === 'number' ? v : Number.NaN;
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
}
function hex(v: unknown, d: string): string {
  return typeof v === 'string' && HEX.test(v) ? v.toUpperCase() : d;
}
function bool(v: unknown, d: boolean): boolean {
  return typeof v === 'boolean' ? v : d;
}

export function natlusSettings(style: Pick<LyricStyleConfig, 'natlus'> | null | undefined): NatlusSettings {
  const r = (style?.natlus && typeof style.natlus === 'object' ? style.natlus : {}) as Record<string, unknown>;
  const D = NATLUS_DEFAULTS;
  const palette = (['navy', 'purple', 'lilac', 'plum', 'custom'] as const).includes(r.palette as NatlusPaletteId) ? (r.palette as NatlusPaletteId) : D.palette;
  return {
    v: NATLUS_VERSION,
    palette,
    bgDark: hex(r.bgDark, D.bgDark),
    bgLight: hex(r.bgLight, D.bgLight),
    textOnDark: hex(r.textOnDark, D.textOnDark),
    textOnLight: hex(r.textOnLight, D.textOnLight),
    startLight: bool(r.startLight, D.startLight),
    textSize: num(r.textSize, 40, 200, D.textSize),
    spread: num(r.spread, 40, 200, D.spread),
    echo: bool(r.echo, D.echo),
    echoBlur: num(r.echoBlur, 0, 300, D.echoBlur),
    echoStrength: num(r.echoStrength, 0, 100, D.echoStrength),
    drift: num(r.drift, 0, 300, D.drift),
    lean: num(r.lean, 0, 100, D.lean),
    fadeMs: num(r.fadeMs, 0, 1500, D.fadeMs),
    outMs: num(r.outMs, 0, 1500, D.outMs),
    dots: bool(r.dots, D.dots),
    gapMin: num(r.gapMin, 0.3, 10, D.gapMin),
    gapFlipSec: num(r.gapFlipSec, 0, 10, D.gapFlipSec),
    softness: num(r.softness, 0, 100, D.softness),
    flicker: num(r.flicker, 0, 100, D.flicker),
    wmText: typeof r.wmText === 'string' ? r.wmText.slice(0, 64) : D.wmText,
    wmChance: num(r.wmChance, 0, 100, D.wmChance),
    wmSize: num(r.wmSize, 40, 250, D.wmSize),
    seed: Math.round(num(r.seed, 0, 99999, D.seed)),
  };
}

/** The four colours in use (a preset palette, or the custom one). */
export function natlusColors(s: NatlusSettings): Omit<NatlusPalette, 'id' | 'label'> {
  const p = NATLUS_PALETTES.find((x) => x.id === s.palette);
  if (p) return { bgDark: p.bgDark, bgLight: p.bgLight, textOnDark: p.textOnDark, textOnLight: p.textOnLight };
  return { bgDark: s.bgDark, bgLight: s.bgLight, textOnDark: s.textOnDark, textOnLight: s.textOnLight };
}

// ---- Measured geometry --------------------------------------------------------------------------

/** Font size of a big word / unit (183 px at 720 p: "mind", x-height 95 px). */
export const NAT_BIG = 183 / 720;
/** Echo copy offsets (fractions of the frame). */
export const NAT_ECHO_A = { x: 330 / 1280, y: 365 / 720 };
export const NAT_ECHO_B = { x: -455 / 1280, y: -317 / 720 };
/** Echo blur in px at 720 p (echoBlur 100). */
export const NAT_ECHO_BLUR = 10;
/** Phrase hold after its last word when nothing follows sooner (s). */
export const NAT_HOLD_SEC = 1.0;
/** Dots: radius and spacing (px at 720 p), centred on the frame. */
export const NAT_DOT_R = 5.5;
export const NAT_DOT_GAP = 38;
/** Watermark font px / unit. */
export const NAT_WM = 30 / 720;

export function natUnit(width: number, height: number): number {
  return Math.min(height, width * 0.5625);
}

// ---- Words + timeline ---------------------------------------------------------------------------

export interface NatWord {
  text: string;
  start: number;
  end: number;
}

export function natLineWords(line: LyricLine): NatWord[] {
  const ws = Array.isArray(line.words) ? line.words.filter((w) => w && typeof w.text === 'string' && w.text.trim()) : [];
  let out: NatWord[];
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

export interface NatPhrase {
  kind: 'words' | 'dots';
  /** Source line index (words) or -1 (dots). */
  line: number;
  words: NatWord[];
  start: number;
  /** Drawn until here (exclusive); fades out over outMs before it. */
  end: number;
}

export interface NatPlan {
  phrases: NatPhrase[];
  /** Sorted background flip times. */
  flips: number[];
  startLight: boolean;
}

export function buildNatPlan(lines: LyricLine[], s: NatlusSettings, durationSec = 0): NatPlan {
  const items: NatPhrase[] = [];
  lines.forEach((line, li) => {
    if (!line || !Number.isFinite(line.start) || !Number.isFinite(line.end) || typeof line.text !== 'string') return;
    const words = natLineWords(line);
    if (!words.length) return;
    items.push({ kind: 'words', line: li, words, start: words[0].start, end: Number.NaN });
  });
  items.sort((a, b) => a.start - b.start);
  const phrases: NatPhrase[] = [];
  const flips: number[] = [];
  const addDots = (from: number, to: number) => {
    if (!s.dots || to - from < s.gapMin) return;
    phrases.push({ kind: 'dots', line: -1, words: [], start: from, end: to });
    if (s.gapFlipSec > 0) for (let f = from + s.gapFlipSec; f < to - 0.3; f += s.gapFlipSec) flips.push(f);
  };
  if (items.length) addDots(0, items[0].start);
  for (let i = 0; i < items.length; i++) {
    const p = items[i];
    const next = items[i + 1];
    const lastEnd = p.words[p.words.length - 1].end;
    p.end = next ? Math.max(p.start + 0.1, Math.min(next.start, lastEnd + NAT_HOLD_SEC)) : lastEnd + NAT_HOLD_SEC;
    phrases.push(p);
    flips.push(p.start);
    const gapTo = next ? next.start : Math.max(p.end, durationSec);
    addDots(p.end, gapTo);
  }
  phrases.sort((a, b) => a.start - b.start);
  // the dots before the first phrase start the alternation one step early
  if (phrases[0]?.kind === 'dots') flips.push(phrases[0].start);
  flips.sort((a, b) => a - b);
  return { phrases, flips, startLight: s.startLight };
}

export function natFlipCount(plan: Pick<NatPlan, 'flips'>, t: number): number {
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

/** Light background at t? The first words phrase lands on `startLight`; everything alternates from there. */
export function natBgLight(plan: NatPlan, t: number): boolean {
  const firstWords = plan.phrases.find((p) => p.kind === 'words');
  const base = firstWords ? natFlipCount(plan, firstWords.start) : 1;
  const n = natFlipCount(plan, t);
  const parity = (n - base) % 2 === 0;
  return parity ? plan.startLight : !plan.startLight;
}

export function natPhraseAt(plan: NatPlan, t: number): number {
  const ph = plan.phrases;
  for (let i = ph.length - 1; i >= 0; i--) {
    if (ph[i].start <= t) return t < ph[i].end ? i : -1;
  }
  return -1;
}

export function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x));
}
export function easeOutCubic(x: number): number {
  return 1 - (1 - clamp01(x)) ** 3;
}
export function easeInOut(x: number): number {
  const c = clamp01(x);
  return c * c * (3 - 2 * c);
}

/** Word fade-in 0..1. */
export function wordIn(w: Pick<NatWord, 'start'>, t: number, fadeMs: number): number {
  if (t < w.start) return 0;
  if (fadeMs <= 0) return 1;
  return easeOutCubic((t - w.start) / (fadeMs / 1000));
}

/** Phrase opacity (fade-out before its end). */
export function phraseAlpha(p: Pick<NatPhrase, 'start' | 'end'>, t: number, outMs: number): number {
  if (t < p.start || t >= p.end) return 0;
  const len = Math.min(outMs / 1000, (p.end - p.start) * 0.4);
  if (len <= 0) return 1;
  return clamp01((p.end - t) / len);
}

/** Plane motion of a phrase at age `a` (s): drift (px at 720 p), tighten scale, shear. */
export function planeMotion(s: Pick<NatlusSettings, 'drift' | 'lean' | 'seed'>, line: number, a: number): { dx: number; dy: number; scale: number; shear: number } {
  const ang = hash01(s.seed, line, 601) * Math.PI * 2;
  const speed = 7 * (s.drift / 100);
  const age = Math.max(0, a);
  const sign = hash01(s.seed, line, 602) < 0.7 ? -1 : 1;
  return {
    dx: Math.cos(ang) * speed * age,
    dy: Math.sin(ang) * speed * age * 0.6,
    scale: 1 - 0.05 * (s.drift / 100) * easeInOut(age / 4),
    shear: sign * 0.2 * (s.lean / 100) * easeInOut((age - 1) / 4),
  };
}

// ---- Cluster layout (pure: the text measurer is passed in) ---------------------------------------

export interface NatBox {
  /** Index into the phrase's words, or -1 for the watermark. */
  word: number;
  text: string;
  px: number;
  /** Left of the text, baseline (cluster coordinates, px at the real frame size). */
  x: number;
  y: number;
  w: number;
  asc: number;
  desc: number;
}

export interface NatLayout {
  boxes: NatBox[];
  /** Cluster centre target on the frame. */
  cx: number;
  cy: number;
  /** Fit scale applied to the cluster. */
  fit: number;
  /** Bounding box centre of the cluster (cluster coords). */
  bx: number;
  by: number;
  /** Word index the watermark appears with (or -1). */
  wmWith: number;
}

const SMALL = new Set(
  "a an the and or but so of to in on at by for with from up is am are was were be i i'm im me my it it's its we you your our us he she his her they them this that as if oh just no not do".split(' ')
);

/** Relative size of a word (1 = a big word): small function words ~0.4, "I" ~0.55, content words
 * ~0.75-1 (long words a little smaller), the phrase's last word a touch bigger. */
export function natWordScale(text: string, seed: number, line: number, i: number, isLast: boolean): number {
  const bare = text.toLowerCase().replace(/[’`]/g, "'").replace(/[^\p{L}\p{N}']/gu, '');
  const letters = Array.from(bare.replace(/'/g, '')).length;
  const j = hash01(seed, line * 37 + i, 701);
  if (bare === 'i') return 0.62 + 0.1 * j;
  if (SMALL.has(bare)) return 0.36 + 0.14 * j;
  let f = 0.98 - 0.06 * Math.max(0, letters - 4);
  f = Math.min(1, Math.max(0.55, f));
  f *= 0.8 + 0.22 * j;
  if (isLast) f *= 1.06;
  return Math.min(1.05, Math.max(0.5, f));
}

/** How the words of a phrase break into rows (seeded): 2 words per row mostly, tight blocks. */
export function natRows(n: number, seed: number, line: number): number[] {
  const r = hash01(seed, line, 741);
  if (n <= 1) return [n];
  if (n === 2) return r < 0.4 ? [2] : [1, 1];
  if (n === 3) return r < 0.55 ? [2, 1] : r < 0.85 ? [1, 2] : [3];
  if (n === 4) return r < 0.7 ? [2, 2] : r < 0.85 ? [3, 1] : [1, 3];
  if (n === 5) return r < 0.6 ? [3, 2] : [2, 3];
  if (n === 6) return r < 0.6 ? [3, 3] : [2, 2, 2];
  const rows: number[] = [];
  for (let left = n; left > 0; left -= 3) rows.push(Math.min(3, left));
  return rows;
}

export type NatMeasure = (text: string, px: number) => number;

/** Ascent / descent of Liberation Sans Narrow per em (lower case with ascenders; descenders). */
export const NAT_ASC = 0.73;
export const NAT_XH = 0.519;
export const NAT_DESC = 0.21;

function hasAsc(text: string): boolean {
  return /[A-Zbdfhklt0-9'’?!]/.test(text);
}
function hasDesc(text: string): boolean {
  return /[gjpqy,;]/.test(text);
}

function overlap(a: NatBox, b: NatBox, inset: number): boolean {
  const ax0 = a.x + inset * a.px;
  const ax1 = a.x + a.w - inset * a.px;
  const ay0 = a.y - a.asc + inset * a.px;
  const ay1 = a.y + a.desc - inset * a.px;
  const bx0 = b.x;
  const bx1 = b.x + b.w;
  const by0 = b.y - b.asc;
  const by1 = b.y + b.desc;
  return ax0 < bx1 && ax1 > bx0 && ay0 < by1 && ay1 > by0;
}

export function layoutCluster(
  words: string[],
  opts: { W: number; H: number; u: number; s: Pick<NatlusSettings, 'textSize' | 'spread' | 'seed' | 'wmText' | 'wmChance' | 'wmSize'>; line: number; measure: NatMeasure }
): NatLayout {
  const { W, H, u, s, line, measure } = opts;
  const big = NAT_BIG * u * (s.textSize / 100);
  const sp = s.spread / 100;
  const boxes: NatBox[] = [];
  const mk = (i: number, text: string, px: number): NatBox => ({
    word: i,
    text,
    px,
    x: 0,
    y: 0,
    w: measure(text, px),
    asc: px * (hasAsc(text) ? NAT_ASC : NAT_XH),
    desc: px * (hasDesc(text) ? NAT_DESC : 0.02),
  });
  const bbox = () => {
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    for (const b of boxes) {
      x0 = Math.min(x0, b.x);
      x1 = Math.max(x1, b.x + b.w);
      y0 = Math.min(y0, b.y - b.asc);
      y1 = Math.max(y1, b.y + b.desc);
    }
    return { x0, x1, y0, y1 };
  };
  // short phrases are set bigger ("didn't we?" ~1.3x, a lone word ~1.4x)
  const boost = words.length <= 1 ? 1.4 : words.length === 2 ? 1.3 : words.length === 3 ? 1.1 : 1;
  const sizes = words.map((text, i) => big * boost * natWordScale(text, s.seed, line, i, i === words.length - 1 && words.length > 1));
  const rows = natRows(words.length, s.seed, line);
  let wi = 0;
  let prevBase = 0;
  let prevDesc = 0;
  let prevCx = 0;
  rows.forEach((count, ri) => {
    const row: NatBox[] = [];
    for (let k = 0; k < count; k++, wi++) row.push(mk(wi, words[wi], sizes[wi]));
    const rowBig = Math.max(...row.map((b) => b.px));
    const rowAsc = Math.max(...row.map((b) => b.asc));
    // words side by side; small words ride higher (or a little lower) than the big ones
    let x = 0;
    row.forEach((b, k) => {
      const h = hash01(s.seed, line * 53 + b.word, 712);
      if (k > 0) x += (0.06 + 0.22 * h) * Math.min(b.px, row[k - 1].px) * sp;
      b.x = x;
      x += b.w;
      if (b.px < rowBig * 0.7) {
        const up = hash01(s.seed, line * 53 + b.word, 713);
        b.y = up < 0.7 ? -(0.12 + 0.3 * up) * rowAsc : (0.04 + 0.1 * up) * rowAsc;
      } else b.y = 0;
    });
    const rowW = x;
    const base = ri === 0 ? 0 : prevBase + prevDesc + rowAsc * (0.86 + 0.1 * hash01(s.seed, line * 53 + ri, 714)) * Math.max(0.7, Math.min(1.3, sp));
    const cx = ri === 0 ? 0 : prevCx + (hash01(s.seed, line * 53 + ri, 715) - 0.5) * 0.5 * rowW * sp;
    for (const b of row) {
      b.x += cx - rowW / 2;
      b.y += base;
    }
    // never on top of an earlier word: slide right, then down
    for (const b of row) {
      for (let k = 0; k < 14 && boxes.some((o) => overlap(b, o, 0.05)); k++) {
        if (k < 8) b.x += Math.max(3, 0.12 * b.px);
        else b.y += Math.max(3, 0.15 * b.asc);
      }
      boxes.push(b);
    }
    prevBase = base;
    prevDesc = Math.max(...row.map((b) => b.y - base + b.desc));
    prevCx = cx;
  });
  // watermark: a small handle next to the cluster on some phrases
  let wmWith = -1;
  const wm = s.wmText.trim();
  if (wm && boxes.length && hash01(s.seed, line, 721) * 100 < s.wmChance) {
    const px = NAT_WM * u * (s.wmSize / 100);
    const b = mk(-1, wm, px);
    b.asc = px * NAT_ASC;
    b.desc = px * NAT_DESC;
    const anchor = boxes[Math.min(boxes.length - 1, Math.floor(hash01(s.seed, line, 722) * boxes.length))];
    const where = hash01(s.seed, line, 723);
    if (where < 0.5) {
      b.x = anchor.x + anchor.w + 0.15 * anchor.px;
      b.y = anchor.y - anchor.asc * 0.25;
    } else if (where < 0.8) {
      b.x = anchor.x + anchor.w * 0.2;
      b.y = anchor.y + anchor.desc + b.asc + 0.1 * anchor.px;
    } else {
      b.x = anchor.x - b.w - 0.2 * anchor.px;
      b.y = anchor.y;
    }
    for (let k = 0; k < 10 && boxes.some((o) => overlap(b, o, 0)); k++) b.y += b.asc;
    boxes.push(b);
    wmWith = Math.min(1, words.length - 1);
  }
  const bb = bbox();
  const bw = bb.x1 - bb.x0;
  const bh = bb.y1 - bb.y0;
  const fit = Math.min(1, (W * 0.8) / Math.max(1, bw), (H * 0.62) / Math.max(1, bh));
  return {
    boxes,
    cx: W * (0.5 + (hash01(s.seed, line, 731) - 0.5) * 0.1),
    cy: H * (0.5 + (hash01(s.seed, line, 732) - 0.5) * 0.08),
    fit,
    bx: (bb.x0 + bb.x1) / 2,
    by: (bb.y0 + bb.y1) / 2,
    wmWith,
  };
}

/** Brightness flicker multiplier at t (steps every 0.25 s). */
export function natFlicker(seed: number, t: number, amount: number): number {
  if (amount <= 0) return 0;
  const slot = Math.floor(t / 0.25);
  return (hash01(seed, slot, 801) - 0.5) * 0.08 * (amount / 50);
}
