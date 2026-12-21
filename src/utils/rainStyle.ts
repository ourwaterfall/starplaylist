/**
 * rainlyrics v1 (pure: settings, timeline, layout helpers). Matched to the @rainnlyricsss reference
 * clips (1000032813-17):
 *  - two flat colours (navy / cream) that swap on EVERY word, hard cuts;
 *  - longer lines build word by word in a small rounded sans, centred; a word still being sung
 *    shows its first half with a "~" ("so the win~"), and a word can land with a 1-2 frame glitch
 *    (sliced, swash-lettered);
 *  - some words land inside a circle of the other colour that grows from the centre;
 *  - short / shouted lines go one word per screen in giant heavy condensed caps, with sliced glitch
 *    frames, a syllable-by-syllable fill (sung part solid, the rest outlined), a held word that
 *    stretches its last letter in a scrolling band ("ALLLLLLL"), and very long words scrolling past;
 *  - small @handle beside some giant words; "♪♪♪" in instrumental gaps, and a ring of repeated
 *    words turning round the @handle in long ones; a soft glow and a vignette.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { natLineWords, type NatWord } from './natlusStyle';

// ---- settings ---------------------------------------------------------------------------------------

export interface RainPalette {
  id: string;
  label: string;
  dark: string;
  light: string;
}

export const RAIN_PALETTES: RainPalette[] = [
  { id: 'navy', label: 'Navy / cream', dark: '#0C0A5E', light: '#ECD9C1' },
  { id: 'wine', label: 'Wine / blush', dark: '#3A0B1F', light: '#F1D6CF' },
  { id: 'forest', label: 'Forest / bone', dark: '#0F2B21', light: '#E7E1C9' },
  { id: 'ink', label: 'Ink / paper', dark: '#111014', light: '#ECEAE4' },
  { id: 'cobalt', label: 'Cobalt / lemon', dark: '#1631A8', light: '#F3EBB0' },
];

export interface RainSettings {
  v: number;
  palette: string;
  dark: string;
  light: string;
  /** First screen on the light colour. */
  startLight: boolean;
  /** Small line text size (%). */
  textSize: number;
  /** Giant word size (%). */
  bigSize: number;
  /** Lines with this many words or fewer go one giant word per screen (ALL-CAPS lines always do). */
  bigMaxWords: number;
  /** Show a word still being sung as its first half + "~". */
  tilde: boolean;
  /** Glitch frames (0-100). */
  glitch: number;
  /** Chance (0-100) a small-line word starts a growing circle (it keeps growing over the next words). */
  circles: number;
  /** Chance (0-100) the last word of a longer line goes giant (always when it is held). */
  giantTail: number;
  /** Film texture (0-100): fine moving grain and a whisper of exposure drift, like the clips. */
  film: number;
  /** Chance (0-100) a giant word fills syllable by syllable (sung part solid, the rest outlined). */
  outline: number;
  /** Held giant words stretch their last letter in a scrolling band. */
  stretch: boolean;
  /** "♪♪♪" in instrumental gaps. */
  notes: boolean;
  /** Ring of repeated words turning round the @handle in long gaps. */
  ring: boolean;
  /** Soft glow (0-100). */
  glow: number;
  vignette: number;
  wmText: string;
  /** Chance (0-100) a giant word carries the small @handle. */
  wmChance: number;
  seed: number;
}

export const RAIN_VERSION = 2;

export const RAIN_DEFAULTS: RainSettings = {
  v: RAIN_VERSION,
  palette: 'navy',
  dark: '#0C0A5E',
  light: '#ECD9C1',
  startLight: true,
  textSize: 100,
  bigSize: 100,
  bigMaxWords: 2,
  tilde: true,
  glitch: 100,
  circles: 18,
  giantTail: 55,
  film: 60,
  outline: 30,
  stretch: true,
  notes: true,
  ring: true,
  glow: 55,
  vignette: 22,
  wmText: '@rainnlyricsss',
  wmChance: 30,
  seed: 11,
};

const HEX = /^#[0-9a-fA-F]{6}$/;
const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
const hex = (v: unknown, d: string) => (typeof v === 'string' && HEX.test(v) ? v : d);

