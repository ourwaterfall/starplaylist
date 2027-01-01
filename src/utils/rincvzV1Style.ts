/**
 * "rincvz v1": pure (DOM-free, unit-tested) logic. A new style (`rincvz-v1`, every setting nested in
 * `style.rincvzV1`, one Firestore field).
 *
 * Measured frame by frame on the reference clip 1000033478 (1280x720, 29.94 fps, 24.7 s; frames and
 * measurements in work/rincref/). Sizes are fractions of the frame height H (720 px there).
 *  - Two colours: navy #000117 and pale blue-grey #BBC8DB. The background hard-cuts between them on
 *    (almost) every reveal; the text is always the other colour. While a line holds after its last
 *    word, the background keeps cutting on the music (~every 0.45 s in the reference).
 *  - LINE: a small bold grotesk (Onest 800, -0.055 em: the reference's u-shaped "y", double-storey
 *    "a"), cap height 0.074 H, caps centred on 0.50 H, the line building word by word and syllable by
 *    syllable, centred on what is shown; a part-sung word ends in "~" ("No~", "Nobo~", "Nobody").
 *  - GHOST: the same small line, and once a word of 2+ syllables is complete, the word again in giant
 *    condensed capitals behind it at 49 % opacity (the text colour over the background: 91 on
 *    0..187 -> 0.487); the small text gets a soft drop shadow. The background does not cut on the
 *    syllable (only on new words); partial syllables show no "~".
 *  - BIG: one giant ultra-condensed capital word at a time (League Gothic squeezed to 52 %: "EVERYONE"
 *    835 px wide at a 425 px cap height), cap height 0.59 H, caps centred on 0.503 H, syllable by
 *    syllable with "~" ("EVERY~" -> "EVERYONE", "CRA~" -> "CRAZY"), a cut on every step.
 *  - FILL: the whole word giant and outlined (~2 px stroke at 720p); only the syllable being sung is
 *    solid ("HAR" then "VEY", the sung one filled, the others back to outline). Each new part lands
 *    ~1.5x too big and snaps down to its place in ~0.1 s (with a faint double image); a cut per part.
 *  - Texture: every letter is distressed (pin holes, specks of dust around the words), giant letters
 *    wobble slightly, thin hair scratches drift over the frame, and now and then the frame before a
 *    cut breaks up into slices (one frame).
 *  - The watermark "@rincvz" sits small under the right end of a finished line (once, 0.13 s after
 *    its last word).
 *
 * Which line gets which effect is decided here (planRincvz), deterministically from the lyrics, the
 * weights and the seed, so the preview and the export match frame for frame.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { SHARED_FONTS } from './fontCatalogue';
import { wordChunks } from './wordChunks';
import { syllableSteps } from './syllableTiming';

export const RINCVZ_V1_VERSION = 1;

export type RincEffect = 'line' | 'ghost' | 'big' | 'fill';
export const RINC_EFFECTS: RincEffect[] = ['line', 'ghost', 'big', 'fill'];
export const RINC_EFFECT_LABELS: Record<RincEffect, string> = {
  line: 'Typed lines',
  ghost: 'Syllable ghost',
  big: 'Big words',
  fill: 'Big word fill-in',
};
export type RincOnly = 'auto' | RincEffect;
export type RincLineCase = 'asis' | 'lower';
export type RincWmPlace = 'underLine' | 'bottom';

// ---- colours --------------------------------------------------------------------------------------------

export interface RincCombo {
  id: string;
  label: string;
  dark: string;
  light: string;
}
export const RINC_COMBOS: RincCombo[] = [
  { id: 'navy-mist', label: 'Navy / mist (reference)', dark: '#000117', light: '#BBC8DB' },
  { id: 'ink-bone', label: 'Ink / bone', dark: '#0B0B0C', light: '#E8E2D6' },
  { id: 'black-white', label: 'Black / white', dark: '#000000', light: '#F2F2F2' },
  { id: 'espresso-sand', label: 'Espresso / sand', dark: '#140D08', light: '#D9C8B0' },
  { id: 'oxblood-blush', label: 'Oxblood / blush', dark: '#2A0508', light: '#F0C9C6' },
  { id: 'forest-sage', label: 'Forest / sage', dark: '#06150E', light: '#B9CDB9' },
  { id: 'plum-lilac', label: 'Plum / lilac', dark: '#14061F', light: '#CDBFE3' },
  { id: 'teal-ice', label: 'Deep teal / ice', dark: '#021619', light: '#BFE0E2' },
  { id: 'cobalt-butter', label: 'Cobalt / butter', dark: '#06135A', light: '#F3E7A8' },
  { id: 'charcoal-red', label: 'Charcoal / red', dark: '#141414', light: '#E0473A' },
];

// ---- fonts ---------------------------------------------------------------------------------------------

/** Giant-word faces (all bundled, SIL OFL), with the squeeze that gives the reference letter width. */
export const RINC_BIG_FONTS = [
  { id: 'league', label: 'League Gothic (reference)', family: '"League Gothic", "OPB Bebas Neue", Impact, sans-serif', weight: 400, squeeze: 0.52, load: '400 96px "League Gothic"' },
  { id: 'sixcaps', label: 'Six Caps', family: '"OPB Six Caps", "League Gothic", Impact, sans-serif', weight: 400, squeeze: 0.95, load: '400 96px "OPB Six Caps"' },
  { id: 'bebas', label: 'Bebas Neue', family: '"OPB Bebas Neue", "League Gothic", Impact, sans-serif', weight: 400, squeeze: 0.45, load: '400 96px "OPB Bebas Neue"' },
  { id: 'anton', label: 'Anton', family: '"Op2 Big", "League Gothic", Impact, sans-serif', weight: 400, squeeze: 0.47, load: '400 96px "Op2 Big"' },
  { id: 'oswald', label: 'Oswald', family: '"OPB Oswald", "League Gothic", Impact, sans-serif', weight: 700, squeeze: 0.39, load: '700 96px "OPB Oswald"' },
  // 2026-12-31 the one shared font list (fontCatalogue.ts, Primo v2's 19 faces): every style offers it
  ...SHARED_FONTS.filter((f) => f.id !== 'oswald').map((f) => ({ id: f.id, label: f.label, family: f.stack, weight: f.weight, squeeze: f.squeeze, load: f.load })),
];
export const RINC_SMALL_FONTS = [
  { id: 'onest', label: 'Onest (reference)', family: '"Onest", "Cadence Arial", Arial, sans-serif', weight: 800, tracking: -0.055, load: '800 48px "Onest"' },
  { id: 'arial', label: 'Arial / Liberation Sans', family: '"Cadence Arial", Arial, sans-serif', weight: 700, tracking: -0.035, load: '700 48px "Cadence Arial"' },
  { id: 'archivo', label: 'Archivo Black', family: '"OPB Archivo Black", "Onest", Arial, sans-serif', weight: 400, tracking: -0.05, load: '400 48px "OPB Archivo Black"' },
  // 2026-12-31 the shared list too (the style's own Onest default stays first)
  ...SHARED_FONTS.filter((f) => f.id !== 'arial').map((f) => ({ id: f.id, label: f.label, family: f.stack, weight: f.weight, tracking: 0, load: f.load })),
];
const BIG_FONT_IDS = RINC_BIG_FONTS.map((f) => f.id) as readonly string[];
const SMALL_FONT_IDS = RINC_SMALL_FONTS.map((f) => f.id) as readonly string[];
/** Squeeze of an uploaded giant-word face (100 % letter width = this). */
export const RINC_CUSTOM_BIG_SQUEEZE = 0.6;

