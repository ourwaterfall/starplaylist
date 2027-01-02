/**
 * ourplaylist v2, v20 (2026-12-26, the user's asks): four type effects on top of the style, drawn by
 * the same code for the live preview and the export (ourplaylist2Renderer.ts). This file is the pure,
 * DOM-free part (settings, which lines / words, timing and easing), unit-tested in op2TextFx.test.ts.
 *
 *  1. Line sweep (v21, 2026-12-26 feedback): a deep, glowing band of light passes INSIDE the letters
 *     only (clipped to the glyphs, nothing drawn outside them): a bright core with a wide soft falloff,
 *     one cached gradient (no blur at draw time). It crosses a normal line once it is complete and / or
 *     a big word once it is fully shown, eased in-out, and always finishes at least 150 ms before the
 *     line / word leaves (shortened, or started earlier on a short one). Colour: the opposite colour of
 *     the two-colour combo (default), white, or an own colour.
 *  2. Text spacing (big words): each big word's letter spacing (tracking) animates smoothly, wide to
 *     normal or normal to wide, over the word's own sung length (a quick word settles fast, a held word
 *     opens up slowly). Sub-pixel glyph positions keep the font's own kerning.
 *  3. Font changer (big words; named Random font until v22): elegant faces (v21: 50 script / serif
 *     italic / display faces the user picks from, op2Fonts.ts; v22: + Mickten, Berkshire Swash and
 *     Coolvetica Rg) on the first / last big word of a big screen or every Nth big word, picked per
 *     word deterministically (random, in turn, or v22: two chosen faces alternating: Mickten,
 *     Coolvetica Rg, Mickten, ...; v22b: each of the two faces has its own letter case; v22d: each
 *     of the two faces has its own size: fontRandAltASize / fontRandAltBSize, 60 - 140 %).
 *  4. Fade in text (normal lines): on every Nth normal line each word fades (and rises a touch) in as
 *     it is revealed.
 *
 * Old saves keep their look: every key reads as off when missing (migrateOp2: saves from before v20
 * get Line sweep and Text spacing off; new projects get both on).
 */

import { OP2_ELEGANT_IDS, OP2_FONTS_DEFAULT, migrateOp2FontId } from './op2Fonts';
import {
  OP2_FX_KINDS,
  OP2_FX_PATTERN_BOTH,
  OP2_FX_PATTERN_NORMAL,
  OP2_FX_PICKS,
  op2FxKindMatch,
  op2FxLineApplies,
  op2FxLineCounts,
  op2FxPickMatch,
  op2FxWordApplies,
  sanitizeOp2FxPattern,
  sanitizeOp2PickedWords,
  type Op2FxKind,
  type Op2FxPattern,
  type Op2FxPick,
} from './op2FxPattern';
import {
  OP2_FX_ORDER_DEFAULTS,
  sanitizeOp2FxOrder,
  type Op2FxOrderMode,
  type Op2FxOrderSettings,
  type Op2FxOrderStep,
} from './op2FxOrder';

export {
  OP2_FX_ORDER_DEFAULTS,
  OP2_FX_ORDER_DEFAULT_STEPS,
  OP2_FX_ORDER_EFFECTS,
  OP2_FX_ORDER_EFFECT_KINDS,
  OP2_FX_ORDER_EFFECT_LABELS,
  OP2_FX_ORDER_MODES,
  OP2_FX_ORDER_MODE_LABELS,
  OP2_FX_ORDER_RANGES,
  op2FxOrderAddStep,
  op2FxOrderAssignments,
  op2FxOrderCanTarget,
  op2FxOrderLineSettings,
  op2FxOrderMentioned,
  op2FxOrderStepAt,
  op2FxOrderStepIndex,
  op2FxOrderTargetNote,
  op2FxOrderTargets,
  op2FxOrderTakes,
  sanitizeOp2FxOrder,
  sanitizeOp2FxOrderStep,
  sanitizeOp2FxOrderSteps,
  type Op2FxOrderEffect,
  type Op2FxOrderEffectKeys,
  type Op2FxOrderLine,
  type Op2FxOrderMode,
  type Op2FxOrderPlan,
  type Op2FxOrderSettings,
  type Op2FxOrderStep,
} from './op2FxOrder';

export { OP2_FX_KINDS, OP2_FX_KIND_LABELS, OP2_FX_PICKS, OP2_FX_PICK_LABELS, OP2_FX_PICK_LABELS_LINE, OP2_FX_PATTERN_DEFAULT, OP2_FX_PATTERN_RANGES, formatOp2PickedWords, parseOp2PickedWords, sanitizeOp2FxPattern, sanitizeOp2PickedWords, op2FxKindMatch, op2FxPickMatch, op2FxLineApplies, op2FxWordApplies, op2FxLineCounts, type Op2FxKind, type Op2FxPattern, type Op2FxPick } from './op2FxPattern';

/** Big-word zoom burst easing (v23): 'out' = fast settle (the reference), 'smooth' = eased both ends, 'snap' = holds huge, then jumps to normal. */
export type Op2ZoomEase = 'out' | 'smooth' | 'snap';
export const OP2_ZOOM_EASES: readonly Op2ZoomEase[] = ['out', 'smooth', 'snap'];
export const OP2_ZOOM_EASE_LABELS: Record<Op2ZoomEase, string> = { out: 'Fast settle', smooth: 'Smooth', snap: 'Snap' };
/** Band backdrop in / out (v23): the reference cuts the band in and retracts it to the left. */
export type Op2BandIn = 'cut' | 'open' | 'wipe';
export const OP2_BAND_INS: readonly Op2BandIn[] = ['cut', 'open', 'wipe'];
export const OP2_BAND_IN_LABELS: Record<Op2BandIn, string> = { cut: 'Cut in', open: 'Opens from the middle', wipe: 'Wipes left to right' };
export type Op2BandOut = 'cut' | 'close' | 'wipeLeft' | 'wipeRight';
export const OP2_BAND_OUTS: readonly Op2BandOut[] = ['cut', 'close', 'wipeLeft', 'wipeRight'];
export const OP2_BAND_OUT_LABELS: Record<Op2BandOut, string> = { cut: 'Cut out', close: 'Closes to the middle', wipeLeft: 'Retracts to the left', wipeRight: 'Retracts to the right' };

// ---- Settings ----------------------------------------------------------------------------------------

export type Op2SweepTarget = 'normal' | 'big' | 'both';
export const OP2_SWEEP_TARGETS: readonly Op2SweepTarget[] = ['normal', 'big', 'both'];
/**
 * 'shine' = the light runs inside the letters only (v21: the one look; the old 'line over the text'
 * reads as 'shine' so an old save gets the inside sweep).
 */
export type Op2SweepLook = 'shine';
export const OP2_SWEEP_LOOKS: readonly Op2SweepLook[] = ['shine'];
/**
 * Sweep colour (inside the letters): 'opposite' = the other colour of the two-colour combo (the
 * background colour: the style stays two colours; default), 'white', or 'custom' = sweepColor.
 * Saves from before v21 ('auto') read as 'opposite' (the same colour inside the letters).
 */
export type Op2SweepColorMode = 'opposite' | 'white' | 'custom';
export const OP2_SWEEP_COLOR_MODES: readonly Op2SweepColorMode[] = ['opposite', 'white', 'custom'];
/** Text spacing direction: 'out' = normal to wide, 'in' = wide to normal, 'alternate' = in / out by turns. */
export type Op2SpacingDir = 'out' | 'in' | 'alternate';
export const OP2_SPACING_DIRS: readonly Op2SpacingDir[] = ['out', 'in', 'alternate'];
export type Op2FontApply = 'first' | 'last' | 'every';
export const OP2_FONT_APPLY: readonly Op2FontApply[] = ['first', 'last', 'every'];
/**
 * 'random' = a random face among the selected ones; 'cycle' = the selected faces in turn;
 * 'alternate' (v22) = two chosen faces taking turns (fontRandAltA, fontRandAltB), Mickten then
 * Coolvetica Rg by default.
 */
