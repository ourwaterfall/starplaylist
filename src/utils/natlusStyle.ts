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
 *  - Motion (v2, tracked word by word with OpenCV on all four clips): every word keeps gliding in a
 *    straight line for as long as it is on screen, at a constant ~9-11 px/s at 720 p (median; 7-28
 *    px/s across the clips), mostly sideways (left or right, ~75 %), sometimes up or down. Words of
 *    one row usually share a direction while other rows go the other way, so the cluster slowly
 *    pulls apart. No zoom, no rotation (width change < 0.3 px/s).
 *  - Entry: a word does not fade, it snaps in. It slides out from behind an invisible edge along
 *    its direction (offset ~15-35 px at 720 p, decaying with a ~0.07 s time constant, the part
 *    still behind the edge clipped away) and strobes over the first 4-5 frames at 30 fps
 *    (half / full / off / half / full, a few patterns). Long words come in by syllables ("cour" ->
 *    "courtney").
 *  - Phrase change: a hard cut (old cluster gone, new words in the same frame). The background flips
 *    ~0.05 s before a phrase's first word, with a hard cut, and the text always takes the other colour.
 *  - Echo: two blurred copies of the cluster sit at (+25.8 % W, +50.7 % H) and (-35.5 % W, -44 % H),
 *    so a piece of the phrase peeks in blurred at the top and bottom edges (depth of field).
 *  - At the end of a phrase it fades out over ~0.25 s, then the next phrase cuts in on the other
 *    background. Instrumental gaps show three small dots "...".
 *  - Watermark "@natlusmd": small, next to the cluster at a random spot, on some phrases only,
 *    appearing with the phrase's second word and fading with it.
 *
 * Everything here is a pure function of the lyrics + time, so the preview and the export match.
 */
import { syllableSteps } from './syllableTiming';
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { gapBeatFlipsIn, type BeatInvertSettings } from './beatInvert';
import { hash01 } from './kennStyle';

// ---- Settings ----------------------------------------------------------------------------------

export type NatlusPaletteId = string;

