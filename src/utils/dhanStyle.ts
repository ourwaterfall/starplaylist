/**
 * dhan lyrics v1 — settings and the screen plan (no drawing here; see dhanRenderer.ts).
 *
 * Measured frame by frame from the reference clip (a 16:9 picture, 30 fps). Fractions below are of
 * the picture's height H / width W.
 *  - intro: a flat red star on black grows from the centre (R 0.138 H, x1.4 per frame) until it
 *    covers the frame (~0.35 s);
 *  - two flat colours (#650000 / #170000) that swap on hard cuts; the type is always the other one;
 *    the whole picture flickers a little every frame (up to ~10 % darker);
 *  - long lines build word by word in a small grotesk (Coolvetica Rg; stand-in Space Grotesk, 0.114 H) and re-centre as each word lands
 *    (a ~70 ms slide), each new word blurring in over ~3 frames; two-word lines are a little bigger
 *    and keep their final layout, the last word stretching in tall for two frames ("breaking");
 *  - a line sung again comes back in CAPS on the other colour; the strong words of a CAPS line flash
 *    giant for one frame in the swapped colours ("FIGHT", "MAN");
 *  - giant words: one per screen, a condensed flared serif (Veere; stand-in Elsie Black at 50 % width), cap height
 *    0.70 H (fit to 0.92 W), dropping / rising / zooming in over ~3 frames with a motion blur; a long
 *    final word goes bigger (0.88 H) and plays with its letters (A, MAN, A, MA, A, A, A, AN);
 *  - pairs: the first word outlined on top, the second filled below rising in ("DISHES / BREAKING");
 *    the next short line slides into a band across their ghost;
 *  - stacks: top-left soft serif rows, the last word big and rising in ("I ain't / gon / STOP"), a
 *    side panel of the other colour sliding in from the right with the last word turned ("until"),
 *    then wiping the whole frame into that colour;
 *  - scatter: one short word per screen, stepping left to right, colours alternating;
 *  - "tail" lines: lead words big and bold ("i see"), the last two words giant ("POLICE", "LIGHTS");
 *  - the song ends on a ~1.8 s fade to black.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';

export const DHAN_VERSION = 3;

export interface DhanPalette {
  id: string;
  label: string;
  /** The bright colour (background of "on" screens, text on "off" screens). */
  a: string;
  /** The dark colour. */
  b: string;
}

/** 34 colour combos. The first is the reference. */
export const DHAN_PALETTES: DhanPalette[] = [
  { id: 'blood', label: 'Blood (reference)', a: '#650000', b: '#170000' },
  { id: 'crimson', label: 'Crimson', a: '#8E0B12', b: '#1A0204' },
  { id: 'wine', label: 'Wine', a: '#5A0F2C', b: '#14040A' },
  { id: 'rust', label: 'Rust', a: '#7A2A0C', b: '#180803' },
  { id: 'ember', label: 'Ember', a: '#B5370F', b: '#1E0702' },
  { id: 'tangerine', label: 'Tangerine', a: '#E0661B', b: '#2A0E02' },
  { id: 'mustard', label: 'Mustard', a: '#C9971C', b: '#221A04' },
  { id: 'lemon', label: 'Lemon', a: '#E8D84A', b: '#1D1B05' },
  { id: 'olive', label: 'Olive', a: '#5F6420', b: '#121304' },
  { id: 'moss', label: 'Moss', a: '#3D5A1E', b: '#0B1206' },
  { id: 'emerald', label: 'Emerald', a: '#0F6B3E', b: '#03150C' },
  { id: 'mint', label: 'Mint', a: '#8FD9B6', b: '#0E241A' },
  { id: 'teal', label: 'Teal', a: '#0C6466', b: '#021516' },
  { id: 'ice', label: 'Ice', a: '#BFE3F0', b: '#0B1C24' },
  { id: 'cobalt', label: 'Cobalt', a: '#1A3FA6', b: '#050C22' },
  { id: 'navy', label: 'Navy', a: '#1E2A5C', b: '#05081A' },
  { id: 'indigo', label: 'Indigo', a: '#3B1E8C', b: '#0B061F' },
  { id: 'violet', label: 'Violet', a: '#6A2C9E', b: '#140821' },
  { id: 'plum', label: 'Plum', a: '#5B1F4F', b: '#13050F' },
  { id: 'magenta', label: 'Magenta', a: '#B0186E', b: '#1F0414' },
  { id: 'bubblegum', label: 'Bubblegum', a: '#F29AC4', b: '#2B0A1B' },
  { id: 'blush', label: 'Blush', a: '#E9C3BD', b: '#2A1412' },
  { id: 'peach', label: 'Peach', a: '#F2B48C', b: '#2A140A' },
  { id: 'sand', label: 'Sand', a: '#D9C3A0', b: '#211A10' },
  { id: 'cream', label: 'Cream on ink', a: '#EFE6D2', b: '#151311' },
  { id: 'paper', label: 'Paper', a: '#F4F1EA', b: '#1B1B1B' },
  { id: 'mono', label: 'Black & white', a: '#FFFFFF', b: '#000000' },
  { id: 'graphite', label: 'Graphite', a: '#8A8A8A', b: '#141414' },
  { id: 'smoke', label: 'Smoke', a: '#4A4A4F', b: '#0E0E10' },
  { id: 'coffee', label: 'Coffee', a: '#6B4430', b: '#140C08' },
  { id: 'chocolate', label: 'Chocolate', a: '#3E2116', b: '#0D0604' },
  { id: 'acid', label: 'Acid', a: '#B6F23A', b: '#0F1A02' },
  { id: 'cyber', label: 'Cyber', a: '#21E6E0', b: '#031A1A' },
  { id: 'sunset', label: 'Sunset', a: '#F04E37', b: '#2A0A1E' },
];