export function rainSettings(style: Pick<LyricStyleConfig, 'rain'> | null | undefined): RainSettings {
  const r = ((style && (style as { rain?: Partial<RainSettings> }).rain) || {}) as Partial<RainSettings> & Record<string, unknown>;
  const D = RAIN_DEFAULTS;
  // v1 saves get the reworked look (fewer circles that keep growing, softer vignette)
  const v1 = !(typeof r.v === 'number' && r.v >= 2);
  const palette = typeof r.palette === 'string' && (r.palette === 'custom' || RAIN_PALETTES.some((p) => p.id === r.palette)) ? r.palette : D.palette;
  return {
    v: RAIN_VERSION,
    palette,
    dark: hex(r.dark, D.dark),
    light: hex(r.light, D.light),
    startLight: bool(r.startLight, D.startLight),
    textSize: num(r.textSize, 40, 220, D.textSize),
    bigSize: num(r.bigSize, 40, 160, D.bigSize),
    bigMaxWords: Math.round(num(r.bigMaxWords, 0, 8, D.bigMaxWords)),
    tilde: bool(r.tilde, D.tilde),
    glitch: num(r.glitch, 0, 100, D.glitch),
    circles: v1 ? D.circles : num(r.circles, 0, 100, D.circles),
    giantTail: num(r.giantTail, 0, 100, D.giantTail),
    film: num(r.film, 0, 100, D.film),
    outline: num(r.outline, 0, 100, D.outline),
    stretch: bool(r.stretch, D.stretch),
    notes: bool(r.notes, D.notes),
    ring: bool(r.ring, D.ring),
    glow: num(r.glow, 0, 100, D.glow),
    vignette: v1 ? D.vignette : num(r.vignette, 0, 100, D.vignette),
    wmText: typeof r.wmText === 'string' ? r.wmText.slice(0, 64) : D.wmText,
    wmChance: num(r.wmChance, 0, 100, D.wmChance),
    seed: Math.round(num(r.seed, 0, 1e6, D.seed)),
  };
}

export function rainColors(s: Pick<RainSettings, 'palette' | 'dark' | 'light'>): { dark: string; light: string } {
  if (s.palette === 'custom') return { dark: s.dark, light: s.light };
  const p = RAIN_PALETTES.find((x) => x.id === s.palette) ?? RAIN_PALETTES[0];
  return { dark: p.dark, light: p.light };
}

// ---- seeded randomness ------------------------------------------------------------------------------

export function rainHash(seed: number, a: number, b: number): number {
  let h = (seed * 374761393 + a * 668265263 + b * 2246822519) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 4294967296;
}

export const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const easeOutCubic = (x: number) => 1 - (1 - clamp01(x)) ** 3;

// ---- timeline ---------------------------------------------------------------------------------------

export type RainKind = 'line' | 'big' | 'notes' | 'ring';

/** One screen: everything shown between two cuts. */
export interface RainScreen {
  kind: RainKind;
  start: number;
  end: number;
  /** Source line (-1 for gaps). */
  line: number;
  /** Words of the line (line / big). */
  words: NatWord[];
  /** Word this screen belongs to (its index in `words`). */
  word: number;
  /** Background is the light colour. */
  light: boolean;
  /** Inside a growing circle of this screen's colour over the other colour. */
  circle: boolean;
  /** When that circle started growing (it carries on across the next words of the line). */
  circleStart?: number;
  /** Giant word: fill syllable by syllable. */
  outline: boolean;
  /** Giant word: held long enough to stretch its last letter in a band. */
  stretch: boolean;
  /** Giant word: carries the @handle (0 none, 1 above-left, 2 below-right). */
  wm: 0 | 1 | 2;
  /** Ring screens: the word repeated round the ring. */
  ringWord?: string;
}

export interface RainPlan {
  screens: RainScreen[];
}

/** Gap (s) before a "♪♪♪" screen appears, the ring from this long, and the flip pace inside a gap. */
export const RAIN_GAP_MIN = 1.2;
export const RAIN_RING_MIN = 2.6;
export const RAIN_GAP_FLIP = 0.9;
/** A giant word held this long stretches its last letter. */
export const RAIN_STRETCH_MIN = 1.5;
/** A circle keeps growing over the words that follow for this long. */
export const RAIN_CIRCLE_SPAN = 1.9;
/** A line's last word goes giant when held at least this long. */
export const RAIN_TAIL_HELD = 0.55;

function isShout(text: string): boolean {
  const letters = text.replace(/[^A-Za-z]/g, '');
  return letters.length >= 2 && letters === letters.toUpperCase();
}

export function rainLineIsBig(words: NatWord[], text: string, s: Pick<RainSettings, 'bigMaxWords'>): boolean {
  return words.length > 0 && (words.length <= s.bigMaxWords || isShout(text));
}

