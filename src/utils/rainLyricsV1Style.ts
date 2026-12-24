/**
 * "rain lyrics v1": pure (DOM-free, unit-tested) logic. A new style (`rain-lyrics-v1`, every setting
 * nested in `style.rainLyricsV1`, one Firestore field). Not the removed `rainlyrics-v1` (PR #56): a
 * fresh build matched to the reference clip video2-rain-lyrics.mp4 (1280x720, 30 fps, 17.1 s; frames and
 * measurements in work/erokrain/ref/). Sizes are fractions of the frame (W wide, H high).
 *  - Background: a soft grey cloud texture (mean ~186, 155..235, slowly drifting) and black #000000,
 *    swapping on (almost) every word. Text is black #010101 on the cloud, light grey #EDEDED on black.
 *  - RANDOM WORDS (Arial Narrow): the line builds word by word into a loose cluster of big and small
 *    words (content words big ~0.15 H font, short words ~half), in rows, from the upper left of the
 *    middle (first word at 0.19 W, 0.29 H), the cluster gliding smoothly as words land; it leaves by
 *    zooming up past the frame (~0.3 s) or smearing sideways.
 *  - BIG WORDS (Bebas Neue): one giant capital word at a time, fitted to ~0.72 W with the cap at most
 *    0.53 H, torn horizontal slices along its edges; a word POPS in (0.78 -> 1 in ~0.27 s, ease-out) or,
 *    the first of a line, comes in huge and SCALES DOWN to size (~0.12 s); the last word fades out.
 *  - CIRCLE: a circle that grows with every word (radius ~0.22 H, x1.4 per word, until it covers the
 *    frame), the circle and the background swapping colours on each word, the words small inside
 *    (Coolvetica Rg, cap ~0.036 H).
 *  - INVERT BARS: a wide band across the middle (0.3..0.85 H high, slightly tilted) in the other colour,
 *    swapping on each word, the words small inside; it fades out when the line ends.
 *  - A small paw print at the bottom centre (0.94 H), and "@rainnlyricsss" small in the middle of gaps.
 *
 * Which line gets which effect is decided here (planRain), deterministically from the lyrics, the
 * weights and the seed, so the preview and the export match frame for frame.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { hash3 } from './textSpriteCache';

export const RAIN_LYRICS_V1_VERSION = 1;

export type RainEffect = 'random' | 'big' | 'circle' | 'bars';
export const RAIN_EFFECTS: RainEffect[] = ['random', 'big', 'circle', 'bars'];
export const RAIN_EFFECT_LABELS: Record<RainEffect, string> = {
  random: 'Random words',
  big: 'Big words',
  circle: 'Growing circle',
  bars: 'Invert bars',
};
export type RainOnly = 'auto' | RainEffect;
export type RainExit = 'auto' | 'zoom' | 'smear' | 'cut';

// ---- palettes --------------------------------------------------------------------------------------------

export interface RainPalette {
  id: string;
  label: string;
  /** Dark background. */
  dark: string;
  /** Light background: cloud shadows / highlights (flat light = their mix). */
  cloudLo: string;
  cloudHi: string;
  /** Text on the dark background (and the light band / circle). */
  inkDark: string;
  /** Text on the light background (and the dark band / circle). */
  inkLight: string;
}
export const RAIN_PALETTES: RainPalette[] = [
  { id: 'storm', label: 'Storm grey / black (reference)', dark: '#000000', cloudLo: '#9A9A9A', cloudHi: '#E9E9E9', inkDark: '#EDEDED', inkLight: '#050505' },
  { id: 'paper', label: 'Paper / ink', dark: '#0B0B0C', cloudLo: '#BDB5A6', cloudHi: '#F2ECE0', inkDark: '#F2ECE0', inkLight: '#0B0B0C' },
  { id: 'fog-blue', label: 'Fog blue / navy', dark: '#030816', cloudLo: '#8C9AAE', cloudHi: '#E2E9F2', inkDark: '#E8EEF7', inkLight: '#030816' },
  { id: 'rose', label: 'Rose / wine', dark: '#16040A', cloudLo: '#B78F99', cloudHi: '#F4DDE3', inkDark: '#F7E3E8', inkLight: '#16040A' },
  { id: 'sage', label: 'Sage / forest', dark: '#04110A', cloudLo: '#8FA594', cloudHi: '#E1ECE2', inkDark: '#E6F0E7', inkLight: '#04110A' },
  { id: 'lilac', label: 'Lilac / plum', dark: '#0F0617', cloudLo: '#A096B5', cloudHi: '#EAE3F5', inkDark: '#EEE7F8', inkLight: '#0F0617' },
  { id: 'sand', label: 'Sand / espresso', dark: '#120A05', cloudLo: '#B7A285', cloudHi: '#F1E5D2', inkDark: '#F3E8D6', inkLight: '#120A05' },
  { id: 'mint', label: 'Mint / teal', dark: '#021413', cloudLo: '#86B3AC', cloudHi: '#DDF3EF', inkDark: '#E2F6F2', inkLight: '#021413' },
  { id: 'peach', label: 'Peach / brown', dark: '#140803', cloudLo: '#C79B82', cloudHi: '#FBE6D9', inkDark: '#FCEADF', inkLight: '#140803' },
  { id: 'ice', label: 'Ice / black', dark: '#000000', cloudLo: '#A3B6C2', cloudHi: '#EEF6FA', inkDark: '#F0F7FA', inkLight: '#000000' },
  { id: 'ash', label: 'Ash / charcoal', dark: '#161616', cloudLo: '#8A8A8A', cloudHi: '#D8D8D8', inkDark: '#E4E4E4', inkLight: '#101010' },
  { id: 'bone', label: 'Bone / black', dark: '#000000', cloudLo: '#B8B19F', cloudHi: '#EEE9DD', inkDark: '#EEE9DD', inkLight: '#000000' },
  { id: 'butter', label: 'Butter / cobalt', dark: '#06135A', cloudLo: '#CDBE7C', cloudHi: '#FBF1C3', inkDark: '#FBF1C3', inkLight: '#06135A' },
  { id: 'blush-navy', label: 'Blush / navy', dark: '#050B24', cloudLo: '#C9A1A8', cloudHi: '#F8E2E6', inkDark: '#F8E2E6', inkLight: '#050B24' },
  { id: 'lavender-ink', label: 'Lavender / ink', dark: '#07070D', cloudLo: '#9D9BC0', cloudHi: '#E7E6F8', inkDark: '#E9E8F8', inkLight: '#07070D' },
  { id: 'olive', label: 'Olive / black', dark: '#050600', cloudLo: '#A2A27A', cloudHi: '#E6E6CC', inkDark: '#ECECD6', inkLight: '#050600' },
  { id: 'coral', label: 'Coral / deep red', dark: '#1A0303', cloudLo: '#D28C7E', cloudHi: '#FBDCD3', inkDark: '#FCE2DA', inkLight: '#1A0303' },
  { id: 'sky', label: 'Sky / midnight', dark: '#020A1C', cloudLo: '#86A8CF', cloudHi: '#DDEBFA', inkDark: '#E3EEFB', inkLight: '#020A1C' },
  { id: 'cement', label: 'Cement / black', dark: '#000000', cloudLo: '#7F7F7F', cloudHi: '#C9C9C9', inkDark: '#DCDCDC', inkLight: '#000000' },
  { id: 'cream-red', label: 'Cream / blood red', dark: '#3A0306', cloudLo: '#C9B79E', cloudHi: '#F6EBDA', inkDark: '#F6EBDA', inkLight: '#3A0306' },
  { id: 'pink-black', label: 'Bubblegum / black', dark: '#000000', cloudLo: '#D891B8', cloudHi: '#FBDDEE', inkDark: '#FBDDEE', inkLight: '#000000' },
  { id: 'acid', label: 'Acid / black', dark: '#000000', cloudLo: '#A7C25A', cloudHi: '#E8F7B5', inkDark: '#EAF8BB', inkLight: '#000000' },
  { id: 'gold', label: 'Gold / black', dark: '#000000', cloudLo: '#B8954A', cloudHi: '#F2DFA8', inkDark: '#F3E2B0', inkLight: '#000000' },
  { id: 'steel', label: 'Steel / navy', dark: '#06101E', cloudLo: '#8796A4', cloudHi: '#D8E0E8', inkDark: '#E0E7EE', inkLight: '#06101E' },
  { id: 'mauve', label: 'Mauve / aubergine', dark: '#14051A', cloudLo: '#AE8CA7', cloudHi: '#EEDCEA', inkDark: '#F1E2EE', inkLight: '#14051A' },
  { id: 'denim', label: 'Denim / white', dark: '#0B1B3A', cloudLo: '#7E93B4', cloudHi: '#D6E0F0', inkDark: '#F4F7FC', inkLight: '#0B1B3A' },
  { id: 'clay', label: 'Clay / umber', dark: '#1A0C06', cloudLo: '#B98A6E', cloudHi: '#EED6C6', inkDark: '#F0DCCD', inkLight: '#1A0C06' },
  { id: 'aqua', label: 'Aqua / black', dark: '#000000', cloudLo: '#6FB7C0', cloudHi: '#CFF1F4', inkDark: '#D8F4F6', inkLight: '#000000' },
  { id: 'smoke-violet', label: 'Smoke / violet', dark: '#12002A', cloudLo: '#9A9A9F', cloudHi: '#E4E4E8', inkDark: '#E8E6F0', inkLight: '#12002A' },
  { id: 'night-amber', label: 'Amber / night', dark: '#07060F', cloudLo: '#C59A52', cloudHi: '#F7E0B2', inkDark: '#F8E4BC', inkLight: '#07060F' },
  { id: 'eclipse', label: 'Eclipse (dark cloud)', dark: '#000000', cloudLo: '#2A2A2A', cloudHi: '#5C5C5C', inkDark: '#F0F0F0', inkLight: '#F0F0F0' },
  { id: 'snow', label: 'Snow / black', dark: '#000000', cloudLo: '#C4C4C4', cloudHi: '#FAFAFA', inkDark: '#FAFAFA', inkLight: '#000000' },
];

