/**
 * "evxlyrics v1": pure (DOM-free, unit-tested) logic.
 *
 * Matched frame by frame on the reference clips 1000032811 / 1000032812 (1024x576, 30 fps):
 *  - Font: a bold condensed grotesk (Helvetica Condensed look; Arial Narrow Bold / Liberation Sans
 *    Narrow Bold here), tight tracking, words as written (lower case mostly).
 *  - Two colours per song, the background flipping light / dark with a hard cut on every phrase and,
 *    inside a long phrase, on a word after a breath (about every 1-2.5 s; the cluster stays up)
 *    (pink #E3C6D8 / plum #1C1220, or paper #E6E3DE / charcoal #1A1A1D), the text the other colour.
 *  - Each phrase builds a tight PACKED cluster word by word: a new word lands right next to, under,
 *    over or as a small superscript beside a word already there ("and" tucked over "what", "were"
 *    under "what", "we?" right after "were", "hell" left of the block). Sizes vary a lot: small
 *    function words ~35 % of a big word. Nothing overlaps.
 *  - Words come in with a short fade (2-3 frames: grey, then full), no flashing.
 *  - The camera stays still: the block is placed where the full phrase will sit, so each word lands
 *    in its final spot and nothing slides.
 *  - 3D tilt (v4, matched on reference 1000032853): most phrases sit flat; every Nth lyric line (you
 *    choose 1-6) the whole cluster turns slowly in real perspective while it holds: flat when the
 *    line starts, then one smooth ease to about 24 degrees of yaw (the near side bigger) with a few
 *    degrees of roll so the rows rise toward the near side. The side alternates from one tilted line
 *    always to the same side (v5; Alternate is an option). No random angles, no per-word jolts.
 *    Settle before last word (default): the turn and the camera glide ease out and are fully at rest
 *    ~0.12 s before the line's last word appears (the references stop drifting 0.15-0.25 s before
 *    it), so the last word lands in a still cluster that holds until the next line.
 *  - Words pack tight: almost no air between neighbours ("gotyou", "isfame", "andi"), rows nearly
 *    touching.
 *  - Depth of field: two big blurred copies of the WHOLE phrase (all its words, even before they are
 *    sung) cut by the frame edges: a ~1x copy whose bottom row sits at the top-left edge and a ~1.65x
 *    copy whose top row rises from the bottom edge. A dark vignette. "..." in instrumental gaps. Watermark "@evxlyrics" tiny near the cluster on some phrases.
 *
 * Everything here is a pure function of the lyrics + time, so the preview and the export match.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { hash01 } from './kennStyle';
import { buildNatPlan, natBgLight, natPhraseAt, type NatPlan, type NatPlanSettings } from './natlusStyle';

// ---- Settings ----------------------------------------------------------------------------------

export interface EvxPalette {
  id: string;
  label: string;
  bgDark: string;
  bgLight: string;
  textOnDark: string;
  textOnLight: string;
}

export const EVX_PALETTES: EvxPalette[] = [
  { id: 'rose', label: 'Plum / Pink', bgDark: '#1C1220', bgLight: '#E3C6D8', textOnDark: '#E8CDDD', textOnLight: '#1A0F1E' },
  { id: 'paper', label: 'Charcoal / Paper', bgDark: '#1A1A1D', bgLight: '#E6E3DE', textOnDark: '#E9E6E1', textOnLight: '#141416' },
  { id: 'lilac', label: 'Ink / Lilac', bgDark: '#17142A', bgLight: '#CFC8EA', textOnDark: '#D7D1EE', textOnLight: '#120F22' },
  { id: 'sky', label: 'Navy / Sky', bgDark: '#0E1A2E', bgLight: '#C5D8EC', textOnDark: '#CFE0F0', textOnLight: '#0A1322' },
  { id: 'sage', label: 'Pine / Sage', bgDark: '#13201A', bgLight: '#C9D6C6', textOnDark: '#D2DDCF', textOnLight: '#0E1813' },
  { id: 'peach', label: 'Cocoa / Peach', bgDark: '#25160F', bgLight: '#EDCDB8', textOnDark: '#F0D5C3', textOnLight: '#1C100B' },
  { id: 'butter', label: 'Espresso / Butter', bgDark: '#1F1A12', bgLight: '#EDE3BE', textOnDark: '#F0E8C9', textOnLight: '#17130C' },
  { id: 'blush', label: 'Wine / Blush', bgDark: '#2A0E18', bgLight: '#EFCFD3', textOnDark: '#F2D7DA', textOnLight: '#200A12' },
  { id: 'mint', label: 'Deep teal / Mint', bgDark: '#0D2426', bgLight: '#C8E6DC', textOnDark: '#D2EBE2', textOnLight: '#09191B' },
  { id: 'fog', label: 'Slate / Fog', bgDark: '#1B2028', bgLight: '#D7DCE3', textOnDark: '#DEE2E8', textOnLight: '#13171D' },
  { id: 'lavender', label: 'Violet / Lavender', bgDark: '#1E1030', bgLight: '#DCCDEE', textOnDark: '#E2D5F1', textOnLight: '#160B24' },
  { id: 'sand', label: 'Black / Sand', bgDark: '#141210', bgLight: '#E2D4BC', textOnDark: '#E7DBC7', textOnLight: '#100E0C' },
  { id: 'coral', label: 'Midnight / Coral', bgDark: '#171A33', bgLight: '#F0BFAE', textOnDark: '#F3CABB', textOnLight: '#111326' },
  { id: 'ice', label: 'Abyss / Ice', bgDark: '#061826', bgLight: '#D3E9F2', textOnDark: '#DCEEF5', textOnLight: '#04111C' },
  { id: 'mauve', label: 'Aubergine / Mauve', bgDark: '#26132A', bgLight: '#D8B8CF', textOnDark: '#DEC3D6', textOnLight: '#1C0D1F' },
  { id: 'cream', label: 'Burgundy / Cream', bgDark: '#2E0B12', bgLight: '#F1E6D3', textOnDark: '#F3EBDB', textOnLight: '#22080D' },
  { id: 'olive', label: 'Olive / Linen', bgDark: '#1E1F12', bgLight: '#E5E1CC', textOnDark: '#EAE6D4', textOnLight: '#16170D' },
  { id: 'steel', label: 'Gunmetal / Silver', bgDark: '#1D2023', bgLight: '#D9DCDE', textOnDark: '#E0E3E5', textOnLight: '#151719' },
  { id: 'cherry', label: 'Black cherry / Rose', bgDark: '#22060F', bgLight: '#F1C6D2', textOnDark: '#F4D0DA', textOnLight: '#19040B' },
  { id: 'denim', label: 'Denim / Powder', bgDark: '#121D33', bgLight: '#BFCDE6', textOnDark: '#CAD6EB', textOnLight: '#0D1526' },
  { id: 'clay', label: 'Rust / Clay', bgDark: '#2B130B', bgLight: '#E5BFA5', textOnDark: '#EAC9B3', textOnLight: '#200E08' },
  { id: 'mono', label: 'Black / White', bgDark: '#101010', bgLight: '#EDEDED', textOnDark: '#F0F0F0', textOnLight: '#0E0E0E' },
];

export interface EvxSettings {
  v: number;
  palette: string;
  bgDark: string;
  bgLight: string;
  textOnDark: string;
  textOnLight: string;
  startLight: boolean;
  /** Word size, 100 = the reference (a big word is ~19 % of the height). */
  textSize: number;
  /** How tightly the words pack (100 = reference, lower = tighter). */
  spacing: number;
  /** How different the word sizes are (100 = reference). */
  sizeMix: number;
  /** 3D tilt of the phrase plane (100 = reference, 0 = flat). */
  tilt: number;
  /** Bold Arial Narrow (v1-v5 look); off = regular Arial Narrow like the reference. */
  bold: boolean;
  /** Tilt every Nth lyric line (1 = every line, 6 = every sixth). */
  tiltEvery: number;
  /** Seconds the turn takes to ease in (it starts a moment after the line's first word). */
  tiltSec: number;
  /** Which side turns towards the camera: alternate between tilted lines, or always one side. */
  tiltSide: EvxTiltSide;
  /**
   * Settle before last word (default on): the turn (and the camera glide) eases out and comes to a
   * full stop just before the line's last word appears, so the last word lands in a still cluster
   * that then holds until the next line, as in the references. Off = the older turn that keeps
   * drifting to the cut.
   */
  tiltSettle: boolean;
  /** How the camera follows the growing cluster: 0 = still, 100 = reference glide. */
  camera: number;
  /** Camera move when a word lands: 'smooth' glides (reference), 'instant' cuts, 'still' never moves. */
  cameraMode: EvxCameraMode;
  /** Word entry flicker (reference: on 2 frames, off 4, then on). The first word of a phrase always flickers. */
  flicker: boolean;
  /** Chance (0-100) that a later word in the phrase flickers too. */
  flickerChance: number;
  /** Slow push-in while a phrase holds (0 = none). */
  pushIn: number;
  /** Word fade-in, ms (the reference is ~2-3 frames). */
  fadeMs: number;
  /** Blurred echo copies at the edges. */
  echo: boolean;
  echoBlur: number;
  echoStrength: number;
  /** Dark vignette 0-100. */
  vignette: number;
  /** The background flips this many ms before a phrase's first word. */
  flipLeadMs: number;
  /** Inside a long phrase the background also flips on a word, at most every this many s (0 = only per phrase). */
  midFlipSec: number;
  /** Auto invert: the background (and the text) swap light / dark. Off = the background never flips. */
  autoInvert: boolean;
  /** Auto invert timing: 'auto' = every line plus a word after a breath in long lines (the reference),
   * 'line' = once per lyric line, 'word' = on every word as it lands. */
  invertBy: EvxInvertBy;
  dots: boolean;
  gapMin: number;
  gapFlipSec: number;
  wmText: string;
  /** Draw the watermark at all (blank text draws the creator handle; switch this off to hide it). */
  wmShow: boolean;
  wmChance: number;
  /** The watermark flickers in like a word and blinks now and then while it shows. */
  wmFlicker: boolean;
  wmSize: number;
  seed: number;
}