export type Op2FontPick = 'random' | 'cycle' | 'alternate';
export const OP2_FONT_PICKS: readonly Op2FontPick[] = ['random', 'cycle', 'alternate'];
/** Which of the two alternating faces goes first. */
export type Op2FontAltStart = 'a' | 'b';
export const OP2_FONT_ALT_STARTS: readonly Op2FontAltStart[] = ['a', 'b'];
/** The two alternating faces of a new Font changer (ids of OP2_ELEGANT_FONTS): Mickten, then Coolvetica Rg. */
export const OP2_FONT_ALT_DEFAULT: readonly [string, string] = ['mickten', 'coolvetica'];

/** Letter case choices of lyric words (v22: fully customizable). 'typed' = exactly as written in the lyrics. */
export type Op2WordCase = 'upper' | 'lower' | 'title' | 'sentence' | 'typed';
export const OP2_WORD_CASES: readonly Op2WordCase[] = ['upper', 'lower', 'title', 'sentence', 'typed'];
export const OP2_WORD_CASE_LABELS: Record<Op2WordCase, string> = {
  upper: 'ALL UPPERCASE',
  lower: 'all lowercase',
  title: 'Title Case',
  sentence: 'Sentence case',
  typed: 'As typed',
};
/**
 * Letter case of a word in a changed face: one of OP2_WORD_CASES, or 'same' = as the big words show
 * it (the pre-v22 behaviour, kept so old saves look the same).
 */
export type Op2FontCase = Op2WordCase | 'same';
export const OP2_FONT_CASES: readonly Op2FontCase[] = ['lower', 'upper', 'title', 'sentence', 'typed', 'same'];
export const OP2_FONT_CASE_LABELS: Record<Op2FontCase, string> = {
  ...OP2_WORD_CASE_LABELS,
  // a changed face writes one word: Title Case is just its first letter capital
  title: 'First letter capital',
  same: 'Same as big words',
};
/**
 * Letter case of one face in the Two faces pick (v22b): each face has its own — 'title' = First
 * letter capital only, 'upper' = ALL UPPERCASE, 'lower' = all lowercase, 'typed' = As typed, or
 * 'same' = the shared Letter case (these faces) setting.
 */
export type Op2FaceCase = 'title' | 'upper' | 'lower' | 'typed' | 'same';
export const OP2_FACE_CASES: readonly Op2FaceCase[] = ['title', 'upper', 'lower', 'typed', 'same'];
export const OP2_FACE_CASE_LABELS: Record<Op2FaceCase, string> = {
  title: 'First letter capital',
  upper: 'ALL UPPERCASE',
  lower: 'all lowercase',
  typed: 'As typed',
  same: 'Same as “Letter case (these faces)”',
};

export interface Op2TextFxSettings {
  /** 1. Line sweep. */
  sweepOn: boolean;
  sweepTarget: Op2SweepTarget;
  /** On every Nth normal line / big word (1 = every one). */
  sweepEvery: number;
  /** Sweep length, ms (shortened to fit a short line / word). */
  sweepMs: number;
  /** Bar thickness, % (100 = 6 % of a normal line's cap height, 4 % of a big word's; at least 1.2 px). */
  sweepWidth: number;
  sweepOpacity: number;
  /** Soft glow, % (0 = just the bar). */
  sweepGlow: number;
  /** Tilt, degrees from upright. */
  sweepAngle: number;
  sweepLook: Op2SweepLook;
  sweepColorMode: Op2SweepColorMode;
  sweepColor: string;
  /** Right to left instead of left to right. */
  sweepReverse: boolean;
  /** 2. Text spacing (big words). */
  spacingOn: boolean;
  spacingDir: Op2SpacingDir;
  /** Intensity, % (100 = 0.3 em of extra tracking at the wide end). */
  spacingIntensity: number;
  /** Pace, % of the word's own length the animation takes (100 = the whole sung word). */
  spacingPace: number;
  /** 3. Random font (big words). */
  fontRandOn: boolean;
  fontRandApply: Op2FontApply;
  /** Every Nth big word (fontRandApply 'every'). */
  fontRandEvery: number;
  /** The faces to pick from (ids of OP2_ELEGANT_FONTS). */
  fontRandList: string[];
  fontRandPick: Op2FontPick;
  fontRandCase: Op2FontCase;
  /** Size, % (100 = as tall as a block big word). */
  fontRandSize: number;
  /** Alternate pick: the face of the 1st, 3rd, ... changed word (OP2_FONT_ALT_DEFAULT: Mickten). */
  fontRandAltA: string;
  /** Alternate pick: the face of the 2nd, 4th, ... changed word (OP2_FONT_ALT_DEFAULT: Coolvetica Rg). */
  fontRandAltB: string;
  /** Which of the two alternating faces goes first. */
  fontRandAltStart: Op2FontAltStart;
  /** Two faces: letter case of Face A (the 1st, 3rd, ... changed word). Default: First letter capital. */
  fontRandAltACase: Op2FaceCase;
  /** Two faces: letter case of Face B (the 2nd, 4th, ... changed word). Default: all lowercase. */
  fontRandAltBCase: Op2FaceCase;
  /** Two faces: size of Face A (the 1st, 3rd, ... changed word), % (v22d; 100 = as tall as a block big word). */
  fontRandAltASize: number;
  /** Two faces: size of Face B (the 2nd, 4th, ... changed word), % (v22d; 100 = as tall as a block big word). */
  fontRandAltBSize: number;
  /** 4. Fade in text (normal lines). */
  fadeOn: boolean;
  /** On every Nth normal line (1 = every line). */
  fadeEvery: number;
  /** Fade length of each word, ms. */
  fadeMs: number;
  /** Rise while fading, % (100 = 12 % of the cap height; 0 = fade only). */
  fadeRise: number;
  // ---- v23 (2027-01-01): patterns + the four effects of the two new reference clips ----
  /** 1. Line sweep pattern pick (sweepTarget is its kind, sweepEvery its every Nth). Default 'every' = as before. */
  sweepPick: Op2FxPick;
  sweepPicked: number[];
  /** 2. Text spacing pattern (v23): kind 'big' = big words only (default, as before). */
  spacingKind: Op2FxKind;
  spacingPick: Op2FxPick;
  spacingEvery: number;
  spacingPicked: number[];
  /** 4. Fade in text pattern (v23): kind 'normal' + pick 'every' (fadeEvery) = as before. */
  fadeKind: Op2FxKind;
  fadePick: Op2FxPick;
  fadePicked: number[];
  /** 5. Ghost big word: the whole word in huge dim block letters behind the normal line. */
  ghostOn: boolean;
  ghostOpacity: number;
  /** Cap height, % of the frame height. */
  ghostSize: number;
  ghostCase: Op2WordCase;
  ghostPattern: Op2FxPattern;
  /** 6. Circle iris: a circle of the current colours grows over the inverted ones across the line. */
  irisOn: boolean;
  irisPattern: Op2FxPattern;
  /** Radius at the start / end, % of the radius that covers the frame. */
  irisFrom: number;
  irisTo: number;
  /** Pace, % of the line's time on screen the growth takes. */
  irisPace: number;
  /** Soft edge, % of the radius. */
  irisSoft: number;
  irisReverse: boolean;
  /** 7. Big-word zoom burst: the word comes in huge and snaps down to its own size. */
  zoomOn: boolean;
  zoomPattern: Op2FxPattern;
  /** Size it comes in at, % (100 = its normal size). */
  zoomFrom: number;
  zoomMs: number;
  zoomEase: Op2ZoomEase;
  /** 8. Band backdrop: a full-width band of the text colour across the frame, the text inside it swapped. */
  bandOn: boolean;
  bandPattern: Op2FxPattern;
  /** Band height, % of the frame height. */
  bandHeight: number;
  /** Band centre, % of the frame height from the middle. */
  bandY: number;
  /** Wavy edges, % (100 = 3 % of the frame height). */
  bandWave: number;
  bandIn: Op2BandIn;
  bandOut: Op2BandOut;
  bandMs: number;
  // ---- Effects pattern (2027-01-02): the text effects in order (op2FxOrder.ts); off by default ----
  fxOrderOn: boolean;
  fxOrderMode: Op2FxOrderMode;
  /** The step the sequence starts on, 1-based. */
  fxOrderStart: number;
  fxOrderSteps: Op2FxOrderStep[];
  /** Also keep the effects' own Patterns (the step's effect is added on its lines). */
  fxOrderAlso: boolean;
  /** Seed of the random order. */
  fxOrderSeed: number;
}