export interface RincFace {
  family: string;
  weight: number;
  /** Big: horizontal squeeze at 100 % letter width. Small: tracking (em). */
  k: number;
  /** Cap height / em (measured when the face is drawn, this is the starting guess). */
  cap: number;
}

const customFamily = (id: string) => `"${id.slice(7).replace(/"/g, '')}", "League Gothic", sans-serif`;

export function rincBigFace(id: string): RincFace {
  if (id.startsWith('custom:')) return { family: customFamily(id), weight: 400, k: RINC_CUSTOM_BIG_SQUEEZE, cap: 0.7 };
  const f = RINC_BIG_FONTS.find((x) => x.id === id) ?? RINC_BIG_FONTS[0];
  return { family: f.family, weight: f.weight, k: f.squeeze, cap: 0.7 };
}
export function rincSmallFace(id: string): RincFace {
  if (id.startsWith('custom:')) return { family: `"${id.slice(7).replace(/"/g, '')}", "Onest", Arial, sans-serif`, weight: 700, k: -0.03, cap: 0.7 };
  const f = RINC_SMALL_FONTS.find((x) => x.id === id) ?? RINC_SMALL_FONTS[0];
  return { family: f.family, weight: f.weight, k: f.tracking, cap: 0.7 };
}

// ---- settings ------------------------------------------------------------------------------------------

export interface RincvzV1Settings {
  v: number;
  /** Colour pair: a combo id or 'custom' (then dark / light are read). */
  combo: string;
  dark: string;
  light: string;
  /** The first lyric lands on the light colour (reference: no, on the navy). */
  startLight: boolean;
  /** Cut the background on every reveal (reference: yes). Off = one colour per line. */
  flip: boolean;
  /** Keep cutting on the beat while a line holds after its last word (reference: yes). */
  holdFlips: boolean;

  /** Line / ghost text face: 'onest' | 'arial' | 'archivo' | 'custom:<family>'. */
  smallFont: string;
  /** Giant word face: 'league' | 'sixcaps' | 'bebas' | 'anton' | 'oswald' | 'custom:<family>'. */
  bigFont: string;
  /** Small text size, % (100 = cap height 0.074 H). */
  smallSize: number;
  /** Giant word cap height, % of the frame height (reference 59). */
  bigSize: number;
  /** Giant letter width, % of the reference look for the chosen face. */
  bigWidth: number;
  /** Small lines as written (reference) or lower case. Giant words are always capitals. */
  lineCase: RincLineCase;
  /** "~" after a part-sung word (reference: yes). */
  tilde: boolean;

  /** Effect mix: only one effect, or picked per line. */
  only: RincOnly;
  /** How often each effect is picked (0 = off; the planner shares its lines out to the others). */
  wLine: number;
  wGhost: number;
  wBig: number;
  wFill: number;
  /** Lines longer than this are cut into balanced parts. */
  maxWords: number;

  /** Giant ghost word opacity, % (reference 49). */
  ghostOpacity: number;
  /** Fill-in: the part being sung lands at this size, % (reference ~150) ... */
  fillFrom: number;
  /** ... and snaps down to its place in this many seconds (reference ~0.07: big for 2 frames). */
  fillSec: number;
  /** Outline width of the fill-in word, % (100 = 0.0028 H, ~2 px at 720p). */
  outlineWidth: number;