export type EvxInvertBy = 'auto' | 'line' | 'word';
export const EVX_INVERT_BY: EvxInvertBy[] = ['auto', 'line', 'word'];
export type EvxCameraMode = 'smooth' | 'instant' | 'still';
export type EvxTiltSide = 'alternate' | 'right' | 'left';
export const EVX_TILT_SIDES: EvxTiltSide[] = ['alternate', 'right', 'left'];
export const EVX_CAMERA_MODES: EvxCameraMode[] = ['smooth', 'instant', 'still'];

export const EVX_VERSION = 6;

export const EVX_DEFAULTS: EvxSettings = {
  v: EVX_VERSION,
  palette: 'rose',
  bgDark: '#1C1220',
  bgLight: '#E3C6D8',
  textOnDark: '#E8CDDD',
  textOnLight: '#1A0F1E',
  startLight: true,
  textSize: 100,
  spacing: 100,
  sizeMix: 100,
  tilt: 100,
  tiltEvery: 3,
  bold: false,
  tiltSec: 2.2,
  tiltSide: 'right',
  tiltSettle: true,
  camera: 100,
  cameraMode: 'smooth',
  flicker: true,
  flickerChance: 35,
  pushIn: 0,
  fadeMs: 0,
  echo: true,
  echoBlur: 100,
  echoStrength: 75,
  vignette: 45,
  flipLeadMs: 40,
  midFlipSec: 1.4,
  autoInvert: true,
  invertBy: 'auto',
  dots: true,
  gapMin: 1.5,
  gapFlipSec: 0,
  wmText: '',
  wmShow: true,
  wmChance: 45,
  wmFlicker: true,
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

export function evxSettings(style: Pick<LyricStyleConfig, 'evx'> | null | undefined): EvxSettings {
  const r = (style?.evx && typeof style.evx === 'object' ? style.evx : {}) as Record<string, unknown>;
  const D = EVX_DEFAULTS;
  // v1 saves had the camera following the words and a push-in: the reference keeps the camera still
  const old = !(typeof r.v === 'number' && r.v >= 2);
  // v2 saves had a still camera, no flicker and a fade that read as sliding
  const pre3 = !(typeof r.v === 'number' && r.v >= 3);
  // v3 saves had a random tilt on every phrase, loose spacing and weak echoes: v4 is the reference look
  const pre4 = !(typeof r.v === 'number' && r.v >= 4);
  // v4 saves alternated the tilt side between tilted lines: v5 always turns the same way
  const pre5 = !(typeof r.v === 'number' && r.v >= 5);
  const palette = typeof r.palette === 'string' && (r.palette === 'custom' || EVX_PALETTES.some((p) => p.id === r.palette)) ? r.palette : D.palette;
  return {
    v: EVX_VERSION,
    palette,
    bgDark: hex(r.bgDark, D.bgDark),
    bgLight: hex(r.bgLight, D.bgLight),
    textOnDark: hex(r.textOnDark, D.textOnDark),
    textOnLight: hex(r.textOnLight, D.textOnLight),
    startLight: bool(r.startLight, D.startLight),
    textSize: num(r.textSize, 40, 200, D.textSize),
    spacing: pre4 ? D.spacing : num(r.spacing, 40, 250, D.spacing),
    sizeMix: num(r.sizeMix, 0, 200, D.sizeMix),
    tilt: pre4 ? D.tilt : num(r.tilt, 0, 250, D.tilt),
    // v5 and older drew bold: v6 is regular Arial Narrow like the reference (Bold stays a choice)
    bold: typeof r.v === 'number' && r.v >= 6 ? bool(r.bold, D.bold) : D.bold,
    tiltEvery: Math.round(num(r.tiltEvery, 1, 6, D.tiltEvery)),
    tiltSec: num(r.tiltSec, 0.3, 6, D.tiltSec),
    tiltSide: pre5 ? D.tiltSide : typeof r.tiltSide === 'string' && (EVX_TILT_SIDES as string[]).includes(r.tiltSide) ? (r.tiltSide as EvxTiltSide) : D.tiltSide,
    // saves without the field get the settle (the fix for "it keeps tilting while the last word lands")
    tiltSettle: bool(r.tiltSettle, D.tiltSettle),
    camera: pre3 ? D.camera : num(r.camera, 0, 200, D.camera),
    cameraMode: !pre3 && typeof r.cameraMode === 'string' && (EVX_CAMERA_MODES as string[]).includes(r.cameraMode) ? (r.cameraMode as EvxCameraMode) : D.cameraMode,
    flicker: pre3 ? D.flicker : bool(r.flicker, D.flicker),
    flickerChance: num(r.flickerChance, 0, 100, D.flickerChance),
    pushIn: old ? D.pushIn : num(r.pushIn, 0, 100, D.pushIn),
    fadeMs: pre3 ? D.fadeMs : num(r.fadeMs, 0, 1000, D.fadeMs),
    echo: bool(r.echo, D.echo),
    echoBlur: num(r.echoBlur, 0, 300, D.echoBlur),
    echoStrength: pre4 ? D.echoStrength : num(r.echoStrength, 0, 100, D.echoStrength),
    vignette: num(r.vignette, 0, 100, D.vignette),
    flipLeadMs: num(r.flipLeadMs, 0, 500, D.flipLeadMs),
    midFlipSec: num(r.midFlipSec, 0, 10, D.midFlipSec),
    // saves without these fields keep the flips they always had (lines + breaths)
    autoInvert: bool(r.autoInvert, D.autoInvert),
    invertBy: (EVX_INVERT_BY as unknown[]).includes(r.invertBy) ? (r.invertBy as EvxInvertBy) : D.invertBy,
    dots: bool(r.dots, D.dots),
    gapMin: num(r.gapMin, 0.3, 10, D.gapMin),
    gapFlipSec: old ? D.gapFlipSec : num(r.gapFlipSec, 0, 10, D.gapFlipSec),
    wmText: typeof r.wmText === 'string' && r.wmText.trim() !== '@evxlyrics' ? r.wmText.slice(0, 64) : D.wmText,
    wmShow: bool(r.wmShow, D.wmShow),
    wmChance: num(r.wmChance, 0, 100, D.wmChance),
    wmFlicker: bool(r.wmFlicker, D.wmFlicker),
    wmSize: num(r.wmSize, 40, 250, D.wmSize),
    seed: Math.round(num(r.seed, 0, 99999, D.seed)),
  };
}

export function evxColors(s: EvxSettings): Omit<EvxPalette, 'id' | 'label'> {
  const p = EVX_PALETTES.find((x) => x.id === s.palette);
  if (p) return { bgDark: p.bgDark, bgLight: p.bgLight, textOnDark: p.textOnDark, textOnLight: p.textOnLight };
  return { bgDark: s.bgDark, bgLight: s.bgLight, textOnDark: s.textOnDark, textOnLight: s.textOnLight };
}

// ---- Plan (phrases, flips, dots: the same timeline rules as natlusmd) -----------------------------

export function buildEvxPlan(lines: LyricLine[], s: Omit<EvxSettings, 'autoInvert' | 'invertBy'> & Partial<Pick<EvxSettings, 'autoInvert' | 'invertBy'>>, durationSec = 0): NatPlan {
  const invertOn = s.autoInvert !== false;
  const invertBy: EvxInvertBy = s.invertBy ?? 'auto';
  const like: NatPlanSettings = {
    startLight: s.startLight,
    dots: s.dots,
    gapMin: s.gapMin,
    gapFlipSec: s.gapFlipSec,
    flipLeadMs: s.flipLeadMs,
    autoInvert: invertOn,
    invertBy: invertBy === 'word' ? 'word' : 'line',
    // instrumental beat invert (beatInvert.ts): the gap symbol + beat-timed gap flips (evxPlan fills these in)
    beatInvert: (s as NatPlanSettings).beatInvert ?? null,
    beats: (s as NatPlanSettings).beats ?? null,
  };
  const plan = buildNatPlan(lines, like, durationSec);
  // the breath flips inside long lines belong to the 'auto' (reference) timing only
  if (!invertOn || invertBy !== 'auto' || s.midFlipSec <= 0) return plan;
  const lead = s.flipLeadMs / 1000;
  const extra: number[] = [];
  for (const p of plan.phrases) {
    if (p.kind !== 'words' || p.words.length < 3) continue;
    let last = p.words[0].start;
    for (let k = 1; k < p.words.length; k++) {
      const w = p.words[k];
      const since = w.start - last;
      const pause = w.start - (p.words[k - 1].end ?? p.words[k - 1].start);
      // the reference cuts on a word that follows a breath, or once a phrase has held long enough
      const want = (pause >= 0.18 && since >= s.midFlipSec * 0.55) || since >= s.midFlipSec;
      if (want && p.end - w.start >= 0.45) {
        extra.push(Math.max(p.start, w.start - lead));
        last = w.start;
      }
    }
  }
  if (!extra.length) return plan;
  return { ...plan, flips: [...plan.flips, ...extra].sort((a, b) => a - b) };
}
export const evxBgLight = natBgLight;
export const evxPhraseAt = natPhraseAt;

// ---- Measured geometry -------------------------------------------------------------------------

/** Font size of a big word / unit ("deserve" ~108 px at 576 p). */
export const EVX_BIG = 0.3;
/** Ascent / x-height / descent of the bold narrow face per em. */
export const EVX_ASC = 0.73;
export const EVX_XH = 0.53;
export const EVX_DESC = 0.21;
/** Clear space kept between any two words (em of the smaller word). Words never touch. */
export const EVX_CLEAR = 0.012;
/**
 * Echo copies of the whole phrase, measured on reference 1000032853 (1280x720): `scale` about the
 * cluster's centre, `dx` its sideways shift (fraction of the width), and the edge it is pinned to:
 * the top copy's BOTTOM row sits at `bottomAt` of the height (cut by the top edge), the bottom copy's
 * TOP row starts at `topAt` (cut by the bottom edge). Blur in px at 720 p.
 */
export const EVX_ECHO_TOP = { scale: 1.05, dx: -0.2, bottomAt: 0.19, blur: 9 };
export const EVX_ECHO_BOT = { scale: 1.65, dx: 0.06, topAt: 0.8, blur: 12 };
/** Echo opacity at Echo strength 100. */
export const EVX_ECHO_ALPHA = 0.85;
export const EVX_ECHO_BLUR = 11;
/** Camera glide to a new centre (s). */
export const EVX_CAM_SEC = 0.42;
export const EVX_WM = 0.024;

export function evxUnit(width: number, height: number): number {
  return Math.min(height, width * 0.5625);
}

const SMALL = new Set(
  "a an the and or but so of to in on at by for with from up is am are was were be i i'm im i'll i'd me my it it's its we you your our us he she his her they them this that as if oh just no not do 'cause cause too".split(' ')
);

function bareWord(text: string): string {
  return text.toLowerCase().replace(/[’`]/g, "'").replace(/[^\p{L}\p{N}']/gu, '');
}

/** Relative size of a word (1 = big): function words small, long content words big. */
export function evxWordScale(text: string, seed: number, line: number, i: number, mix: number): number {
  const b = bareWord(text);
  const j = hash01(seed, line * 41 + i, 901);
  const m = Math.max(0, mix) / 100;
  let f: number;
  if (SMALL.has(b) || b.length <= 2) f = 0.36 + 0.16 * j;
  else {
    const len = Array.from(b).length;
    f = 0.72 + 0.3 * j + (len >= 6 ? 0.08 : 0);
  }
  // sizeMix pulls every size towards the middle (0) or pushes them apart (200)
  return Math.max(0.25, Math.min(1.3, 0.68 + (f - 0.68) * m));
}

// ---- Packed cluster layout ---------------------------------------------------------------------

export interface EvxBox {
  word: number;
  text: string;
  px: number;
  /** Left of the text, baseline (layout px). */
  x: number;
  y: number;
  w: number;
  asc: number;
  desc: number;
}

export interface EvxFrameFit {
  /** Centre of the visible words' box (layout px). */
  cx: number;
  cy: number;
  /** Scale that fits the visible words into the frame. */
  fit: number;
}

export interface EvxLayout {
  boxes: EvxBox[];
  /** Fit after k words (index k-1), so the camera can glide between them. */
  steps: EvxFrameFit[];
  /** Watermark box (or null) and the word it shows with. */
  wm: EvxBox | null;
  wmWith: number;
}

export type EvxMeasure = (text: string, px: number) => number;

function hasAsc(text: string): boolean {
  return /[A-Zbdfhklt0-9'’?!]/.test(text);
}
function hasDesc(text: string): boolean {
  return /[gjpqy,;]/.test(text);
}

/** Do two boxes come closer than the clear space? */
export function evxTouch(a: EvxBox, b: EvxBox, clear = EVX_CLEAR): boolean {
  const c = clear * Math.min(a.px, b.px);
  return a.x - c < b.x + b.w && a.x + a.w + c > b.x && a.y - a.asc - c < b.y + b.desc && a.y + a.desc + c > b.y - b.asc;
}

function bounds(boxes: EvxBox[]): { x0: number; x1: number; y0: number; y1: number } {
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
}

/**
 * Places each word against the words already there (right of / left of / under / over / tucked as a
 * superscript or subscript), choosing the spot that keeps the block most compact (about 2:1) with a
 * seeded touch of randomness. Pure: the text measurer is passed in.
 */
export function layoutEvx(
  words: string[],
  opts: { W: number; H: number; u: number; s: Pick<EvxSettings, 'textSize' | 'spacing' | 'sizeMix' | 'seed' | 'wmText' | 'wmChance' | 'wmSize'>; line: number; measure: EvxMeasure }
): EvxLayout {
  const { W, H, u, s, line, measure } = opts;
  const big = EVX_BIG * u * (s.textSize / 100);
  // the reference packs words almost touching (a hair of air beside, rows nearly kissing)
  const gapK = 0.035 * (s.spacing / 100);
  const boost = words.length <= 1 ? 1.5 : words.length === 2 ? 1.25 : 1;
  const boxes: EvxBox[] = [];
  const steps: EvxFrameFit[] = [];
  const mk = (i: number, text: string, px: number): EvxBox => ({
    word: i,
    text,
    px,
    x: 0,
    y: 0,
    w: measure(text, px),
    asc: px * (hasAsc(text) ? EVX_ASC : EVX_XH),
    desc: px * (hasDesc(text) ? EVX_DESC : 0.02),
  });
  const fitOf = (list: EvxBox[]): EvxFrameFit => {
    const b = bounds(list);
    const bw = Math.max(1, b.x1 - b.x0);
    const bh = Math.max(1, b.y1 - b.y0);
    return { cx: (b.x0 + b.x1) / 2, cy: (b.y0 + b.y1) / 2, fit: Math.min(1, (W * 0.8) / bw, (H * 0.64) / bh) };
  };
  words.forEach((text, i) => {
    const px = big * boost * evxWordScale(text, s.seed, line, i, s.sizeMix);
    const nb = mk(i, text, px);
    if (!boxes.length) {
      boxes.push(nb);
      steps.push(fitOf(boxes));
      return;
    }
    const prev = boxes[boxes.length - 1];
    const cands: Array<{ x: number; y: number; bias: number }> = [];
    for (const b of boxes) {
      const g = gapK * Math.min(b.px, nb.px);
      // next to the word just sung reads best; landing left of / over it reads backwards, so it is
      // rare (the reference does it now and then: "hell" left of "and what the")
      const recent = b === prev ? -0.4 : 0;
      // beside, on the same baseline: a narrow word space so "row seat" never reads as one word
      const gs = Math.max(g, 0.12 * (s.spacing / 100) * Math.min(b.px, nb.px));
      cands.push({ x: b.x + b.w + gs, y: b.y, bias: recent - 0.1 });
      cands.push({ x: b.x - gs - nb.w, y: b.y, bias: 0.75 });
      // under / over, aligned left, right or centred, rows almost touching
      const under = b.y + b.desc + g * 0.4 + nb.asc;
      const over = b.y - b.asc - g * 0.4 - nb.desc;
      for (const ax of [b.x, b.x + b.w - nb.w, b.x + (b.w - nb.w) / 2]) {
        // the reference stacks rows both ways ("more" over "me", "of the" under "glamorous")
        cands.push({ x: ax, y: under, bias: recent + 0.0 });
        cands.push({ x: ax, y: over, bias: recent * 0.5 + 0.15 });
      }
      // small words tuck in as a superscript / subscript against a bigger word
      if (nb.px < b.px * 0.72) {
        const sup = b.y - b.asc + nb.asc * 0.95;
        const sub = b.y;
        cands.push({ x: b.x + b.w + g * 0.5, y: sup, bias: recent - 0.25 });
        cands.push({ x: b.x - g * 0.5 - nb.w, y: sup, bias: 0.55 });
        cands.push({ x: b.x + b.w + g * 0.5, y: sub, bias: recent - 0.1 });
      }
      // a small word sung BEFORE a big one tucks in at the big word's top-left ("and" over "what")
      if (b === prev && nb.px > b.px * 1.35) {
        cands.push({ x: b.x + b.w + g * 0.4, y: b.y + (nb.asc - b.asc) * 0.35, bias: -0.3 });
      }
    }
    let best: { x: number; y: number } | null = null;
    let bestScore = Infinity;
    cands.forEach((c, ci) => {
      const t: EvxBox = { ...nb, x: c.x, y: c.y };
      if (boxes.some((o) => evxTouch(t, o))) return;
      const bb = bounds([...boxes, t]);
      const bw = bb.x1 - bb.x0;
      const bh = bb.y1 - bb.y0;
      const area = (bw * bh) / (big * big);
      const aspect = Math.abs(Math.log(bw / Math.max(1, bh) / 1.55));
      // how snugly it sits: distance to the nearest word, so it nestles in instead of floating off
      let near = Infinity;
      for (const o of boxes) {
        const gx = Math.max(0, o.x - (t.x + t.w), t.x - (o.x + o.w));
        const gy = Math.max(0, o.y - o.asc - (t.y + t.desc), t.y - t.asc - (o.y + o.desc));
        near = Math.min(near, Math.hypot(gx, gy));
      }
      const snug = near / Math.max(1, nb.px);
      const score = area * 0.16 + aspect * 1.6 + snug * 2.5 + c.bias + 0.45 * hash01(s.seed, line * 131 + i * 17 + ci, 911);
      if (score < bestScore) {
        bestScore = score;
        best = { x: c.x, y: c.y };
      }
    });
    if (!best) {
      // nothing fits snugly: a new row under everything
      const bb = bounds(boxes);
      best = { x: bb.x0, y: bb.y1 + gapK * nb.px + nb.asc };
    }
    nb.x = (best as { x: number; y: number }).x;
    nb.y = (best as { x: number; y: number }).y;
    boxes.push(nb);
    steps.push(fitOf(boxes));
  });
  // watermark: tiny handle beside the block on some phrases
  let wm: EvxBox | null = null;
  let wmWith = -1;
  const handle = s.wmText.trim();
  if (handle && boxes.length && hash01(s.seed, line, 921) * 100 < s.wmChance) {
    const px = EVX_WM * u * (s.wmSize / 100);
    const b = mk(-1, handle, px);
    b.asc = px * EVX_ASC;
    b.desc = px * EVX_DESC;
    const anchor = boxes[Math.min(boxes.length - 1, Math.floor(hash01(s.seed, line, 922) * Math.min(3, boxes.length)))];
    b.x = anchor.x + anchor.w * (0.05 + 0.4 * hash01(s.seed, line, 923));
    b.y = anchor.y - anchor.asc - px * 0.4;
    for (let k = 0; k < 20 && boxes.some((o) => evxTouch(b, o, 0.3)); k++) b.y -= px * 0.6;
    wm = b;
    wmWith = Math.max(anchor.word, Math.min(1, boxes.length - 1));
  }
  return { boxes, steps, wm, wmWith };
}

// ---- Motion ------------------------------------------------------------------------------------

export function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x));
}
export function easeOutCubic(x: number): number {
  return 1 - (1 - clamp01(x)) ** 3;
}
function easeInOut(x: number): number {
  const c = clamp01(x);
  return c * c * (3 - 2 * c);
}

/** Camera glide after a word lands (s): the reference eases out over about a second. */
export const EVX_GLIDE_SEC = 1.1;
/** How far the framing leans toward the words already sung (0 = framed on the whole phrase). */
export const EVX_FOLLOW = 0.3;

export interface EvxCam extends EvxFrameFit {
  /** Extra turn of the plane (rad) that the camera adds as words land. */
  yaw: number;
  pitch: number;
}

function easeOutQuart(x: number): number {
  return 1 - (1 - clamp01(x)) ** 4;
}

/** Camera framing once k+1 words are up (pure, seeded). */
export function evxCamTarget(lay: Pick<EvxLayout, 'steps'>, k: number, seed: number, line: number, amount: number): EvxCam {
  const st = lay.steps;
  const last = st[st.length - 1];
  const cur = st[Math.max(0, Math.min(k, st.length - 1))];
  const a = amount / 100;
  const f = EVX_FOLLOW * a;
  const deg = Math.PI / 180;
  // v4: no random per-word turns (they read as jolts); the 3D turn is the smooth per-line tilt
  void seed;
  void line;
  void deg;
  const yaw = 0;
  const pitch = 0;
  return { cx: last.cx + (cur.cx - last.cx) * f, cy: last.cy + (cur.cy - last.cy) * f, fit: last.fit, yaw, pitch };
}

/**
 * Camera at time t. 'smooth': each time a word lands the framing glides to its new target with a
 * long ease-out (no jump, no bounce); 'instant': it cuts to the new target on the word's frame;
 * 'still': framed on the whole phrase from the first word.
 */
export function evxCamera(
  lay: Pick<EvxLayout, 'steps'>,
  starts: number[],
  t: number,
  camera: number,
  mode: EvxCameraMode = 'smooth',
  seed = 1,
  line = 0,
  settleAt?: number
): EvxCam {
  const st = lay.steps;
  if (!st.length) return { cx: 0, cy: 0, fit: 1, yaw: 0, pitch: 0 };
  if (mode === 'still' || camera <= 0) {
    const l = st[st.length - 1];
    return { cx: l.cx, cy: l.cy, fit: l.fit, yaw: 0, pitch: 0 };
  }
  // Settle before last word: the glide is blended into the final framing (the whole phrase) with
  // an ease that has zero speed at both ends, so the camera is at rest from `settleAt` on and the
  // last word lands in a still frame. 'instant' keeps its cuts.
  if (mode === 'smooth' && settleAt !== undefined && Number.isFinite(settleAt)) {
    const fin = evxCamTarget(lay, st.length - 1, seed, line, camera);
    const t0 = starts[0] ?? settleAt;
    if (t >= settleAt || settleAt <= t0) return fin;
    const free = evxCamera(lay, starts, t, camera, mode, seed, line);
    const e = evxSettleCurve((t - t0) / (settleAt - t0));
    return {
      cx: free.cx + (fin.cx - free.cx) * e,
      cy: free.cy + (fin.cy - free.cy) * e,
      fit: free.fit + (fin.fit - free.fit) * e,
      yaw: free.yaw + (fin.yaw - free.yaw) * e,
      pitch: free.pitch + (fin.pitch - free.pitch) * e,
    };
  }
  let cam = evxCamTarget(lay, 0, seed, line, camera);
  for (let k = 1; k < st.length; k++) {
    const a = t - (starts[k] ?? Infinity);
    if (a < 0) break;
    const next = evxCamTarget(lay, k, seed, line, camera);
    const e = mode === 'instant' ? 1 : easeOutQuart(a / EVX_GLIDE_SEC);
    cam = {
      cx: cam.cx + (next.cx - cam.cx) * e,
      cy: cam.cy + (next.cy - cam.cy) * e,
      fit: cam.fit + (next.fit - cam.fit) * e,
      yaw: cam.yaw + (next.yaw - cam.yaw) * e,
      pitch: cam.pitch + (next.pitch - cam.pitch) * e,
    };
  }
  return cam;
}

export interface EvxTilt {
  /** Turn about the vertical axis (rad, + = right side away). */
  yaw: number;
  /** Turn about the horizontal axis (rad, + = top away). */
  pitch: number;
  /** In-plane roll (rad). */
  roll: number;
}

/** Reference tilt at 100 %: yaw (near side bigger), roll (rows rise toward the near side), pitch. */
export const EVX_TILT_YAW = 30;
export const EVX_TILT_ROLL = 5.5;
export const EVX_TILT_PITCH = 3;
/** A very long line takes at most Tilt time x this to reach the reference pose. */
export const EVX_TILT_SPAN = 2;
/** How much further than the reference pose the plane drifts after the line ends (share of the tilt). */
export const EVX_TILT_OVER = 0.25;
/**
 * Settle before last word: the cluster is at rest this many s before the line's last word appears
 * (measured on 1000032811 / 1000032812: the drift has stopped ~0.15-0.25 s before the last word).
 */
export const EVX_SETTLE_SEC = 0.12;
/** A settled turn shorter than this is scaled down (quadratically; a 1-word line stays flat), so a
 * short line turns a little instead of whipping round. */
export const EVX_SETTLE_MIN_SEC = 0.6;

/**
 * The settle ease (u = 0 first word, 1 = at rest): zero speed at the start and at the end (and no
 * snap: zero acceleration at the end too), most of the turn early, gliding to a stop.
 * f(u) = 1 - (1 - u)^3 (1 + 3u), f'(u) = 12 u (1 - u)^2.
 */
export function evxSettleCurve(u: number): number {
  const x = clamp01(u);
  return 1 - (1 - x) ** 3 * (1 + 3 * x);
}

/** When (s after the line's first word) a settled turn comes to rest, and how much of it plays. */
export function evxSettleSpan(lastAge: number, tiltSec: number): { len: number; amp: number } {
  const len = Math.min(Math.max(0.3, tiltSec), Math.max(0, lastAge) - EVX_SETTLE_SEC);
  if (!(len > 0)) return { len: 0, amp: 0 };
  return { len, amp: Math.min(1, len / EVX_SETTLE_MIN_SEC) ** 2 };
}

/** Does lyric line `line` tilt? Every Nth line, starting with the first. */
export function evxLineTilts(line: number, every: number): boolean {
  const n = Math.max(1, Math.round(every));
  return ((Math.max(0, line) % n) + n) % n === 0;
}

function smoother(x: number): number {
  const c = clamp01(x);
  return c * c * c * (c * (c * 6 - 15) + 10);
}

/**
 * The phrase plane's 3D tilt `age` s after the line's first word, measured from reference 1000032853:
 * flat on lines that do not tilt; on a tilted line the plane starts turning, imperceptibly, on the
 * first word, gathers speed (ease-in: zero speed at the start, no jolt) and keeps turning smoothly the
 * same way right up to the cut, so it never sits frozen. It reaches the reference pose as the line
 * ends (Tilt time caps how long a very long line takes) and keeps drifting a little past it.
 * Deterministic: preview and export match.
 */
export function evxTilt(
  s: Pick<EvxSettings, 'tilt' | 'tiltEvery' | 'tiltSec' | 'tiltSide'> & Partial<Pick<EvxSettings, 'tiltSettle'>>,
  line: number,
  age: number,
  lineSec = Infinity,
  /** s from the line's first word to its last word's start: with Settle before last word on, the
   * turn eases out to a full stop EVX_SETTLE_SEC before it (Tilt time caps how long it takes) and
   * holds that pose until the line is replaced. Omitted = the older turn that drifts to the cut. */
  lastAge?: number
): EvxTilt {
  const k = s.tilt / 100;
  if (k <= 0 || !evxLineTilts(line, s.tiltEvery)) return { yaw: 0, pitch: 0, roll: 0 };
  const n = Math.max(1, Math.round(s.tiltEvery));
  const nth = Math.floor(Math.max(0, line) / n);
  // + = the right side comes towards the camera
  const side = s.tiltSide === 'right' ? 1 : s.tiltSide === 'left' ? -1 : nth % 2 === 0 ? 1 : -1;
  let e: number;
  if (s.tiltSettle !== false && lastAge !== undefined && Number.isFinite(lastAge)) {
    const { len, amp } = evxSettleSpan(lastAge, s.tiltSec);
    e = len > 0 ? amp * evxSettleCurve(Math.max(0, age) / len) : 0;
  } else {
    const cap = Math.max(0.6, s.tiltSec * EVX_TILT_SPAN);
    const len = Number.isFinite(lineSec) && lineSec > 0 ? Math.min(lineSec, cap) : cap;
    e = evxTiltCurve(Math.max(0, age) / Math.max(0.3, len));
  }
  const deg = (Math.PI / 180) * k * e;
  return { yaw: -side * EVX_TILT_YAW * deg, pitch: EVX_TILT_PITCH * deg, roll: -side * EVX_TILT_ROLL * deg };
}

/**
 * The reference's turn over the line (u = 0 first word, 1 line end): starts at zero speed, gathers
 * speed and is still moving at the cut; past the end it keeps drifting at a slowing rate (capped).
 */
export function evxTiltCurve(u: number): number {
  if (u <= 0) return 0;
  if (u <= 1) return u * u * (1.6 - 0.6 * u);
  // slope at u = 1 is 1.4: carry on from there, easing out towards +EVX_TILT_OVER
  const x = u - 1;
  return 1 + EVX_TILT_OVER * (1 - Math.exp((-1.4 * x) / EVX_TILT_OVER));
}

/** Focal length of the virtual camera, as a multiple of the frame's longer side. */
export const EVX_FOCAL = 1.35;

/**
 * Real perspective projection of a point on the turned plane. (x, y) are px from the frame centre on
 * the flat plane; returns px from the frame centre on screen. The near edge grows and the far edge
 * shrinks, as a plane turned in 3D does (an affine shear cannot do that).
 */
export function evxProject(t: EvxTilt, focal: number, x: number, y: number): [number, number] {
  const cr = Math.cos(t.roll);
  const sr = Math.sin(t.roll);
  let X = x * cr - y * sr;
  let Y = x * sr + y * cr;
  let Z = 0;
  // yaw about the vertical axis (+ = right side away)
  const cy = Math.cos(t.yaw);
  const sy = Math.sin(t.yaw);
  const X1 = X * cy;
  Z = X * sy;
  X = X1;
  // pitch about the horizontal axis (+ = top away)
  const cp = Math.cos(t.pitch);
  const sp = Math.sin(t.pitch);
  const Y1 = Y * cp;
  Z += -Y * sp;
  Y = Y1;
  const d = focal / Math.max(focal * 0.2, focal + Z);
  return [X * d, Y * d];
}

/** The flat (affine) approximation of the turn: foreshortening plus roll. [a, b, c, d]. */
export function evxTiltMatrix(t: EvxTilt): [number, number, number, number] {
  const sx = Math.cos(t.yaw);
  const sy = Math.cos(t.pitch);
  const cr = Math.cos(t.roll);
  const sr = Math.sin(t.roll);
  return [cr * sx, sr * sx, -sr * sy, cr * sy];
}

/**
 * Entry flicker, measured frame by frame on the reference (30 fps): on, on, dim (~45 % with a faint
 * sideways double image), off, off, dim, then on for good. Values per frame from the word's start.
 */
export const EVX_FLICKER_FRAMES = [1, 1, 0.45, 0, 0, 0.45];
export const EVX_FLICKER_FPS = 30;

/** Does word i of a phrase flicker when it lands? The first word always does (when flicker is on). */
export function evxFlickers(s: Pick<EvxSettings, 'flicker' | 'flickerChance' | 'seed'>, line: number, i: number): boolean {
  if (!s.flicker) return false;
  if (i === 0) return true;
  return hash01(s.seed, line * 131 + i, 951) * 100 < s.flickerChance;
}

/** Flicker level at age a (s): the reference's frame pattern, 1 once it is over. */
export function evxFlickerLevel(a: number): number {
  if (a < 0) return 0;
  const f = Math.floor(a * EVX_FLICKER_FPS + 1e-6);
  return f < EVX_FLICKER_FRAMES.length ? EVX_FLICKER_FRAMES[f] : 1;
}

/** Blink pattern (per 1/30 s frame) while the watermark holds: dim double image, off, dim, on. */
export const EVX_WM_BLINK = [0.45, 0, 0, 0.45];

/**
 * Watermark blink level at age a (s) since it appeared: steady, with a short flicker every ~0.9-2.2 s
 * (seeded, so the preview and the export match). The entry flicker comes from evxWordVis.
 */
export function evxWmBlink(seed: number, line: number, a: number): number {
  if (a < 0.5) return 1;
  let t0 = 0.5;
  for (let i = 0; i < 64; i++) {
    const at = t0 + 0.9 + 1.3 * hash01(seed, line * 53 + i, 961);
    const f = Math.floor((a - at) * EVX_FLICKER_FPS + 1e-6);
    if (f < 0) return 1;
    if (f < EVX_WM_BLINK.length) return EVX_WM_BLINK[f];
    t0 = at;
  }
  return 1;
}

/** Word visibility 0..1 at time t: lands at full strength in place (no slide), with the optional flicker. */
export function evxWordVis(start: number, t: number, fadeMs: number, flicker: boolean): number {
  if (t < start) return 0;
  const base = evxWordIn(start, t, fadeMs);
  return flicker ? base * evxFlickerLevel(t - start) : base;
}

/** Word fade-in 0..1 (one smooth ramp; 0 ms = on at once). */
export function evxWordIn(start: number, t: number, fadeMs: number): number {
  if (t < start) return 0;
  if (fadeMs <= 0) return 1;
  return easeOutCubic((t - start) / (fadeMs / 1000));
}

/** Slow push-in multiplier at phrase age a. */
export function evxPush(a: number, amount: number): number {
  return 1 + (amount / 100) * 0.06 * (1 - Math.exp(-Math.max(0, a) / 3));
}