export const OP2_TEXTFX_RANGES = {
  sweepEvery: [1, 6],
  sweepMs: [250, 2000],
  sweepWidth: [25, 300],
  sweepOpacity: [10, 100],
  sweepGlow: [0, 100],
  sweepAngle: [-35, 35],
  spacingIntensity: [0, 100],
  spacingPace: [40, 200],
  fontRandEvery: [1, 6],
  fontRandSize: [60, 140],
  fontRandAltASize: [60, 140],
  fontRandAltBSize: [60, 140],
  fadeEvery: [1, 5],
  fadeMs: [100, 1500],
  fadeRise: [0, 100],
  spacingEvery: [1, 12],
  ghostOpacity: [5, 80],
  ghostSize: [15, 100],
  irisFrom: [0, 100],
  irisTo: [10, 150],
  irisPace: [30, 200],
  irisSoft: [0, 40],
  zoomFrom: [100, 500],
  zoomMs: [30, 600],
  bandHeight: [20, 100],
  bandY: [-40, 40],
  bandWave: [0, 100],
  bandMs: [60, 800],
} as const;

// The elegant faces (v21: 50, lazy-loaded): src/utils/op2Fonts.ts
export { OP2_ELEGANT_FONTS, OP2_ELEGANT_IDS, OP2_FONTS_DEFAULT, OP2_FONTS_V20, OP2_FONT_GROUPS, migrateOp2FontId, migrateOp2FontList, op2ElegantFont, type Op2ElegantFont, type Op2FontGroup } from './op2Fonts';

export const OP2_TEXTFX_DEFAULTS: Op2TextFxSettings = {
  // on for NEW projects (migrateOp2 turns them off for saves made before v20)
  sweepOn: true,
  sweepTarget: 'both',
  sweepEvery: 3,
  sweepMs: 1000,
  sweepWidth: 100,
  sweepOpacity: 88,
  sweepGlow: 70,
  sweepAngle: 14,
  sweepLook: 'shine',
  // the opposite colour of the two-colour combo (the style stays two colours, the user's rule since v10)
  sweepColorMode: 'opposite',
  sweepColor: '#FFFFFF',
  sweepReverse: false,
  spacingOn: true,
  spacingDir: 'out',
  spacingIntensity: 45,
  spacingPace: 100,
  fontRandOn: false,
  fontRandApply: 'every',
  fontRandEvery: 3,
  // a curated eight of the 50 for new projects (a save keeps its own selection; v20 saves that never
  // chose keep the v20 six: migrateOp2)
  fontRandList: [...OP2_FONTS_DEFAULT],
  fontRandPick: 'random',
  fontRandCase: 'lower',
  fontRandSize: 100,
  fontRandAltA: OP2_FONT_ALT_DEFAULT[0],
  fontRandAltB: OP2_FONT_ALT_DEFAULT[1],
  fontRandAltStart: 'a',
  fontRandAltACase: 'title',
  fontRandAltBCase: 'lower',
  fontRandAltASize: 100,
  fontRandAltBSize: 100,
  fadeOn: false,
  fadeEvery: 1,
  fadeMs: 450,
  fadeRise: 35,
  // v23: patterns (defaults keep the v20-v22 look) and the four new effects, all off
  sweepPick: 'every',
  sweepPicked: [],
  spacingKind: 'big',
  spacingPick: 'all',
  spacingEvery: 2,
  spacingPicked: [],
  fadeKind: 'normal',
  fadePick: 'every',
  fadePicked: [],
  ghostOn: false,
  ghostOpacity: 22,
  ghostSize: 44,
  ghostCase: 'upper',
  ghostPattern: { ...OP2_FX_PATTERN_NORMAL },
  irisOn: false,
  irisPattern: { ...OP2_FX_PATTERN_BOTH },
  irisFrom: 0,
  irisTo: 100,
  irisPace: 100,
  irisSoft: 0,
  irisReverse: false,
  zoomOn: false,
  // the reference: the first word of each big screen comes in huge
  zoomPattern: { kind: 'big', pick: 'first', every: 2, picked: [] },
  zoomFrom: 300,
  zoomMs: 100,
  zoomEase: 'out',
  bandOn: false,
  bandPattern: { ...OP2_FX_PATTERN_NORMAL },
  bandHeight: 62,
  bandY: 0,
  bandWave: 35,
  bandIn: 'cut',
  bandOut: 'wipeLeft',
  bandMs: 240,
  // Effects pattern: off by default (a save without it looks exactly as before)
  fxOrderOn: OP2_FX_ORDER_DEFAULTS.fxOrderOn,
  fxOrderMode: OP2_FX_ORDER_DEFAULTS.fxOrderMode,
  fxOrderStart: OP2_FX_ORDER_DEFAULTS.fxOrderStart,
  fxOrderSteps: OP2_FX_ORDER_DEFAULTS.fxOrderSteps.map((s) => ({ ...s })),
  fxOrderAlso: OP2_FX_ORDER_DEFAULTS.fxOrderAlso,
  fxOrderSeed: OP2_FX_ORDER_DEFAULTS.fxOrderSeed,
};

/** The keys that are new in v20 and on by default: an older save gets them off (migrateOp2). */
export const OP2_TEXTFX_NEW_ON: ReadonlyArray<'sweepOn' | 'spacingOn'> = ['sweepOn', 'spacingOn'];

function num(v: unknown, lo: number, hi: number, d: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
}
const int = (v: unknown, r: readonly [number, number], d: number) => Math.round(num(v, r[0], r[1], d));
function bool(v: unknown, d: boolean): boolean {
  return typeof v === 'boolean' ? v : d;
}
function pick<T extends string>(v: unknown, all: readonly T[], d: T): T {
  return typeof v === 'string' && (all as readonly string[]).includes(v) ? (v as T) : d;
}
function hex(v: unknown, d: string): string {
  return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toUpperCase() : d;
}

/** The face list as saved: known ids (in the catalogue's order, no repeats); empty or missing = the default. */
export function sanitizeFontList(v: unknown, d: readonly string[]): string[] {
  // 2026-12-31 the shared list: an old Font changer id migrates to the shared face that replaces it
  const fallback = d.map((x) => migrateOp2FontId(x) ?? x);
  if (!Array.isArray(v)) return fallback;
  const set = new Set<string>();
  for (const x of v) {
    const id = migrateOp2FontId(x);
    if (id) set.add(id);
  }
  const out = OP2_ELEGANT_IDS.filter((id) => set.has(id));
  return out.length ? out : fallback;
}

/** A single saved face id: known ids only, else the default. */
export function sanitizeFontId(v: unknown, d: string): string {
  const id = migrateOp2FontId(v);
  return id && OP2_ELEGANT_IDS.includes(id) ? id : d;
}

/** The two faces of the alternating pick (valid ids; defaults Mickten / Coolvetica Rg). */
export function op2FontAltFaces(r: { fontRandAltA?: unknown; fontRandAltB?: unknown }): [string, string] {
  return [sanitizeFontId(r.fontRandAltA, OP2_FONT_ALT_DEFAULT[0]), sanitizeFontId(r.fontRandAltB, OP2_FONT_ALT_DEFAULT[1])];
}