export function buildRainPlan(lines: LyricLine[], s: RainSettings, durationSec = 0): RainPlan {
  const screens: RainScreen[] = [];
  let light = s.startLight;
  const push = (sc: Omit<RainScreen, 'light'>) => {
    screens.push({ ...sc, light });
    light = !light;
  };
  const valid = lines
    .map((l, i) => ({ l, i, words: l ? natLineWords(l) : [] }))
    .filter((x) => x.words.length > 0)
    .sort((a, b) => a.words[0].start - b.words[0].start);
  let lastBig = '';
  let prevEnd = 0;
  for (let n = 0; n < valid.length; n++) {
    const { l, i, words } = valid[n];
    const first = words[0].start;
    const gap = first - prevEnd;
    if (gap >= RAIN_GAP_MIN && (s.notes || s.ring)) {
      const g0 = prevEnd + (n === 0 ? 0 : 0.35);
      if (s.ring && gap >= RAIN_RING_MIN && s.wmText.trim()) {
        push({ kind: 'ring', start: g0, end: first, line: -1, words: [], word: 0, circle: false, outline: false, stretch: false, wm: 0, ringWord: lastBig || '#1' });
      } else if (s.notes) {
        const k = Math.max(1, Math.floor((first - g0) / RAIN_GAP_FLIP));
        for (let j = 0; j < k; j++) {
          const a = g0 + ((first - g0) * j) / k;
          const b = g0 + ((first - g0) * (j + 1)) / k;
          push({ kind: 'notes', start: a, end: b, line: -1, words: [], word: j, circle: false, outline: false, stretch: false, wm: 0 });
        }
      }
    }
    const big = rainLineIsBig(words, l.text || '', s);
    const nextStart = valid[n + 1]?.words[0].start ?? Math.max(l.end, words[words.length - 1].end) + 1.2;
    const lineEnd = Math.min(nextStart, Math.max(l.end, words[words.length - 1].end) + 0.5);
    let circleStart = -1;
    for (let k = 0; k < words.length; k++) {
      const w = words[k];
      const end = k + 1 < words.length ? words[k + 1].start : lineEnd;
      if (end - w.start < 0.02) continue;
      const h = (salt: number) => rainHash(s.seed, i * 53 + k, salt);
      const letters = w.text.replace(/[^A-Za-z0-9]/g, '');
      const held = w.end - w.start;
      // the last word of a longer line lands giant (the reference's "...takes it ALL", "she was a FAIRY")
      const tail =
        !big && k === words.length - 1 && words.length >= 3 && letters.length >= 2 && (held >= RAIN_TAIL_HELD || h(9) * 100 < s.giantTail);
      const shout = !big && letters.length >= 2 && letters === letters.toUpperCase() && /[A-Z]/.test(letters);
      if (big || tail || shout) {
        const stretch = s.stretch && held >= RAIN_STRETCH_MIN && /[A-Za-z]$/.test(letters);
        const outline = !stretch && letters.length >= 4 && held >= 0.45 && h(3) * 100 < s.outline;
        const wm = s.wmText.trim() && h(4) * 100 < s.wmChance ? (h(5) < 0.5 ? 1 : 2) : 0;
        push({ kind: 'big', start: w.start, end, line: i, words, word: k, circle: false, outline, stretch, wm: wm as 0 | 1 | 2 });
        lastBig = letters.toUpperCase() || lastBig;
        circleStart = -1;
      } else {
        if (circleStart >= 0 && w.start - circleStart > RAIN_CIRCLE_SPAN) circleStart = -1;
        if (circleStart < 0 && h(1) * 100 < s.circles) circleStart = w.start;
        const circle = circleStart >= 0;
        push({ kind: 'line', start: w.start, end, line: i, words, word: k, circle, ...(circle ? { circleStart } : {}), outline: false, stretch: false, wm: 0 });
      }
    }
    prevEnd = lineEnd;
  }
  if (durationSec > 0 && screens.length) {
    const last = screens[screens.length - 1];
    last.end = Math.max(last.end, Math.min(durationSec, last.end + 0.6));
  }
  return { screens };
}

export function rainScreenAt(plan: RainPlan, t: number): number {
  const sc = plan.screens;
  let lo = 0;
  let hi = sc.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (sc[mid].start <= t) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (ans < 0 || t >= sc[ans].end) return -1;
  return ans;
}

/** Background colour before the first screen / in silence: the first screen's opposite. */
export function rainIdleLight(plan: RainPlan, s: Pick<RainSettings, 'startLight'>, t: number): boolean {
  const sc = plan.screens;
  let prev: RainScreen | null = null;
  for (const x of sc) {
    if (x.start > t) break;
    prev = x;
  }
  return prev ? prev.light : !s.startLight;
}