/**
 * Font choices per role. The reference clip is set in Coolvetica Rg (small lines) and Veere (giant
 * words). Neither can be bundled (Coolvetica's free Typodermic licence forbids web embedding, Veere is
 * not openly licensed), so they are drawn when the device has them or the user uploads their copy (the
 * upload is aliased to the family name, see fontStore.aliasFamilyFor); until then the bundled
 * look-alike in `fallback` draws, with its own size / squeeze. An uploaded font is chosen as
 * `custom:<family>`.
 */
export interface DhanFont {
  id: string;
  label: string;
  stack: string;
  /** Families of a font the user has to install / upload: drawn when any of them is on the device. */
  needs?: string[];
  /** What draws while `needs` is missing. */
  fallback?: DhanFont;
  /** Giant words: the face's natural horizontal scale (the Squeeze slider is relative to it). */
  squeeze?: number;
  /** Lines: size multiplier (so the x-height / width match the reference at Line size 100 %). */
  scale?: number;
  /** Lines: extra letter spacing (% of the em) added to the Letter spacing slider. */
  track?: number;
  /** A single-weight face: drawn at 400 (no faux bold for the weight sliders). */
  oneWeight?: boolean;
}

const GROTESK: DhanFont = { id: 'grotesk', label: 'Space Grotesk (built in)', stack: '"Dhan Sans", "Space Grotesk", "Helvetica Neue", Arial, sans-serif' };
const INTER: DhanFont = { id: 'inter', label: 'Inter (built in)', stack: '"Dhan Inter", "Inter", "Helvetica Neue", Arial, sans-serif' };
const ONEST: DhanFont = { id: 'onest', label: 'Onest (built in)', stack: '"Onest", "Helvetica Neue", Arial, sans-serif' };
const ARIAL: DhanFont = { id: 'arial', label: 'Arial / Helvetica', stack: '"Cadence Arial", "Helvetica Neue", Arial, sans-serif' };
/** Coolvetica Rg: x-height like Space Grotesk but ~15 % narrower; measured against the reference lines. */
const COOLVETICA: DhanFont = {
  id: 'coolvetica',
  label: 'Coolvetica Rg (reference)',
  stack: `"Coolvetica Rg", "Coolvetica", ${GROTESK.stack}`,
  needs: ['Coolvetica Rg', 'Coolvetica'],
  fallback: GROTESK,
  scale: 1.2,
  track: -1.5,
  oneWeight: true,
};
const ELSIE: DhanFont = { id: 'elsie', label: 'Elsie Black (built in)', stack: '"Dhan Flare", "Elsie", Georgia, serif', squeeze: 0.5 };
const CHONBURI: DhanFont = { id: 'chonburi', label: 'Chonburi (built in)', stack: '"Dhan Flare Alt", "Chonburi", Georgia, serif', squeeze: 0.5 };
const PLAYFAIR: DhanFont = { id: 'playfair', label: 'Playfair Display (built in)', stack: '"Playfair Display", Georgia, serif', squeeze: 0.5 };
const GOTHIC: DhanFont = { id: 'gothic', label: 'League Gothic (built in)', stack: '"League Gothic", "Arial Narrow", sans-serif', squeeze: 0.5 };
const FRAUNCES: DhanFont = { id: 'fraunces', label: 'Fraunces Soft (reference look, built in)', stack: '"Dhan Soft", "Fraunces", "Cooper Black", Georgia, serif' };
/** Veere: the condensed flared serif of the giant words, drawn at its own width (no squeeze). */
const VEERE: DhanFont = { id: 'veere', label: 'Veere (reference)', stack: `"Veere", ${ELSIE.stack}`, needs: ['Veere'], fallback: ELSIE, squeeze: 1 };

export const DHAN_FLARE_FONTS: DhanFont[] = [VEERE, ELSIE, CHONBURI, PLAYFAIR, GOTHIC, { ...COOLVETICA, label: 'Coolvetica Rg', squeeze: 1, fallback: { ...GROTESK, squeeze: 0.8 } }];
export const DHAN_SOFT_FONTS: DhanFont[] = [FRAUNCES, { ...VEERE, label: 'Veere' }, ELSIE, PLAYFAIR, GROTESK, { ...COOLVETICA, label: 'Coolvetica Rg' }];
export const DHAN_SANS_FONTS: DhanFont[] = [COOLVETICA, GROTESK, INTER, ONEST, ARIAL, { ...VEERE, label: 'Veere' }];