export function sanitizeOp2TextFx(r: Record<string, unknown>, D: Op2TextFxSettings = OP2_TEXTFX_DEFAULTS): Op2TextFxSettings {
  const R = OP2_TEXTFX_RANGES;
  return {
    sweepOn: bool(r.sweepOn, D.sweepOn),
    sweepTarget: pick(r.sweepTarget, OP2_SWEEP_TARGETS, D.sweepTarget),
    sweepEvery: int(r.sweepEvery, R.sweepEvery, D.sweepEvery),
    sweepMs: int(r.sweepMs, R.sweepMs, D.sweepMs),
    sweepWidth: num(r.sweepWidth, R.sweepWidth[0], R.sweepWidth[1], D.sweepWidth),
    sweepOpacity: num(r.sweepOpacity, R.sweepOpacity[0], R.sweepOpacity[1], D.sweepOpacity),
    sweepGlow: num(r.sweepGlow, R.sweepGlow[0], R.sweepGlow[1], D.sweepGlow),
    sweepAngle: num(r.sweepAngle, R.sweepAngle[0], R.sweepAngle[1], D.sweepAngle),
    sweepLook: pick(r.sweepLook, OP2_SWEEP_LOOKS, D.sweepLook),
    sweepColorMode: r.sweepColorMode === 'auto' ? 'opposite' : pick(r.sweepColorMode, OP2_SWEEP_COLOR_MODES, D.sweepColorMode),
    sweepColor: hex(r.sweepColor, D.sweepColor),
    sweepReverse: bool(r.sweepReverse, D.sweepReverse),
    spacingOn: bool(r.spacingOn, D.spacingOn),
    spacingDir: pick(r.spacingDir, OP2_SPACING_DIRS, D.spacingDir),
    spacingIntensity: num(r.spacingIntensity, R.spacingIntensity[0], R.spacingIntensity[1], D.spacingIntensity),
    spacingPace: num(r.spacingPace, R.spacingPace[0], R.spacingPace[1], D.spacingPace),
    fontRandOn: bool(r.fontRandOn, D.fontRandOn),
    fontRandApply: pick(r.fontRandApply, OP2_FONT_APPLY, D.fontRandApply),
    fontRandEvery: int(r.fontRandEvery, R.fontRandEvery, D.fontRandEvery),
    fontRandList: sanitizeFontList(r.fontRandList, D.fontRandList),
    fontRandPick: pick(r.fontRandPick, OP2_FONT_PICKS, D.fontRandPick),
    fontRandCase: pick(r.fontRandCase, OP2_FONT_CASES, D.fontRandCase),
    fontRandSize: num(r.fontRandSize, R.fontRandSize[0], R.fontRandSize[1], D.fontRandSize),
    fontRandAltA: sanitizeFontId(r.fontRandAltA, D.fontRandAltA),
    fontRandAltB: sanitizeFontId(r.fontRandAltB, D.fontRandAltB),
    fontRandAltStart: pick(r.fontRandAltStart, OP2_FONT_ALT_STARTS, D.fontRandAltStart),
    fontRandAltACase: pick(r.fontRandAltACase, OP2_FACE_CASES, D.fontRandAltACase),
    fontRandAltBCase: pick(r.fontRandAltBCase, OP2_FACE_CASES, D.fontRandAltBCase),
    fontRandAltASize: num(r.fontRandAltASize, R.fontRandAltASize[0], R.fontRandAltASize[1], D.fontRandAltASize),
    fontRandAltBSize: num(r.fontRandAltBSize, R.fontRandAltBSize[0], R.fontRandAltBSize[1], D.fontRandAltBSize),
    fadeOn: bool(r.fadeOn, D.fadeOn),
    fadeEvery: int(r.fadeEvery, R.fadeEvery, D.fadeEvery),
    fadeMs: int(r.fadeMs, R.fadeMs, D.fadeMs),
    fadeRise: num(r.fadeRise, R.fadeRise[0], R.fadeRise[1], D.fadeRise),
    sweepPick: pick(r.sweepPick, OP2_FX_PICKS, D.sweepPick),
    sweepPicked: sanitizeOp2PickedWords(r.sweepPicked, D.sweepPicked),
    spacingKind: pick(r.spacingKind, OP2_FX_KINDS, D.spacingKind),
    spacingPick: pick(r.spacingPick, OP2_FX_PICKS, D.spacingPick),
    spacingEvery: int(r.spacingEvery, R.spacingEvery, D.spacingEvery),
    spacingPicked: sanitizeOp2PickedWords(r.spacingPicked, D.spacingPicked),
    fadeKind: pick(r.fadeKind, OP2_FX_KINDS, D.fadeKind),
    fadePick: pick(r.fadePick, OP2_FX_PICKS, D.fadePick),
    fadePicked: sanitizeOp2PickedWords(r.fadePicked, D.fadePicked),
    ghostOn: bool(r.ghostOn, D.ghostOn),
    ghostOpacity: num(r.ghostOpacity, R.ghostOpacity[0], R.ghostOpacity[1], D.ghostOpacity),
    ghostSize: num(r.ghostSize, R.ghostSize[0], R.ghostSize[1], D.ghostSize),
    ghostCase: pick(r.ghostCase, OP2_WORD_CASES, D.ghostCase),
    ghostPattern: sanitizeOp2FxPattern(r.ghostPattern, D.ghostPattern),
    irisOn: bool(r.irisOn, D.irisOn),
    irisPattern: sanitizeOp2FxPattern(r.irisPattern, D.irisPattern),
    irisFrom: num(r.irisFrom, R.irisFrom[0], R.irisFrom[1], D.irisFrom),
    irisTo: num(r.irisTo, R.irisTo[0], R.irisTo[1], D.irisTo),
    irisPace: num(r.irisPace, R.irisPace[0], R.irisPace[1], D.irisPace),
    irisSoft: num(r.irisSoft, R.irisSoft[0], R.irisSoft[1], D.irisSoft),
    irisReverse: bool(r.irisReverse, D.irisReverse),
    zoomOn: bool(r.zoomOn, D.zoomOn),
    zoomPattern: sanitizeOp2FxPattern(r.zoomPattern, D.zoomPattern),
    zoomFrom: num(r.zoomFrom, R.zoomFrom[0], R.zoomFrom[1], D.zoomFrom),
    zoomMs: int(r.zoomMs, R.zoomMs, D.zoomMs),
    zoomEase: pick(r.zoomEase, OP2_ZOOM_EASES, D.zoomEase),
    bandOn: bool(r.bandOn, D.bandOn),
    bandPattern: sanitizeOp2FxPattern(r.bandPattern, D.bandPattern),
    bandHeight: num(r.bandHeight, R.bandHeight[0], R.bandHeight[1], D.bandHeight),
    bandY: num(r.bandY, R.bandY[0], R.bandY[1], D.bandY),
    bandWave: num(r.bandWave, R.bandWave[0], R.bandWave[1], D.bandWave),
    bandIn: pick(r.bandIn, OP2_BAND_INS, D.bandIn),
    bandOut: pick(r.bandOut, OP2_BAND_OUTS, D.bandOut),
    bandMs: int(r.bandMs, R.bandMs, D.bandMs),
    ...sanitizeOp2FxOrder(r, D),
  };
}

/**
 * v20 migration of a save (raw keys): a save made before v20 (it has keys) gets Line sweep and Text
 * spacing off unless it set them, so it keeps its look. A new project (no keys yet, or saved at v20+)
 * reads the defaults (on).
 */
export function migrateOp2TextFx(r: Record<string, unknown>, rawWasOld: boolean): void {
  if (!rawWasOld) return;
  for (const k of OP2_TEXTFX_NEW_ON) if (r[k] === undefined) r[k] = false;
}

// ---- Easing ------------------------------------------------------------------------------------------

export const clamp01 = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x);
/** Smooth start and stop (the sweep's travel). */
export const easeInOutCubic = (x: number) => {
  const p = clamp01(x);
  return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
};
/** Fast start, soft landing (a wide word settling, a word fading in). */
export const easeOutCubic = (x: number) => 1 - Math.pow(1 - clamp01(x), 3);
/** Gentle both ends (a word slowly opening up). */
export const easeInOutSine = (x: number) => (1 - Math.cos(Math.PI * clamp01(x))) / 2;
/** 0 -> 1 with zero slope at both ends. */
export const smoothstep = (x: number) => {
  const p = clamp01(x);
  return p * p * (3 - 2 * p);
};

// ---- The lines / words an effect takes ---------------------------------------------------------------

/** The plan as far as these effects read it (Op2Plan / Op2Line, structurally). */
export interface FxLine {
  index: number;
  big: boolean;
  words: string[];
  wordTimes: Array<{ start: number; end: number; sungEnd: number }>;
  steps: Array<{ t: number; w: number; part: string }>;
  bigWordBase: number;
  start: number;
  end: number;
  doneAt: number;
}
export interface FxPlan {
  lines: FxLine[];
}