  /** Distressed letters (pin holes and dust), % of the reference. */
  distress: number;
  /** Hair scratches drifting over the frame, % of the reference. */
  scratch: number;
  /** Giant letters wobble, % of the reference. */
  wobble: number;
  /** Share of cuts whose last frame breaks up into slices, %. */
  glitch: number;
  /** Height of the text centre, % of the frame (reference 50). */
  textY: number;

  wmText: string;
  wmShow: boolean;
  /** Under the right end of a finished line (reference), or always at the bottom. */
  wmPlace: RincWmPlace;
  /** Under-line watermark: again on the first line after this many seconds (0 = only once). */
  wmEverySec: number;
  wmSize: number;
  seed: number;
}

export const RINCVZ_V1_DEFAULTS: RincvzV1Settings = {
  v: RINCVZ_V1_VERSION,
  combo: 'navy-mist',
  dark: RINC_COMBOS[0].dark,
  light: RINC_COMBOS[0].light,
  startLight: false,
  flip: true,
  holdFlips: true,
  smallFont: 'onest',
  bigFont: 'league',
  smallSize: 100,
  bigSize: 59,
  bigWidth: 100,
  lineCase: 'asis',
  tilde: true,
  only: 'auto',
  wLine: 60,
  wGhost: 45,
  wBig: 55,
  wFill: 45,
  maxWords: 7,
  ghostOpacity: 49,
  fillFrom: 150,
  fillSec: 0.07,
  outlineWidth: 100,
  distress: 100,
  scratch: 100,
  wobble: 100,
  glitch: 30,
  textY: 50,
  wmText: '',
  wmShow: true,
  wmPlace: 'underLine',
  wmEverySec: 30,
  wmSize: 100,
  seed: 1,
};

/** Slider ranges (the panel and the clamping read the same table). */
export const RINCVZ_V1_SPEC = {
  smallSize: { min: 40, max: 250, step: 1 },
  bigSize: { min: 20, max: 90, step: 1 },
  bigWidth: { min: 50, max: 200, step: 1 },
  wLine: { min: 0, max: 100, step: 1 },
  wGhost: { min: 0, max: 100, step: 1 },
  wBig: { min: 0, max: 100, step: 1 },
  wFill: { min: 0, max: 100, step: 1 },
  maxWords: { min: 3, max: 14, step: 1 },
  ghostOpacity: { min: 5, max: 100, step: 1 },
  fillFrom: { min: 100, max: 400, step: 5 },
  fillSec: { min: 0.03, max: 0.6, step: 0.01 },
  outlineWidth: { min: 30, max: 400, step: 5 },
  distress: { min: 0, max: 300, step: 1 },
  scratch: { min: 0, max: 400, step: 1 },
  wobble: { min: 0, max: 300, step: 1 },
  glitch: { min: 0, max: 100, step: 1 },
  textY: { min: 20, max: 80, step: 1 },
  wmEverySec: { min: 0, max: 120, step: 1 },
  wmSize: { min: 40, max: 300, step: 1 },
} as const;
export type RincNumKey = keyof typeof RINCVZ_V1_SPEC;

const HEX = /^#[0-9a-fA-F]{6}$/;
const hex = (v: unknown, d: string) => (typeof v === 'string' && HEX.test(v) ? v.toUpperCase() : d);
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
const num = (v: unknown, k: RincNumKey, d: number) => {
  const sp = RINCVZ_V1_SPEC[k];
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(sp.max, Math.max(sp.min, v)) : d;
};
const oneOf = <T extends string>(v: unknown, list: readonly T[], d: T): T => (typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : d);
const face = (v: unknown, ids: readonly string[], d: string) => (typeof v === 'string' && (ids.includes(v) || /^custom:.{1,80}$/.test(v)) ? v : d);

/** The style's settings with every missing / broken field filled from the defaults. */
export function rincvzV1Settings(style: Pick<LyricStyleConfig, 'rincvzV1'> | null | undefined): RincvzV1Settings {
  const r = (style?.rincvzV1 && typeof style.rincvzV1 === 'object' ? style.rincvzV1 : {}) as Record<string, unknown>;
  const D = RINCVZ_V1_DEFAULTS;
  const combo = typeof r.combo === 'string' && (r.combo === 'custom' || RINC_COMBOS.some((c) => c.id === r.combo)) ? r.combo : D.combo;
  return {
    v: RINCVZ_V1_VERSION,
    combo,
    dark: hex(r.dark, D.dark),
    light: hex(r.light, D.light),
    startLight: bool(r.startLight, D.startLight),
    flip: bool(r.flip, D.flip),
    holdFlips: bool(r.holdFlips, D.holdFlips),
    smallFont: face(r.smallFont, SMALL_FONT_IDS, D.smallFont),
    bigFont: face(r.bigFont, BIG_FONT_IDS, D.bigFont),
    smallSize: num(r.smallSize, 'smallSize', D.smallSize),
    bigSize: num(r.bigSize, 'bigSize', D.bigSize),
    bigWidth: num(r.bigWidth, 'bigWidth', D.bigWidth),
    lineCase: oneOf(r.lineCase, ['asis', 'lower'] as const, D.lineCase),
    tilde: bool(r.tilde, D.tilde),
    only: oneOf(r.only, ['auto', ...RINC_EFFECTS] as const, D.only),
    wLine: num(r.wLine, 'wLine', D.wLine),
    wGhost: num(r.wGhost, 'wGhost', D.wGhost),
    wBig: num(r.wBig, 'wBig', D.wBig),
    wFill: num(r.wFill, 'wFill', D.wFill),
    maxWords: Math.round(num(r.maxWords, 'maxWords', D.maxWords)),
    ghostOpacity: num(r.ghostOpacity, 'ghostOpacity', D.ghostOpacity),
    fillFrom: num(r.fillFrom, 'fillFrom', D.fillFrom),
    fillSec: num(r.fillSec, 'fillSec', D.fillSec),
    outlineWidth: num(r.outlineWidth, 'outlineWidth', D.outlineWidth),
    distress: num(r.distress, 'distress', D.distress),
    scratch: num(r.scratch, 'scratch', D.scratch),
    wobble: num(r.wobble, 'wobble', D.wobble),
    glitch: num(r.glitch, 'glitch', D.glitch),
    textY: num(r.textY, 'textY', D.textY),
    wmText: typeof r.wmText === 'string' ? r.wmText.slice(0, 64) : D.wmText,
    wmShow: bool(r.wmShow, D.wmShow),
    wmPlace: oneOf(r.wmPlace, ['underLine', 'bottom'] as const, D.wmPlace),
    wmEverySec: num(r.wmEverySec, 'wmEverySec', D.wmEverySec),
    wmSize: num(r.wmSize, 'wmSize', D.wmSize),
    seed: typeof r.seed === 'number' && Number.isFinite(r.seed) ? Math.round(Math.min(99999, Math.max(0, r.seed))) : D.seed,
  };
}