/** The fonts the reference uses that the user has to upload (for the panel's notice). */
export const DHAN_UPLOAD_FONTS = { coolvetica: COOLVETICA, veere: VEERE };

export type DhanEntry = 'mixed' | 'drop' | 'rise' | 'zoomIn' | 'zoomOut' | 'cut';
export type DhanBuild = 'auto' | 'recenter' | 'anchored';
export type DhanCorner = 'tl' | 'tr' | 'bl' | 'br';
/** Frames taller than 16:9 (9:16, 1:1, 4:3): the 16:9 picture centred between black bars like the reference, or filling the frame. */
export type DhanFraming = 'letterbox' | 'fill';

/**
 * Every knob. Numbers are clamped to the spec below; anything missing or invalid falls back to the
 * reference default.
 */
export interface DhanSettings {
  v: number;
  seed: number;
  // ---- colours
  palette: string;
  a: string;
  b: string;
  startBright: boolean;
  // ---- whole video
  framing: DhanFraming;
  intro: boolean;
  introMs: number;
  starSize: number;
  starGrowth: number;
  introBg: string;
  cutMs: number;
  flicker: number;
  breathe: number;
  grain: number;
  push: number;
  vignette: number;
  glow: number;
  fadeOut: boolean;
  fadeMs: number;
  fadeGapMs: number;
  wmText: string;
  wmSize: number;
  wmCorner: DhanCorner;
  wmOpacity: number;
  // ---- lyrics (small lines)
  sansFont: string;
  lineSize: number;
  shortBoost: number;
  capsBoost: number;
  lineWeight: number;
  capsWeight: number;
  tracking: number;
  lineWidth: number;
  lineY: number;
  build: DhanBuild;
  recenterMs: number;
  wordInMs: number;
  wordInBlur: number;
  repeatCaps: boolean;
  repeatPrefix: boolean;
  holdMax: number;
  // ---- effect: stretch-in
  stretch: boolean;
  stretchAmt: number;
  stretchMs: number;
  // ---- effect: CAPS flash
  flash: boolean;
  flashFrames: number;
  flashMinLetters: number;
  // ---- effect: giant words
  flareFont: string;
  giant: number;
  bigSize: number;
  giantCap: number;
  giantMaxW: number;
  /** Giant words of 6+ letters are drawn this much smaller (the reference's POLICE / LIGHTS). */
  longScale: number;
  condense: number;
  giantY: number;
  entry: DhanEntry;
  entryMs: number;
  entryDist: number;
  entryZoom: number;
  motionBlur: number;
  overshoot: number;
  // ---- effect: hero word + letter play
  heroCap: number;
  heroHold: number;
  letterPlay: boolean;
  letterDelayMs: number;
  letterStepMs: number;
  letterPreview: boolean;
  letterPreviewMs: number;
  letterPop: number;
  letterFlip: boolean;
  // ---- effect: tail (bold lead + giant ending) and bold lines
  tail: number;
  bold: number;
  boldSize: number;
  // ---- effect: outlined pair + band
  pair: number;
  pairCap: number;
  outlineW: number;
  pairInMs: number;
  band: boolean;
  bandH: number;
  bandLines: boolean;
  ghostOpacity: number;
  bandInMs: number;
  // ---- effect: stack + side panel + wipe
  softFont: string;
  stack: number;
  stackSize: number;
  stackBig: number;
  stackSqueeze: number;
  stackX: number;
  stackY: number;
  stackBigCaps: boolean;
  side: boolean;
  sideW: number;
  sideInMs: number;
  wipe: boolean;
  wipeMs: number;
  // ---- effect: scatter
  scatter: number;
  scatterSize: number;
  scatterFrom: number;
  scatterTo: number;
  scatterJitter: number;
}

type Spec =
  | { k: 'n'; min: number; max: number; d: number; int?: boolean }
  | { k: 'b'; d: boolean }
  | { k: 'h'; d: string }
  | { k: 's'; max: number; d: string }
  | { k: 'e'; opts: readonly string[]; d: string }
  /** A font: one of the list's ids, or `custom:<family>` (an uploaded font). */
  | { k: 'f'; opts: readonly string[]; d: string };

const n = (min: number, max: number, d: number, int = false): Spec => ({ k: 'n', min, max, d, int });
const b = (d: boolean): Spec => ({ k: 'b', d });
const h = (d: string): Spec => ({ k: 'h', d });
const e = (opts: readonly string[], d: string): Spec => ({ k: 'e', opts, d });
const fnt = (list: DhanFont[], d: string): Spec => ({ k: 'f', opts: list.map((x) => x.id), d });