const ordinalCache = new WeakMap<object, number[]>();
/** Per line: its count among the normal lines (0-based), -1 for a big screen. Cached per plan. */
export function op2NormalOrdinals(plan: FxPlan): number[] {
  const hit = ordinalCache.get(plan);
  if (hit) return hit;
  let n = 0;
  const out = plan.lines.map((l) => (l.big ? -1 : n++));
  ordinalCache.set(plan, out);
  return out;
}
/** The normal ordinal of `line` in `plan` (-1 for a big screen). */
export function op2NormalOrdinal(plan: FxPlan, line: FxLine): number {
  const ords = op2NormalOrdinals(plan);
  const i = plan.lines.indexOf(line);
  return i >= 0 ? ords[i] : -1;
}
/** Every Nth (0-based count k): the 1st, then the (N+1)th, ... (N = 1: every one). */
export const op2EveryNth = (k: number, every: number) => k >= 0 && k % Math.max(1, Math.round(every)) === 0;

/** The time word `w` of a line first shows (its first reveal step), else its start. */
export function op2WordShownAt(line: FxLine, w: number): number {
  for (const st of line.steps) if (st.w === w) return st.t;
  return line.wordTimes[w]?.start ?? line.start;
}
/** The time word `w` is fully shown (its last reveal step). */
export function op2WordDoneAt(line: FxLine, w: number): number {
  let t = -Infinity;
  for (const st of line.steps) if (st.w === w) t = st.t;
  return Number.isFinite(t) ? t : op2WordShownAt(line, w);
}
/** When word `w` leaves the screen (the next word of a big screen replaces it, else the line ends). */
export function op2WordGoneAt(line: FxLine, w: number): number {
  if (line.big && w + 1 < line.words.length) return op2WordShownAt(line, w + 1);
  return line.end;
}

// ---- 1. Line sweep -------------------------------------------------------------------------------------

export interface SweepWindow {
  t0: number;
  t1: number;
}
/** The shortest sweep worth showing, s (shorter would read as a flash: the line / word gets none). */
export const OP2_SWEEP_MIN_SEC = 0.25;
/** The sweep is over at least this long before the line / word leaves, s. */
export const OP2_SWEEP_END_GAP = 0.15;

/**
 * When the sweep crosses a normal line (word = null: once the line is complete) or big word `word`
 * (once it is fully shown), or null when that line / word takes no sweep. It always ends at least
 * OP2_SWEEP_END_GAP before the text leaves: with room it runs its own length right after the text is
 * complete; with less it is shortened (it travels faster) down to OP2_SWEEP_MIN_SEC; on a short line /
 * word it starts before the text is complete (as late as still fits, never before it shows). When not
 * even the shortest sweep fits in the time on screen, there is none.
 */
export function op2SweepWindow(
  plan: FxPlan,
  line: FxLine,
  word: number | null,
  s: Pick<Op2TextFxSettings, 'sweepOn' | 'sweepTarget' | 'sweepEvery' | 'sweepMs'> & Partial<Pick<Op2TextFxSettings, 'sweepPick' | 'sweepPicked'>>,
): SweepWindow | null {
  if (!s.sweepOn) return null;
  const big = line.big;
  if (big ? s.sweepTarget === 'normal' : s.sweepTarget === 'big') return null;
  // v23 pattern pick: the sweep counts over the song (every Nth normal line / big word by default)
  const pat = { pick: s.sweepPick ?? 'every', every: s.sweepEvery, picked: s.sweepPicked ?? [] };
  const counts = op2FxLineCounts(plan);
  let from: number;
  let until: number;
  let earliest: number;
  if (big) {
    if (word === null || word < 0 || word >= line.words.length) return null;
    if (!op2FxPickMatch(pat, line.bigWordBase + word + 1, counts.bigWords)) return null;
    from = op2WordDoneAt(line, word);
    until = op2WordGoneAt(line, word);
    earliest = op2WordShownAt(line, word);
  } else {
    if (!op2FxPickMatch(pat, op2NormalOrdinal(plan, line) + 1, counts.normal)) return null;
    from = line.doneAt;
    until = line.end;
    earliest = line.start;
  }
  const endBy = until - OP2_SWEEP_END_GAP;
  if (!(endBy - earliest >= OP2_SWEEP_MIN_SEC)) return null;
  from = Math.min(Math.max(from, earliest), endBy);
  const want = Math.max(OP2_SWEEP_MIN_SEC, s.sweepMs / 1000);
  const room = endBy - from;
  if (room >= OP2_SWEEP_MIN_SEC) return { t0: from, t1: from + Math.min(want, room) };
  // a short line / word: the sweep starts during the reveal (mid-way or later) and ends by endBy
  const dur = Math.min(want, Math.max(OP2_SWEEP_MIN_SEC, (endBy - earliest) * 0.6));
  return { t0: Math.max(earliest, endBy - dur), t1: endBy };
}

/**
 * The sweep at `t`: p = the band's eased position (0 = clear of the start side, 1 = clear of the end
 * side: in-out sine, so it glides in and out with no speed spike in the middle), a = its opacity (eases in over the first 10 % and out
 * over the last 10 %; the band is off the letters there anyway). Null outside the window.
 */
export function op2SweepAt(t: number, win: SweepWindow | null): { p: number; a: number } | null {
  if (!win || !(t >= win.t0) || !(t < win.t1)) return null;
  const x = (t - win.t0) / (win.t1 - win.t0);
  return { p: easeInOutSine(x), a: smoothstep(x / 0.1) * smoothstep((1 - x) / 0.1) };
}

/**
 * The sweep's colour inside the letters: 'opposite' = the other colour of the combo (the background
 * colour `bg`, the inverse of the text colour `ink` in the pair), 'white', or the own colour.
 */
export function op2SweepColor(s: Pick<Op2TextFxSettings, 'sweepColorMode' | 'sweepColor'>, ink: string, bg: string): string {
  void ink;
  return s.sweepColorMode === 'custom' ? s.sweepColor : s.sweepColorMode === 'white' ? '#FFFFFF' : bg;
}

/**
 * Band geometry for a text of cap height `cap`: bright core thickness and glow reach (each side), px.
 * Proportional to the text (so the preview and a bigger export look the same): the core is 12 % of the
 * cap on a normal line, 6 % on a big word, at least 1.2 px; the soft glow reaches 1.4 cap on a normal
 * line (its letters are small: the light spans a few of them) and 0.75 cap on a big word at 100 %.
 */
export function op2SweepBar(cap: number, s: Pick<Op2TextFxSettings, 'sweepWidth' | 'sweepGlow'>, big = false): { core: number; glow: number; half: number } {
  const core = Math.max(1.2, cap * (big ? 0.06 : 0.12) * (s.sweepWidth / 100));
  const glow = cap * (big ? 0.75 : 1.4) * (s.sweepGlow / 100);
  return { core, glow, half: core / 2 + glow };
}

/**
 * The band's centre x at position p across a box (x0..x1, height h), tilted `angleDeg`: it starts with
 * its whole band (and its tilt) clear of the start edge and ends clear of the end edge.
 */
export function op2SweepX(p: number, x0: number, x1: number, h: number, half: number, angleDeg: number, reverse: boolean): number {
  const lean = Math.abs(Math.tan((angleDeg * Math.PI) / 180)) * (h / 2);
  const a = x0 - half - lean;
  const b = x1 + half + lean;
  const q = reverse ? 1 - p : p;
  return a + (b - a) * q;
}

/**
 * The band's alpha profile, u in [-1, 1] (0 = centre): a flat bright core of half-width `coreFrac`
 * with a one-sample soft edge, then a deep glow of strength `glow01` (two Gaussians: a tight bloom
 * next to the core and a wide soft tail), tapering to 0 at the band's edge. Monotonic from the centre.
 * (The renderer bakes it once into a cached gradient: no blur at draw time.)
 */