export interface NatlusPalette {
  id: string;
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
  // v2: muted dark + soft light pairs in the same spirit; the text is the opposite background nudged
  // brighter on dark (+14 % white) and deeper on light (-40 %), as measured on the four originals
  { id: 'wine-rose', label: 'Wine / Rosé', bgDark: '#3B0D1E', bgLight: '#D9A9A6', textOnDark: '#DEB5B2', textOnLight: '#230812' },
  { id: 'forest-sage', label: 'Forest / Sage', bgDark: '#1B2A1F', bgLight: '#B8C3A5', textOnDark: '#C2CBB2', textOnLight: '#101913' },
  { id: 'teal-seafoam', label: 'Teal / Seafoam', bgDark: '#0E2E33', bgLight: '#A9CFC6', textOnDark: '#B5D6CE', textOnLight: '#081C1F' },
  { id: 'brown-oat', label: 'Brown / Oat', bgDark: '#2E1F17', bgLight: '#D6C6AA', textOnDark: '#DCCEB6', textOnLight: '#1C130E' },
  { id: 'slate-mist', label: 'Slate / Mist', bgDark: '#1F2733', bgLight: '#B9C3CF', textOnDark: '#C3CBD6', textOnLight: '#13171F' },
  { id: 'burgundy-blush', label: 'Burgundy / Blush', bgDark: '#420E1E', bgLight: '#E3B8B5', textOnDark: '#E7C2BF', textOnLight: '#280812' },
  { id: 'olive-wheat', label: 'Olive / Wheat', bgDark: '#2B2A12', bgLight: '#D7CB9A', textOnDark: '#DDD2A8', textOnLight: '#1A190B' },
  { id: 'indigo-periwinkle', label: 'Indigo / Periwinkle', bgDark: '#1C1A4D', bgLight: '#A9AEDB', textOnDark: '#B5B9E0', textOnLight: '#11102E' },
  { id: 'charcoal-stone', label: 'Charcoal / Stone', bgDark: '#222222', bgLight: '#C9C4B8', textOnDark: '#D1CCC2', textOnLight: '#141414' },
  { id: 'rust-apricot', label: 'Rust / Apricot', bgDark: '#3D1A0E', bgLight: '#E9B98F', textOnDark: '#ECC39F', textOnLight: '#251008' },
  { id: 'midnight-powder', label: 'Midnight / Powder blue', bgDark: '#0F1A2E', bgLight: '#B7CBE0', textOnDark: '#C1D2E4', textOnLight: '#09101C' },
  { id: 'aubergine-rose', label: 'Aubergine / Dusty rose', bgDark: '#2A1328', bgLight: '#C99AA8', textOnDark: '#D1A8B4', textOnLight: '#190B18' },
  { id: 'moss-lichen', label: 'Moss / Lichen', bgDark: '#223020', bgLight: '#C3CBA0', textOnDark: '#CBD2AD', textOnLight: '#141D13' },
  { id: 'mahogany-peach', label: 'Mahogany / Peach', bgDark: '#3A1712', bgLight: '#EBC2A4', textOnDark: '#EECBB1', textOnLight: '#230E0B' },
  { id: 'petrol-fog', label: 'Petrol / Fog', bgDark: '#102830', bgLight: '#BACBCF', textOnDark: '#C4D2D6', textOnLight: '#0A181D' },
  { id: 'grape-lilac', label: 'Grape / Lilac mist', bgDark: '#2B1640', bgLight: '#C4B3DA', textOnDark: '#CCBEDF', textOnLight: '#1A0D26' },
  { id: 'cocoa-latte', label: 'Cocoa / Latte', bgDark: '#33221B', bgLight: '#CFB49A', textOnDark: '#D6BEA8', textOnLight: '#1F1410' },
  { id: 'ink-bone', label: 'Ink / Bone', bgDark: '#151826', bgLight: '#DDD6C6', textOnDark: '#E2DCCE', textOnLight: '#0D0E17' },
  { id: 'pine-mint', label: 'Pine / Mint cream', bgDark: '#12261E', bgLight: '#BFD8C7', textOnDark: '#C8DDCF', textOnLight: '#0B1712' },
  { id: 'maroon-sand', label: 'Maroon / Sand', bgDark: '#3A1015', bgLight: '#DBC4A0', textOnDark: '#E0CCAD', textOnLight: '#230A0D' },
  { id: 'teal-gold', label: 'Deep teal / Pale gold', bgDark: '#0F2A2A', bgLight: '#D8C98E', textOnDark: '#DDD19E', textOnLight: '#091919' },
  { id: 'navy-butter', label: 'Navy / Butter', bgDark: '#162042', bgLight: '#E6DCA8', textOnDark: '#EAE1B4', textOnLight: '#0D1328' },
  { id: 'eggplant-champagne', label: 'Eggplant / Champagne', bgDark: '#2C1630', bgLight: '#E0CDAE', textOnDark: '#E4D4B9', textOnLight: '#1A0D1D' },
  { id: 'smoke-quartz', label: 'Smoke / Rose quartz', bgDark: '#2A2530', bgLight: '#D8B9BF', textOnDark: '#DDC3C8', textOnLight: '#19161D' },
  { id: 'espresso-sky', label: 'Espresso / Sky', bgDark: '#25180F', bgLight: '#B5CAD6', textOnDark: '#BFD1DC', textOnLight: '#160E09' },
  { id: 'hunter-cream', label: 'Hunter / Cream', bgDark: '#1A2E20', bgLight: '#E4DDC6', textOnDark: '#E8E2CE', textOnLight: '#101C13' },
  { id: 'plum-mauve', label: 'Plum / Mauve', bgDark: '#3A1A33', bgLight: '#C9A6BE', textOnDark: '#D1B2C7', textOnLight: '#23101F' },
  { id: 'storm-ice', label: 'Storm / Ice', bgDark: '#232B3A', bgLight: '#C7D2E0', textOnDark: '#CFD8E4', textOnLight: '#151A23' },
  { id: 'dusk-coral', label: 'Dusk blue / Coral', bgDark: '#1E2340', bgLight: '#E3A58F', textOnDark: '#E7B29F', textOnLight: '#121526' },
  { id: 'bordeaux-linen', label: 'Bordeaux / Linen', bgDark: '#3D0F1C', bgLight: '#E8DCCB', textOnDark: '#EBE1D2', textOnLight: '#250911' },
  { id: 'olive-pistachio', label: 'Black olive / Pistachio', bgDark: '#25281C', bgLight: '#C6CFA4', textOnDark: '#CED6B1', textOnLight: '#161811' },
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
  /** Movement: how fast the words glide (100 = the reference, ~11 px/s at 720 p; 0 = still). */
  drift: number;
  /** How words move: 'converge' (v4, reference 1000032909: each word drifts its own way and settles
   * into the cluster while the next words come in) or 'glide' (v2/v3: rows glide in one direction). */
  motion: NatMotionMode;
  /** Lean (shear) building up over some long phrases (0 = always upright). */
  lean: number;
  /** How a word comes in: strobing slide (reference), smooth slide, or a plain fade. */
  entry: NatEntryMode;
  /** Long words come in by syllables ("cour" -> "courtney"). */
  syllables: boolean;
  /** The background flips this many ms before a phrase's first word. */
  flipLeadMs: number;
  /** Auto invert: the background (and the text) swap light / dark. Off = the background never flips. */
  autoInvert: boolean;
  /** Auto invert timing: once per lyric line (reference) or on every word as it lands. */
  invertBy: NatInvertBy;
  /** Word fade-in, ms (smooth slide / fade entries). */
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
  /** Film grain / dither (0 = off). */
  grain: number;
  /** Watermark (blank = none). */
  wmText: string;
  /** Draw the watermark at all (blank text draws the creator handle; switch this off to hide it). */
  wmShow: boolean;
  /** Chance (0-100) that a phrase carries the watermark. */
  wmChance: number;
  wmSize: number;
  seed: number;
}