/** Ranges and reference defaults of every setting (the panel reads its slider ranges from here). */
export const DHAN_SPEC: { [K in Exclude<keyof DhanSettings, 'v' | 'palette'>]: Spec } = {
  seed: n(0, 99999, 969, true),
  a: h('#650000'),
  b: h('#170000'),
  startBright: b(true),
  framing: e(['letterbox', 'fill'], 'letterbox'),
  intro: b(true),
  introMs: n(0, 3000, 400, true),
  starSize: n(20, 300, 100),
  starGrowth: n(20, 300, 100),
  introBg: h('#000000'),
  cutMs: n(0, 400, 0, true),
  flicker: n(0, 40, 10),
  breathe: n(0, 100, 0),
  grain: n(0, 100, 6),
  push: n(0, 100, 15),
  vignette: n(0, 100, 0),
  glow: n(0, 100, 0),
  fadeOut: b(true),
  fadeMs: n(0, 6000, 1800, true),
  fadeGapMs: n(0, 3000, 130, true),
  wmText: { k: 's', max: 64, d: '' },
  wmSize: n(40, 300, 100),
  wmCorner: e(['tl', 'tr', 'bl', 'br'], 'br'),
  wmOpacity: n(0, 100, 70),
  sansFont: fnt(DHAN_SANS_FONTS, 'coolvetica'),
  lineSize: n(40, 250, 100),
  shortBoost: n(50, 250, 114),
  capsBoost: n(50, 200, 97),
  lineWeight: n(300, 900, 600, true),
  capsWeight: n(300, 900, 700, true),
  tracking: n(-10, 40, 0),
  lineWidth: n(40, 100, 96),
  lineY: n(10, 90, 50),
  build: e(['auto', 'recenter', 'anchored'], 'auto'),
  recenterMs: n(0, 600, 70, true),
  wordInMs: n(0, 600, 100, true),
  wordInBlur: n(0, 300, 100),
  repeatCaps: b(true),
  repeatPrefix: b(true),
  holdMax: n(0.2, 6, 1.6),
  stretch: b(true),
  stretchAmt: n(1, 12, 8.5),
  stretchMs: n(0, 400, 70, true),
  flash: b(true),
  flashFrames: n(0, 6, 1, true),
  flashMinLetters: n(1, 10, 3, true),
  flareFont: fnt(DHAN_FLARE_FONTS, 'veere'),
  giant: n(0, 100, 35),
  bigSize: n(40, 140, 100),
  giantCap: n(20, 95, 70),
  giantMaxW: n(40, 100, 92),
  longScale: n(50, 120, 93),
  /** % of the giant font's own width (Elsie Black, the stand-in for Veere, is drawn at 50 % of its width at 100). */
  condense: n(25, 240, 100),
  giantY: n(20, 80, 49.3),
  entry: e(['mixed', 'drop', 'rise', 'zoomIn', 'zoomOut', 'cut'], 'mixed'),
  entryMs: n(0, 600, 130, true),
  entryDist: n(0, 100, 45),
  entryZoom: n(0, 50, 18),
  motionBlur: n(0, 200, 100),
  overshoot: n(0, 100, 15),
  heroCap: n(20, 98, 88),
  heroHold: n(0.5, 10, 1.5),
  letterPlay: b(true),
  letterDelayMs: n(0, 3000, 870, true),
  letterStepMs: n(80, 2000, 300, true),
  letterPreview: b(true),
  letterPreviewMs: n(0, 1000, 200, true),
  letterPop: n(0, 30, 4),
  letterFlip: b(true),
  tail: n(0, 100, 100),
  bold: n(0, 100, 0),
  boldSize: n(40, 200, 100),
  pair: n(0, 100, 30),
  pairCap: n(15, 50, 35.4),
  outlineW: n(20, 600, 100),
  pairInMs: n(0, 600, 130, true),
  band: b(true),
  bandH: n(8, 50, 22),
  bandLines: b(true),
  ghostOpacity: n(0, 100, 100),
  bandInMs: n(0, 600, 100, true),
  softFont: fnt(DHAN_SOFT_FONTS, 'fraunces'),
  stack: n(0, 100, 22),
  stackSize: n(40, 200, 100),
  stackBig: n(40, 200, 100),
  stackSqueeze: n(50, 120, 81),
  stackX: n(0, 30, 4.7),
  stackY: n(0, 40, 8),
  stackBigCaps: b(true),
  side: b(true),
  sideW: n(8, 40, 18),
  sideInMs: n(0, 600, 70, true),
  wipe: b(true),
  wipeMs: n(0, 600, 100, true),
  scatter: n(0, 100, 30),
  scatterSize: n(40, 250, 100),
  scatterFrom: n(0, 100, 15.5),
  scatterTo: n(0, 100, 82),
  scatterJitter: n(0, 20, 2),
};

export const DHAN_DEFAULTS: DhanSettings = (() => {
  const o: Record<string, unknown> = { v: DHAN_VERSION, palette: 'blood' };
  for (const [k, sp] of Object.entries(DHAN_SPEC)) o[k] = sp.d;
  return o as unknown as DhanSettings;
})();

const HEX = /^#[0-9a-fA-F]{6}$/;