export function op2SweepProfile(u: number, coreFrac: number, glow01: number, samples = 128): number {
  const d = Math.abs(u);
  const edge = 2 / samples;
  const core = coreFrac <= 0 ? 0 : clamp01((coreFrac + edge / 2 - d) / edge);
  if (glow01 <= 0) return core;
  const x = Math.max(0, d - coreFrac) / Math.max(1e-3, 1 - coreFrac);
  const g = glow01 * (0.66 * Math.exp(-Math.pow(x / 0.26, 2)) + 0.34 * Math.exp(-Math.pow(x / 0.62, 2))) * clamp01((1 - d) / 0.12);
  return Math.max(core, g);
}

// ---- 2. Text spacing (big words) ---------------------------------------------------------------------------

/** Extra tracking at the wide end, em (100 % = 0.3 em). */
export const op2SpacingMaxEm = (s: Pick<Op2TextFxSettings, 'spacingOn' | 'spacingIntensity'>) => (s.spacingOn ? 0.3 * (s.spacingIntensity / 100) : 0);

/** Direction of big word `k` (its count among all big words). */
export const op2SpacingDirOf = (dir: Op2SpacingDir, k: number): 'in' | 'out' => (dir === 'alternate' ? (k % 2 === 0 ? 'out' : 'in') : dir);

/** How long big word `w`'s spacing animation runs, s: the word's sung length x pace, 0.2 - 4 s. */
export function op2SpacingDur(line: FxLine, w: number, pace: number): number {
  const t0 = op2WordShownAt(line, w);
  const wt = line.wordTimes[w];
  const sung = wt ? Math.max(wt.sungEnd, wt.start) - t0 : 0;
  const shown = op2WordGoneAt(line, w) - t0;
  const base = sung > 0.05 ? sung : shown;
  return Math.min(4, Math.max(0.2, base * (pace / 100)));
}

/**
 * Extra letter spacing of big word `w` at `t`, em (0 = the font's own). 'out' opens from 0 to the
 * maximum (gentle both ends: a held word slowly expands), 'in' closes from the maximum to 0 (quick
 * start, soft landing). Before the word shows it reads as the start value, after the animation as
 * the end value.
 */
export function op2SpacingEm(
  line: FxLine,
  w: number,
  t: number,
  s: Pick<Op2TextFxSettings, 'spacingOn' | 'spacingIntensity' | 'spacingDir' | 'spacingPace'> & Partial<Pick<Op2TextFxSettings, 'spacingKind' | 'spacingPick' | 'spacingEvery' | 'spacingPicked'>>,
): number {
  const max = op2SpacingMaxEm(s);
  if (max <= 0) return 0;
  // v23 pattern: 'big' (default) = the big words only, as before; 'normal' / 'both' also opens normal words
  if (!op2FxWordApplies(op2SpacingPattern(s), line.big, w, line.words.length)) return 0;
  const dir = op2SpacingDirOf(s.spacingDir, line.bigWordBase + w);
  const t0 = op2WordShownAt(line, w);
  const x = (t - t0) / op2SpacingDur(line, w, s.spacingPace);
  return dir === 'out' ? max * easeInOutSine(x) : max * (1 - easeOutCubic(x));
}

/** Text spacing's pattern (v23): kind 'big' + pick 'all' by default = the big words only, as before. */
export function op2SpacingPattern(s: Partial<Pick<Op2TextFxSettings, 'spacingKind' | 'spacingPick' | 'spacingEvery' | 'spacingPicked'>>): Op2FxPattern {
  return {
    kind: s.spacingKind ?? 'big',
    pick: s.spacingPick ?? 'all',
    every: s.spacingEvery ?? 2,
    picked: s.spacingPicked ?? [],
  };
}
/** Does Text spacing take word `w` (0-based) of `line` at all (its pattern; the amount still animates)? */
export function op2SpacingApplies(line: FxLine, w: number, s: Partial<Pick<Op2TextFxSettings, 'spacingOn' | 'spacingKind' | 'spacingPick' | 'spacingEvery' | 'spacingPicked'>>): boolean {
  if (!s.spacingOn || op2SpacingMaxEm(s as Pick<Op2TextFxSettings, 'spacingOn' | 'spacingIntensity'>) <= 0) return false;
  return op2FxWordApplies(op2SpacingPattern(s), line.big, w, line.words.length);
}

/** The widest spacing big word `w` reaches, em (its layout is sized for it, so it never resizes). */
export const op2SpacingPeakEm = (s: Pick<Op2TextFxSettings, 'spacingOn' | 'spacingIntensity'>) => op2SpacingMaxEm(s);

/** Glyph offsets of `chars` with spacing `ls` px after each glyph: x_i = prefixWidth_i * sq + i * ls (keeps kerning). */
export function op2SpacedOffsets(chars: readonly string[], prefixWidth: (prefix: string) => number, sq: number, ls: number): number[] {
  const out: number[] = [];
  let pre = '';
  for (let i = 0; i < chars.length; i++) {
    out.push(prefixWidth(pre) * sq + i * ls);
    pre += chars[i];
  }
  return out;
}

// ---- 3. Random font (big words) ---------------------------------------------------------------------------

/** Deterministic hash -> [0, 1). */
export function fxHash(a: number, b: number, c: number): number {
  let h = (Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul((b | 0) + 0x9e3779b9, 0x85ebca6b) ^ Math.imul((c | 0) + 0x632be5ab, 0xc2b2ae35)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39) >>> 0;
  h = (h ^ (h >>> 15)) >>> 0;
  return h / 4294967296;
}

/**
 * Does big word `w` of big screen `line` get a changed face?
 * v22c 'alternate' (Two faces): every big word takes its turn in the two faces (Face A, Face B,
 * Face A, ...) — the big words themselves alternate, so Use on / Every N only steer Random and In turn.
 */
export function op2FontRandApplies(line: FxLine, w: number, s: Pick<Op2TextFxSettings, 'fontRandOn' | 'fontRandApply' | 'fontRandEvery' | 'fontRandPick'>): boolean {
  if (!s.fontRandOn || !line.big || w < 0 || w >= line.words.length) return false;
  if (s.fontRandPick === 'alternate') return true;
  if (s.fontRandApply === 'first') return w === 0;
  if (s.fontRandApply === 'last') return w === line.words.length - 1;
  return op2EveryNth(line.bigWordBase + w, s.fontRandEvery);
}

const fontCache = new WeakMap<object, { key: string; map: Map<string, string> }>();

/**
 * The face of every big word that takes one, in plan order, as `${line.index}:${w}` -> face id: a
 * hash of the seed and the word's count picks among the selected faces ('random') or they take turns
 * ('cycle'), and a face is never used for two picked words in a row (with two or more selected).
 * v22 'alternate': the two chosen faces take turns on EVERY big word (fontRandAltA first, or
 * fontRandAltB when fontRandAltStart is 'b'), so the 1st, 3rd, ... big word is one face and the 2nd,
 * 4th, ... the other — the big words themselves alternate (v22c).
 * Cached per plan and settings, so every frame (preview or export, any seek) gets the same faces.
 */