export type NatEntryMode = 'strobe' | 'slide' | 'fade';
/** Auto invert timing: 'line' flips once per lyric line (the reference), 'word' on every word's start. */
export type NatInvertBy = 'line' | 'word';
export const NAT_INVERT_BY: NatInvertBy[] = ['line', 'word'];
export type NatMotionMode = 'converge' | 'glide';

/** v2: per-word motion; v1 saves with the old fade defaults (220 / 250 ms) move to the new ones.
 * v3 (re-matched to 1000032784 / 1000032785): no strobe flash (words ease in with a short fade and a
 * smooth slide), tighter clusters that never touch, more size contrast, a little faster glide, no
 * flicker; untouched v2 saves move to these defaults. */
export const NATLUS_VERSION = 4;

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
  motion: 'converge',
  lean: 60,
  entry: 'slide',
  syllables: true,
  flipLeadMs: 50,
  autoInvert: true,
  invertBy: 'line',
  fadeMs: 160,
  outMs: 0,
  dots: true,
  gapMin: 1.5,
  gapFlipSec: 1.25,
  softness: 20,
  flicker: 0,
  grain: 6,
  wmText: '',
  wmShow: true,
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
  const old = typeof r.v === 'number' && r.v < 2;
  // a v1 save that still holds the v1 defaults gets the measured v2 motion
  const v1Default = (key: string, oldDefault: number) => old && (r[key] === undefined || r[key] === oldDefault);
  // a v1 / v2 save that still holds the v2 defaults gets the v3 look (no strobe flash, no flicker)
  const preV3 = typeof r.v !== 'number' || r.v < 3;
  const v2Default = (key: string, oldDefault: unknown) => preV3 && (r[key] === undefined || r[key] === oldDefault);
  // v3 and older saves move to the v4 converging motion (the old one-direction glide stays selectable)
  const preV4 = typeof r.v !== 'number' || r.v < 4;
  const palette = typeof r.palette === 'string' && (r.palette === 'custom' || NATLUS_PALETTES.some((p) => p.id === r.palette)) ? r.palette : D.palette;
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
    drift: preV4 ? D.drift : num(r.drift, 0, 300, D.drift),
    motion: !preV4 && (r.motion === 'converge' || r.motion === 'glide') ? r.motion : D.motion,
    lean: v2Default('lean', 70) ? D.lean : num(r.lean, 0, 100, D.lean),
    entry: v2Default('entry', 'strobe') ? D.entry : (['strobe', 'slide', 'fade'] as const).includes(r.entry as NatEntryMode) ? (r.entry as NatEntryMode) : D.entry,
    syllables: bool(r.syllables, D.syllables),
    flipLeadMs: num(r.flipLeadMs, 0, 500, D.flipLeadMs),
    // saves without these fields keep the per-line flips they always had
    autoInvert: bool(r.autoInvert, D.autoInvert),
    invertBy: (NAT_INVERT_BY as unknown[]).includes(r.invertBy) ? (r.invertBy as NatInvertBy) : D.invertBy,
    fadeMs: v1Default('fadeMs', 220) || v2Default('fadeMs', 180) ? D.fadeMs : num(r.fadeMs, 0, 1500, D.fadeMs),
    outMs: v1Default('outMs', 250) ? D.outMs : num(r.outMs, 0, 1500, D.outMs),
    dots: bool(r.dots, D.dots),
    gapMin: num(r.gapMin, 0.3, 10, D.gapMin),
    gapFlipSec: num(r.gapFlipSec, 0, 10, D.gapFlipSec),
    softness: v2Default('softness', 30) ? D.softness : num(r.softness, 0, 100, D.softness),
    flicker: v2Default('flicker', 25) ? D.flicker : num(r.flicker, 0, 100, D.flicker),
    grain: v2Default('grain', 10) ? D.grain : num(r.grain, 0, 100, D.grain),
    wmText: typeof r.wmText === 'string' && r.wmText.trim() !== '@natlusmd' ? r.wmText.slice(0, 64) : D.wmText,
    wmShow: bool(r.wmShow, D.wmShow),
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
  /** Display hold (displayHold.ts): how long the word stays on screen (>= end). */
  holdEnd?: number;
}