/** The two colours in use (the combo's, or the custom pair). */
export function rincColors(s: Pick<RincvzV1Settings, 'combo' | 'dark' | 'light'>): { dark: string; light: string } {
  const c = RINC_COMBOS.find((x) => x.id === s.combo);
  return c ? { dark: c.dark, light: c.light } : { dark: s.dark, light: s.light };
}

/** Every look knob back to the reference (keeps the typed watermark, the fonts picked and the seed). */
export function rincResetToReference(s: RincvzV1Settings): RincvzV1Settings {
  return { ...RINCVZ_V1_DEFAULTS, wmText: s.wmText, smallFont: s.smallFont.startsWith('custom:') ? s.smallFont : RINCVZ_V1_DEFAULTS.smallFont, bigFont: s.bigFont.startsWith('custom:') ? s.bigFont : RINCVZ_V1_DEFAULTS.bigFont };
}

// ---- deterministic noise ---------------------------------------------------------------------------------

/** 0..1, deterministic for (seed, a, b). */
export function rincHash(seed: number, a: number, b = 0): number {
  let h = (Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul(a | 0, 0x85ebca6b) ^ Math.imul(b | 0, 0xc2b2ae35)) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b) >>> 0;
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

// ---- plan ----------------------------------------------------------------------------------------------

/** One reveal step of a word: from `t` the first `chars` characters are shown. */
export interface RincStep {
  t: number;
  /** Characters of the word shown (the whole word on its last step). */
  chars: number;
}
export interface RincWord {
  text: string;
  start: number;
  /** Sung end. */
  end: number;
  steps: RincStep[];
}
export interface RincSeg {
  index: number;
  effect: RincEffect;
  words: RincWord[];
  start: number;
  /** When it leaves the screen. */
  until: number;
  /** Draws the under-line watermark once the line is complete. */
  wm?: boolean;
}
export interface RincPlan {
  segs: RincSeg[];
  /** Times the background cuts (sorted; the first lyric does not cut). */
  flips: number[];
  /** Every cut / reveal time (sorted), for the break-up glitch. */
  cuts: number[];
}

/** Shortest time between two reveal steps (one frame at 30 fps). */
export const RINC_MIN_GAP = 1 / 30;
/** How long a line stays after its last word when the next one is not right behind it. */
export const RINC_HOLD_SEC = 1.2;
/** A hold starts cutting on the beat this long after the last reveal (reference 0.44 s). */
export const RINC_HOLD_FLIP_AFTER = 0.35;
/** ... never closer than this to the next reveal. */
export const RINC_HOLD_FLIP_BEFORE = 0.15;
/** Only a hold at least this long cuts on the beat (shorter holds keep their colour, as in the reference). */
export const RINC_HOLD_FLIP_MIN = 1.8;
/** Without a beat grid, hold cuts come every this many seconds. */
export const RINC_HOLD_FLIP_SEC = 0.45;
/** A pause before a line this long marks a new section (impact effects favoured). */
export const RINC_SECTION_GAP = 2.5;

const letters = (w: string) => w.replace(/[^\p{L}\p{N}]/gu, '');

/** Syllable parts of a word (cumulative prefixes, the last is the whole word): "Har", "Harvey". */
export function rincChunks(text: string): string[] {
  const cs = wordChunks(text);
  return cs.length ? cs.map((c) => c.text) : [text];
}

/** Syllable count used by the planner (the number of reveal parts). */
export function rincSyllables(text: string): number {
  return rincChunks(text).length;
}

/** Shape of one line, the planner's inputs. */
export interface RincLineShape {
  nWords: number;
  /** Seconds per word over the line's sung span. */
  secPerWord: number;
  /** Words of 2+ syllables. */
  multi: number;
  /** Longest word, letters. */
  longest: number;
  /** Total letters. */
  chars: number;
  /** Pause before the line (s; Infinity for the first line). */
  gapBefore: number;
  /** A word in capitals or a "!" (shouted). */
  emphasis: boolean;
  /** Effect the same line text got before (a repeat / chorus), null = first time. */
  repeatOf: RincEffect | null;
  /** The same line comes back later (its first time saves the strongest look for the repeat). */
  repeatsLater?: boolean;
}

