/**
 * "evxlyrics v2": pure (DOM-free, unit-tested) logic.
 *
 * Recreated frame by frame on reference clip 1000042462.mp4 (1920x1080, 60 fps, 18.2 s):
 *  - THREE lyric faces picked at random for every word: Coolvetica Rg (the bold grotesk of "shed",
 *    regular for small words like "on"), Arial Narrow Bold ("light", "me") and the editorial serif
 *    italic of "some" / "please" / "my girl" (Playfair Display Medium Italic, the bundled
 *    "Op2 Playfair Italic" face). Each face can be switched off in the settings (at least one stays on).
 *  - Cocoa / cream two-colour palette (dark #3C2212, light #DACAB7, text the other colour): the
 *    background hard-cuts on every word as it lands (invert by word, one frame ahead) and every
 *    0.5 s in the instrumental dots gaps.
 *  - Words are laid out in loose centred rows (greedy wrap, up to ~68 % of the width per row) with
 *    random sizes (function words smaller), a random sideways stagger per row and a small random
 *    vertical nudge per word; 1-2 word phrases are set big and centred.
 *  - A flickering word blinks off once as it lands (2 or 4 frames on, 2 or 4 off at 60 fps), enters
 *    from the right (a seeded slide that eases out in ~0.3 s) and then glides
 *    sideways at a slow constant speed (mostly left, sometimes right) until the phrase is cut.
 *  - ONE big blurred echo of the words already sung: the visible cluster scaled ~1.2x about its
 *    centre, shifted per phrase (up to ±15 % W / ±27 % H) so it is cut by the frame edges, fading
 *    in as each word lands.
 *  - Dots intro: three rounded squares ("...") with a blurred echo copy.
 *  - A tiny handle near the cluster on some phrases (watermark), same behaviour as v1.
 *
 * Everything here is a pure function of the lyrics + time, so the preview and the export match.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { hash01 } from './kennStyle';
import { buildNatPlan, natBgLight, natPhraseAt, wordIn, type NatPlan, type NatPlanSettings } from './natlusStyle';
import { EVX_PALETTES, type EvxPalette } from './evxStyle';
import { fontEpoch, isFontFamilyAvailable } from './fonts';

// ---- Settings ----------------------------------------------------------------------------------

export type Evx2Palette = EvxPalette;
export type Evx2InvertBy = 'word' | 'line';
export const EVX2_INVERT_BY: Evx2InvertBy[] = ['word', 'line'];
export type Evx2FontId = 'cool' | 'narrow' | 'serif';

/** Cocoa / cream (the reference) first, then every v1 palette. */
export const EVX2_PALETTES: Evx2Palette[] = [
  { id: 'cocoa', label: 'Cocoa / Cream (reference)', bgDark: '#3C2212', bgLight: '#DACAB7', textOnDark: '#DFCDBB', textOnLight: '#3A2211' },
  ...EVX_PALETTES,
];

export interface Evx2Settings {
  v: number;
  palette: string;
  bgDark: string;
  bgLight: string;
  textOnDark: string;
  textOnLight: string;
  /** First phrase (and the dots) start on the light colour. */
  startLight: boolean;
  /** The three lyric faces: Coolvetica Rg, Arial Narrow, the serif italic. */
  fontCoolvetica: boolean;
  fontNarrow: boolean;
  fontSerif: boolean;
  /** Word size, 100 = the reference (a big word is ~26 % of the height). */
  textSize: number;
  /** How different the word sizes are (100 = reference). */
  sizeMix: number;
  /** Air between words on a row (100 = reference). */
  spacing: number;
  /** Air between rows (100 = reference). */
  rowGap: number;
  /** How wide a row may get before wrapping (100 = reference, ~68 % of the width). */
  rowWidth: number;
  /** Random row stagger / word nudge / cluster offset (100 = reference, 0 = none). */
  posRandom: number;
  /** Word entry flicker (the reference: a short blink off 2-4 frames after the word lands). */
  flicker: boolean;
  /** Chance (0-100) that a word flickers as it lands. */
  flickerChance: number;
  /** Slow sideways glide of every word while it shows (100 = reference ~11 px/s at 1080 p). */
  glide: number;
  /** Entry slide from the right (100 = reference, up to ~24 % of the height). */
  slide: number;
  /** Slow push-in while a phrase holds (0 = none, the reference is still). */
  pushIn: number;
  /** Word fade-in, ms (the reference is 0: the word lands at once and flickers). */
  fadeMs: number;
  /** The blurred echo of the words already sung. */
  echo: boolean;
  echoBlur: number;
  echoStrength: number;
  /** Echo size, % of the cluster (120 = reference). */
  echoScale: number;
  /** Echo offset, % of the reference shift (100 = up to ±15 % W / ±27 % H per phrase). */
  echoShift: number;
  /** Auto invert: the background and the words swap light / dark. */
  autoInvert: boolean;
  /** Invert on every word as it lands (the reference) or once per lyric line. */
  invertBy: Evx2InvertBy;
  /** The background flips this many ms before a word lands. */
  flipLeadMs: number;
  /** "..." (three rounded squares) in instrumental gaps. */
  dots: boolean;
  gapMin: number;
  gapFlipSec: number;
  /** Dark vignette 0-100 (the reference has none). */
  vignette: number;
  wmText: string;
  wmShow: boolean;
  wmChance: number;
  wmFlicker: boolean;
  wmSize: number;
  seed: number;
}