// ---- fonts -------------------------------------------------------------------------------------------------

export const RAIN_RANDOM_FONTS = [
  { id: 'narrow', label: 'Arial Narrow (reference)', family: '"Arial Narrow", "ArialNarrow", "Liberation Sans Narrow", "Helvetica Neue Condensed", sans-serif', weight: 400, load: '400 64px "Liberation Sans Narrow"' },
  { id: 'arial', label: 'Arial / Liberation Sans', family: '"Cadence Arial", Arial, sans-serif', weight: 400, load: '400 64px "Cadence Arial"' },
  { id: 'onest', label: 'Onest', family: '"Onest", "Cadence Arial", sans-serif', weight: 500, load: '500 64px "Onest"' },
] as const;
export const RAIN_BIG_FONTS = [
  { id: 'bebas', label: 'Bebas Neue (reference)', family: '"OPB Bebas Neue", "League Gothic", Impact, sans-serif', weight: 400, squeeze: 1, load: '400 96px "OPB Bebas Neue"' },
  { id: 'league', label: 'League Gothic', family: '"League Gothic", "OPB Bebas Neue", Impact, sans-serif', weight: 400, squeeze: 1, load: '400 96px "League Gothic"' },
  { id: 'anton', label: 'Anton', family: '"Op2 Big", "OPB Bebas Neue", Impact, sans-serif', weight: 400, squeeze: 0.9, load: '400 96px "Op2 Big"' },
  { id: 'oswald', label: 'Oswald', family: '"OPB Oswald", "OPB Bebas Neue", Impact, sans-serif', weight: 700, squeeze: 0.85, load: '700 96px "OPB Oswald"' },
] as const;
export const RAIN_SMALL_FONTS = [
  { id: 'coolvetica', label: 'Coolvetica Rg (reference; Onest until uploaded)', family: '"Coolvetica", "Coolvetica Rg", "Onest", "Cadence Arial", sans-serif', weight: 700, load: '400 48px "Coolvetica"' },
  { id: 'onest', label: 'Onest', family: '"Onest", "Cadence Arial", sans-serif', weight: 600, load: '600 48px "Onest"' },
  { id: 'arial', label: 'Arial / Liberation Sans', family: '"Cadence Arial", Arial, sans-serif', weight: 700, load: '700 48px "Cadence Arial"' },
] as const;
const RANDOM_IDS = RAIN_RANDOM_FONTS.map((f) => f.id) as readonly string[];
const BIG_IDS = RAIN_BIG_FONTS.map((f) => f.id) as readonly string[];
const SMALL_IDS = RAIN_SMALL_FONTS.map((f) => f.id) as readonly string[];