function weightOf(s: RincvzV1Settings, e: RincEffect): number {
  return e === 'line' ? s.wLine : e === 'ghost' ? s.wGhost : e === 'big' ? s.wBig : s.wFill;
}

/**
 * How well a line's shape suits an effect (0 = never). The reference: "Harvey" (one 2-syllable word)
 * gets the ghost, its repeat the fill-in; 4-word lines sung slowly ("Everyone thinks I'm crazy") the
 * giant words; 5-word lines the typed line.
 */
export function rincShapeFit(e: RincEffect, sh: RincLineShape): number {
  const n = sh.nWords;
  const slow = sh.secPerWord >= 0.3 ? 1.15 : sh.secPerWord < 0.18 ? 0.25 : sh.secPerWord < 0.24 ? 0.6 : 1;
  switch (e) {
    case 'line':
      return n <= 1 ? 0.45 : n <= 3 ? 0.75 : n <= 4 ? 0.9 : 1.35;
    case 'ghost':
      if (sh.multi === 0 && !(n === 1 && sh.longest >= 4)) return 0.05;
      return (n === 1 ? 2.3 : n === 2 ? 1.4 : n === 3 ? 0.7 : n <= 5 ? 0.3 : 0.1) * (sh.multi > 0 ? 1 : 0.4);
    case 'big':
      return (n === 1 ? 0.9 : n <= 4 ? 1.5 : n === 5 ? 0.6 : n <= 7 ? 0.4 : 0.15) * slow * (sh.longest > 11 ? 0.5 : 1);
    default: {
      // fill-in: words that split into parts, short lines, held
      if (sh.multi === 0) return n <= 2 ? 0.15 : 0.05;
      const share = sh.multi / Math.max(1, n);
      return (n === 1 ? 1.5 : n === 2 ? 1.3 : n === 3 ? 0.8 : n <= 5 ? 0.35 : 0.1) * (0.5 + share) * slow * (sh.longest > 11 ? 0.5 : 1);
    }
  }
}

/**
 * The effect of line `i`: the best of weight x shape fit x context x a seeded draw. Context rules:
 *  - a repeated line: the ghost and the fill-in swap (a second "Harvey" fills in), any other effect is
 *    likely kept (a chorus looks the same); a line that comes back later saves the fill-in (and leans
 *    away from giant words) for the repeat, so the look builds up;
 *  - the first line and a line after a long pause (a new section) lean to the impact effects;
 *  - never the same impact effect twice in a row, at most two typed lines in a row when anything
 *    else suits;
 *  - after giant words a typed line is likelier (contrast), after typed lines an impact effect;
 *  - shouted lines (capitals, "!") lean to giant words.
 * Effects switched off (weight 0) are never picked; their lines go to the next best fit.
 */
export function rincPickEffect(s: RincvzV1Settings, i: number, sh: RincLineShape, prev: RincEffect | null, prev2: RincEffect | null): RincEffect {
  if (s.only !== 'auto') return s.only;
  let best: RincEffect | null = null;
  let bestScore = -1;
  for (let k = 0; k < RINC_EFFECTS.length; k++) {
    const e = RINC_EFFECTS[k];
    const w = weightOf(s, e);
    if (w <= 0) continue;
    let score = w * rincShapeFit(e, sh) * (0.55 + 0.9 * rincHash(s.seed, i, k + 1));
    const impact = e !== 'line';
    if (sh.repeatOf) {
      if (sh.repeatOf === 'ghost') score *= e === 'fill' ? 2.2 : e === 'ghost' ? 0.3 : 1;
      else if (sh.repeatOf === 'fill') score *= e === 'ghost' ? 2.2 : e === 'fill' ? 0.3 : 1;
      else if (e === sh.repeatOf) score *= 1.6;
    }
    if (!sh.repeatOf && sh.repeatsLater) score *= e === 'fill' ? 0.6 : e === 'big' ? 0.85 : 1;
    if (impact && sh.gapBefore >= RINC_SECTION_GAP) score *= 1.3;
    if (impact && e === prev) score *= 0.15;
    if (e === 'line' && prev === 'line' && prev2 === 'line') score *= 0.35;
    if (e === 'line' && prev === 'big') score *= 1.35;
    if (impact && prev === 'line') score *= 1.15;
    if (e === 'big' && sh.emphasis) score *= 1.5;
    if (score > bestScore) {
      bestScore = score;
      best = e;
    }
  }
  return best ?? 'line';
}

/** Splits long lines into balanced parts of at most `maxWords` words. */
function chunkWords<T>(words: T[], maxWords: number): T[][] {
  if (words.length <= maxWords) return [words];
  const n = Math.ceil(words.length / maxWords);
  const size = Math.ceil(words.length / n);
  const out: T[][] = [];
  for (let i = 0; i < words.length; i += size) out.push(words.slice(i, i + size));
  return out;
}

const normLine = (ws: Array<{ text: string }>) => ws.map((w) => letters(w.text).toLowerCase()).join(' ');

/** Syllable step times for a word (shared syllable timing), as RincSteps. */
export type RincStepFn = (parts: string[], start: number, end: number) => number[];