function parse(sp: Spec, v: unknown): unknown {
  switch (sp.k) {
    case 'n': {
      const x = typeof v === 'number' && Number.isFinite(v) ? v : sp.d;
      const c = Math.min(sp.max, Math.max(sp.min, x));
      return sp.int ? Math.round(c) : c;
    }
    case 'b':
      return typeof v === 'boolean' ? v : sp.d;
    case 'h':
      return typeof v === 'string' && HEX.test(v) ? v.toUpperCase() : sp.d;
    case 's':
      return typeof v === 'string' ? v.slice(0, sp.max) : sp.d;
    case 'e':
      return typeof v === 'string' && sp.opts.includes(v) ? v : sp.d;
    case 'f':
      return typeof v === 'string' && (sp.opts.includes(v) || /^custom:[^"]{1,80}$/.test(v)) ? v : sp.d;
  }
}

/** v1 defaults: a v1 save holding exactly these values never touched them, so it takes the v2 look. */
const V1_DEFAULTS: Record<string, unknown> = {
  // v1's default layout seed: the screens it picked no longer exist, and kept as is it laid the song
  // out nothing like the reference (other words giant, other screen kinds)
  seed: 7,
  textSize: 100,
  bigSize: 100,
  giant: 55,
  pair: 30,
  stack: 22,
  scatter: 30,
  blurMs: 110,
  motionBlur: 70,
  push: 45,
  breathe: 45,
  grain: 18,
  glow: 35,
};

/** v1 → v2: renamed keys carry over, untouched v1 defaults move to the new reference look. */
function migrateV1(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(raw)) {
    if (k in V1_DEFAULTS && V1_DEFAULTS[k] === val) continue; // untouched: new default
    out[k] = val;
  }
  if (typeof out.textSize === 'number') out.lineSize = out.textSize;
  if (typeof out.blurMs === 'number') out.wordInMs = out.blurMs;
  if (typeof out.motionBlur === 'number') out.motionBlur = (out.motionBlur as number) * (100 / 70);
  delete out.textSize;
  delete out.blurMs;
  // v1's reference reds were #640000 / #140000 (same combo id); a v1 custom pair is kept as is.
  return out;
}

/**
 * v2 → v3 (the real reference fonts): a save still on v2's default fonts (Space Grotesk lines, Elsie
 * Black giants) moves to Coolvetica Rg / Veere; a font the user picked is kept. v2's Squeeze was an
 * absolute width (default 50 %); v3's is relative to the font's own width, and every v2 giant font is
 * drawn at 50 % of its width in v3, so a changed squeeze keeps its look (60 → 120) and the untouched
 * default goes to the new 100.
 */
function migrateV2(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...raw };
  if (out.sansFont === 'grotesk') delete out.sansFont;
  if (out.flareFont === 'elsie') delete out.flareFont;
  if (typeof out.condense === 'number') {
    if (out.condense === 50) delete out.condense;
    else out.condense = (out.condense as number) / 0.5;
  }
  return out;
}

function migrate(raw: Record<string, unknown>): Record<string, unknown> {
  const v = typeof raw.v === 'number' ? raw.v : 1;
  let r = raw;
  if (v < 2) r = migrateV1(r);
  if (v < 3) r = migrateV2(r);
  return r;
}

export function dhanSettings(style: Partial<LyricStyleConfig> | null | undefined): DhanSettings {
  const src = (style as { dhan?: unknown } | null | undefined)?.dhan;
  const r = migrate(src && typeof src === 'object' ? (src as Record<string, unknown>) : {});
  const o: Record<string, unknown> = { v: DHAN_VERSION };
  o.palette = typeof r.palette === 'string' && (r.palette === 'custom' || DHAN_PALETTES.some((p) => p.id === r.palette)) ? r.palette : 'blood';
  for (const [k, sp] of Object.entries(DHAN_SPEC)) o[k] = parse(sp, r[k]);
  const s = o as unknown as DhanSettings;
  if (s.scatterTo < s.scatterFrom) [s.scatterFrom, s.scatterTo] = [s.scatterTo, s.scatterFrom];
  return s;
}

export function dhanColors(s: DhanSettings): { a: string; b: string } {
  if (s.palette === 'custom') return { a: s.a, b: s.b };
  const p = DHAN_PALETTES.find((x) => x.id === s.palette) ?? DHAN_PALETTES[0];
  return { a: p.a, b: p.b };
}

export function dhanFontStack(list: DhanFont[], id: string): string {
  return dhanFontEntry(list, id).stack;
}