export interface RainFace {
  family: string;
  weight: number;
  squeeze: number;
}
const customFam = (id: string, fb: string) => `"${id.slice(7).replace(/"/g, '')}", ${fb}`;
export function rainRandomFace(id: string): RainFace {
  if (id.startsWith('custom:')) return { family: customFam(id, '"Liberation Sans Narrow", sans-serif'), weight: 400, squeeze: 1 };
  const f = RAIN_RANDOM_FONTS.find((x) => x.id === id) ?? RAIN_RANDOM_FONTS[0];
  return { family: f.family, weight: f.weight, squeeze: 1 };
}
export function rainBigFace(id: string): RainFace {
  if (id.startsWith('custom:')) return { family: customFam(id, '"OPB Bebas Neue", Impact, sans-serif'), weight: 400, squeeze: 1 };
  const f = RAIN_BIG_FONTS.find((x) => x.id === id) ?? RAIN_BIG_FONTS[0];
  return { family: f.family, weight: f.weight, squeeze: f.squeeze };
}
export function rainSmallFace(id: string): RainFace {
  if (id.startsWith('custom:')) return { family: customFam(id, '"Onest", sans-serif'), weight: 500, squeeze: 1 };
  const f = RAIN_SMALL_FONTS.find((x) => x.id === id) ?? RAIN_SMALL_FONTS[0];
  return { family: f.family, weight: f.weight, squeeze: 1 };
}

// ---- settings ----------------------------------------------------------------------------------------------

export interface RainLyricsV1Settings {
  v: number;
  /** A palette id or 'custom' (then the five colours below are read). */
  palette: string;
  dark: string;
  cloudLo: string;
  cloudHi: string;
  inkDark: string;
  inkLight: string;
  /** The light background is the drifting cloud texture (reference) or flat. */
  cloudOn: boolean;
  /** Cloud size, % (100 = reference). */
  cloudScale: number;
  /** Cloud drift speed, % (100 = reference). */
  cloudDrift: number;
  /** Cloud contrast, % (100 = reference). */
  cloudContrast: number;
  /** Swap the background on every word (reference). Off = per line. */
  flipWords: boolean;
  /** The first word on the light background (reference: yes). */
  startLight: boolean;

  only: RainOnly;
  wRandom: number;
  wBig: number;
  wCircle: number;
  wBars: number;
  maxWords: number;

  // random words
  randomFont: string;
  /** Big word size, % of the frame height (font px; reference 21: "that" ascender to baseline 0.16 H). */
  randomSize: number;
  /** Small word size, % of the big words (reference 52). */
  randomSmall: number;
  /** Every other word is small (reference: that's / the / best / part); share of those drawn small, %. */
  randomSmallShare: number;
  /** Size jitter, % (reference ~12). */
  randomJitter: number;
  /** Widest row, % of the frame width (reference ~40: "that's the" / "best part", "that you right" / "need it now"). */
  randomRowWidth: number;
  /** Cluster glide toward the middle as words land, % (reference ~20: it mostly grows from the upper left). */
  randomFollow: number;
  /** Glide time, s (reference ~0.45). */
  randomGlideSec: number;
  /** Slow drift of the cluster, % of the reference. */
  randomDrift: number;
  /** How a random-word line leaves. */
  randomExit: RainExit;
  /** Zoom exit: how big it gets, % (reference ~340). */
  exitZoom: number;
  /** Exit time, s (reference ~0.3). */
  exitSec: number;

  // big words
  bigFont: string;
  /** Largest cap height, % of the frame height (reference 53-62). */
  bigCap: number;
  /** Width a long word is fitted to, % W (reference 72). */
  bigWidth: number;
  popOn: boolean;
  /** Pop: size it lands at, % (reference 78). */
  popFrom: number;
  /** Pop time, s (reference 0.27). */
  popSec: number;
  scaleDownOn: boolean;
  /** Scale-down: size it comes in at, % (reference ~170). */
  scaleDownFrom: number;
  /** Scale-down time, s (reference ~0.12). */
  scaleDownSec: number;
  /** Torn slices along the edges, % of the reference. */
  slices: number;
  /** The last big word fades out over this, s (reference ~0.3). */
  fadeSec: number;

  // small text (circle / bars)
  smallFont: string;
  /** Small text cap height, % of H x 10 (reference 72 = 0.072 H with the Onest stand-in, as wide as Coolvetica's line). */
  smallSize: number;

  // circle
  /** First radius, % H (reference 24). */
  circleStart: number;
  /** Radius added per word, % H (reference ~13: 0.24 -> 0.40 -> 0.48 -> 0.60 H). */
  circleGrow: number;
  /** Glide to the new size, s (reference ~0.2). */
  circleGlideSec: number;
  /** Torn circle edge, % of the reference. */
  circleTear: number;

  // bars
  barMin: number;
  barMax: number;
  /** Band tilt, degrees (reference ~1.5). */
  barTilt: number;
  /** The band fades out when the line ends, s (reference ~0.27). */
  barFadeSec: number;