const defaultStepFn: RincStepFn = (parts, start, end) => {
  const st = syllableSteps(parts, start, end, { minGap: RINC_MIN_GAP * 2 });
  // map back to every part (dropped parts get the time of the next kept one)
  return parts.map((_, i) => {
    let j = 0;
    while (j < st.idx.length - 1 && st.idx[j] < i) j++;
    return st.times[j] ?? start;
  });
};

/**
 * Builds the plan: each lyric line (cut to maxWords) becomes one segment with its effect; every
 * syllable / word is a step; the background cuts on each step (ghost lines: on each word only), and
 * while a line holds, on the beats (`beats`) or a steady 0.45 s grid.
 */
export function planRincvz(lines: LyricLine[], s: RincvzV1Settings, durationSec = 0, beats: readonly number[] | null = null, stepFn: RincStepFn = defaultStepFn): RincPlan {
  type Raw = { text: string; start: number; end: number; holdEnd?: number };
  const parts: Raw[][] = [];
  const sorted = (Array.isArray(lines) ? lines : []).filter((l) => l && typeof l.start === 'number' && Number.isFinite(l.start)).slice().sort((a, b) => a.start - b.start);
  for (const line of sorted) {
    let words: Raw[] = (Array.isArray(line.words) ? line.words : [])
      .filter((w) => w && typeof w.text === 'string' && w.text.trim() && Number.isFinite(w.start))
      .map((w) => ({
        text: w.text.trim(),
        start: w.start,
        end: Number.isFinite(w.sungEnd ?? w.end) ? ((w.sungEnd ?? w.end) as number) : w.start + 0.3,
        holdEnd: Number.isFinite(w.end) ? w.end : undefined,
      }));
    if (!words.length) {
      const toks = String(line.text || '').split(/\s+/).filter(Boolean);
      const span = Math.max(0.2, (Number.isFinite(line.end) ? line.end : line.start + 2) - line.start);
      words = toks.map((t, i) => ({ text: t, start: line.start + (span * i) / Math.max(1, toks.length), end: line.start + (span * (i + 1)) / Math.max(1, toks.length) }));
    }
    words.sort((a, b) => a.start - b.start);
    if (Number.isFinite(line.end) && words.length) {
      const last = words[words.length - 1];
      last.holdEnd = Math.max(last.holdEnd ?? Number.NEGATIVE_INFINITY, line.end);
    }
    for (const c of chunkWords(words, Math.max(3, s.maxWords))) if (c.length) parts.push(c);
  }

  const segs: RincSeg[] = [];
  const seen = new Map<string, RincEffect>();
  const keys = parts.map((ws) => normLine(ws));
  let prev: RincEffect | null = null;
  let prev2: RincEffect | null = null;
  let lastReveal = Number.NEGATIVE_INFINITY;
  let prevEnd = Number.NEGATIVE_INFINITY;
  parts.forEach((ws, i) => {
    const span = Math.max(0.05, ws[ws.length - 1].end - ws[0].start);
    const key = normLine(ws);
    const syl = ws.map((w) => rincSyllables(w.text));
    const shape: RincLineShape = {
      nWords: ws.length,
      secPerWord: span / ws.length,
      multi: syl.filter((n) => n >= 2).length,
      longest: Math.max(...ws.map((w) => letters(w.text).length)),
      chars: ws.reduce((a, w) => a + letters(w.text).length, 0),
      gapBefore: Number.isFinite(prevEnd) ? ws[0].start - prevEnd : Number.POSITIVE_INFINITY,
      emphasis: ws.some((w) => letters(w.text).length >= 2 && letters(w.text) === letters(w.text).toUpperCase() && /\p{Lu}/u.test(w.text)) || ws.some((w) => w.text.includes('!')),
      repeatOf: seen.get(key) ?? null,
      repeatsLater: keys.indexOf(key, i + 1) > i,
    };
    const effect = rincPickEffect(s, i, shape, prev, prev2);
    prev2 = prev;
    prev = effect;
    if (!seen.has(key)) seen.set(key, effect);
    prevEnd = Math.max(ws[ws.length - 1].end, ws[ws.length - 1].holdEnd ?? Number.NEGATIVE_INFINITY);

    const words: RincWord[] = ws.map((w) => {
      const start = Math.max(w.start, lastReveal + RINC_MIN_GAP);
      const end = Math.max(start + 0.05, w.end);
      const chunks = rincChunks(w.text);
      const times = chunks.length > 1 ? stepFn(chunks, start, end) : [start];
      const steps: RincStep[] = [];
      chunks.forEach((c, j) => {
        let t = j === 0 ? start : Math.max(times[j] ?? start, lastReveal + RINC_MIN_GAP);
        if (j > 0 && steps.length && t <= steps[steps.length - 1].t + 1e-9) t = steps[steps.length - 1].t + RINC_MIN_GAP;
        const chars = Array.from(c).length;
        // a dropped step (same time as the next) is merged into the next one
        if (steps.length && Math.abs(steps[steps.length - 1].t - t) < 1e-9) steps[steps.length - 1].chars = chars;
        else steps.push({ t, chars });
        lastReveal = t;
      });
      return { text: w.text, start, end, steps };
    });
    const last = ws[ws.length - 1];
    segs.push({
      index: i,
      effect,
      words,
      start: words[0].start,
      until: Math.max(words[words.length - 1].end + RINC_HOLD_SEC, last.holdEnd ?? Number.NEGATIVE_INFINITY),
    });
  });
  for (let i = 0; i < segs.length; i++) {
    const next = segs[i + 1];
    if (next) segs[i].until = Math.min(Math.max(segs[i].until, segs[i].start + 0.1), next.start);
    else if (durationSec > 0) segs[i].until = Math.max(segs[i].until, durationSec + 1);
  }

  // the under-line watermark: the first finished small line, then again after wmEverySec
  let lastWm = Number.NEGATIVE_INFINITY;
  for (const seg of segs) {
    if (seg.effect !== 'line') continue;
    const done = rincSegDoneAt(seg);
    if (done + 0.3 > seg.until) continue;
    if (!Number.isFinite(lastWm) || (s.wmEverySec > 0 && done - lastWm >= s.wmEverySec)) {
      seg.wm = true;
      lastWm = done;
    }
  }

  // cuts: every step (ghost lines: every word), the very first reveal stays on the start colour
  const cuts: number[] = [];
  const flips: number[] = [];
  for (const seg of segs) {
    for (const w of seg.words) {
      for (let j = 0; j < w.steps.length; j++) {
        cuts.push(w.steps[j].t);
        if (!s.flip) continue;
        if (seg.effect === 'ghost' && j > 0) continue;
        flips.push(w.steps[j].t);
      }
    }
    if (!s.flip) flips.push(seg.start);
  }
  if (s.flip && s.holdFlips) {
    for (let i = 0; i < segs.length; i++) {
      const seg = segs[i];
      const lastStep = rincSegDoneAt(seg);
      const from = lastStep + RINC_HOLD_FLIP_AFTER;
      const to = (segs[i + 1]?.start ?? seg.until) - RINC_HOLD_FLIP_BEFORE;
      if (to <= from || to + RINC_HOLD_FLIP_BEFORE - lastStep < RINC_HOLD_FLIP_MIN) continue;
      if (beats && beats.length) {
        let lastT = lastStep;
        for (const b of beats) {
          if (b < from - 1e-9 || b > to) continue;
          if (b - lastT < 0.14) continue;
          flips.push(b);
          cuts.push(b);
          lastT = b;
        }
      } else {
        for (let t = lastStep + RINC_HOLD_FLIP_SEC; t <= to; t += RINC_HOLD_FLIP_SEC) {
          flips.push(t);
          cuts.push(t);
        }
      }
    }
  }
  flips.sort((a, b) => a - b);
  cuts.sort((a, b) => a - b);
  if (flips.length) flips.shift();
  return { segs, flips, cuts };
}