export const EVX2_VERSION = 1;

export const EVX2_DEFAULTS: Evx2Settings = {
  v: EVX2_VERSION,
  palette: 'cocoa',
  bgDark: '#3C2212',
  bgLight: '#DACAB7',
  textOnDark: '#DFCDBB',
  textOnLight: '#3A2211',
  startLight: true,
  fontCoolvetica: true,
  fontNarrow: true,
  fontSerif: true,
  textSize: 100,
  sizeMix: 100,
  spacing: 100,
  rowGap: 100,
  rowWidth: 100,
  posRandom: 100,
  flicker: true,
  flickerChance: 70,
  glide: 100,
  slide: 100,
  pushIn: 0,
  fadeMs: 0,
  echo: true,
  echoBlur: 100,
  echoStrength: 85,
  echoScale: 120,
  echoShift: 100,
  autoInvert: true,
  invertBy: 'word',
  flipLeadMs: 16,
  dots: true,
  gapMin: 1.5,
  gapFlipSec: 0.5,
  vignette: 0,
  wmText: '',
  wmShow: true,
  wmChance: 0,
  wmFlicker: true,
  wmSize: 100,
  // Default seed: reproduces the reference clip's random picks for its words (my moon: grotesk,
  // my girl: serif italic, shed some light on me please: grotesk / serif / narrow / grotesk / narrow / serif).
  seed: 408144,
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

export function evx2Settings(style: Pick<LyricStyleConfig, 'evx2'> | null | undefined): Evx2Settings {
  const r = (style?.evx2 && typeof style.evx2 === 'object' ? style.evx2 : {}) as Record<string, unknown>;
  const D = EVX2_DEFAULTS;
  const palette = typeof r.palette === 'string' && (r.palette === 'custom' || EVX2_PALETTES.some((p) => p.id === r.palette)) ? r.palette : D.palette;
  return {
    v: EVX2_VERSION,
    palette,
    bgDark: hex(r.bgDark, D.bgDark),
    bgLight: hex(r.bgLight, D.bgLight),
    textOnDark: hex(r.textOnDark, D.textOnDark),
    textOnLight: hex(r.textOnLight, D.textOnLight),
    startLight: bool(r.startLight, D.startLight),
    fontCoolvetica: bool(r.fontCoolvetica, D.fontCoolvetica),
    fontNarrow: bool(r.fontNarrow, D.fontNarrow),
    fontSerif: bool(r.fontSerif, D.fontSerif),
    textSize: num(r.textSize, 40, 200, D.textSize),
    sizeMix: num(r.sizeMix, 0, 200, D.sizeMix),
    spacing: num(r.spacing, 40, 250, D.spacing),
    rowGap: num(r.rowGap, 40, 250, D.rowGap),
    rowWidth: num(r.rowWidth, 40, 150, D.rowWidth),
    posRandom: num(r.posRandom, 0, 200, D.posRandom),
    flicker: bool(r.flicker, D.flicker),
    flickerChance: num(r.flickerChance, 0, 100, D.flickerChance),
    glide: num(r.glide, 0, 200, D.glide),
    slide: num(r.slide, 0, 200, D.slide),
    pushIn: num(r.pushIn, 0, 100, D.pushIn),
    fadeMs: num(r.fadeMs, 0, 1000, D.fadeMs),
    echo: bool(r.echo, D.echo),
    echoBlur: num(r.echoBlur, 0, 300, D.echoBlur),
    echoStrength: num(r.echoStrength, 0, 100, D.echoStrength),
    echoScale: num(r.echoScale, 100, 200, D.echoScale),
    echoShift: num(r.echoShift, 0, 200, D.echoShift),
    autoInvert: bool(r.autoInvert, D.autoInvert),
    invertBy: (EVX2_INVERT_BY as unknown[]).includes(r.invertBy) ? (r.invertBy as Evx2InvertBy) : D.invertBy,
    flipLeadMs: num(r.flipLeadMs, 0, 500, D.flipLeadMs),
    dots: bool(r.dots, D.dots),
    gapMin: num(r.gapMin, 0.3, 10, D.gapMin),
    gapFlipSec: num(r.gapFlipSec, 0, 10, D.gapFlipSec),
    vignette: num(r.vignette, 0, 100, D.vignette),
    wmText: typeof r.wmText === 'string' ? r.wmText.slice(0, 64) : D.wmText,
    wmShow: bool(r.wmShow, D.wmShow),
    wmChance: num(r.wmChance, 0, 100, D.wmChance),
    wmFlicker: bool(r.wmFlicker, D.wmFlicker),
    wmSize: num(r.wmSize, 40, 250, D.wmSize),
    seed: Math.round(num(r.seed, 0, 9999999, D.seed)),
  };
}

export function evx2Colors(s: Evx2Settings): Omit<Evx2Palette, 'id' | 'label'> {
  const p = EVX2_PALETTES.find((x) => x.id === s.palette);
  if (p) return { bgDark: p.bgDark, bgLight: p.bgLight, textOnDark: p.textOnDark, textOnLight: p.textOnLight };
  return { bgDark: s.bgDark, bgLight: s.bgLight, textOnDark: s.textOnDark, textOnLight: s.textOnLight };
}

// ---- Fonts -------------------------------------------------------------------------------------

/** The grotesk: the device's Coolvetica (Rg) when it has one, else Arial (Helvetica look). */
export const EVX2_COOL_NATIVE = '"Coolvetica Rg", "Coolvetica"';
export const EVX2_COOL_FALLBACK = '"Cadence Arial", "Liberation Sans", "Arimo", Arial, sans-serif';
/** Arial Narrow (Liberation Sans Narrow is the metric-compatible bundle). */
export const EVX2_NARROW_STACK = '"Arial Narrow", "Liberation Sans Narrow", "Cadence Arial", Arial, sans-serif';
/** The reference's editorial serif italic = Playfair Display Medium Italic ("Op2 Playfair Italic", closest match of
 *  the bundled faces: reference "some" width/x-height 4.42 vs 4.01, "please" 2.74 vs 2.66, glyph overlay near-exact). */
export const EVX2_SERIF_STACK = '"Op2 Playfair Italic", "Evx2 Serif", Georgia, serif';

let coolProbe: { ep: number; ok: boolean } | null = null;

/** Does this device really draw Coolvetica (Rg)? Probed once per font generation. */
export function evx2CoolNative(): boolean {
  if (typeof document === 'undefined') return false;
  const ep = fontEpoch();
  if (coolProbe && coolProbe.ep === ep) return coolProbe.ok;
  const ok = isFontFamilyAvailable('Coolvetica Rg', ep) || isFontFamilyAvailable('Coolvetica', ep);
  coolProbe = { ep, ok };
  return ok;
}

export function evx2FontStack(font: Evx2FontId): string {
  if (font === 'serif') return EVX2_SERIF_STACK;
  if (font === 'narrow') return EVX2_NARROW_STACK;
  return evx2CoolNative() ? `${EVX2_COOL_NATIVE}, ${EVX2_COOL_FALLBACK}` : EVX2_COOL_FALLBACK;
}

/** The faces switched on, in a fixed order; all three when every switch is off. */
export function evx2FontPool(s: Pick<Evx2Settings, 'fontCoolvetica' | 'fontNarrow' | 'fontSerif'>): Evx2FontId[] {
  const out: Evx2FontId[] = [];
  if (s.fontCoolvetica) out.push('cool');
  if (s.fontNarrow) out.push('narrow');
  if (s.fontSerif) out.push('serif');
  return out.length ? out : ['cool', 'narrow', 'serif'];
}

/** The face a word gets: random from the enabled faces (seeded, so preview = export). */
export function evx2WordFont(s: Pick<Evx2Settings, 'seed' | 'fontCoolvetica' | 'fontNarrow' | 'fontSerif'>, line: number, i: number): Evx2FontId {
  const pool = evx2FontPool(s);
  const h = hash01(s.seed, line * 211 + i, 971);
  return pool[Math.min(pool.length - 1, Math.floor(h * pool.length))];
}

/**
 * Face + weight of a word. Arial Narrow and the serif are always Bold / Regular as in the
 * reference; the grotesk is Bold for the big words and Regular for the small ones when it falls
 * back to Arial (the reference's "shed" vs "on"), and Regular when real Coolvetica draws (it has
 * only one weight).
 */
export function evx2WordFace(
  s: Pick<Evx2Settings, 'seed' | 'fontCoolvetica' | 'fontNarrow' | 'fontSerif'>,
  line: number,
  i: number,
  scale: number
): { font: Evx2FontId; weight: number } {
  const font = evx2WordFont(s, line, i);
  const weight = font === 'narrow' ? 700 : font === 'serif' ? 500 : evx2CoolNative() ? 400 : scale >= 0.8 ? 700 : 400;
  return { font, weight };
}

export const EVX2_FONT_LOADS: string[] = [
  '400 48px "Coolvetica Rg"',
  '400 48px "Coolvetica"',
  '700 48px "Cadence Arial"',
  '400 48px "Cadence Arial"',
  '700 48px "Arial Narrow"',
  '700 48px "Liberation Sans Narrow"',
  '500 48px "Op2 Playfair Italic"',
];

/** CSS font descriptors to load for this style: only the faces that are switched on. */
export function evx2FontLoads(style: Pick<LyricStyleConfig, 'animationStyle' | 'evx2'> | null | undefined): string[] {
  if (!style || style.animationStyle !== 'evxlyrics-v2') return [];
  const s = evx2Settings(style);
  const out = new Set<string>();
  for (const f of evx2FontPool(s)) {
    if (f === 'cool') for (const d of EVX2_FONT_LOADS.slice(0, 4)) out.add(d);
    if (f === 'narrow') for (const d of EVX2_FONT_LOADS.slice(4, 6)) out.add(d);
    if (f === 'serif') out.add(EVX2_FONT_LOADS[6]);
  }
  return [...out];
}

// ---- Plan (phrases, flips, dots: the same timeline rules as natlusmd / evxlyrics v1) -----------

export function buildEvx2Plan(
  lines: LyricLine[],
  s: Omit<Evx2Settings, 'autoInvert' | 'invertBy'> & Partial<Pick<Evx2Settings, 'autoInvert' | 'invertBy'>>,
  durationSec = 0
): NatPlan {
  const invertOn = s.autoInvert !== false;
  const invertBy: Evx2InvertBy = s.invertBy ?? 'word';
  const like: NatPlanSettings = {
    startLight: s.startLight,
    dots: s.dots,
    gapMin: s.gapMin,
    gapFlipSec: s.gapFlipSec,
    flipLeadMs: s.flipLeadMs,
    autoInvert: invertOn,
    invertBy: invertBy === 'word' ? 'word' : 'line',
    // instrumental beat invert (beatInvert.ts): the gap symbol + beat-timed gap flips
    beatInvert: (s as NatPlanSettings).beatInvert ?? null,
    beats: (s as NatPlanSettings).beats ?? null,
  };
  return buildNatPlan(lines, like, durationSec);
}
/** Background at t: the dots intro starts on the light colour (flips before 0 are the phrase's lead, not a cut). */
export function evx2BgLight(plan: NatPlan, t: number): boolean {
  if (!plan.flips.length || plan.flips[0] >= -1e-9) return natBgLight(plan, t);
  return natBgLight({ ...plan, flips: plan.flips.filter((f) => f >= -1e-9) }, t);
}
export const evx2PhraseAt = natPhraseAt;

// ---- Measured geometry -------------------------------------------------------------------------

/** Font size of a big word at 1080 p (≈ 26 % of the height; "shed" ~262 px). */
export const EVX2_BIG = 0.26;
/** Ascent / x-height / descent per em, per face. */
export const EVX2_METRICS: Record<Evx2FontId, { asc: number; xh: number; desc: number }> = {
  cool: { asc: 0.73, xh: 0.53, desc: 0.2 },
  narrow: { asc: 0.73, xh: 0.53, desc: 0.21 },
  serif: { asc: 0.82, xh: 0.54, desc: 0.18 },
};
/** Space between two words on a row, em of their average size (reference ≈ 0.25-0.3). */
export const EVX2_WORD_GAP = 0.25;
/** Air between rows, em of the upper row's biggest word (reference ≈ 0.16). */
export const EVX2_ROW_GAP = 0.2;
/** Widest a row may get, share of the width (reference: "shed some" = 0.63 W, "light on me" = 0.59 W). */
export const EVX2_ROW_W = 0.68;
/** Row stagger / word nudge / cluster offset at Pos. random 100. */
export const EVX2_ROW_STAGGER = 0.085;
export const EVX2_WORD_NUDGE = 0.03;
export const EVX2_CLUSTER_JX = 0.03;
export const EVX2_CLUSTER_JY = 0.025;
/** Fit limits of the whole cluster (share of the frame). */
export const EVX2_FIT_W = 0.86;
export const EVX2_FIT_H = 0.8;
/** 1 / 2 word phrases are set bigger (reference: "girl" ≈ 1.37x, "please" is a normal row). */
export const EVX2_BOOST_1 = 1.5;
export const EVX2_BOOST_2 = 1.45;
export const EVX2_WM = 0.024;

export function evx2Unit(width: number, height: number): number {
  return Math.min(height, width * 0.5625);
}

const SMALL = new Set(
  "a an the and or but so of to in on at by for with from up is am are was were be i i'm im i'll i'd me my it it's its we you your our us he she his her they them this that as if oh just no not do 'cause cause too".split(' ')
);

function bareWord(text: string): string {
  return text.toLowerCase().replace(/[’`]/g, "'").replace(/[^\p{L}\p{N}']/gu, '');
}

/**
 * Relative size of a word (1 = the base size, ~26 % of the height). Reference em sizes: the long
 * words run 0.72-1.14 of the base, the short function words ("my", "on", "me") are noticeably
 * smaller, 0.52-0.82. Mix 0 makes every word the same (0.85); mix 100 is the reference spread.
 */
export function evx2WordScale(text: string, seed: number, line: number, i: number, mix: number): number {
  const b = bareWord(text);
  const j = hash01(seed, line * 41 + i, 7077);
  const m = Math.max(0, mix) / 100;
  const short = SMALL.has(b) || Array.from(b).length <= 2;
  const f = (short ? 0.72 : 1) * (0.72 + 0.42 * j);
  return Math.max(0.3, Math.min(1.6, 0.85 + (f - 0.85) * m));
}

// ---- Loose row layout --------------------------------------------------------------------------

export interface Evx2Box {
  word: number;
  text: string;
  font: Evx2FontId;
  weight: number;
  px: number;
  /** Left of the text, baseline (layout px). */
  x: number;
  y: number;
  w: number;
  asc: number;
  desc: number;
}

export interface Evx2Layout {
  boxes: Evx2Box[];
  /** Centre of the cluster's box (layout px) — the echo scales about it. */
  cx: number;
  cy: number;
  bw: number;
  bh: number;
  /** Watermark box (or null) and the word it shows with. */
  wm: Evx2Box | null;
  wmWith: number;
}

export type Evx2Measure = (text: string, px: number, font: Evx2FontId, weight: number) => number;

function hasAsc(text: string): boolean {
  return /[A-Zbdfhklt0-9'’?!]/.test(text);
}
function hasDesc(text: string): boolean {
  return /[gjpqy,;]/.test(text);
}

/**
 * Loose centred rows, as on the reference: words wrap greedily into rows (up to Row width), each
 * row is centred on the frame with a seeded sideways stagger, every word has a small seeded
 * vertical nudge, the rows stack with a gap and the whole block is centred (with a small seeded
 * offset) and scaled down only if it would not fit. Pure: the measurer is passed in.
 */
export function layoutEvx2(
  words: string[],
  opts: {
    W: number;
    H: number;
    u: number;
    s: Pick<Evx2Settings, 'textSize' | 'sizeMix' | 'spacing' | 'rowGap' | 'rowWidth' | 'posRandom' | 'seed' | 'wmText' | 'wmChance' | 'wmSize' | 'fontCoolvetica' | 'fontNarrow' | 'fontSerif'>;
    line: number;
    measure: Evx2Measure;
  }
): Evx2Layout {
  const { W, H, u, s, line, measure } = opts;
  const big = EVX2_BIG * u * (s.textSize / 100);
  const boost = words.length <= 1 ? EVX2_BOOST_1 : words.length === 2 ? EVX2_BOOST_2 : 1;
  const rand = Math.max(0, s.posRandom) / 100;
  const sp = s.spacing / 100;
  const gapK = s.rowGap / 100;
  const boxes: Evx2Box[] = words.map((text, i) => {
    const scale = evx2WordScale(text, s.seed, line, i, s.sizeMix);
    const px = big * boost * scale;
    const face = evx2WordFace(s, line, i, scale);
    const met = EVX2_METRICS[face.font];
    return {
      word: i,
      text,
      font: face.font,
      weight: face.weight,
      px,
      x: 0,
      y: 0,
      w: Math.max(1, measure(text, px, face.font, face.weight)),
      asc: px * (hasAsc(text) ? met.asc : met.xh),
      desc: px * (hasDesc(text) ? met.desc : 0.02),
    };
  });
  // greedy rows
  // 1-2 word phrases ("my moon", "my girl") are set on ONE row and centred, as in the reference;
  // longer phrases wrap at EVX2_ROW_W of the width.
  const maxRowW = W * (words.length <= 2 ? 0.92 : EVX2_ROW_W) * (s.rowWidth / 100);
  const wordGap = (a: Evx2Box, b: Evx2Box) => EVX2_WORD_GAP * sp * ((a.px + b.px) / 2);
  const rows: Evx2Box[][] = [];
  let cur: Evx2Box[] = [];
  let curW = 0;
  for (const b of boxes) {
    const g = cur.length ? wordGap(cur[cur.length - 1], b) : 0;
    if (cur.length && curW + g + b.w > maxRowW) {
      rows.push(cur);
      cur = [];
      curW = 0;
    }
    curW += (cur.length ? g : 0) + b.w;
    cur.push(b);
  }
  if (cur.length) rows.push(cur);
  // place: rows stacked from 0, each centred about W/2 with a seeded stagger.
  // Row pitch is measured from the row above's baseline (reference: 240 px and 296 px between row tops
  // for 262 px and 310 px words, i.e. ascender + ~0.2 * em), so a descender ("light" g, "please" p)
  // may dip into the ascender band of the next row exactly as in the reference.
  let prevBase = 0;
  let prevPx = 0;
  rows.forEach((row, r) => {
    let rowW = 0;
    for (let k = 0; k < row.length; k++) rowW += (k ? wordGap(row[k - 1], row[k]) : 0) + row[k].w;
    const stagger = (hash01(s.seed, line * 71 + r, 976) * 2 - 1) * EVX2_ROW_STAGGER * W * rand;
    let x = W / 2 - rowW / 2 + stagger;
    let maxAsc = 0;
    let maxPx = 0;
    for (const b of row) {
      maxAsc = Math.max(maxAsc, b.asc);
      maxPx = Math.max(maxPx, b.px);
    }
    const top = r === 0 ? 0 : prevBase + EVX2_ROW_GAP * prevPx * gapK;
    const base = top + maxAsc;
    row.forEach((b, k) => {
      if (k) x += wordGap(row[k - 1], b);
      const nudge = (hash01(s.seed, line * 97 + b.word, 933) * 2 - 1) * EVX2_WORD_NUDGE * u * rand;
      b.x = x;
      b.y = base + nudge;
      if (b.y - b.asc < top) b.y = top + b.asc;
      x += b.w;
    });
    let baseMax = -Infinity;
    for (const b of row) baseMax = Math.max(baseMax, b.y);
    prevBase = baseMax;
    prevPx = maxPx;
  });
  // centre the block on the frame (with a small seeded offset) and fit it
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
  if (!boxes.length) return { boxes, cx: W / 2, cy: H / 2, bw: 0, bh: 0, wm: null, wmWith: -1 };
  const jx = (hash01(s.seed, line, 941) * 2 - 1) * EVX2_CLUSTER_JX * W * rand;
  const jy = (hash01(s.seed, line, 942) * 2 - 1) * EVX2_CLUSTER_JY * H * rand;
  const bw0 = x1 - x0;
  const bh0 = y1 - y0;
  const fit = Math.min(1, (W * EVX2_FIT_W) / Math.max(1, bw0), (H * EVX2_FIT_H) / Math.max(1, bh0));
  const cx0 = (x0 + x1) / 2;
  const cy0 = (y0 + y1) / 2;
  const tx = W / 2 + jx;
  const ty = H / 2 + jy;
  for (const b of boxes) {
    const bx = cx0 + (b.x - cx0) * fit;
    const by = cy0 + (b.y - cy0) * fit;
    b.x = tx + (bx - cx0);
    b.y = ty + (by - cy0);
    b.px *= fit;
    b.w *= fit;
    b.asc *= fit;
    b.desc *= fit;
  }
  // watermark: tiny handle beside the block on some phrases (same rule as v1)
  let wm: Evx2Box | null = null;
  let wmWith = -1;
  const handle = s.wmText.trim();
  if (handle && hash01(s.seed, line, 921) * 100 < s.wmChance) {
    const px = EVX2_WM * u * (s.wmSize / 100);
    const met = EVX2_METRICS.cool;
    const anchor = boxes[Math.min(boxes.length - 1, Math.floor(hash01(s.seed, line, 922) * Math.min(3, boxes.length)))];
    const w = Math.max(1, measure(handle, px, 'cool', 400));
    const b: Evx2Box = {
      word: -1,
      text: handle,
      font: 'cool',
      weight: 400,
      px,
      x: anchor.x + anchor.w * (0.05 + 0.4 * hash01(s.seed, line, 923)),
      y: anchor.y - anchor.asc - px * 0.4,
      w,
      asc: px * met.asc,
      desc: px * met.desc,
    };
    const clear = 0.3;
    const touch = (a: Evx2Box, o: Evx2Box) => {
      const c = clear * Math.min(a.px, o.px);
      return a.x - c < o.x + o.w && a.x + a.w + c > o.x && a.y - a.asc - c < o.y + o.desc && a.y + a.desc + c > o.y - o.asc;
    };
    for (let k = 0; k < 20 && boxes.some((o) => touch(b, o)); k++) b.y -= px * 0.6;
    wm = b;
    wmWith = Math.max(anchor.word, Math.min(1, boxes.length - 1));
  }
  return { boxes, cx: tx, cy: ty, bw: bw0 * fit, bh: bh0 * fit, wm, wmWith };
}

// ---- Motion ------------------------------------------------------------------------------------

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x));
}
function easeOutCubic(x: number): number {
  return 1 - (1 - clamp01(x)) ** 3;
}

/** Reference sideways glide speed at 1080 p, px per second. */
export const EVX2_GLIDE_PX = 11;
/** Share of words that glide left (the rest glide right). */
export const EVX2_GLIDE_LEFT = 0.75;
/** Entry slide: biggest offset at 1080 p (share of the height), ease-out time constant (s), share of words with no slide. */
export const EVX2_SLIDE_PX = 0.24;
export const EVX2_SLIDE_TAU = 0.3;
export const EVX2_SLIDE_ZERO = 0.4;

/**
 * Slow constant sideways glide `age` s after the phrase started (px, seeded per phrase). Every word
 * of the phrase drifts together, so the gaps between the words stay put (as in the reference).
 */
export function evx2Glide(s: Pick<Evx2Settings, 'glide' | 'seed'>, line: number, _i: number, age: number, u = 1080): number {
  if (s.glide <= 0 || !(age > 0)) return 0;
  const left = hash01(s.seed, line * 173, 981) < EVX2_GLIDE_LEFT;
  const sp = EVX2_GLIDE_PX * (0.85 + 0.3 * hash01(s.seed, line * 173, 983));
  return (left ? -1 : 1) * sp * (s.glide / 100) * age * (u / 1080);
}

/** Entry slide: the word lands `age` s ago at +x offset A and eases into place (px, seeded). */
export function evx2Slide(s: Pick<Evx2Settings, 'slide' | 'seed'>, line: number, i: number, age: number, u = 1080): number {
  if (s.slide <= 0 || !(age >= 0)) return 0;
  const h = hash01(s.seed, line * 191 + i, 985);
  const a = Math.max(0, (h - EVX2_SLIDE_ZERO) / (1 - EVX2_SLIDE_ZERO));
  return EVX2_SLIDE_PX * u * a * a * (s.slide / 100) * Math.exp(-age / EVX2_SLIDE_TAU);
}

/** Slow push-in multiplier at phrase age a (0 = still, the reference). */
export function evx2Push(a: number, amount: number): number {
  return 1 + (amount / 100) * 0.04 * (1 - Math.exp(-Math.max(0, a) / 3));
}

/** Echo: strength at Echo strength 100, blur px at 720 p, scale (%), per-phrase shift limits (share of W / H). */
export const EVX2_ECHO_ALPHA = 0.65;
export const EVX2_ECHO_BLUR = 12;
export const EVX2_ECHO_SCALE = 1.2;
export const EVX2_ECHO_DX = 0.15;
export const EVX2_ECHO_DY = 0.27;
/** Echo ramp (s) after a word lands. */
export const EVX2_ECHO_RAMP = 0.25;

/** Per-phrase echo shift (px): seeded, big enough for the echo to be cut by the frame edges. */
export function evx2EchoShift(s: Pick<Evx2Settings, 'echoShift' | 'seed'>, line: number, W: number, H: number): { dx: number; dy: number } {
  const k = s.echoShift / 100;
  return {
    dx: (hash01(s.seed, line, 991) * 2 - 1) * EVX2_ECHO_DX * W * k,
    dy: (hash01(s.seed, line, 994) * 2 - 1) * EVX2_ECHO_DY * H * k,
  };
}

/** Echo opacity of a word 0..1: ramps in over EVX2_ECHO_RAMP after it lands. */
export function evx2EchoIn(start: number, t: number): number {
  if (t < start) return 0;
  return easeOutCubic((t - start) / EVX2_ECHO_RAMP);
}

/** Dots intro: three rounded squares. Size / centre spacing / corner radius as share of the height. */
export const EVX2_DOT_SIZE = 0.0444;
export const EVX2_DOT_GAP = 0.102;
export const EVX2_DOT_RADIUS = 0.167;
/** The dots' blurred echo: down-right shift (share of W / H), scale, alpha at Echo strength 100. */
export const EVX2_DOT_ECHO = { dx: 0.135, dy: 0.194, scale: 1.2, alpha: 0.5 };

/**
 * Entry flicker, measured frame by frame on the reference (60 fps): a flickering word lands on for
 * 2 or 4 frames, blinks off for 2 or 4 frames, then stays on for good (the whole blink is
 * 0.07-0.13 s). Words that do not flicker are simply on from their start.
 */
export const EVX2_FLICKER_FPS = 60;

/** On / off length of the blink in 60 fps frames for word i of a phrase; null when it does not flicker. */
export function evx2FlickerBlink(s: Pick<Evx2Settings, 'flicker' | 'flickerChance' | 'seed'>, line: number, i: number): [number, number] | null {
  if (!s.flicker) return null;
  if (!(hash01(s.seed, line * 131 + i, 135) * 100 < s.flickerChance)) return null;
  const on = hash01(s.seed, line * 131 + i, 101) < 0.5 ? 2 : 4;
  const off = hash01(s.seed, line * 131 + i, 549) < 0.5 ? 2 : 4;
  return [on, off];
}

/** Flicker level at age a (s): 1 while it shows, 0 on the blink's off frames, 1 once it is over. */
export function evx2FlickerLevel(a: number, blink: readonly [number, number] = [4, 4]): number {
  if (a < 0) return 0;
  const f = Math.floor(a * EVX2_FLICKER_FPS + 1e-6);
  return f >= blink[0] && f < blink[0] + blink[1] ? 0 : 1;
}

/** Word visibility 0..1 at time t: lands at full strength with the optional blink and fade. */
export function evx2WordVis(start: number, t: number, fadeMs: number, blink: readonly [number, number] | null): number {
  if (t < start) return 0;
  const base = wordIn({ start }, t, fadeMs);
  return blink ? base * evx2FlickerLevel(t - start, blink) : base;
}

/** Blink pattern (per 1/30 s frame) while the watermark holds: dim double image, off, dim, on. */
export const EVX2_WM_BLINK = [0.45, 0, 0, 0.45];

/** Watermark blink level at age a (s) since it appeared (same as v1). */
export function evx2WmBlink(seed: number, line: number, a: number): number {
  if (a < 0.5) return 1;
  let t0 = 0.5;
  for (let i = 0; i < 64; i++) {
    const at = t0 + 0.9 + 1.3 * hash01(seed, line * 53 + i, 961);
    const f = Math.floor((a - at) * EVX2_FLICKER_FPS + 1e-6);
    if (f < 0) return 1;
    if (f < EVX2_WM_BLINK.length) return EVX2_WM_BLINK[f];
    t0 = at;
  }
  return 1;
}