export function natLineWords(line: LyricLine): NatWord[] {
  const ws = Array.isArray(line.words) ? line.words.filter((w) => w && typeof w.text === 'string' && w.text.trim()) : [];
  let out: NatWord[];
  if (ws.length && ws.every((w) => Number.isFinite(w.start))) {
    out = ws.map((w) => ({ text: w.text.trim(), start: Math.max(line.start, w.start), end: Number.isFinite(w.sungEnd ?? w.end) ? (w.sungEnd ?? w.end) : Number.NaN, holdEnd: Number.isFinite(w.end) ? w.end : undefined }));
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

/** Plan options read from the settings (any missing field = the reference: auto invert on, per line). */
export type NatPlanSettings = Pick<NatlusSettings, 'startLight' | 'dots' | 'gapMin' | 'gapFlipSec' | 'flipLeadMs'> &
  Partial<Pick<NatlusSettings, 'autoInvert' | 'invertBy' | 'syllables'>> & {
    /** Instrumental beat invert (beatInvert.ts): gap flips land on the song's beats instead of gapFlipSec. */
    beatInvert?: BeatInvertSettings | null;
    /** Song beats (seconds); null = the fallback grid. */
    beats?: readonly number[] | null;
  };

/** Two flips closer than this (one frame at 60 fps) would cancel out: per-word flips keep only the first. */
export const NAT_FLIP_MIN_GAP = 1 / 60;

export function buildNatPlan(lines: LyricLine[], s: NatPlanSettings, durationSec = 0): NatPlan {
  const leadSec = (Number.isFinite(s.flipLeadMs) ? s.flipLeadMs : 0) / 1000;
  const invertOn = s.autoInvert !== false;
  const byWord = s.invertBy === 'word';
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
  // instrumental beat invert: the gap shows the picked symbol (even with the dots switched off) and
  // flips on the beats; without it the old fixed-interval gapFlipSec dots stay exactly as before
  const bi = s.beatInvert && s.beatInvert.enabled ? s.beatInvert : null;
  const gapRanges: Array<[number, number]> = [];
  const addDots = (from: number, to: number) => {
    if (to - from < s.gapMin) return;
    if (!s.dots && !(bi && bi.symOn)) return;
    phrases.push({ kind: 'dots', line: -1, words: [], start: from, end: to });
    if (!invertOn) return;
    if (bi) {
      // Auto beat invert off: the gaps keep the style's colours, only the symbol shows
      if (bi.beatOn) gapRanges.push([from, to]);
    }
    else if (s.gapFlipSec > 0) for (let f = from + s.gapFlipSec; f < to - 0.3; f += s.gapFlipSec) flips.push(f);
  };
  if (items.length) addDots(0, items[0].start);
  let lastWordStart: number | null = null;
  for (let i = 0; i < items.length; i++) {
    const p = items[i];
    const next = items[i + 1];
    const lastEnd = p.words[p.words.length - 1].end;
    // the display hold keeps a phrase until the next one (capped there); never shorter than before
    const holdTo = Math.max(lastEnd + NAT_HOLD_SEC, p.words[p.words.length - 1].holdEnd ?? Number.NEGATIVE_INFINITY);
    p.end = next ? Math.max(p.start + 0.1, Math.min(next.start, holdTo)) : holdTo;
    phrases.push(p);
    const prev = phrases.length > 1 ? phrases[phrases.length - 2] : null;
    let lead = Math.min(leadSec, prev ? Math.max(0, (p.start - prev.start) * 0.5) : leadSec);
    // per word: the line's flip also stays within half the time since the last word before it
    if (byWord && lastWordStart !== null) lead = Math.min(lead, Math.max(0, (p.start - lastWordStart) * 0.5));
    if (invertOn) flips.push(Math.max(0, p.start - lead));
    if (invertOn && byWord) {
      // every later word flips too, the same lead ahead of its start (at most half the time since the
      // word before, so a quick word never flips before the one ahead of it has landed)
      let last = p.words[0].start;
      for (let k = 1; k < p.words.length; k++) {
        const w = p.words[k];
        if (w.start - last < NAT_FLIP_MIN_GAP) continue;
        const wl = Math.min(leadSec, Math.max(0, (w.start - last) * 0.5));
        flips.push(Math.max(0, w.start - wl));
        last = w.start;
      }
      // syllables count as beats too (2026-12 request): a long word that comes in by syllables
      // ("cour" -> "courtney") flips again when its second syllable chunk lands
      if (s.syllables) {
        for (const w of p.words) {
          const dl = natSyllableDelay(w.text, w.start, w.end);
          if (dl > 0) flips.push(w.start + dl);
        }
      }
    }
    lastWordStart = p.words[p.words.length - 1].start;
    const gapTo = next ? next.start : Math.max(p.end, durationSec);
    addDots(p.end, gapTo);
  }
  phrases.sort((a, b) => a.start - b.start);
  // the dots before the first phrase start the alternation one step early
  if (invertOn && phrases[0]?.kind === 'dots') flips.push(phrases[0].start - 1e-3);
  flips.sort((a, b) => a - b);
  if (bi && gapRanges.length) {
    // beats inside each gap, skipping any beat right next to a word / line flip (a one-frame flash)
    const near = (t: number) => flips.some((f) => Math.abs(f - t) < 0.09);
    for (const [from, to] of gapRanges) {
      for (const f of gapBeatFlipsIn(from, to, s.beats, bi.every, bi.offsetMs)) if (!near(f)) flips.push(f);
    }
    flips.sort((a, b) => a - b);
  }
  if (byWord) {
    // a word flip landing on a line's flip (or a gap flip) would make a one-frame flash: keep one
    const merged: number[] = [];
    for (const f of flips) if (!merged.length || f - merged[merged.length - 1] >= NAT_FLIP_MIN_GAP) merged.push(f);
    return { phrases, flips: merged, startLight: s.startLight };
  }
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

/** Share of the phrases that lean (1000032785's first phrase slants ~0.14 over 4 s; most phrases stay upright). */
export const NAT_LEAN_SHARE = 0.35;

/** Plane motion of a phrase at age `a` (s): a lean (shear) building over some long phrases.
 * (v1 also drifted / tightened the whole plane; the reference moves word by word instead, see natWordMotions.) */
export function planeMotion(s: Pick<NatlusSettings, 'drift' | 'lean' | 'seed'>, line: number, a: number): { dx: number; dy: number; scale: number; shear: number } {
  const age = Math.max(0, a);
  if (hash01(s.seed, line, 603) >= NAT_LEAN_SHARE) return { dx: 0, dy: 0, scale: 1, shear: 0 };
  const sign = hash01(s.seed, line, 602) < 0.7 ? -1 : 1;
  return { dx: 0, dy: 0, scale: 1, shear: sign * 0.2 * (s.lean / 100) * easeInOut((age - 1) / 4) };
}

// ---- Word motion (measured: constant glide per word + strobing slide-in) ----------------------------

/** Glide speed at movement 100, px/s at 720 p (median of the tracked words). */
export const NAT_GLIDE = 11;
/** Entry slide: offset = (NAT_SLIDE_PX + NAT_SLIDE_EXT x the word's extent) px at 720 p, decaying with NAT_SLIDE_TAU. */
export const NAT_SLIDE_PX = 14;
export const NAT_SLIDE_EXT = 0.1;
export const NAT_SLIDE_TAU = 0.07;
/** The glide eases off very slowly on very long phrases so words never leave the frame. */
export const NAT_GLIDE_SOFT_SEC = 9;
/** Strobe patterns (opacity per 1/30 s step) seen on the reference entries. */
export const NAT_STROBES: number[][] = [
  [0.55, 1, 0, 0.55, 1],
  [0.55, 0, 1, 1, 0.5, 1],
  [1, 0, 0.55, 1],
];
const STROBE_STEP = 1 / 30;

export interface NatWordMotion {
  /** Unit direction of the glide (x right, y down). */
  ux: number;
  uy: number;
  /** Glide speed, px/s at 720 p. */
  speed: number;
  /** Strobe pattern index. */
  strobe: number;
}

/**
 * Direction / speed of every word of a phrase (seeded). The phrase picks an axis (sideways ~75 %),
 * each row a sign; ~20 % of the words go their own way (opposite, or across).
 */
export function natWordMotions(seed: number, line: number, rows: number[], drift: number): NatWordMotion[] {
  const out: NatWordMotion[] = [];
  const horiz = hash01(seed, line, 611) < 0.75;
  // speed factor per phrase: mostly ~1, sometimes a fast phrase (the 20-28 px/s clips)
  const pr = hash01(seed, line, 612);
  const phraseK = pr < 0.15 ? 0.75 : pr < 0.85 ? 0.9 + 0.25 * ((pr - 0.15) / 0.7) : 1.6 + 0.6 * ((pr - 0.85) / 0.15);
  let wi = 0;
  // ~45 % of the phrases glide as one block (1000032785), the rest pull apart row by row (1000032782)
  const together = hash01(seed, line, 618) < 0.45;
  const firstSign = hash01(seed, line * 31, 613) < 0.5 ? -1 : 1;
  rows.forEach((count, ri) => {
    // v3: a row always moves as one piece (a word running into its neighbour read as text touching);
    // sideways rows alternate direction so the cluster pulls apart, vertical ones split up / down
    let sign: number;
    if (together) sign = firstSign;
    else if (horiz) sign = ri % 2 === 0 ? firstSign : -firstSign;
    else sign = rows.length === 1 ? firstSign : ri < rows.length / 2 ? -1 : 1;
    const rowK = 0.9 + 0.2 * hash01(seed, line * 31 + ri, 616);
    for (let k = 0; k < count; k++, wi++) {
      const speed = NAT_GLIDE * (drift / 100) * phraseK * rowK;
      out.push({ ux: horiz ? sign : 0, uy: horiz ? 0 : sign, speed, strobe: Math.floor(hash01(seed, line * 97 + wi, 617) * NAT_STROBES.length) });
    }
  });
  return out;
}

/** Glide distance (px at 720 p) after `age` s at `speed` px/s: linear, easing off only after ~9 s. */
export function glideDistance(speed: number, age: number): number {
  const a = Math.max(0, age);
  const T = NAT_GLIDE_SOFT_SEC;
  return a <= T * 0.5 ? speed * a : speed * (T * 0.5 + T * 0.5 * Math.tanh((a - T * 0.5) / (T * 0.5)));
}

// ---- v4 converging motion (reference 1000032909, tracked frame by frame) ------------------------------
// Every word comes in a little way out from its spot and keeps drifting, each in its own direction
// (mostly towards the middle of the phrase, so "don't" slides left onto "Why" while "you" rises and
// "play" drifts in from the right), the whole time the phrase is up: words are still settling while
// the next ones appear. One long ease (no stop, no bounce), landing on the packed layout at the end.

/** How far out a word starts (px at 720 p at Movement 100), before its own jitter. */
export const NAT_CONV_PX = 30;
/** The settle never takes less than this (s), so short phrases still move gently. */
export const NAT_CONV_MIN_SEC = 1.4;

export interface NatConverge {
  /** Unit direction the word travels (x right, y down). */
  ux: number;
  uy: number;
  /** Start distance from its spot, px at 720 p. */
  dist: number;
}

/**
 * Direction + distance of one word's settle. (rx, ry) is the word's centre relative to the phrase
 * centre (any unit). It travels inward (towards the centre) turned by up to +-40 degrees, about one
 * word in five sideways across the cluster instead, and a word sitting on the centre picks its own way.
 */
export function natConverge(seed: number, line: number, word: number, rx: number, ry: number, drift: number): NatConverge {
  const h = (salt: number) => hash01(seed, line * 131 + word, salt);
  const len = Math.hypot(rx, ry);
  let ang = len > 1e-6 ? Math.atan2(-ry, -rx) : h(651) * Math.PI * 2;
  const across = h(652) < 0.2;
  ang += across ? (h(653) < 0.5 ? -1 : 1) * (Math.PI / 2) : (h(654) * 2 - 1) * (40 * Math.PI) / 180;
  const dist = NAT_CONV_PX * (drift / 100) * (0.65 + 0.7 * h(655));
  return { ux: Math.cos(ang), uy: Math.sin(ang), dist };
}

/** How much of its start distance a word still has to go at `age` s, settling over `dur` s (1 -> 0, smooth). */
export function natConvergeLeft(age: number, dur: number): number {
  if (age <= 0) return 1;
  const d = Math.max(NAT_CONV_MIN_SEC, dur);
  const x = clamp01(age / d);
  // ease-out with a soft tail: fastest when it appears, still moving until the end, no stop
  return (1 - x) ** 2.2;
}

/** Entry slide offset (px at 720 p, along the word's direction, negative = still behind) at `age` s. */
export function entryOffset(extent720: number, age: number, amount: number): number {
  if (age < 0) return 0;
  const e = (NAT_SLIDE_PX + NAT_SLIDE_EXT * extent720) * amount;
  return -e * Math.exp(-age / NAT_SLIDE_TAU);
}

/** Smooth entry (v3): the word slides this far (px at 720 p at Movement 100) with an ease-out over NAT_SMOOTH_SEC. */
export const NAT_SMOOTH_PX = 22;
export const NAT_SMOOTH_SEC = 0.34;

/** Smooth entry slide offset (px at 720 p along the word's direction, negative = still behind). */
export function smoothEntryOffset(age: number, amount: number): number {
  if (age < 0) return 0;
  const k = clamp01(age / NAT_SMOOTH_SEC);
  // quintic ease-out: fast start, long soft landing (no visible stop)
  return -NAT_SMOOTH_PX * amount * (1 - k) ** 4;
}

/** Entry opacity at `age` s for an entry mode (strobe uses the word's pattern). */
export function entryAlpha(mode: NatEntryMode, strobe: number, age: number, fadeMs: number): number {
  if (age < 0) return 0;
  if (mode === 'strobe') {
    const pat = NAT_STROBES[((strobe % NAT_STROBES.length) + NAT_STROBES.length) % NAT_STROBES.length];
    const step = Math.floor(age / STROBE_STEP + 1e-6);
    return step < pat.length ? pat[step] : 1;
  }
  if (fadeMs <= 0) return 1;
  return easeOutCubic(age / (fadeMs / 1000));
}

/** Where a long word breaks into its two syllable chunks ("cour|tney"), or 0 to show it whole. */
export function syllableSplit(text: string, durSec: number): number {
  const ch = Array.from(text);
  const letters = ch.filter((c) => /\p{L}/u.test(c)).length;
  if (letters < 7 || durSec < 0.45) return 0;
  const vowel = (c: string) => /[aeiouyàáâäãåèéêëìíîïòóôöõùúûüAEIOUY]/.test(c);
  const mid = Math.round(ch.length * 0.45);
  // first consonant after a vowel near the middle (cour|tney, sen|sitive)
  for (let d = 0; d <= 2; d++) {
    for (const k of [mid + d, mid - d]) {
      if (k >= 2 && k <= ch.length - 2 && vowel(ch[k - 1]) === false && vowel(ch[k - 2]) && !vowel(ch[k])) return k;
      if (k >= 2 && k <= ch.length - 2 && !vowel(ch[k]) && vowel(ch[k - 1])) return k;
    }
  }
  return Math.max(2, Math.min(ch.length - 2, mid));
}

/** Shortest time the first syllable chunk shows before the second lands, s (its entry plays first). */
export const NAT_SYLLABLE_MIN_GAP = 0.2;

/**
 * When the second syllable chunk of a word comes in, s after the word's start, or -1 when the word
 * comes in whole. From the shared syllable timing (syllableTiming.ts) over the word's sung span:
 * before 2026-12-23 it was a fixed 45 % of the word clamped to 0.2-0.6 s, so the second chunk could
 * land after the word had ended (into the next word).
 */
export function natSyllableDelay(text: string, start: number, end: number): number {
  const d = end - start;
  if (!Number.isFinite(d)) return -1;
  const split = syllableSplit(text, d);
  if (split <= 0) return -1;
  const head = Array.from(text).slice(0, split).join('');
  const st = syllableSteps([head, text], start, end, { minGap: NAT_SYLLABLE_MIN_GAP });
  return st.idx.length > 1 ? st.times[1] - start : -1;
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
  /** Row of the cluster the word sits in (the watermark: its anchor's row). */
  row: number;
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
  /** Word whose motion the watermark follows (or -1). */
  wmAnchor: number;
  /** Rows (word counts) the cluster was laid out in. */
  rows: number[];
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
  // v3: stronger contrast (1000032784: "from" / "trust" ~2.5x "away" / "no" / "the")
  if (bare === 'i') return 0.5 + 0.12 * j;
  if (SMALL.has(bare)) return 0.3 + 0.16 * j;
  let f = 1.0 - 0.05 * Math.max(0, letters - 4);
  f = Math.min(1, Math.max(0.58, f));
  f *= 0.7 + 0.42 * j;
  if (isLast) f *= 1.12;
  return Math.min(1.12, Math.max(0.48, f));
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

/** Boxes closer than `inset` x the smaller size (negative inset = required clearance) overlap. */
export function overlap(a: NatBox, b: NatBox, inset: number): boolean {
  const pxs = Math.min(a.px, b.px);
  const ax0 = a.x + inset * pxs;
  const ax1 = a.x + a.w - inset * pxs;
  const ay0 = a.y - a.asc + inset * pxs;
  const ay1 = a.y + a.desc - inset * pxs;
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
  const mk = (i: number, text: string, px: number, row = 0): NatBox => ({
    word: i,
    row,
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
  const boost = words.length <= 1 ? 1.4 : words.length === 2 ? 1.3 : words.length === 3 ? 1.12 : 1;
  const sizes = words.map((text, i) => big * boost * natWordScale(text, s.seed, line, i, i === words.length - 1 && words.length > 1));
  const rows = natRows(words.length, s.seed, line);
  const spK = Math.max(0.6, Math.min(1.6, sp));
  let wi = 0;
  let prevBottom = 0;
  let prevCx = 0;
  rows.forEach((count, ri) => {
    const row: NatBox[] = [];
    for (let k = 0; k < count; k++, wi++) row.push(mk(wi, words[wi], sizes[wi], ri));
    const rowBig = Math.max(...row.map((b) => b.px));
    const rowAsc = Math.max(...row.map((b) => b.asc));
    // words side by side, tight (v3: the reference sets them about a thin space apart); small words
    // ride up like a superscript (or sit a touch low), tucked against their big neighbour
    let x = 0;
    row.forEach((b, k) => {
      const h = hash01(s.seed, line * 53 + b.word, 712);
      if (k > 0) {
        const pair = Math.min(b.px, row[k - 1].px);
        const tucked = pair < rowBig * 0.7;
        x += (tucked ? 0.1 + 0.06 * h : 0.14 + 0.1 * h) * pair * spK;
      }
      b.x = x;
      x += b.w;
      if (b.px < rowBig * 0.7) {
        const up = hash01(s.seed, line * 53 + b.word, 713);
        b.y = up < 0.68 ? -(0.2 + 0.32 * up) * rowAsc : (0.02 + 0.08 * up) * rowAsc;
      } else b.y = 0;
    });
    const rowW = x;
    // the row's own height band (relative to its baseline)
    const top = Math.min(...row.map((b) => b.y - b.asc));
    const bottom = Math.max(...row.map((b) => b.y + b.desc));
    // rows sit right under each other but never touch: a clear gap of 5-9 % of the row's big size
    const base = ri === 0 ? 0 : prevBottom - top + (0.05 + 0.04 * hash01(s.seed, line * 53 + ri, 714)) * rowBig * spK;
    const cx = ri === 0 ? 0 : prevCx + (hash01(s.seed, line * 53 + ri, 715) - 0.5) * 0.45 * rowW * spK;
    for (const b of row) {
      b.x += cx - rowW / 2;
      b.y += base;
      boxes.push(b);
    }
    prevBottom = base + bottom;
    prevCx = cx;
  });
  // watermark: a small handle at the end of one row (it moves with that row, so it never runs into a word)
  let wmWith = -1;
  let wmAnchor = -1;
  const wm = s.wmText.trim();
  if (wm && boxes.length && hash01(s.seed, line, 721) * 100 < s.wmChance) {
    const px = NAT_WM * u * (s.wmSize / 100);
    const ends: NatBox[] = [];
    let acc = 0;
    for (const r of rows) {
      acc += r;
      ends.push(boxes[acc - 1]);
    }
    const anchor = ends[Math.min(ends.length - 1, Math.floor(hash01(s.seed, line, 722) * ends.length))];
    const b = mk(-1, wm, px, anchor.row);
    b.asc = px * NAT_ASC;
    b.desc = px * NAT_DESC;
    const right = hash01(s.seed, line, 723) < 0.75;
    b.x = right ? anchor.x + anchor.w + 0.22 * anchor.px : boxes.filter((o) => o.row === anchor.row)[0].x - b.w - 0.22 * anchor.px;
    b.y = anchor.y - anchor.asc * (0.15 + 0.3 * hash01(s.seed, line, 724));
    for (let k = 0; k < 12 && boxes.some((o) => overlap(b, o, -0.08)); k++) b.x += right ? 0.2 * anchor.px : -0.2 * anchor.px;
    boxes.push(b);
    // it shows up with its anchor word (or the phrase's second word, whichever comes later)
    wmWith = Math.max(Math.min(1, words.length - 1), anchor.word);
    wmAnchor = anchor.word;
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
    wmAnchor,
    rows,
  };
}

/** Brightness flicker multiplier at t (steps every 0.25 s). */
export function natFlicker(seed: number, t: number, amount: number): number {
  if (amount <= 0) return 0;
  const slot = Math.floor(t / 0.25);
  return (hash01(seed, slot, 801) - 0.5) * 0.08 * (amount / 50);
}