/** When a segment's last step lands. */
export function rincSegDoneAt(seg: RincSeg): number {
  const w = seg.words[seg.words.length - 1];
  return w.steps[w.steps.length - 1].t;
}

/** Number of entries of a sorted list at or before t (binary search). */
export function rincCountAt(list: readonly number[], t: number): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (list[m] <= t + 1e-9) lo = m + 1;
    else hi = m;
  }
  return lo;
}

/** Is the background light at t? */
export function rincBgLight(plan: Pick<RincPlan, 'flips'>, s: Pick<RincvzV1Settings, 'startLight'>, t: number): boolean {
  return rincCountAt(plan.flips, t) % 2 === 1 ? !s.startLight : s.startLight;
}

/** The segment on screen at t (-1 = none). */
export function rincSegAt(plan: Pick<RincPlan, 'segs'>, t: number): number {
  const segs = plan.segs;
  let lo = 0;
  let hi = segs.length - 1;
  let found = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (segs[m].start <= t + 1e-9) {
      found = m;
      lo = m + 1;
    } else hi = m - 1;
  }
  if (found < 0) return -1;
  return t < segs[found].until ? found : -1;
}

/** What a segment shows at t: the current word, its step and how much of each word is out. */
export interface RincReveal {
  /** Index of the word being revealed (-1 = none yet). */
  word: number;
  /** Its step index. */
  step: number;
  /** When that step landed. */
  stepT: number;
  /** Characters shown of each word (0 = not yet). */
  chars: number[];
  /** Is each word complete? */
  done: boolean[];
}

export function rincRevealAt(seg: RincSeg, t: number): RincReveal {
  const chars = seg.words.map(() => 0);
  const done = seg.words.map(() => false);
  let word = -1;
  let step = -1;
  let stepT = seg.start;
  seg.words.forEach((w, i) => {
    for (let j = 0; j < w.steps.length; j++) {
      if (w.steps[j].t <= t + 1e-9) {
        chars[i] = w.steps[j].chars;
        word = i;
        step = j;
        stepT = w.steps[j].t;
        done[i] = j === w.steps.length - 1;
      }
    }
  });
  return { word, step, stepT, chars, done };
}

/** The text shown for a word: its first `chars` characters, "~" after a part-sung word. */
export function rincPartText(text: string, chars: number, tilde: boolean): string {
  const a = Array.from(text);
  if (chars >= a.length) return text;
  const part = a.slice(0, chars).join('').replace(/[\s\-–—]+$/, '');
  return tilde ? `${part}~` : part;
}

/** The [from, to) characters of a word that the step `j` adds (the part sung at that step). */
export function rincStepRange(w: RincWord, j: number): [number, number] {
  const from = j > 0 ? w.steps[j - 1].chars : 0;
  return [from, w.steps[j].chars];
}

/** Fill-in: size of a just-landed part at `dt` s after it landed (from `from` down to 1). */
export function rincFillScale(dt: number, from: number, sec: number): number {
  if (dt >= sec || sec <= 0) return 1;
  const u = Math.max(0, dt / sec);
  const e = 1 - (1 - u) * (1 - u); // ease-out quad
  return from + (1 - from) * e;
}