// ---- small lines ------------------------------------------------------------------------------------

/** What a small-line screen shows: the words sung so far, the current one cut with "~" while it is sung. */
export function rainLineText(sc: Pick<RainScreen, 'words' | 'word'>, t: number, tilde: boolean): string {
  const shown = sc.words.slice(0, sc.word + 1).map((w) => w.text);
  const cur = sc.words[sc.word];
  if (tilde && cur) {
    const letters = Array.from(cur.text);
    const dur = cur.end - cur.start;
    if (letters.length >= 4 && dur >= 0.4 && t - cur.start < dur * 0.5) {
      const cut = Math.max(2, Math.ceil(letters.length * 0.45));
      shown[shown.length - 1] = letters.slice(0, cut).join('') + '~';
    }
  }
  return shown.join(' ');
}

/** Greedy wrap into rows no wider than maxW (measure gives a string's width). */
export function rainWrap(text: string, maxW: number, measure: (s: string) => number): string[] {
  const words = text.split(' ').filter(Boolean);
  const rows: string[] = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (cur && measure(next) > maxW) {
      rows.push(cur);
      cur = w;
    } else cur = next;
  }
  if (cur) rows.push(cur);
  return rows;
}

// ---- glitch -----------------------------------------------------------------------------------------

/** Glitch on a word's landing (2 frames at 30 fps), and short random bursts on long giant words. */
export function rainGlitch(sc: Pick<RainScreen, 'start' | 'end' | 'line' | 'word' | 'kind'>, t: number, s: Pick<RainSettings, 'glitch' | 'seed'>): number {
  if (s.glitch <= 0) return 0;
  const a = t - sc.start;
  const amt = s.glitch / 100;
  const h = (salt: number) => rainHash(s.seed, sc.line * 53 + sc.word, salt);
  const frames = sc.kind === 'big' ? 2 : 1;
  if (a >= 0 && a < frames / 30 && h(7) < (sc.kind === 'big' ? 0.5 : 0.3) * Math.min(1, amt * 1.3)) return amt;
  if (sc.kind === 'big') {
    // every ~1.1 s on a held giant word: a 2-3 frame burst
    const k = Math.floor((a - 0.4) / 1.1);
    if (k >= 0) {
      const at = 0.4 + k * 1.1 + rainHash(s.seed, sc.line * 53 + sc.word + k * 7, 8) * 0.6;
      if (a >= at && a < at + 2.5 / 30 && t < sc.end - 0.05) return amt;
    }
  }
  return 0;
}

// ---- giant words ------------------------------------------------------------------------------------

/** Rough syllables: consonants + a vowel group (FAI|RY, EX|TRA|OR|DI|NA|RY). */
export function rainSyllables(word: string): string[] {
  const out: string[] = [];
  const re = /[^AEIOUYaeiouy]*[AEIOUYaeiouy]+(?:[^AEIOUYaeiouy]*$)?/g;
  const m = word.match(re);
  if (!m) return [word];
  let used = 0;
  for (const part of m) {
    out.push(part);
    used += part.length;
  }
  if (used < word.length) out[out.length - 1] += word.slice(used);
  // fold a lone trailing consonant cluster / tiny pieces into their neighbour
  return out.filter(Boolean).length ? out.filter(Boolean) : [word];
}

/** Which syllable is solid at time t (others outlined); -1 = all solid. */
export function rainFillIndex(w: Pick<NatWord, 'start' | 'end'>, t: number, nSyl: number): number {
  if (nSyl <= 1) return -1;
  const p = (t - w.start) / Math.max(0.05, w.end - w.start);
  if (p >= 1) return -1;
  return Math.max(0, Math.min(nSyl - 1, Math.floor(p * nSyl)));
}

/** Held word: how many extra copies of its last letter at time t (about 9 a second). */
export function rainStretchCount(w: Pick<NatWord, 'start'>, t: number): number {
  return Math.max(0, Math.floor((t - w.start - 0.15) * 9));
}

/** Circle radius (fraction of the frame's half-diagonal) at age a: pops in small, grows fast, then keeps growing until it fills the frame. */
export function rainCircleR(a: number): number {
  if (a < 0) return 0;
  return 0.16 + 0.42 * easeOutCubic(a / 0.6) + 0.55 * clamp01((a - 0.3) / 1.8) ** 1.2;
}