  /** Height of the text centre, % (reference 50). */
  textY: number;

  pawShow: boolean;
  pawSize: number;
  wmShow: boolean;
  wmText: string;
  wmSize: number;
  seed: number;
}

export const RAIN_LYRICS_V1_DEFAULTS: RainLyricsV1Settings = {
  v: RAIN_LYRICS_V1_VERSION,
  palette: 'storm',
  dark: RAIN_PALETTES[0].dark,
  cloudLo: RAIN_PALETTES[0].cloudLo,
  cloudHi: RAIN_PALETTES[0].cloudHi,
  inkDark: RAIN_PALETTES[0].inkDark,
  inkLight: RAIN_PALETTES[0].inkLight,
  cloudOn: true,
  cloudScale: 100,
  cloudDrift: 100,
  cloudContrast: 100,
  flipWords: true,
  startLight: true,
  only: 'auto',
  wRandom: 60,
  wBig: 70,
  wCircle: 40,
  wBars: 35,
  maxWords: 7,
  randomFont: 'narrow',
  randomSize: 21,
  randomSmall: 52,
  randomSmallShare: 100,
  randomJitter: 12,
  randomRowWidth: 40,
  randomFollow: 8,
  randomGlideSec: 0.45,
  randomDrift: 100,
  randomExit: 'auto',
  exitZoom: 340,
  exitSec: 0.3,
  bigFont: 'bebas',
  bigCap: 55,
  bigWidth: 72,
  popOn: true,
  popFrom: 78,
  popSec: 0.27,
  scaleDownOn: true,
  scaleDownFrom: 170,
  scaleDownSec: 0.12,
  slices: 100,
  fadeSec: 0.3,
  smallFont: 'coolvetica',
  smallSize: 72,
  circleStart: 24,
  circleGrow: 13,
  circleGlideSec: 0.2,
  circleTear: 100,
  barMin: 30,
  barMax: 85,
  barTilt: 1.5,
  barFadeSec: 0.27,
  textY: 50,
  pawShow: true,
  pawSize: 100,
  wmShow: true,
  wmText: '',
  wmSize: 100,
  seed: 1,
};

export const RAIN_LYRICS_V1_SPEC = {
  cloudScale: { min: 40, max: 300, step: 5 },
  cloudDrift: { min: 0, max: 400, step: 5 },
  cloudContrast: { min: 0, max: 200, step: 5 },
  wRandom: { min: 0, max: 100, step: 1 },
  wBig: { min: 0, max: 100, step: 1 },
  wCircle: { min: 0, max: 100, step: 1 },
  wBars: { min: 0, max: 100, step: 1 },
  maxWords: { min: 2, max: 12, step: 1 },
  randomSize: { min: 5, max: 35, step: 0.5 },
  randomSmall: { min: 25, max: 100, step: 1 },
  randomSmallShare: { min: 0, max: 100, step: 1 },
  randomJitter: { min: 0, max: 40, step: 1 },
  randomRowWidth: { min: 25, max: 90, step: 1 },
  randomFollow: { min: 0, max: 100, step: 1 },
  randomGlideSec: { min: 0.1, max: 1.5, step: 0.05 },
  randomDrift: { min: 0, max: 300, step: 5 },
  exitZoom: { min: 110, max: 500, step: 10 },
  exitSec: { min: 0.1, max: 1, step: 0.05 },
  bigCap: { min: 20, max: 75, step: 1 },
  bigWidth: { min: 40, max: 95, step: 1 },
  popFrom: { min: 40, max: 99, step: 1 },
  popSec: { min: 0.05, max: 0.8, step: 0.01 },
  scaleDownFrom: { min: 105, max: 400, step: 5 },
  scaleDownSec: { min: 0.04, max: 0.6, step: 0.01 },
  slices: { min: 0, max: 300, step: 1 },
  fadeSec: { min: 0, max: 1, step: 0.05 },
  smallSize: { min: 15, max: 120, step: 1 },
  circleStart: { min: 5, max: 60, step: 1 },
  circleGrow: { min: 2, max: 40, step: 1 },
  circleGlideSec: { min: 0.03, max: 0.8, step: 0.01 },
  circleTear: { min: 0, max: 300, step: 1 },
  barMin: { min: 10, max: 95, step: 1 },
  barMax: { min: 10, max: 100, step: 1 },
  barTilt: { min: 0, max: 8, step: 0.1 },
  barFadeSec: { min: 0, max: 1, step: 0.05 },
  textY: { min: 25, max: 75, step: 1 },
  pawSize: { min: 40, max: 300, step: 1 },
  wmSize: { min: 40, max: 300, step: 1 },
} as const;
export type RainNumKey = keyof typeof RAIN_LYRICS_V1_SPEC;

const HEX = /^#[0-9a-fA-F]{6}$/;
const hex = (v: unknown, d: string) => (typeof v === 'string' && HEX.test(v) ? v.toUpperCase() : d);
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
const oneOf = <T extends string>(v: unknown, list: readonly T[], d: T): T => (typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : d);
const face = (v: unknown, ids: readonly string[], d: string) => (typeof v === 'string' && (ids.includes(v) || /^custom:.{1,80}$/.test(v)) ? v : d);