export function op2FontChoices(
  plan: FxPlan,
  s: Pick<Op2TextFxSettings, 'fontRandOn' | 'fontRandApply' | 'fontRandEvery' | 'fontRandList' | 'fontRandPick' | 'fontRandAltA' | 'fontRandAltB' | 'fontRandAltStart'> &
    Partial<Pick<Op2TextFxSettings, 'fxOrderOn' | 'fxOrderMode' | 'fxOrderStart' | 'fxOrderSteps' | 'fxOrderAlso' | 'fxOrderSeed'>>,
  seed: number,
  /** Effects pattern (op2FxOrder.ts): the settings for one line (which may switch Font changer on / off for it). */
  lineS?: (line: FxLine) => Pick<Op2TextFxSettings, 'fontRandOn' | 'fontRandApply' | 'fontRandEvery' | 'fontRandPick' | 'fontRandList' | 'fontRandAltA' | 'fontRandAltB' | 'fontRandAltStart'>
): Map<string, string> {
  const orderKey = s.fxOrderOn ? `|o${s.fxOrderMode}|${s.fxOrderStart}|${s.fxOrderAlso}|${s.fxOrderSeed}|${(s.fxOrderSteps ?? []).map((st) => `${st.effect}/${st.target}/${st.count}`).join(',')}` : '';
  const key = [s.fontRandOn, s.fontRandApply, s.fontRandEvery, s.fontRandList.join(','), s.fontRandPick, s.fontRandAltA, s.fontRandAltB, s.fontRandAltStart, seed].join('|') + orderKey;
  const hit = fontCache.get(plan);
  if (hit && hit.key === key) return hit.map;
  const map = new Map<string, string>();
  const list = s.fontRandList.filter((id) => OP2_ELEGANT_IDS.includes(id));
  const alt = op2FontAltFaces(s);
  const faces = s.fontRandPick === 'alternate' ? alt : list;
  if ((s.fontRandOn || (s.fxOrderOn && lineS)) && faces.length) {
    let prev = -1;
    let n = 0;
    for (const line of plan.lines) {
      if (!line.big) continue;
      const ls = lineS ? lineS(line) : s;
      for (let w = 0; w < line.words.length; w++) {
        if (!op2FontRandApplies(line, w, ls)) continue;
        let i: number;
        if (faces.length === 1) i = 0;
        else if (s.fontRandPick === 'alternate') i = (n + (s.fontRandAltStart === 'b' ? 1 : 0)) % 2;
        else if (s.fontRandPick === 'cycle') i = n % faces.length;
        else {
          // a random face among the others (never the previous one)
          const r = Math.floor(fxHash(seed, 9173, line.bigWordBase + w) * (prev < 0 ? faces.length : faces.length - 1));
          i = prev < 0 || r < prev ? r : r + 1;
        }
        map.set(`${line.index}:${w}`, faces[i]);
        prev = i;
        n++;
      }
    }
  }
  fontCache.set(plan, { key, map });
  return map;
}