/** Is the ghost on behind the line at t (the current word is complete and has 2+ parts, or is a held single word)? */
export function rincGhostWord(seg: RincSeg, rv: RincReveal, t: number): number {
  if (seg.effect !== 'ghost' || rv.word < 0 || !rv.done[rv.word]) return -1;
  const w = seg.words[rv.word];
  if (w.steps.length >= 2) return rv.word;
  const isLast = rv.word === seg.words.length - 1;
  if (isLast && seg.words.length === 1 && letters(w.text).length >= 4) return rv.word;
  return isLast && w.end - w.start >= 0.6 && t >= w.start ? rv.word : -1;
}

/** Glitch: is t inside the last frame before a cut that breaks up (and which cut, for its slices)? */
export function rincGlitchAt(plan: Pick<RincPlan, 'cuts'>, s: Pick<RincvzV1Settings, 'glitch' | 'seed'>, t: number, frame = 1 / 30): number {
  if (s.glitch <= 0) return -1;
  const k = rincCountAt(plan.cuts, t);
  const next = plan.cuts[k];
  if (next === undefined || next - t > frame + 1e-9 || next - t <= 0) return -1;
  // never right after another cut (the previous frame must have held the text a while)
  const prevCut = plan.cuts[k - 1];
  if (prevCut !== undefined && t - prevCut < 0.12) return -1;
  return rincHash(s.seed, k, 991) * 100 < s.glitch ? k : -1;
}

// ---- layout ---------------------------------------------------------------------------------------------

/** Reference geometry, fractions of the frame height (1280x720 frames). */
export const RINC_GEOM = {
  /** Small text cap height. */
  smallCap: 0.074,
  /** Giant word cap height. */
  bigCap: 0.59,
  /** Fill-in outline width. */
  outline: 0.0028,
  /** Watermark: em, and baseline drop below the line's baseline. */
  wmEm: 0.031,
  wmDrop: 0.042,
};

/** The size unit: the frame height in landscape, a bit more than the width in portrait (lines wrap). */
export function rincUnit(W: number, H: number): number {
  return Math.min(H, Math.max(W * 1.25, H * 0.6));
}

/**
 * Giant word fit: cap height (px) and horizontal scale for a word `natW` px wide at cap 1 px with no
 * squeeze. It is squeezed to the face's reference width first, then up to 25 % more, then made smaller,
 * so it always fits 92 % of the width.
 */
export function rincBigFit(natW: number, W: number, H: number, s: Pick<RincvzV1Settings, 'bigSize' | 'bigWidth'>, squeeze: number): { cap: number; sx: number } {
  const cap0 = (s.bigSize / 100) * rincUnit(W, H);
  const sx0 = squeeze * (s.bigWidth / 100);
  const maxW = W * 0.92;
  const w0 = natW * cap0 * sx0;
  if (w0 <= maxW) return { cap: cap0, sx: sx0 };
  const sxMin = sx0 * 0.75;
  const sx = Math.max(sxMin, maxW / (natW * cap0));
  if (natW * cap0 * sx <= maxW + 1e-6) return { cap: cap0, sx };
  return { cap: maxW / (natW * sxMin), sx: sxMin };
}

/** Greedy wrap of word widths into rows no wider than maxW (one row when it fits). */
export function rincWrap(widths: number[], space: number, maxW: number): number[][] {
  const rows: number[][] = [];
  let cur: number[] = [];
  let w = 0;
  widths.forEach((ww, i) => {
    const add = cur.length ? space + ww : ww;
    if (cur.length && w + add > maxW) {
      rows.push(cur);
      cur = [i];
      w = ww;
    } else {
      cur.push(i);
      w += add;
    }
  });
  if (cur.length) rows.push(cur);
  // balance two rows (no lone last word when it can move)
  if (rows.length === 2 && rows[1].length === 1 && rows[0].length > 2) {
    const moved = rows[0].pop()!;
    rows[1].unshift(moved);
    const w1 = rows[1].reduce((a, i, k) => a + widths[i] + (k ? space : 0), 0);
    if (w1 > maxW) {
      rows[1].shift();
      rows[0].push(moved);
    }
  }
  return rows;
}

// ---- fonts ---------------------------------------------------------------------------------------------

/** Every face rincvz v1 can draw with by default (the library and the preview wait for these). */
export const RINCVZ_V1_FONT_LOADS: readonly string[] = ['800 48px "Onest"', '700 48px "Onest"', '400 96px "League Gothic"'];

/** Font loads for a style's chosen faces (uploaded ones included). */
export function rincvzV1FontLoads(style: Pick<LyricStyleConfig, 'animationStyle' | 'rincvzV1'> | null | undefined): string[] {
  if (style?.animationStyle !== 'rincvz-v1') return [];
  const s = rincvzV1Settings(style);
  const out = new Set<string>(RINCVZ_V1_FONT_LOADS);
  const big = RINC_BIG_FONTS.find((f) => f.id === s.bigFont);
  if (big) out.add(big.load);
  else if (s.bigFont.startsWith('custom:')) out.add(`400 96px "${s.bigFont.slice(7).replace(/"/g, '')}"`);
  const small = RINC_SMALL_FONTS.find((f) => f.id === s.smallFont);
  if (small) out.add(small.load);
  else if (s.smallFont.startsWith('custom:')) out.add(`700 48px "${s.smallFont.slice(7).replace(/"/g, '')}"`);
  return [...out];
}