export function rainLyricsV1Settings(style: Pick<LyricStyleConfig, 'rainLyricsV1'> | null | undefined): RainLyricsV1Settings {
  const r = (style?.rainLyricsV1 && typeof style.rainLyricsV1 === 'object' ? style.rainLyricsV1 : {}) as Record<string, unknown>;
  const D = RAIN_LYRICS_V1_DEFAULTS;
  const out = { ...D } as RainLyricsV1Settings;
  const o = out as unknown as Record<string, unknown>;
  for (const k of Object.keys(RAIN_LYRICS_V1_SPEC) as RainNumKey[]) {
    const sp = RAIN_LYRICS_V1_SPEC[k];
    const v = r[k];
    o[k] = typeof v === 'number' && Number.isFinite(v) ? Math.min(sp.max, Math.max(sp.min, v)) : D[k];
  }
  out.maxWords = Math.round(out.maxWords);
  for (const k of ['cloudOn', 'flipWords', 'startLight', 'popOn', 'scaleDownOn', 'pawShow', 'wmShow'] as const) out[k] = bool(r[k], D[k]);
  for (const k of ['dark', 'cloudLo', 'cloudHi', 'inkDark', 'inkLight'] as const) out[k] = hex(r[k], D[k]);
  out.palette = typeof r.palette === 'string' && (r.palette === 'custom' || RAIN_PALETTES.some((p) => p.id === r.palette)) ? r.palette : D.palette;
  out.only = oneOf(r.only, ['auto', ...RAIN_EFFECTS] as const, D.only);
  out.randomExit = oneOf(r.randomExit, ['auto', 'zoom', 'smear', 'cut'] as const, D.randomExit);
  out.randomFont = face(r.randomFont, RANDOM_IDS, D.randomFont);
  out.bigFont = face(r.bigFont, BIG_IDS, D.bigFont);
  out.smallFont = face(r.smallFont, SMALL_IDS, D.smallFont);
  out.wmText = typeof r.wmText === 'string' ? r.wmText.slice(0, 64) : D.wmText;
  out.seed = typeof r.seed === 'number' && Number.isFinite(r.seed) ? Math.round(Math.min(99999, Math.max(0, r.seed))) : D.seed;
  if (out.barMax < out.barMin) out.barMax = out.barMin;
  out.v = RAIN_LYRICS_V1_VERSION;
  return out;
}

export function rainColors(s: Pick<RainLyricsV1Settings, 'palette' | 'dark' | 'cloudLo' | 'cloudHi' | 'inkDark' | 'inkLight'>): Omit<RainPalette, 'id' | 'label'> {
  const p = RAIN_PALETTES.find((x) => x.id === s.palette);
  if (p) return { dark: p.dark, cloudLo: p.cloudLo, cloudHi: p.cloudHi, inkDark: p.inkDark, inkLight: p.inkLight };
  return { dark: s.dark, cloudLo: s.cloudLo, cloudHi: s.cloudHi, inkDark: s.inkDark, inkLight: s.inkLight };
}

export function rainResetToReference(s: RainLyricsV1Settings): RainLyricsV1Settings {
  const keep = (k: 'randomFont' | 'bigFont' | 'smallFont') => (s[k].startsWith('custom:') ? s[k] : RAIN_LYRICS_V1_DEFAULTS[k]);
  return { ...RAIN_LYRICS_V1_DEFAULTS, wmText: s.wmText, seed: s.seed, randomFont: keep('randomFont'), bigFont: keep('bigFont'), smallFont: keep('smallFont') };
}

// ---- plan --------------------------------------------------------------------------------------------------

export interface RainWord {
  text: string;
  start: number;
  end: number;
}
export interface RainSeg {
  index: number;
  effect: RainEffect;
  words: RainWord[];
  start: number;
  until: number;
  /** Random words: how the line leaves. */
  exit: 'zoom' | 'smear' | 'cut';
  /** Big words: does the first word come in huge and scale down (else it pops)? */
  scaleDown: boolean;
  /** Background light at the line's first word (it then swaps per word when flipWords). */
  light0: boolean;
}
export interface RainPlan {
  segs: RainSeg[];
}

export const RAIN_HOLD_SEC = 0.5;
const letters = (w: string) => w.replace(/[^\p{L}\p{N}]/gu, '');

export interface RainLineShape {
  nWords: number;
  secPerWord: number;
  /** Words of 1-3 letters. */
  short: number;
}

export function rainShapeFit(e: RainEffect, sh: RainLineShape): number {
  const n = sh.nWords;
  switch (e) {
    case 'random':
      return n >= 4 ? 1.25 : n === 3 ? 0.75 : 0.12;
    case 'big':
      return (n <= 2 ? 1.8 : n === 3 ? 1.4 : n === 4 ? 0.45 : 0.12) * (sh.secPerWord < 0.18 ? 0.5 : 1);
    case 'circle':
      return n >= 3 && n <= 6 ? 1 : n === 2 ? 0.4 : 0.15;
    default:
      return n >= 2 && n <= 5 ? 0.9 * (sh.short >= 2 ? 1.2 : 1) : 0.15;
  }
}

function weightOf(s: RainLyricsV1Settings, e: RainEffect): number {
  return e === 'random' ? s.wRandom : e === 'big' ? s.wBig : e === 'circle' ? s.wCircle : s.wBars;
}

export function rainPickEffect(s: RainLyricsV1Settings, i: number, sh: RainLineShape, prev: RainEffect | null): RainEffect {
  if (s.only !== 'auto') return s.only;
  const ws = RAIN_EFFECTS.map((e) => Math.max(0, weightOf(s, e) * rainShapeFit(e, sh) * (e === prev ? 0.3 : 1)));
  const total = ws.reduce((a, b) => a + b, 0);
  if (total <= 0) return 'big';
  let r = hash3(s.seed, i, 91) * total;
  for (let k = 0; k < ws.length; k++) {
    r -= ws[k];
    if (r < 0) return RAIN_EFFECTS[k];
  }
  return RAIN_EFFECTS[RAIN_EFFECTS.length - 1];
}

function chunkWords<T>(words: T[], maxWords: number): T[][] {
  if (words.length <= maxWords) return [words];
  const n = Math.ceil(words.length / maxWords);
  const size = Math.ceil(words.length / n);
  const out: T[][] = [];
  for (let i = 0; i < words.length; i += size) out.push(words.slice(i, i + size));
  return out;
}