/** First letter of every word upper case, the rest lower case (v22 Title Case; keeps apostrophes: "Don't"). */
function op2TitleCase(text: string): string {
  const lower = text.toLocaleLowerCase();
  return lower.replace(/(^|[^\p{L}\p{N}'’])(\p{L})/gu, (_m, sep: string, ch: string) => sep + ch.toLocaleUpperCase());
}
/** First letter upper case, the rest lower case (v22 Sentence case). */
function op2SentenceCase(text: string): string {
  return text.toLocaleLowerCase().replace(/\p{L}/u, (ch) => ch.toLocaleUpperCase());
}

/**
 * v22 letter case of a lyric word, shared by normal lines, big words and the changed faces:
 * 'upper' = ALL UPPERCASE, 'lower' = all lowercase, 'title' = Title Case (every word),
 * 'sentence' = Sentence case (first letter only), 'typed' (or 'none') = exactly as written.
 */
export function op2CaseText(text: string, mode: Op2WordCase | 'none'): string {
  switch (mode) {
    case 'upper':
      return text.toLocaleUpperCase();
    case 'lower':
      return text.toLocaleLowerCase();
    case 'title':
      return op2TitleCase(text);
    case 'sentence':
      return op2SentenceCase(text);
    default:
      return text;
  }
}

/** A word in a changed face, in the chosen letter case ('same' = as the big words show it). */
export function op2FontCaseText(word: string, mode: Op2FontCase, asBig: string): string {
  if (mode === 'same') return asBig;
  return op2CaseText(word, mode);
}
/**
 * The letter case a font-changed word draws in. Two faces: Face A's words take fontRandAltACase
 * (default First letter capital) and Face B's take fontRandAltBCase (default all lowercase), so the
 * two faces can be cased independently; any other pick uses the shared fontRandCase.
 */
export function op2FaceCaseOf(
  faceId: string | undefined,
  s: Pick<Op2TextFxSettings, 'fontRandPick' | 'fontRandCase' | 'fontRandAltA' | 'fontRandAltB' | 'fontRandAltACase' | 'fontRandAltBCase'>
): Op2FontCase {
  if (!faceId || s.fontRandPick !== 'alternate') return s.fontRandCase;
  const [a, b] = op2FontAltFaces(s);
  const own = faceId === a ? s.fontRandAltACase : faceId === b ? s.fontRandAltBCase : s.fontRandCase;
  // a face set to 'same' follows the shared Letter case (these faces) setting (which may itself be 'same' = as the big words)
  return own === 'same' ? s.fontRandCase : own;
}
/** A font-changed word's text on screen: its face's own letter case, or `asBig` for 'same'. */
export function op2FaceWordText(
  word: string,
  faceId: string | undefined,
  s: Pick<Op2TextFxSettings, 'fontRandPick' | 'fontRandCase' | 'fontRandAltA' | 'fontRandAltB' | 'fontRandAltACase' | 'fontRandAltBCase'>,
  asBig: string
): string {
  return op2FontCaseText(word, op2FaceCaseOf(faceId, s), asBig);
}

/**
 * The Font size % a font-changed word draws at (v22d). Two faces: Face A's words take
 * fontRandAltASize and Face B's take fontRandAltBSize, so each face has its own size (Face A bigger,
 * Face B smaller, ...); any other pick (Random / In turn), or a word in neither face, uses the shared
 * fontRandSize. (When both faces are the same face, Face A's size applies, as its letter case does.)
 */
export function op2FaceSizeOf(
  faceId: string | undefined,
  s: Pick<Op2TextFxSettings, 'fontRandPick' | 'fontRandSize' | 'fontRandAltA' | 'fontRandAltB' | 'fontRandAltASize' | 'fontRandAltBSize'>
): number {
  if (!faceId || s.fontRandPick !== 'alternate') return s.fontRandSize;
  const [a, b] = op2FontAltFaces(s);
  return faceId === a ? s.fontRandAltASize : faceId === b ? s.fontRandAltBSize : s.fontRandSize;
}

// ---- 4. Fade in text (normal lines) ---------------------------------------------------------------------

/** Does normal line `line` fade in? (every Nth normal line) */
export function op2FadeApplies(
  plan: FxPlan,
  line: FxLine,
  s: Pick<Op2TextFxSettings, 'fadeOn' | 'fadeEvery'> & Partial<Pick<Op2TextFxSettings, 'fadeKind' | 'fadePick' | 'fadePicked'>>,
): boolean {
  if (!s.fadeOn) return false;
  // v23 pattern: kind 'normal' + pick 'every' (fadeEvery) by default = as before
  return op2FxLineApplies(op2FadePattern(s), plan, line);
}
/** Fade in text's pattern (v23): the normal lines, every fadeEvery-th by default (as before). */
export function op2FadePattern(s: Partial<Pick<Op2TextFxSettings, 'fadeKind' | 'fadePick' | 'fadeEvery' | 'fadePicked'>>): Op2FxPattern {
  return { kind: s.fadeKind ?? 'normal', pick: s.fadePick ?? 'every', every: s.fadeEvery ?? 1, picked: s.fadePicked ?? [] };
}

/**
 * Word `w`'s fade at `t`: opacity a (eased 0 -> 1 from the moment the word first shows, so a word's
 * later syllables never fade again) and its rise dy (px, upward offset as a fraction of `cap`).
 */
export function op2FadeAt(line: FxLine, w: number, t: number, s: Pick<Op2TextFxSettings, 'fadeMs' | 'fadeRise'>, cap: number): { a: number; dy: number } {
  const x = (t - op2WordShownAt(line, w)) / Math.max(0.05, s.fadeMs / 1000);
  if (x >= 1) return { a: 1, dy: 0 };
  const e = easeOutCubic(x);
  return { a: smoothstep(x), dy: (1 - e) * cap * 0.12 * (s.fadeRise / 100) };
}

// ---- Previews (Style panel rows) ----------------------------------------------------------------------------

/** Settings an effect's preview lays over the saved ones: the effect on, on every line / word. */
export type Op2TextFxPreviewId = 'sweep' | 'spacing' | 'font' | 'fade' | 'ghost' | 'iris' | 'zoom' | 'band';
export function op2TextFxPreviewPatch(id: Op2TextFxPreviewId): Partial<Op2TextFxSettings> {
  switch (id) {
    case 'sweep':
      // a single-effect preview shows that effect itself: the Effects pattern is switched off in the preview patch
      return { sweepOn: true, sweepPick: 'all', sweepEvery: 1, fxOrderOn: false };
    case 'spacing':
      return { spacingOn: true, spacingKind: 'big', spacingPick: 'all', fxOrderOn: false };
    case 'font':
      // the selected faces in turn, so the preview shows the variety of the selection
      return { fontRandOn: true, fontRandApply: 'every', fontRandEvery: 1, fontRandPick: 'cycle', fxOrderOn: false };
    case 'fade':
      return { fadeOn: true, fadeKind: 'normal', fadePick: 'all', fadeEvery: 1, fxOrderOn: false };
    case 'ghost':
      return { ghostOn: true, ghostPattern: { ...OP2_FX_PATTERN_NORMAL }, fxOrderOn: false };
    case 'iris':
      return { irisOn: true, irisPattern: { ...OP2_FX_PATTERN_BOTH }, fxOrderOn: false };
    case 'zoom':
      return { zoomOn: true, zoomPattern: { kind: 'big', pick: 'all', every: 1, picked: [] }, fxOrderOn: false };
    case 'band':
      return { bandOn: true, bandPattern: { ...OP2_FX_PATTERN_NORMAL }, fxOrderOn: false };
  }
}

// ---- 5. Ghost big word (v23, reference clip 1000043260) ------------------------------------------------------
/**
 * The ghost word's look at all: is word `w` of `line` ghosted? (pattern; the default takes every normal word)
 * The ghost is the whole word in huge dim block letters behind the normal line (see the renderer).
 */
export function op2GhostApplies(line: FxLine, w: number, s: Pick<Op2TextFxSettings, 'ghostOn' | 'ghostPattern'>): boolean {
  return s.ghostOn && op2FxWordApplies(s.ghostPattern, line.big, w, line.words.length);
}

// ---- 6. Circle iris (v23, reference clip 1000043260) ---------------------------------------------------------
/**
 * The circle iris at `t`: a circle of the current colours (bg / ink) grows over the inverted ones
 * (the other colour of the combo) across the line. Null when the effect is off, the line takes no
 * iris (pattern) or `t` is outside the line.
 *
 *  - progress x = (t - line.start) / ((line.end - line.start) * irisPace / 100), clamped 0..1,
 *    reversed when irisReverse: the circle starts at irisFrom % of the frame-covering radius and
 *    reaches irisTo % over that time (linear: a steady growth, like the reference).
 *  - soft: the feathered edge, % of the radius (0 = a hard edge).
 *  - cover: the radius reaches the corner of the frame, so nothing of the inverted colours is left.
 */
export interface IrisCircle {
  cx: number;
  cy: number;
  r: number;
  rMax: number;
  soft: number;
  cover: boolean;
}
export function op2IrisAt(
  plan: FxPlan,
  line: FxLine,
  t: number,
  s: Pick<Op2TextFxSettings, 'irisOn' | 'irisPattern' | 'irisFrom' | 'irisTo' | 'irisPace' | 'irisSoft' | 'irisReverse'>,
  W: number,
  H: number,
): IrisCircle | null {
  if (!s.irisOn) return null;
  if (!op2FxLineApplies(s.irisPattern, plan, line)) return null;
  if (t < line.start || t >= line.end) return null;
  const span = Math.max(1e-3, (line.end - line.start) * Math.max(0.01, s.irisPace / 100));
  let x = clamp01((t - line.start) / span);
  if (s.irisReverse) x = 1 - x;
  const rMax = Math.hypot(W / 2, H / 2);
  const r = rMax * ((s.irisFrom + (s.irisTo - s.irisFrom) * x) / 100);
  const soft = Math.max(0, r * (s.irisSoft / 100));
  return { cx: W / 2, cy: H / 2, r, rMax, soft, cover: r - soft * 0.5 >= rMax };
}

// ---- 7. Big-word zoom burst (v23, reference clip 1000043261) -------------------------------------------------
/**
 * The zoom burst's scale of word `w` at `t`: 1 (its own size) unless the effect is on, the word is a
 * big word its pattern takes, and it is within zoomMs of first showing. Then it comes in at zoomFrom %
 * and settles to 100 %: 'out' = fast settle (ease-out cubic, the reference), 'smooth' = eased both
 * ends, 'snap' = holds huge and jumps to its own size at the half-way point.
 */
export function op2ZoomAt(
  line: FxLine,
  w: number,
  t: number,
  s: Pick<Op2TextFxSettings, 'zoomOn' | 'zoomPattern' | 'zoomFrom' | 'zoomMs' | 'zoomEase'>,
): number {
  if (!s.zoomOn || !line.big) return 1;
  if (!op2FxWordApplies(s.zoomPattern, true, w, line.words.length)) return 1;
  const dur = Math.max(0.02, s.zoomMs / 1000);
  const x = (t - op2WordShownAt(line, w)) / dur;
  if (!(x >= 0) || x >= 1) return 1;
  const from = Math.max(1, s.zoomFrom / 100);
  const e = s.zoomEase === 'snap' ? (x < 0.5 ? 0 : 1) : s.zoomEase === 'smooth' ? easeInOutCubic(x) : easeOutCubic(x);
  return 1 + (from - 1) * (1 - e);
}

// ---- 8. Band backdrop (v23, reference clip 1000043261) -------------------------------------------------------
/**
 * The band backdrop at `t`: a full-width band of the text colour across the frame, the text inside it
 * swapped to the background colour (and everything else keeps the normal colours). Null when the
 * effect is off, the line takes no band (pattern), or `t` is outside the line.
 *
 * Geometry: the band is bandHeight % of the frame height, centred bandY % from the middle; its top
 * and bottom edges wave by up to 3 % of the frame height (bandWave 100) so it reads hand-cut. In and
 * out run over bandMs: 'cut' = on at once, 'open' / 'close' = the band opens from / closes to its
 * centre line, 'wipe' / 'wipeLeft' / 'wipeRight' = it is wiped in from the left / retracted to the
 * left / retracted to the right.
 */
export interface BandRect {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  /** Wavy-edge amplitude, px (0 = straight edges). */
  wave: number;
}
export function op2BandAt(
  plan: FxPlan,
  line: FxLine,
  t: number,
  s: Pick<Op2TextFxSettings, 'bandOn' | 'bandPattern' | 'bandHeight' | 'bandY' | 'bandWave' | 'bandIn' | 'bandOut' | 'bandMs'>,
  W: number,
  H: number,
): BandRect | null {
  if (!s.bandOn) return null;
  if (!op2FxLineApplies(s.bandPattern, plan, line)) return null;
  if (t < line.start || t >= line.end) return null;
  const dur = Math.max(0.03, s.bandMs / 1000);
  const h = (H * Math.min(100, Math.max(1, s.bandHeight))) / 100;
  const cy = H / 2 + (H * s.bandY) / 100;
  let x0 = 0;
  let x1 = W;
  let y0 = cy - h / 2;
  let y1 = cy + h / 2;
  // in
  const pin = clamp01((t - line.start) / dur);
  if (s.bandIn === 'open') {
    const e = easeOutCubic(pin);
    y0 = cy - (h / 2) * e;
    y1 = cy + (h / 2) * e;
  } else if (s.bandIn === 'wipe') {
    x1 = W * easeOutCubic(pin);
  }
  // out (over the last dur of the line)
  const pout = clamp01((t - (line.end - dur)) / dur);
  if (pout > 0) {
    const e = easeInOutCubic(pout);
    if (s.bandOut === 'close') {
      y0 = cy - ((cy - y0) * (1 - e));
      y1 = cy + ((y1 - cy) * (1 - e));
    } else if (s.bandOut === 'wipeLeft') {
      x1 = Math.min(x1, W * (1 - e));
    } else if (s.bandOut === 'wipeRight') {
      x0 = Math.max(x0, W * e);
    }
  }
  if (x1 - x0 < 1 || y1 - y0 < 1) return null;
  return { x0, x1, y0, y1, wave: H * 0.03 * (Math.max(0, s.bandWave) / 100) };
}
