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
 *  - Exits: a hard cut, or a solid circle in the next background colour growing from the centre
 *    over ~0.17 s (ease-in). (v1's motion-blur smear and rain-on-glass overlay were removed in v2 at
 *    the user's request; the app's Fractal Warp now gives the watery distortion.)
 *  - Watermark "@Ken lyrics" (Onest bold, cap height ~18 px, baseline at 92.8 %) under plain giant words.
 *
 * v2 (re-measured on 30 fps bursts):
 *  - Squeeze flash: on some cuts the first frame shows the new word in the giant face blown up past
 *    the frame and squeezed to a narrow column of tall strokes ("IM" before "i'm", "scared" before
 *    "scared my own ceiling"), then the scene proper.
 *  - Script overlay: a red (#A60A05) monoline signature script copy of the word written across a
 *    giant word, tilted up ~6 deg ("Scared" over SCARED), for the whole scene.
 *  - Outline giant words fill by syllable like karaoke: all outlined for ~0.1 s, then the first part
 *    solid, then only the last part solid (IMMA|TURITY).
 *  - Circle wipes measured at 4 frames (~0.13-0.17 s).
 *  - Lines are set in Coolvetica Rg (the user's font; Onest when it is not installed / uploaded).
 *  - 35 two-colour palettes (deep dark + pale tint) plus custom colours.
 *  - Long lines prefer the stacked / outline-caps karaoke / thin layouts (7-word lines in the
 *    reference), short ones type on or scatter; the same layout rarely repeats back to back.
 *
 * v3 (re-checked on 1000032781):
 *  - Solo: short lines show ONE word at a time, centred ("i'm" / "good" / "without" / "no"), every
 *    word of the line in turn. Words that share a start time (or come within a frame of each other)
 *    are spaced out first, so no word of a 3-5 word line is ever skipped.
 *  - Small lines start in lower case ("scared my own ceiling"), the pronoun I kept.
 *  - Ghost: a huge, faint copy of the line's key word in the giant face sits behind some small
 *    lines (~13 % of the text colour), like the outlined IMMATURITY fading behind "of".
 *  - The outline (IMMA|TURITY) and the red script show far more often (shorter words qualify).
 *
 * Everything here is a pure function of the lyrics + time, so the preview and the export match.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { wordChunks } from './wordChunks';
import { syllableStepAt, syllableSteps } from './syllableTiming';

// ---- Settings ----------------------------------------------------------------------------------

export type KennFlipMode = 'word' | 'scene' | 'off';
export type KennGiantMode = 'auto' | 'list' | 'off';
export type KennWatermarkMode = 'giant' | 'always' | 'off';

export interface KennSettings {
  v: number;
  /** Palette preset (or 'custom' = the two colours below). */
  palette: KennPaletteId;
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
  /** Circle wipe between scenes. */
  circle: boolean;
  circleChance: number;
  /** Refraction wobble of the text (0 = off). */
  wobble: number;
  /** Squeeze flash on some cuts (the new word blown up into a narrow column for a frame). */
  squeeze: boolean;
  squeezeChance: number;
  /** Red script copy written over giant words. */
  script: boolean;
  /** Auto: chance (0-100) that a giant word gets the script copy. */
  scriptChance: number;
  /** Comma separated words that always get the script copy. */
  scriptWords: string;
  scriptColor: string;
  /** Film grain / dither (0 = off). */
  grain: number;
  /** Watermark (blank = none). */
  wmText: string;
  wmMode: KennWatermarkMode;
  wmSize: number;
  /** v3: one word at a time, centred (short lines): chance 0-100. */
  soloChance: number;
  /** v3: small lines start in lower case (the pronoun I stays). */
  lowerFirst: boolean;
  /** Giant words and the outline-caps lines use the Letter case too (off = always CAPITALS, the reference). */
  giantFollowsCase: boolean;
  /** v3: faint giant copy of the key word behind small lines. */
  ghost: boolean;
  ghostChance: number;
  /** Ghost strength, % of the text colour. */
  ghostAlpha: number;
  /** Seed for every random pick (layouts, giant words, positions, rain). */
  seed: number;
}

export const KENN_VERSION = 3;

export interface KennPalette {
  id: string;
  label: string;
  dark: string;
  light: string;
}

/** Deep dark + pale tint pairs in the spirit of the reference's navy / ice blue (first = the reference). */
export const KENN_PALETTES: KennPalette[] = [
  { id: 'navy-ice', label: 'Navy / Ice', dark: '#000127', light: '#D3DDF2' },
  { id: 'midnight-frost', label: 'Midnight / Frost', dark: '#0A0F2C', light: '#E4ECF7' },
  { id: 'ink-paper', label: 'Ink / Paper', dark: '#0B0B0F', light: '#EDEBE4' },
  { id: 'oxblood-blush', label: 'Oxblood / Blush', dark: '#2A0306', light: '#F3D9D6' },
  { id: 'forest-mint', label: 'Forest / Mint', dark: '#03200F', light: '#D8F0E0' },
  { id: 'aubergine-lilac', label: 'Aubergine / Lilac', dark: '#1E0A2E', light: '#E6DAF3' },
  { id: 'cobalt-sky', label: 'Cobalt / Sky', dark: '#001A4D', light: '#CFE6FA' },
  { id: 'espresso-cream', label: 'Espresso / Cream', dark: '#1F120A', light: '#F2E8D8' },
  { id: 'abyss-seafoam', label: 'Abyss / Seafoam', dark: '#012A2C', light: '#D2F1EC' },
  { id: 'charcoal-bone', label: 'Charcoal / Bone', dark: '#1A1A1A', light: '#E9E4DA' },
  { id: 'plum-pink', label: 'Plum / Pink haze', dark: '#2B0A24', light: '#F6DCEB' },
  { id: 'petrol-aqua', label: 'Petrol / Pale aqua', dark: '#06232F', light: '#D6EEF3' },
  { id: 'moss-pistachio', label: 'Moss / Pistachio', dark: '#1C2410', light: '#E5EFCF' },
  { id: 'burgundy-rose', label: 'Burgundy / Rose milk', dark: '#3A0814', light: '#F7E1E5' },
  { id: 'indigo-periwinkle', label: 'Indigo / Periwinkle', dark: '#160B4A', light: '#DCDDFB' },
  { id: 'slate-fog', label: 'Slate / Fog', dark: '#151C24', light: '#DDE3EA' },
  { id: 'rust-peach', label: 'Rust night / Peach', dark: '#2C0E05', light: '#F9E2D2' },
  { id: 'ocean-mist', label: 'Ocean / Mist', dark: '#002236', light: '#D9ECF5' },
  { id: 'graphite-lemon', label: 'Graphite / Lemon', dark: '#141414', light: '#F4F1C9' },
  { id: 'violet-lavender', label: 'Violet black / Lavender', dark: '#140726', light: '#E8E0FA' },
  { id: 'pine-frost', label: 'Pine / Frost green', dark: '#0B1F17', light: '#E1F2EA' },
  { id: 'navy-butter', label: 'Navy / Butter', dark: '#0A1433', light: '#F7EFCB' },
  { id: 'cocoa-sand', label: 'Cocoa / Sand', dark: '#2A1A12', light: '#EEE1CC' },
  { id: 'cherry-petal', label: 'Black cherry / Petal', dark: '#24030F', light: '#F5D6DF' },
  { id: 'deepsea-icemint', label: 'Deep sea / Ice mint', dark: '#001C24', light: '#D5F5EE' },
  { id: 'inkblue-bone', label: 'Ink blue / Bone', dark: '#0E1530', light: '#EEE8DC' },
  { id: 'eggplant-mauve', label: 'Eggplant / Mauve mist', dark: '#2A1030', light: '#EDDDEB' },
  { id: 'bottle-ivory', label: 'Bottle green / Ivory', dark: '#0D2A1C', light: '#F4F0E1' },
  { id: 'storm-silver', label: 'Storm / Silver', dark: '#1B2130', light: '#E3E6EE' },
  { id: 'garnet-shell', label: 'Garnet / Shell', dark: '#330A0A', light: '#F8E6DE' },
  { id: 'electric-cyan', label: 'Electric navy / Pale cyan', dark: '#020B3A', light: '#D0F4FB' },
  { id: 'obsidian-opal', label: 'Obsidian / Opal', dark: '#0C0C14', light: '#E4E9F2' },
  { id: 'smoke-cream', label: 'Smoke purple / Cream', dark: '#1D1524', light: '#F1EADB' },
  { id: 'olive-linen', label: 'Night olive / Linen', dark: '#1B1D0E', light: '#EFEBDD' },
  { id: 'royal-cloud', label: 'Royal / Cloud', dark: '#0C1A6B', light: '#E8EEFB' },
  { id: 'teal-sand', label: 'Deep teal / Sand', dark: '#062B2B', light: '#F1E6D2' },
];

export type KennPaletteId = string;

export const KENN_DEFAULTS: KennSettings = {
  v: KENN_VERSION,
  palette: 'navy-ice',
  dark: '#000127',
  light: '#D3DDF2',
  startLight: true,
  flip: 'word',
  textSize: 100,
  giantSize: 100,
  giantMode: 'auto',
  giantChance: 55,
  giantWords: '',
  echo: true,
  build: true,
  outline: true,
  split: true,
  splitChance: 55,
  scatterChance: 14,
  stackChance: 18,
  karaokeChance: 16,
  thinChance: 10,
  circle: true,
  circleChance: 25,
  wobble: 0,
  squeeze: true,
  squeezeChance: 16,
  script: true,
  scriptChance: 60,
  scriptWords: '',
  scriptColor: '#A60A05',
  grain: 12,
  wmText: '',
  wmMode: 'giant',
  wmSize: 100,
  soloChance: 40,
  lowerFirst: true,
  giantFollowsCase: false,
  ghost: true,
  ghostChance: 45,
  ghostAlpha: 11,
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
  // palette: a known preset id; an older save with its own colours becomes 'custom'
  const known = typeof r.palette === 'string' && (r.palette === 'custom' || KENN_PALETTES.some((p) => p.id === r.palette));
  const ownColours = (typeof r.dark === 'string' && hex(r.dark, D.dark) !== D.dark) || (typeof r.light === 'string' && hex(r.light, D.light) !== D.light);
  const palette = known ? (r.palette as string) : ownColours ? 'custom' : D.palette;
  const preset = KENN_PALETTES.find((p) => p.id === palette);
  // a save from before v3 that still holds the v2 defaults gets the v3 mix
  const preV3 = typeof r.v !== 'number' || r.v < 3;
  const was = (key: string, v2: number) => preV3 && (r[key] === undefined || r[key] === v2);
  return {
    v: KENN_VERSION,
    palette,
    dark: preset ? preset.dark : hex(r.dark, D.dark),
    light: preset ? preset.light : hex(r.light, D.light),
    startLight: bool(r.startLight, D.startLight),
    flip: pick(r.flip, ['word', 'scene', 'off'] as const, D.flip),
    textSize: num(r.textSize, 40, 200, D.textSize),
    giantSize: num(r.giantSize, 40, 130, D.giantSize),
    giantMode: pick(r.giantMode, ['auto', 'list', 'off'] as const, D.giantMode),
    giantChance: was('giantChance', 45) ? D.giantChance : num(r.giantChance, 0, 100, D.giantChance),
    giantWords: typeof r.giantWords === 'string' ? r.giantWords.slice(0, 400) : D.giantWords,
    echo: bool(r.echo, D.echo),
    build: bool(r.build, D.build),
    outline: bool(r.outline, D.outline),
    split: bool(r.split, D.split),
    splitChance: num(r.splitChance, 0, 100, D.splitChance),
    scatterChance: was('scatterChance', 22) ? D.scatterChance : num(r.scatterChance, 0, 100, D.scatterChance),
    stackChance: was('stackChance', 22) ? D.stackChance : num(r.stackChance, 0, 100, D.stackChance),
    karaokeChance: was('karaokeChance', 18) ? D.karaokeChance : num(r.karaokeChance, 0, 100, D.karaokeChance),
    thinChance: was('thinChance', 12) ? D.thinChance : num(r.thinChance, 0, 100, D.thinChance),
    circle: bool(r.circle, D.circle),
    circleChance: num(r.circleChance, 0, 100, D.circleChance),
    wobble: num(r.wobble, 0, 100, D.wobble),
    squeeze: bool(r.squeeze, D.squeeze),
    squeezeChance: num(r.squeezeChance, 0, 100, D.squeezeChance),
    script: bool(r.script, D.script),
    scriptChance: was('scriptChance', 30) ? D.scriptChance : num(r.scriptChance, 0, 100, D.scriptChance),
    scriptWords: typeof r.scriptWords === 'string' ? r.scriptWords.slice(0, 400) : D.scriptWords,
    scriptColor: hex(r.scriptColor, D.scriptColor),
    grain: num(r.grain, 0, 100, D.grain),
    wmText: typeof r.wmText === 'string' && r.wmText.trim() !== '@Ken lyrics' ? r.wmText.slice(0, 64) : D.wmText,
    wmMode: pick(r.wmMode, ['giant', 'always', 'off'] as const, D.wmMode),
    wmSize: num(r.wmSize, 40, 250, D.wmSize),
    soloChance: num(r.soloChance, 0, 100, D.soloChance),
    lowerFirst: bool(r.lowerFirst, D.lowerFirst),
    giantFollowsCase: bool(r.giantFollowsCase, D.giantFollowsCase),
    ghost: bool(r.ghost, D.ghost),
    ghostChance: num(r.ghostChance, 0, 100, D.ghostChance),
    ghostAlpha: num(r.ghostAlpha, 0, 60, D.ghostAlpha),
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
    out = ws.map((w) => ({ text: w.text.trim(), start: Math.max(line.start, w.start), end: Number.isFinite(w.sungEnd ?? w.end) ? (w.sungEnd ?? w.end) : Number.NaN, holdEnd: Number.isFinite(w.end) ? w.end : undefined }));
  } else {
    const parts = (line.text || '').split(/\s+/).filter(Boolean);
    const span = Math.max(0.05, line.end - line.start);
    out = parts.map((text, i) => ({ text, start: line.start + (span * i) / Math.max(1, parts.length), end: Number.NaN }));
  }
  out.sort((a, b) => a.start - b.start);
  spaceOutWords(out, line.end);
  for (let i = 0; i < out.length; i++) {
    const next = out[i + 1]?.start ?? Math.max(line.end, out[i].start + 0.2);
    if (!Number.isFinite(out[i].end) || out[i].end <= out[i].start) out[i].end = Math.max(out[i].start + 0.05, next);
    // a word never outlasts the next one's start (one word at a time)
    if (out[i + 1] && out[i].end > out[i + 1].start) out[i].end = out[i + 1].start;
  }
  return out;
}

/** Shortest time a word is shown on its own (s): a bit over 3 frames at 30 fps. */
export const KENN_MIN_WORD_SEC = 0.11;

/**
 * Words that start together (or within a frame of each other) are spaced out so each one gets its
 * own moment: otherwise a solo / scatter / type-on scene jumps straight past them (the "skipped" words
 * on 3-5 word lines). Keeps the first start; stays inside the line when it can.
 */
export function spaceOutWords(words: Array<{ start: number }>, lineEnd: number): void {
  const n = words.length;
  if (n < 2) return;
  const first = words[0].start;
  const limit = Math.max(first + 0.05 * n, Number.isFinite(lineEnd) ? lineEnd - 0.05 : first + n * KENN_MIN_WORD_SEC);
  const gap = Math.min(KENN_MIN_WORD_SEC, (limit - first) / n);
  for (let i = 1; i < n; i++) if (words[i].start < words[i - 1].start + gap) words[i].start = words[i - 1].start + gap;
  const last = words[n - 1].start;
  if (last > limit) {
    // squeezed past the line end: spread the run evenly instead
    for (let i = 1; i < n; i++) words[i].start = first + ((limit - first) * i) / n;
  }
}

/** v3: a small line starts in lower case ("Scared my own" -> "scared my own"); "I", "I'm" ... stay. */
export function lowerFirstWord(text: string): string {
  const ch = Array.from(text);
  if (!ch.length) return text;
  const letters = text.replace(/[^\p{L}]/gu, '');
  if (/^I(['’][a-z]+)?$/u.test(text.replace(/[^\p{L}'’]/gu, ''))) return text;
  // ALL CAPS words are giant candidates and keep their caps
  if (letters.length >= 2 && letters === letters.toUpperCase()) return text;
  const i = ch.findIndex((c) => /\p{L}/u.test(c));
  if (i < 0) return text;
  ch[i] = ch[i].toLowerCase();
  return ch.join('');
}

const STOP = new Set(
  'a an the and or but so of to in on at by for with from up down out off is am are was were be been being i im i\'m me my mine you your yours we our us he him his she her it its it\'s they them their this that these those just not no yes oh ah yeah like as if then than when what who how do does did dont don\'t can can\'t cant will would could should into onto too very all'
    .split(' ')
);

/** Letters of a word for giant display: upper case, punctuation and apostrophes dropped (DONT FORGET). */
export function giantText(text: string, keepCase = false): string {
  return (keepCase ? text : text.toUpperCase())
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

export type KennKind = 'giant' | 'build' | 'scatter' | 'stack' | 'karaoke' | 'thin' | 'solo';
export type KennGiantFx = 'plain' | 'echo' | 'build' | 'outline';
export type KennExit = 'circle' | 'cut';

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
  /** Squeeze flash on the first frame. */
  squeeze: boolean;
  /** Red script copy over a giant word. */
  script: boolean;
  /** v3: faint giant copy of this word (index into words) behind a small scene, -1 = none. */
  ghost: number;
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
  if (s.outline && len >= 5) opts.push('outline', 'outline');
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

/**
 * Small-line layout: the chances are weights, tilted by the line length the way the reference uses
 * them (7-word lines stack / karaoke / thin; 2-5 word lines type on or scatter), never the same
 * layout twice in a row when another one fits.
 */
function smallKind(seg: Segment, idx: number, s: KennSettings, prev: KennKind | null): KennKind {
  const n = seg.words.length;
  if (n <= 1) return s.soloChance > 0 ? 'solo' : 'build';
  // v3: short lines often go one word at a time, centred (the reference's "i'm" / "good" / "without")
  if (n <= 6 && prev !== 'solo' && hash01(s.seed, idx, 29) * 100 < s.soloChance * (n <= 4 ? 1.2 : 0.8)) return 'solo';
  const longest = Math.max(...seg.words.map((w) => letters(w.text)));
  const long = n >= 6;
  const opts: Array<[KennKind, number]> = [];
  if (n <= 7 && longest <= 8) opts.push(['scatter', s.scatterChance * (long ? 0.35 : 1.3)]);
  if (n >= 4) opts.push(['stack', s.stackChance * (long ? 1.6 : 0.6)]);
  if (n >= 3) opts.push(['karaoke', s.karaokeChance * (long ? 1.7 : n >= 4 ? 0.8 : 0.4)]);
  opts.push(['thin', s.thinChance * (long ? 1.3 : 0.8)]);
  const fx = opts.reduce((a, [, w]) => a + w, 0);
  // plain type-on keeps the rest of the share (less of it on long lines)
  opts.push(['build', Math.max(0, 100 - fx) * (long ? 0.45 : 1)]);
  const pool = prev ? opts.filter(([k, w]) => k !== prev && w > 0) : opts.filter(([, w]) => w > 0);
  const use = pool.length ? pool : opts;
  const total = use.reduce((a, [, w]) => a + w, 0);
  if (total <= 0) return 'build';
  let r = hash01(s.seed, idx, 31) * total;
  for (const [k, w] of use) {
    if ((r -= w) < 0) return k;
  }
  return use[use.length - 1][0];
}

/** Builds the scene plan (pure). Lines are the on-screen lines (already split to at most ~6 words). */
/**
 * `steps` (word finisher "typing"): the later step times of a word ("perfect-", "perfection" after
 * "per-"), each one a flip too on scenes that flip per word, so the colours invert on the same frame
 * the finisher changes the word.
 */
export function buildKennPlan(lines: LyricLine[], s: KennSettings, steps?: (text: string, start: number, end: number) => number[]): KennPlan {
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
        squeeze: false,
        script: false,
        ghost: -1,
      });
      if (canSplit) i++;
    } else {
      const prevKind = scenes.length ? scenes[scenes.length - 1].kind : null;
      const kind = smallKind(seg, i, s, prevKind === 'giant' ? null : prevKind);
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
        squeeze: false,
        script: false,
        ghost: -1,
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
    const hold = Math.max(lastEnd + KENN_HOLD_SEC, (all[all.length - 1] as { holdEnd?: number }).holdEnd ?? Number.NEGATIVE_INFINITY);
    sc.end = next ? Math.max(sc.start + 0.05, Math.min(next.start, hold)) : hold;
    const adjoining = next && next.start - sc.end < 0.05;
    if (s.circle && s.flip !== 'off' && adjoining && i > 0 && hash01(s.seed, i, 53) * 100 < s.circleChance) sc.exit = 'circle';
    else sc.exit = 'cut';
    // squeeze flash on some cuts into a new scene
    sc.squeeze = s.squeeze && i > 0 && hash01(s.seed, i, 61) * 100 < s.squeezeChance;
    // script copy over giant words (listed, else a seeded share)
    if (s.script && sc.kind === 'giant' && sc.fx !== 'echo' && !sc.companion) {
      const listed = scriptListed(sc.words, s.scriptWords);
      sc.script = listed || (!s.scriptWords.trim() && hash01(s.seed, i, 67) * 100 < s.scriptChance);
    }
    // ghost: the line's longest word, huge and faint, behind some small scenes
    if (s.ghost && sc.kind !== 'giant' && sc.kind !== 'karaoke' && hash01(s.seed, i, 79) * 100 < s.ghostChance) {
      let best = -1;
      let bestLen = 3;
      sc.words.forEach((w, k) => {
        const l = letters(w.text);
        if (l > bestLen && !STOP.has(bare(w.text))) {
          best = k;
          bestLen = l;
        }
      });
      sc.ghost = best;
    }
  }

  // background flips
  const flips: number[] = [];
  for (const sc of scenes) {
    if (s.flip === 'off') break;
    if (s.flip === 'scene' || sc.kind === 'giant' || sc.kind === 'karaoke' || sc.kind === 'thin') flips.push(sc.start);
    else
      for (const w of sc.words) {
        flips.push(w.start);
        if (steps) for (const x of steps(w.text, w.start, w.end)) if (x > w.start) flips.push(x);
      }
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

function scriptListed(words: KennWord[], raw: string): boolean {
  const list = giantList(raw);
  if (!list.length) return false;
  const b = words.map((w) => bare(w.text));
  return list.some((p) => p.length <= b.length && p.every((x, k) => b[k] === x));
}

/** Squeeze flash: how long it shows at a scene's start (one frame at 30 fps). */
export const KENN_SQUEEZE_SEC = 1.15 / 30;
/** Squeeze flash: cap height (fraction of the height, past the frame) and horizontal squeeze. */
export const KENN_SQUEEZE_CAP = 1.32;
export const KENN_SQUEEZE_SX = 0.3;

/** Squeeze flash on at t for this scene? */
export function squeezeOn(sc: Pick<KennScene, 'squeeze' | 'start' | 'end'>, t: number): boolean {
  return sc.squeeze && t >= sc.start && t < Math.min(sc.end, sc.start + KENN_SQUEEZE_SEC);
}

/** Script overlay geometry (fractions of the frame), measured on "Scared" over SCARED. */
export const KENN_SCRIPT = { cx: 0.515, cy: 0.47, width: 0.42, tiltDeg: -6 };

/**
 * Outline giant words fill like karaoke, one syllable at a time and cumulatively (2026-12-22
 * request: "SHA" lights while "DOW" waits as an outline, then "DOW" lights; nothing that was sung
 * goes back to an outline or fades). Syllables come from wordChunks and are timed by their share of
 * the word's sung time, as hard steps. Earlier words of a multi-word giant stay lit.
 * Returns [0, to) letter indexes of the solid part, or null before the first word is sung.
 */
export function outlineChunk(sc: Pick<KennScene, 'words' | 'start'>, t: number, text: string): [number, number] | null {
  const n = Array.from(text).length;
  const first = sc.words[0];
  if (!first || t < Math.max(sc.start, first.start)) return null;
  const parts = text.split(' ');
  const cur = Math.max(0, Math.min(currentWord(sc, t), parts.length - 1));
  let from = 0;
  for (let k = 0; k < cur; k++) from += Array.from(parts[k]).length + 1;
  const part = parts[cur] ?? '';
  const w = sc.words.length > 1 ? sc.words[Math.min(cur, sc.words.length - 1)] : first;
  const lit = Array.from(syllablePrefixAt(part, w.start, w.end, t)).length;
  return [0, Math.min(n, from + lit)];
}

/**
 * The leading part of `word` that is lit at `t`: whole syllables (wordChunks), each lit at its step
 * of the shared syllable timing (syllableTiming.ts: inside the word's sung span, by syllable length
 * or the vocals); the first one as soon as the word starts.
 */
export function syllablePrefixAt(word: string, start: number, end: number, t: number): string {
  if (t < start) return '';
  const chunks = wordChunks(word);
  if (chunks.length <= 1) return word;
  const st = syllableSteps(chunks.map((c) => c.text), start, end, { shares: chunks.map((c) => c.share) });
  const i = syllableStepAt(st, t + 1e-6);
  return i < 0 ? word : chunks[st.idx[i]].text;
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