function wordsOf(line: LyricLine): RainWord[] {
  let words = (Array.isArray(line.words) ? line.words : [])
    .filter((w) => w && typeof w.text === 'string' && w.text.trim() && Number.isFinite(w.start))
    .map((w) => ({ text: w.text.trim(), start: w.start, end: Number.isFinite(w.end) ? w.end : w.start + 0.3 }));
  if (!words.length) {
    const toks = String(line.text || '').split(/\s+/).filter(Boolean);
    const end = Number.isFinite(line.end) ? line.end : line.start + 2;
    const span = Math.max(0.2, end - line.start);
    words = toks.map((t, i) => ({ text: t, start: line.start + (span * i) / Math.max(1, toks.length), end: line.start + (span * (i + 1)) / Math.max(1, toks.length) }));
  }
  return words.sort((a, b) => a.start - b.start);
}

export function planRain(lines: LyricLine[], s: RainLyricsV1Settings): RainPlan {
  const sorted = (Array.isArray(lines) ? lines : []).filter((l) => l && Number.isFinite(l.start)).slice().sort((a, b) => a.start - b.start);
  const parts: Array<{ words: RainWord[]; lineEnd: number }> = [];
  for (const line of sorted) {
    const ws = wordsOf(line);
    if (!ws.length) continue;
    const chunks = chunkWords(ws, Math.max(2, s.maxWords));
    chunks.forEach((c, k) => {
      const last = c[c.length - 1];
      parts.push({ words: c, lineEnd: k === chunks.length - 1 && Number.isFinite(line.end) ? Math.max(line.end, last.end) : last.end });
    });
  }
  const segs: RainSeg[] = [];
  let prev: RainEffect | null = null;
  let light = s.startLight;
  parts.forEach((p, i) => {
    const ws = p.words;
    const span = Math.max(0.05, ws[ws.length - 1].end - ws[0].start);
    const shape: RainLineShape = { nWords: ws.length, secPerWord: span / ws.length, short: ws.filter((w) => letters(w.text).length <= 3).length };
    const effect = rainPickEffect(s, i, shape, prev);
    const prevWasBig = prev === 'big';
    // a big-word line cuts to the other colour on its first word; other lines start on the colour the
    // last line ended on (reference: "part" -> "baby," both on the cloud, "trust" -> "TRUST" a cut)
    if (i > 0 && (effect === 'big' || !s.flipWords)) light = !light;
    prev = effect;
    const exitPick: 'zoom' | 'smear' | 'cut' = s.randomExit === 'auto' ? (hash3(s.seed, i, 7) < 0.62 ? 'zoom' : 'smear') : s.randomExit;
    segs.push({
      index: i,
      effect,
      words: ws.map((w) => ({ ...w })),
      start: ws[0].start,
      until: Math.max(p.lineEnd, ws[ws.length - 1].start + RAIN_HOLD_SEC),
      exit: exitPick,
      // the scale-down entry alternates with the pop: not twice in a row for big lines in a row
      scaleDown: s.scaleDownOn && (!prevWasBig ? hash3(s.seed, i, 8) < 0.55 : hash3(s.seed, i, 8) < 0.25),
      light0: light,
    });
    // the line ends on this colour (it swaps on every word after the first)
    if (s.flipWords && ws.length % 2 === 0) light = !light;
  });
  for (let i = 0; i < segs.length; i++) {
    const next = segs[i + 1];
    if (next) segs[i].until = Math.min(Math.max(segs[i].until, segs[i].start + 0.1), next.start);
  }
  return { segs };
}