/** The list entry for a font setting (an uploaded `custom:<family>` gets an entry of its own). */
export function dhanFontEntry(list: DhanFont[], id: string): DhanFont {
  if (id.startsWith('custom:')) {
    const fam = id.slice(7).replace(/"/g, '');
    const base = list.find((x) => !x.needs) ?? list[0];
    return { id, label: fam, stack: `"${fam}", ${base.stack}`, needs: [fam], fallback: base, squeeze: 1 };
  }
  return list.find((f) => f.id === id) ?? list[0];
}

/** What a font slot really draws with now. */
export interface DhanFace {
  stack: string;
  squeeze: number;
  scale: number;
  track: number;
  oneWeight: boolean;
  /** The chosen font is missing and its stand-in draws. */
  missing: boolean;
}

/**
 * Resolves a font setting against what the device has (`has(family)`): the chosen font with its own
 * metrics, or, when it needs an upload that is not there, its bundled stand-in with the stand-in's.
 */
export function dhanFace(list: DhanFont[], id: string, has: (family: string) => boolean): DhanFace {
  const want = dhanFontEntry(list, id);
  const missing = !!want.needs && !want.needs.some((fam) => has(fam));
  const f = missing && want.fallback ? want.fallback : want;
  return { stack: f.stack, squeeze: f.squeeze ?? 1, scale: f.scale ?? 1, track: f.track ?? 0, oneWeight: !!f.oneWeight, missing };
}

// ---- plan ---------------------------------------------------------------------------------------------

export type DhanKind = 'small' | 'band' | 'scatter' | 'giant' | 'pair' | 'stack' | 'bold' | 'blank';

export interface DhanWord {
  text: string;
  start: number;
  end: number;
}

export interface DhanScreen {
  kind: DhanKind;
  start: number;
  end: number;
  /** Index into the lyric lines (-1 for blank). */
  line: number;
  /** The words of this screen's group (a line, or a tail's lead words). */
  words: DhanWord[];
  /** The word this screen adds (index into words). */
  word: number;
  /** On the bright colour (dark type). */
  bright: boolean;
  /** Shown in CAPS (a repeated line). */
  upper: boolean;
  /** Giant entry. */
  entry: Exclude<DhanEntry, 'mixed'>;
  /** small: keep the final layout (true) or re-centre as words land. */
  anchored?: boolean;
  /** small: the last word stretches in. */
  stretch?: boolean;
  /** small (CAPS): this word flashes giant for a frame. */
  flash?: boolean;
  /** giant: the big held final word (bigger, letter play). */
  hero?: boolean;
  /** scatter: centre of the word as fractions of the frame. */
  x?: number;
  y?: number;
  /** stack: the word turned in the side panel (index into words), -1 for none. */
  side?: number;
  /** stack: wipe into the other colour at the end. */
  wipe?: boolean;
  /** band: the pair's words drawn as a ghost behind the band. */
  ghost?: DhanWord[];
}

export interface DhanPlan {
  screens: DhanScreen[];
  /** When the first screen starts (the intro runs before it). */
  first: number;
}

/** Stable 0..1 hash. */
export function dhanHash(seed: number, i: number, salt: number): number {
  let x = (seed * 374761393 + i * 668265263 + salt * 2147483647) | 0;
  x = Math.imul(x ^ (x >>> 13), 1274126177);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}

function wordsOf(l: LyricLine): DhanWord[] {
  const ws = Array.isArray(l.words) && l.words.length ? l.words : null;
  if (ws) {
    return ws
      .map((w) => ({ text: String(w.text ?? '').trim(), start: Number(w.start), end: Number(w.end) }))
      .filter((w) => w.text && Number.isFinite(w.start) && Number.isFinite(w.end));
  }
  const parts = String(l.text ?? '').trim().split(/\s+/).filter(Boolean);
  const s = Number(l.start);
  const e2 = Math.max(s + 0.1, Number(l.end));
  const step = (e2 - s) / Math.max(1, parts.length);
  return parts.map((text, i) => ({ text, start: s + i * step, end: s + (i + 1) * step }));
}

const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9' ]/g, '').replace(/\s+/g, ' ').trim();
export const dhanLetters = (t: string) => t.replace(/[^A-Za-z0-9]/g, '');

/** Is `key` a repeat of the previous line: the same words, or (prefix mode) one starting the other (3+ words). */
export function dhanIsRepeat(key: string, prev: string, prefix: boolean): boolean {
  if (!key || !prev) return false;
  if (key === prev) return true;
  if (!prefix) return false;
  const a = key.split(' ');
  const p = prev.split(' ');
  const k = Math.min(a.length, p.length);
  if (k < 3) return false;
  for (let i = 0; i < k; i++) if (a[i] !== p[i]) return false;
  return true;
}

/** The reference's run of entries (ALL, NIGHT, POLICE, LIGHTS, MAN), then a rise. */
const ENTRIES: Array<Exclude<DhanEntry, 'mixed' | 'cut'>> = ['zoomIn', 'drop', 'zoomIn', 'zoomOut', 'drop', 'rise'];

export function buildDhanPlan(lines: LyricLine[], s: DhanSettings, duration: number): DhanPlan {
  const screens: DhanScreen[] = [];
  const valid = (Array.isArray(lines) ? lines : []).filter((l) => l && Number.isFinite(Number(l.start)));
  let last: boolean | null = null;
  let prevKey = '';
  let prevUpper = false;
  let lastPair: { words: DhanWord[]; bright: boolean } | null = null;
  let entryCount = 0;
  const pickEntry = (i: number, k: number): Exclude<DhanEntry, 'mixed'> => {
    if (s.entry !== 'mixed') return s.entry;
    const r = dhanHash(s.seed, i * 31 + k, 9);
    // mostly in turn (the reference never repeats an entry back to back), now and then a random one
    const e2 = r < 0.85 ? ENTRIES[entryCount % ENTRIES.length] : ENTRIES[Math.floor(r * 97) % ENTRIES.length];
    entryCount++;
    return e2;
  };

  valid.forEach((l, i) => {
    const words = wordsOf(l);
    if (!words.length) return;
    const next = valid[i + 1];
    const nextStart = next ? Number(next.start) : duration > 0 ? duration : words[words.length - 1].end + 2;
    const lineEnd = Math.max(words[words.length - 1].end, Number(l.end) || 0);
    const hr = (salt: number) => dhanHash(s.seed, i, salt);
    const N = words.length;
    const lens = words.map((w) => dhanLetters(w.text).length);
    const maxLen = Math.max(...lens);

    const key = norm(l.text || words.map((w) => w.text).join(' '));
    const repeat = s.repeatCaps && dhanIsRepeat(key, prevKey, s.repeatPrefix);
    const upper = repeat && N >= 4 ? !prevUpper : false;

    // a held final word (the song's last long word, or any word held past heroHold) goes big and plays
    const finalHeld = words[N - 1].end - words[N - 1].start;
    const heroLast = N === 1 && (finalHeld >= s.heroHold || (!next && nextStart - words[0].start >= s.heroHold));
    let holdTo = Math.max(lineEnd, Math.min(nextStart, lineEnd + s.holdMax));
    if (heroLast) holdTo = Math.max(lineEnd, nextStart);

    let kind: DhanKind;
    const tailOk = N >= 3 && N <= 4 && lens[N - 1] >= 4 && lens[N - 2] >= 4 && lens.slice(0, N - 2).every((x) => x <= 3);
    if (lastPair && s.band && N <= 2) kind = 'band';
    else if (repeat && N >= 4) kind = 'small';
    else if (N === 1) kind = 'giant';
    else if (N === 2) {
      const r = hr(1) * 100;
      if (r < s.giant) kind = 'giant';
      else if (r < s.giant + s.pair && Math.min(...lens) >= 3) kind = 'pair';
      else if (r < s.giant + s.pair + s.bold) kind = 'bold';
      else kind = 'small';
    } else if (tailOk && hr(4) * 100 < s.tail) kind = 'bold'; // lead words bold, the tail giant (below)
    else if (N >= 3 && N <= 6 && maxLen <= 8 && hr(2) * 100 < s.scatter) kind = 'scatter';
    else if (N >= 4 && N <= 6 && hr(3) * 100 < s.stack) kind = 'stack';
    else kind = 'small';

    // a stack that wipes does it as its last word ends (then the wiped colour holds)
    if (kind === 'stack' && s.wipe && s.side && N >= 5) holdTo = lineEnd;
    const band = kind === 'band' ? lastPair : null;
    const base = band ? band.bright : last === null ? s.startBright : !last;
    const endOf = (k: number) => (k + 1 < N ? words[k + 1].start : holdTo);
    const common = { line: i, upper, entry: 'cut' as Exclude<DhanEntry, 'mixed'> };

    if (kind === 'giant' || kind === 'scatter') {
      let bb = base;
      words.forEach((w, k) => {
        if (endOf(k) - w.start < 0.02) return;
        const x = kind === 'scatter' ? s.scatterFrom / 100 + ((s.scatterTo - s.scatterFrom) / 100) * (N > 1 ? Math.pow(k / (N - 1), 0.75) : 0.5) + (dhanHash(s.seed, i * 17 + k, 5) - 0.5) * 2 * (s.scatterJitter / 100) : undefined;
        const y = kind === 'scatter' ? 0.5 + (dhanHash(s.seed, i * 17 + k, 6) - 0.5) * (s.scatterJitter / 100) : undefined;
        const hero = kind === 'giant' && heroLast && k === N - 1;
        screens.push({ ...common, kind, start: w.start, end: endOf(k), words, word: k, bright: bb, entry: kind === 'giant' ? pickEntry(i, k) : 'cut', hero, x, y });
        last = bb;
        bb = !bb;
      });
    } else if (kind === 'bold' && N >= 3) {
      // tail: lead words bold, the last two words giant (the first on the same colour)
      const lead = words.slice(0, N - 2);
      lead.forEach((w, k) => {
        const end = k + 1 < lead.length ? lead[k + 1].start : words[N - 2].start;
        if (end - w.start < 0.02) return;
        screens.push({ ...common, kind: 'bold', start: w.start, end, words: lead, word: k, bright: base, anchored: true });
      });
      let bb = base;
      for (let k = N - 2; k < N; k++) {
        if (endOf(k) - words[k].start < 0.02) continue;
        screens.push({ ...common, kind: 'giant', start: words[k].start, end: endOf(k), words, word: k, bright: bb, entry: pickEntry(i, k) });
        last = bb;
        bb = !bb;
      }
    } else {
      const side = kind === 'stack' && s.side && N >= 5 ? N - 1 : -1;
      const anchored = s.build === 'anchored' || (s.build === 'auto' && N <= 2);
      const stretch = kind === 'small' && s.stretch && anchored && N === 2 && !upper;
      words.forEach((w, k) => {
        if (endOf(k) - w.start < 0.02) return;
        const flash = kind === 'small' && upper && s.flash && s.flashFrames > 0 && k > 0 && k < N - 1 && lens[k] >= s.flashMinLetters;
        screens.push({
          ...common,
          kind,
          start: w.start,
          end: endOf(k),
          words,
          word: k,
          bright: base,
          anchored,
          ...(stretch && k === N - 1 ? { stretch: true } : {}),
          ...(flash ? { flash: true } : {}),
          ...(kind === 'stack' ? { side, wipe: s.wipe && side >= 0 } : {}),
          ...(band ? { ghost: band.words } : {}),
        });
      });
      // (a stack that wipes ends on the other colour, which is where the next line flips to anyway)
      last = base;
    }
    lastPair = kind === 'pair' ? { words, bright: base } : null;
    prevKey = key;
    prevUpper = upper;

    // a long gap after the line: hold the colour, no type
    if (nextStart - holdTo > 0.05) {
      const prev = screens[screens.length - 1];
      const wiped = prev?.kind === 'stack' && prev.wipe;
      screens.push({ kind: 'blank', start: holdTo, end: nextStart, line: -1, words: [], word: 0, bright: wiped ? !prev.bright : prev?.bright ?? base, upper: false, entry: 'cut' });
    }
  });
  screens.sort((x, y) => x.start - y.start);
  return { screens, first: screens.length ? screens[0].start : Infinity };
}

/** The screen showing at t (the last one started), or -1. */
export function dhanScreenAt(plan: DhanPlan, t: number): number {
  let lo = 0;
  let hi = plan.screens.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (plan.screens[mid].start <= t) {
      best = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return best;
}

export interface DhanLetterStep {
  /** Letters shown: word.slice(from, to). */
  from: number;
  to: number;
  /** Colours swapped on this step. */
  flip: boolean;
  /** Step number (0 = the whole word) and when this step began (s, relative to the word start). */
  step: number;
  since: number;
}

/**
 * A held hero word plays with its letters. Optional preview of the middle letter first, then the whole
 * word for `letterDelayMs`, then every `letterStepMs`: middle (swapped) → front pair → middle (swapped)
 * → middle → middle (swapped) → back pair, held (MAN: A, MAN, A, MA, A, A, A, AN).
 */
export function dhanLetterPlay(word: string, age: number, s: Pick<DhanSettings, 'letterPlay' | 'letterDelayMs' | 'letterStepMs' | 'letterPreview' | 'letterPreviewMs' | 'letterFlip'>): DhanLetterStep {
  const L = word.length;
  const whole: DhanLetterStep = { from: 0, to: L, flip: false, step: 0, since: 0 };
  if (!s.letterPlay || L < 2) return whole;
  const mid = Math.floor((L - 1) / 2);
  const pre = s.letterPreview ? s.letterPreviewMs / 1000 : 0;
  if (age < pre) return { from: mid, to: mid + 1, flip: false, step: -1, since: 0 };
  const delay = pre + s.letterDelayMs / 1000;
  if (age < delay) return { ...whole, since: pre };
  const st = s.letterStepMs / 1000;
  const k = Math.floor((age - delay) / st);
  const pattern: Array<[number, number, boolean]> = [
    [mid, mid + 1, true],
    [0, Math.max(2, mid + 1), false],
    [mid, mid + 1, true],
    [mid, mid + 1, false],
    [mid, mid + 1, true],
    [Math.min(mid, L - 2), L, false],
  ];
  const [from, to, flip] = pattern[Math.min(k, pattern.length - 1)];
  return { from, to, flip: flip && s.letterFlip, step: Math.min(k, pattern.length - 1) + 1, since: delay + Math.min(k, pattern.length - 1) * st };
}

/** Entry progress 0..1 over `ms`. */
export function dhanEnter(age: number, ms: number): number {
  if (ms <= 0) return 1;
  return Math.max(0, Math.min(1, age / (ms / 1000)));
}

export const easeOutQuad = (x: number) => 1 - Math.pow(1 - Math.max(0, Math.min(1, x)), 2);
export const smoothstep = (x: number) => {
  const c = Math.max(0, Math.min(1, x));
  return c * c * (3 - 2 * c);
};
export const easeOutCubic = (x: number) => 1 - Math.pow(1 - Math.max(0, Math.min(1, x)), 3);
export const easeInCubic = (x: number) => Math.pow(Math.max(0, Math.min(1, x)), 3);

/** Intro star radius (fraction of H) at t: R0 = 0.138 H, growing ~x1.4 per frame after a soft start. */
export function dhanStarRadius(t: number, s: Pick<DhanSettings, 'starSize' | 'starGrowth'>): number {
  const r0 = 0.138 * (s.starSize / 100);
  const k = 10.1 * (s.starGrowth / 100);
  return r0 * Math.exp(k * Math.max(0, t - 0.023));
}