export function rainSegAt(plan: Pick<RainPlan, 'segs'>, t: number): number {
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

/** Words shown at t and when the last of them landed. */
export function rainShownAt(seg: RainSeg, t: number): { n: number; landed: number } {
  let n = 0;
  let landed = seg.start;
  for (const w of seg.words) {
    if (w.start <= t + 1e-9) {
      n++;
      landed = w.start;
    } else break;
  }
  return { n, landed };
}

/** Background light at t inside a segment (swapping per word when flipWords). */
export function rainLightAt(seg: RainSeg, s: Pick<RainLyricsV1Settings, 'flipWords'>, t: number): boolean {
  if (!s.flipWords) return seg.light0;
  const { n } = rainShownAt(seg, t);
  return Math.max(0, n - 1) % 2 === 0 ? seg.light0 : !seg.light0;
}

// ---- motion ------------------------------------------------------------------------------------------------

export const easeOut3 = (u: number) => 1 - Math.pow(1 - Math.max(0, Math.min(1, u)), 3);
/** Soft glide: starts and stops with zero speed (C1 at both ends, fastest at a third). */
export const easeGlide = (u: number) => {
  const x = Math.max(0, Math.min(1, u));
  const v = 1 - x;
  return 1 - v * v * v * (1 + 3 * x);
};
/** Smoothstep 0..1 (fades, so nothing starts or stops with a jolt). */
export const smooth01 = (u: number) => {
  const x = Math.max(0, Math.min(1, u));
  return x * x * (3 - 2 * x);
};
/**
 * Smooth 1-D value noise in -0.5..0.5: seeded values at whole x, quintic-blended in between (no
 * steps, no kinks). Continuous in x, so an effect driven by noise(t * rate) moves fluidly at any
 * frame rate (the old torn edges / smear re-rolled their offsets 10-30 times a second and read as glitches).
 */
export function smoothNoise1(seed: number, a: number, x: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * f * (f * (f * 6 - 15) + 10);
  const v0 = hash3(seed, a, i);
  const v1 = hash3(seed, a, i + 1);
  return v0 + (v1 - v0) * u - 0.5;
}
/** A torn-slice push from smooth noise: zero most of the time, easing out to +-0.5 and back. */
export function tearShape(v: number): number {
  const m = Math.abs(v);
  if (m <= 0.12) return 0;
  const k = smooth01((m - 0.12) / 0.3) * 0.5;
  return v < 0 ? -k : k;
}

/** Big word entry scale at dt after it lands (pop: from -> 1 ease-out; scale-down: from > 1 -> 1). */
export function rainEntryScale(dt: number, from: number, sec: number): number {
  if (dt >= sec || sec <= 0) return 1;
  return from + (1 - from) * easeOut3(dt / sec);
}

/**
 * Circle radius (fraction of H) at t: grows by `circleGrow` % H per word, gliding to each new size, and
 * swells slowly. Each word's growth is its own eased step added on top of the others, so a word that
 * lands while the last glide is still running carries on from where the circle is (no snap).
 */
export function rainCircleRadius(seg: RainSeg, t: number, s: Pick<RainLyricsV1Settings, 'circleStart' | 'circleGrow' | 'circleGlideSec'>): number {
  const words = seg.words;
  if (!words.length || words[0].start > t + 1e-9) return 0;
  const g = s.circleGrow / 100;
  const r0 = s.circleStart / 100;
  const glide = Math.max(0.01, s.circleGlideSec);
  let r = r0 * 0.35 + r0 * 0.65 * easeOut3((t - words[0].start) / glide);
  for (let k = 1; k < words.length && words[k].start <= t + 1e-9; k++) r += g * easeOut3((t - words[k].start) / glide);
  // and a slow, steady swell over the whole line (+6 % H a second)
  return r + 0.06 * Math.max(0, t - seg.start);
}

/** Invert bar for word k of a segment: height (fraction of H) and tilt (degrees). */
export function rainBar(seg: RainSeg, k: number, s: Pick<RainLyricsV1Settings, 'barMin' | 'barMax' | 'barTilt' | 'seed'>): { h: number; deg: number } {
  const u = hash3(s.seed, seg.index * 64 + k, 61);
  // the first word gets a tall band (reference "I": 0.85 H), the others vary
  const h = k === 0 ? s.barMax / 100 : (s.barMin + (s.barMax - s.barMin) * u * 0.75) / 100;
  const deg = (hash3(s.seed, seg.index * 64 + k, 62) - 0.5) * 2 * s.barTilt;
  return { h, deg };
}

// ---- random-word cluster layout ------------------------------------------------------------------------------

export interface RainPlaced {
  /** Word centre relative to the cluster origin, px. */
  x: number;
  y: number;
  /** Font px. */
  px: number;
  /** Advance width at px. */
  w: number;
  big: boolean;
}
export interface RainCluster {
  words: RainPlaced[];
}

/** Is word i of a line drawn small? Every other word (the 2nd, 4th, ...), each with a `randomSmallShare` % chance. */
export function rainIsSmall(text: string, i: number, s: Pick<RainLyricsV1Settings, 'randomSmallShare' | 'seed'>, key: number): boolean {
  if (i % 2 === 0) return false;
  void text;
  return hash3(s.seed, key * 31 + i, 71) * 100 < s.randomSmallShare;
}

/**
 * Lays the words of a random-words line out in rows (big and small words, rows no wider than
 * rowWidth, each row nudged sideways by a seeded amount, small words sitting on the big words'
 * baseline). Positions are relative to the first word's left baseline. `measure(text, px)` gives
 * advance widths. Words never overlap: each one starts after the previous one plus a gap, and rows
 * are a full big line apart.
 */
export function rainLayoutCluster(texts: string[], W: number, H: number, s: Pick<RainLyricsV1Settings, 'randomSize' | 'randomSmall' | 'randomSmallShare' | 'randomJitter' | 'randomRowWidth' | 'seed'>, key: number, measure: (text: string, px: number) => number): RainCluster {
  const big = (s.randomSize / 100) * H;
  const maxRow = (s.randomRowWidth / 100) * W;
  const words: RainPlaced[] = [];
  let x = 0;
  let row = 0;
  let rowStart = 0;
  texts.forEach((text, i) => {
    const small = rainIsSmall(text, i, s, key);
    const jit = 1 + ((hash3(s.seed, key * 17 + i, 72) - 0.5) * 2 * s.randomJitter) / 100;
    const px = (small ? big * (s.randomSmall / 100) : big) * jit;
    const w = measure(text, px);
    const gap = 0.16 * Math.min(px, big);
    let nx = i === 0 ? 0 : x + gap;
    if (i > 0 && nx + w - rowStart > maxRow && !small) {
      row++;
      // the next row starts under the previous one, nudged right or left
      rowStart = (hash3(s.seed, key * 13 + row, 73) - 0.3) * big * 1.4;
      nx = rowStart;
    }
    words.push({ x: nx + w / 2, y: row, px, w, big: !small });
    x = nx + w;
  });
  // rows stacked tight but never touching: each baseline sits under the row above by that row's
  // descent plus this row's ascent (reference "that's the" / "best part": ~0.9 of a big word apart)
  const rows = Math.max(0, ...words.map((w) => w.y)) + 1;
  const asc = new Array<number>(rows).fill(0);
  const desc = new Array<number>(rows).fill(0);
  for (const w of words) {
    asc[w.y] = Math.max(asc[w.y], w.px * 0.72);
    desc[w.y] = Math.max(desc[w.y], w.px * 0.2);
  }
  const base = new Array<number>(rows).fill(0);
  for (let r = 1; r < rows; r++) base[r] = base[r - 1] + desc[r - 1] + asc[r] + 0.03 * big;
  for (const w of words) w.y = base[w.y];
  return { words };
}

/** Bounding box of the first n placed words (baseline-relative y, cap ~0.72 px tall). */
export function rainClusterBox(c: RainCluster, n: number): { x0: number; x1: number; y0: number; y1: number } {
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (let i = 0; i < Math.min(n, c.words.length); i++) {
    const w = c.words[i];
    x0 = Math.min(x0, w.x - w.w / 2);
    x1 = Math.max(x1, w.x + w.w / 2);
    y0 = Math.min(y0, w.y - w.px * 0.75);
    y1 = Math.max(y1, w.y + w.px * 0.22);
  }
  if (!Number.isFinite(x0)) return { x0: 0, x1: 0, y0: 0, y1: 0 };
  return { x0, x1, y0, y1 };
}

/** Do two placed words overlap (with a small margin)? */
export function rainOverlap(a: RainPlaced, b: RainPlaced): boolean {
  const ax0 = a.x - a.w / 2;
  const ax1 = a.x + a.w / 2;
  const bx0 = b.x - b.w / 2;
  const bx1 = b.x + b.w / 2;
  const ay0 = a.y - a.px * 0.72;
  const ay1 = a.y + a.px * 0.2;
  const by0 = b.y - b.px * 0.72;
  const by1 = b.y + b.px * 0.2;
  return ax0 < bx1 - 0.5 && bx0 < ax1 - 0.5 && ay0 < by1 - 0.5 && by0 < ay1 - 0.5;
}

/**
 * Where the cluster origin sits at t: a seeded start (upper left of the middle, reference 0.19 W /
 * 0.29 H for the first word), gliding by `follow` toward centring the words shown so far each time
 * one lands (ease-out over glideSec), plus a slow seeded drift. Clamped so the box stays inside the
 * frame (5 % margins) whatever the settings.
 */
export function rainClusterOrigin(
  seg: RainSeg,
  c: RainCluster,
  t: number,
  W: number,
  H: number,
  s: Pick<RainLyricsV1Settings, 'randomFollow' | 'randomGlideSec' | 'randomDrift' | 'textY' | 'seed'>
): { x: number; y: number } {
  const ax = (0.16 + 0.05 * hash3(s.seed, seg.index, 74)) * W;
  const ay = (s.textY / 100 - 0.06 + 0.04 * hash3(s.seed, seg.index, 75)) * H;
  const follow = s.randomFollow / 100;
  const offFor = (k: number) => {
    if (k <= 0) return { x: 0, y: 0 };
    const b = rainClusterBox(c, k);
    return { x: (W / 2 - (ax + (b.x0 + b.x1) / 2)) * follow, y: ((s.textY / 100) * H - (ay + (b.y0 + b.y1) / 2)) * follow };
  };
  // every landed word adds its own soft glide (starts and stops at rest), summed: a word that lands
  // mid-glide carries the motion on from where the cluster is, never snapping
  const glide = Math.max(0.05, s.randomGlideSec);
  let gx = 0;
  let gy = 0;
  let prev = offFor(0);
  for (let k = 0; k < seg.words.length && seg.words[k].start <= t + 1e-9; k++) {
    const cur = offFor(k + 1);
    const e = easeGlide((t - seg.words[k].start) / glide);
    gx += (cur.x - prev.x) * e;
    gy += (cur.y - prev.y) * e;
    prev = cur;
  }
  const drift = (s.randomDrift / 100) * 0.03;
  const dt = Math.max(0, t - seg.start);
  const dir = hash3(s.seed, seg.index, 76) * Math.PI * 2;
  let x = ax + gx + Math.cos(dir) * drift * W * dt;
  let y = ay + gy + Math.sin(dir) * drift * H * dt * 0.5;
  // keep the whole line (every word, shown or not yet) inside the frame
  const box = rainClusterBox(c, c.words.length);
  const mx = 0.05 * W;
  const my = 0.06 * H;
  if (box.x1 - box.x0 <= W - 2 * mx) x = Math.min(W - mx - box.x1, Math.max(mx - box.x0, x));
  else x = W / 2 - (box.x0 + box.x1) / 2;
  if (box.y1 - box.y0 <= H * 0.86 - 2 * my) y = Math.min(H * 0.86 - my - box.y1, Math.max(my - box.y0, y));
  else y = (s.textY / 100) * H - (box.y0 + box.y1) / 2;
  return { x, y };
}

/** Fit a random-word cluster: the scale (<= 1) that keeps the whole line inside 90 % x 78 % of the frame. */
export function rainClusterFit(c: RainCluster, W: number, H: number): number {
  const b = rainClusterBox(c, c.words.length);
  const w = b.x1 - b.x0;
  const h = b.y1 - b.y0;
  return Math.min(1, (0.9 * W) / Math.max(1, w), (0.78 * H) / Math.max(1, h));
}

/** Big word fit: cap px and squeeze for a word `adv1` px wide at 1 px with cap `capEm`. Always inside bigWidth. */
export function rainBigFit(adv1: number, capEm: number, W: number, H: number, s: Pick<RainLyricsV1Settings, 'bigCap' | 'bigWidth'>, squeeze: number): { px: number; sx: number } {
  const pxCap = ((s.bigCap / 100) * H) / Math.max(0.3, capEm);
  const maxW = (s.bigWidth / 100) * W;
  const w = adv1 * pxCap * squeeze;
  if (w <= maxW) return { px: pxCap, sx: squeeze };
  return { px: maxW / (adv1 * squeeze), sx: squeeze };
}

// ---- fonts -------------------------------------------------------------------------------------------------

export const RAIN_LYRICS_V1_FONT_LOADS: readonly string[] = ['400 64px "Liberation Sans Narrow"', '400 96px "OPB Bebas Neue"', '500 48px "Onest"', '400 48px "Coolvetica"', '400 32px "Cadence Arial"'];

export function rainLyricsV1FontLoads(style: Pick<LyricStyleConfig, 'animationStyle' | 'rainLyricsV1'> | null | undefined): string[] {
  if (style?.animationStyle !== 'rain-lyrics-v1') return [];
  const s = rainLyricsV1Settings(style);
  const out = new Set<string>(RAIN_LYRICS_V1_FONT_LOADS);
  for (const [id, list] of [
    [s.randomFont, RAIN_RANDOM_FONTS],
    [s.bigFont, RAIN_BIG_FONTS],
    [s.smallFont, RAIN_SMALL_FONTS],
  ] as const) {
    const f = (list as ReadonlyArray<{ id: string; load: string }>).find((x) => x.id === id);
    if (f) out.add(f.load);
    else if (id.startsWith('custom:')) out.add(`400 64px "${id.slice(7).replace(/"/g, '')}"`);
  }
  return [...out];
}
