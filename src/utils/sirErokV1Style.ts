/**
 * "sir.erok v1": pure (DOM-free, unit-tested) logic. A new style (`sir-erok-v1`, every setting nested
 * in `style.sirErokV1`, one Firestore field).
 *
 * Measured frame by frame on the reference clip video1-sir-erok.mp4 (768x576, 30 fps, 61.2 s; frames
 * and measurements in work/erokrain/ref/). Sizes are fractions of the frame (W wide, H high).
 *  - Two backgrounds swapping on every new line: black #000000 and a white #F3F3F3 with a strong
 *    vignette (centre 243, corners ~110). Text is white on black, near-black on white.
 *  - WORD TYPE: a high-contrast didone in capitals (Vogue; Bodoni Moda 11 pt until it is uploaded), tracking ~0.06 em, the line
 *    building word by word, centred. Each new word re-fits the line inside a box: cap height at most
 *    ~0.24 H for one short word ("I'M", "SO"), otherwise the width set to ~0.72-0.75 W ("I KNEW YOU
 *    WERE" 0.74 W). It never leaves the box: lines too long for a readable size are squeezed (condensed)
 *    instead. While a word holds, the LETTER SPACING OPENS: the line gets ~+12-13 % wider by the next
 *    word (slow at first then faster, (dt / hold)^1.75) while the cap height stays exactly the same
 *    (measured on 26 holds of the clip: "COME TO ME" 598 -> 660 px wide, cap 72 -> 73 px; "OF ANYTHING"
 *    593 -> 669 px, cap 68 px throughout; the ink of the letters themselves does not grow). Never wider
 *    than 0.92 W. (v1 / v2 zoomed the whole line instead, so the spacing never moved: fixed in v3.)
 *  - BACKGROUND TEXT: the same line ~1.95x bigger behind it, 19-21 % of the text colour (grey 47 on
 *    black, ~192 on the white centre), soft, running off both edges and repeated, zooming with the line.
 *  - RED STRETCH: every few lines (reference: lines 1, 4, ... ~every 3rd line, 9 red words in ~55 lines,
 *    clustered; `redEvery` picks every 1-6 lines) the last word lands in red (#F41A0A on black, #FD5E51 on white) as a
 *    tall condensed word behind the (now small, cap 0.08 H) white line: 0.52 W wide, its height growing
 *    from 0.23 H to 0.43 H over the word (accelerating), with a red glow and a dim red glow in the
 *    background (top-middle 18 -> 50 red), the red word huge and faint behind; when the line ends the
 *    red word stays alone for a few frames.
 *  - RED LINE: a whole line in red with the glow ("YOUR ENEMY", "DARK HORSE").
 *  - STRETCH: a white line whose letters grow taller while it holds ("READY FOR": cap 0.20 -> 0.30 H).
 *  - TILT: a line turned ~14 degrees ("HEY, HEY, HEY, HEY").
 *  - Texture: thin hair cracks through the letters, a few frames after some words break into
 *    horizontal slices, small grey blocks flicker now and then, blank black gaps between lines, and
 *    "SIR.EROK" small and bold at the end (cap 0.038 H).
 *
 * Which line gets which effect is decided here (planSirErok), deterministically from the lyrics, the
 * weights and the seed, so the preview and the export match frame for frame.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { SHARED_FONTS } from './fontCatalogue';
import { hash3, strHash } from './textSpriteCache';

export const SIR_EROK_V1_VERSION = 3;

export type SirEffect = 'fit' | 'red' | 'redLine' | 'stretch' | 'tilt';
export const SIR_EFFECTS: SirEffect[] = ['fit', 'red', 'redLine', 'stretch', 'tilt'];
export const SIR_EFFECT_LABELS: Record<SirEffect, string> = {
  fit: 'Word type (fits the box)',
  red: 'Red stretching word',
  redLine: 'Red line',
  stretch: 'Stretching line',
  tilt: 'Tilted line',
};
export type SirOnly = 'auto' | SirEffect;
export type SirFlipBy = 'line' | 'word' | 'off';
export type SirBgAlign = 'center' | 'left';
export type SirWmPlace = 'end' | 'always';
export type SirCase = 'upper' | 'asis';
/** What a held line does: its letter spacing opens (reference) or the whole line zooms in (v1 / v2). */
export type SirHoldMotion = 'spacing' | 'zoom';

// ---- palettes --------------------------------------------------------------------------------------------

export interface SirPalette {
  id: string;
  label: string;
  /** Dark background. */
  dark: string;
  /** Light background (centre of its vignette). */
  light: string;
  /** Text on the dark background. */
  inkDark: string;
  /** Text on the light background. */
  inkLight: string;
  /** The stretching word / red line colour. */
  accent: string;
}
export const SIR_PALETTES: SirPalette[] = [
  { id: 'noir-red', label: 'Noir / red (reference)', dark: '#000000', light: '#F3F3F3', inkDark: '#FFFFFF', inkLight: '#0B0B0B', accent: '#F41A0A' },
  { id: 'noir-gold', label: 'Noir / gold', dark: '#000000', light: '#F2EEE6', inkDark: '#FFFFFF', inkLight: '#111111', accent: '#E8B423' },
  { id: 'noir-blue', label: 'Noir / electric blue', dark: '#000000', light: '#F1F3F6', inkDark: '#FFFFFF', inkLight: '#0A0C10', accent: '#2F6BFF' },
  { id: 'noir-violet', label: 'Noir / violet', dark: '#030005', light: '#F3F1F5', inkDark: '#FFFFFF', inkLight: '#0D0A10', accent: '#9B3CFF' },
  { id: 'noir-pink', label: 'Noir / hot pink', dark: '#000000', light: '#F6F0F3', inkDark: '#FFFFFF', inkLight: '#120A0E', accent: '#FF2E88' },
  { id: 'noir-acid', label: 'Noir / acid green', dark: '#000000', light: '#F1F4EE', inkDark: '#FFFFFF', inkLight: '#0A0D08', accent: '#7DFF1E' },
  { id: 'noir-cyan', label: 'Noir / cyan', dark: '#000203', light: '#EFF5F6', inkDark: '#FFFFFF', inkLight: '#071012', accent: '#14D8F0' },
  { id: 'noir-orange', label: 'Noir / orange', dark: '#000000', light: '#F5F1EC', inkDark: '#FFFFFF', inkLight: '#120C07', accent: '#FF6A13' },
  { id: 'blood-cream', label: 'Blood / cream', dark: '#0A0000', light: '#F4ECDD', inkDark: '#FBEFDF', inkLight: '#1A0B05', accent: '#D0101A' },
  { id: 'ink-paper', label: 'Ink / paper', dark: '#0B0B0E', light: '#ECE6D8', inkDark: '#F1ECE0', inkLight: '#141210', accent: '#B3261E' },
  { id: 'navy-ice', label: 'Navy / ice', dark: '#020617', light: '#E9F0F7', inkDark: '#EEF4FF', inkLight: '#06102A', accent: '#FF3B3B' },
  { id: 'forest-mint', label: 'Forest / mint', dark: '#020B06', light: '#ECF4EE', inkDark: '#F0FFF5', inkLight: '#04140B', accent: '#2BE38A' },
  { id: 'wine-blush', label: 'Wine / blush', dark: '#120207', light: '#F7EAEE', inkDark: '#FFF0F4', inkLight: '#22060F', accent: '#FF4F7B' },
  { id: 'espresso-sand', label: 'Espresso / sand', dark: '#0E0805', light: '#EEE3D3', inkDark: '#F7EBDC', inkLight: '#1C120B', accent: '#E3712A' },
  { id: 'plum-lilac', label: 'Plum / lilac', dark: '#0C0412', light: '#EEE8F6', inkDark: '#F6EEFF', inkLight: '#1A0B26', accent: '#C04BFF' },
  { id: 'teal-foam', label: 'Deep teal / foam', dark: '#011012', light: '#E8F3F2', inkDark: '#E9FFFD', inkLight: '#03191B', accent: '#00C2B2' },
  { id: 'charcoal-lime', label: 'Charcoal / lime', dark: '#111111', light: '#F0F0EA', inkDark: '#FAFAF5', inkLight: '#151515', accent: '#C6FF00' },
  { id: 'slate-coral', label: 'Slate / coral', dark: '#0D1117', light: '#F2F0EE', inkDark: '#F5F7FA', inkLight: '#10141A', accent: '#FF6F59' },
  { id: 'midnight-amber', label: 'Midnight / amber', dark: '#05050F', light: '#F4EFE4', inkDark: '#FFF6E5', inkLight: '#0C0C1A', accent: '#FFB000' },
  { id: 'cobalt-white', label: 'Cobalt / white', dark: '#020A3A', light: '#F2F4FA', inkDark: '#FFFFFF', inkLight: '#04103F', accent: '#FFD400' },
  { id: 'oxblood-gold', label: 'Oxblood / gold', dark: '#1A0306', light: '#F3E9DA', inkDark: '#FFF1E2', inkLight: '#2A050A', accent: '#E0A82E' },
  { id: 'smoke-red', label: 'Smoke / red', dark: '#1B1B1D', light: '#E6E6E6', inkDark: '#F4F4F4', inkLight: '#1C1C1C', accent: '#FF2A2A' },
  { id: 'bone-black', label: 'Bone / black red', dark: '#050505', light: '#E9E2D2', inkDark: '#EDE6D6', inkLight: '#0A0A0A', accent: '#8E0F12' },
  { id: 'mono', label: 'Mono (no colour)', dark: '#000000', light: '#F3F3F3', inkDark: '#FFFFFF', inkLight: '#0B0B0B', accent: '#BDBDBD' },
  { id: 'sepia', label: 'Sepia', dark: '#120C06', light: '#EADBC2', inkDark: '#F4E6CE', inkLight: '#1E140A', accent: '#C1662B' },
  { id: 'emerald', label: 'Black / emerald', dark: '#000000', light: '#EEF3EF', inkDark: '#FFFFFF', inkLight: '#08110B', accent: '#12B76A' },
  { id: 'rose-gold', label: 'Black / rose gold', dark: '#050303', light: '#F6EEEA', inkDark: '#FFF7F3', inkLight: '#140B08', accent: '#E8917B' },
  { id: 'ultraviolet', label: 'Black / ultraviolet', dark: '#02000A', light: '#F0EEF8', inkDark: '#F7F3FF', inkLight: '#0B0720', accent: '#6A2CFF' },
  { id: 'sunset', label: 'Night / sunset', dark: '#08030A', light: '#F8EEE6', inkDark: '#FFF3EA', inkLight: '#1B0B10', accent: '#FF4E3A' },
  { id: 'ice-cyan', label: 'Ice / cyan', dark: '#03080D', light: '#EAF4FA', inkDark: '#EAF7FF', inkLight: '#061620', accent: '#38BDF8' },
  { id: 'toxic', label: 'Toxic', dark: '#030603', light: '#EEF5E6', inkDark: '#F2FFE9', inkLight: '#0A1405', accent: '#A3FF12' },
  { id: 'blush-noir', label: 'Blush / noir', dark: '#140A0E', light: '#F9E9EF', inkDark: '#FFEFF5', inkLight: '#2A0E18', accent: '#FF2F6D' },
  { id: 'steel-orange', label: 'Steel / orange', dark: '#0A0D10', light: '#E9ECEF', inkDark: '#F1F4F7', inkLight: '#0E1216', accent: '#FF7A00' },
  { id: 'cream-ink', label: 'Cream / ink blue', dark: '#04060F', light: '#F5EEDC', inkDark: '#F6EFDD', inkLight: '#0A1030', accent: '#3355FF' },
];

// ---- fonts -------------------------------------------------------------------------------------------------

export const SIR_FONTS = [
  { id: 'vogue', label: 'Vogue (reference; Bodoni Moda until you upload it)', family: '"Vogue", "Bodoni Moda", "Playfair Display", Georgia, serif', load: '"Vogue"' },
  { id: 'bodoni', label: 'Bodoni Moda (free Vogue look-alike)', family: '"Bodoni Moda", "Playfair Display", Georgia, "Times New Roman", serif', load: '"Bodoni Moda"' },
  { id: 'playfair', label: 'Playfair Display', family: '"Playfair Display", "Bodoni Moda", Georgia, "Times New Roman", serif', load: '"Playfair Display"' },
  { id: 'cormorant', label: 'Cormorant Garamond', family: '"Thunder Serif", "Bodoni Moda", Georgia, serif', load: '"Thunder Serif"' },
  { id: 'fraunces', label: 'Fraunces Soft', family: '"VibeyV1 Fade", "Bodoni Moda", Georgia, serif', load: '"VibeyV1 Fade"' },
  { id: 'georgia', label: 'Georgia / system serif', family: 'Georgia, "Times New Roman", serif', load: '' },
  // 2026-12-31 the one shared font list (fontCatalogue.ts, Primo v2's 19 faces): every style offers it
  ...SHARED_FONTS.filter((f) => !['vogue', 'playfair', 'fraunces'].includes(f.id)).map((f) => ({ id: f.id, label: f.label, family: f.stack, load: f.load })),
];
const FONT_IDS = SIR_FONTS.map((f) => f.id) as readonly string[];
/** The end handle: bold condensed caps (Bebas Neue, SIL OFL, bundled). */
export const SIR_WM_FAMILY = '"OPB Bebas Neue", "League Gothic", Impact, sans-serif';

export function sirFontFamily(id: string): string {
  if (id.startsWith('custom:')) return `"${id.slice(7).replace(/"/g, '')}", "Bodoni Moda", Georgia, serif`;
  return (SIR_FONTS.find((f) => f.id === id) ?? SIR_FONTS[0]).family;
}

// ---- settings ----------------------------------------------------------------------------------------------

export interface SirErokV1Settings {
  v: number;
  /** A palette id or 'custom' (then the five colours below are read). */
  palette: string;
  dark: string;
  light: string;
  inkDark: string;
  inkLight: string;
  accent: string;

  /** Swap the background on every new line (reference), every word, or never. */
  flipBy: SirFlipBy;
  /** The first line on the light background (reference: no). */
  startLight: boolean;
  /** Blank gaps between lines go to the dark background (reference: yes). */
  gapDark: boolean;
  /** Vignette on the light background, % of the reference. */
  vignette: number;

  /** Face: a SIR_FONTS id or 'custom:<family>'. */
  font: string;
  fontWeight: number;
  /** Capitals (reference) or as written. */
  textCase: SirCase;
  /** Letter spacing, % of an em (reference 6). */
  tracking: number;

  /** Word type box: width, % of the frame width (reference 74). */
  boxWidth: number;
  /** Largest cap height (one short word), % of the frame height (reference 24). */
  maxCap: number;
  /** Below this cap height a long line is squeezed instead of shrunk further, % H. */
  minCap: number;
  /** Narrowest squeeze, % of the letter width. */
  minSqueeze: number;
  /** Height of the line centre, % of the frame (reference 50). */
  textY: number;
  /** Re-fit glide when a word lands, s (reference 0: a cut). */
  refitSec: number;

  /** The held-line motion on/off (letter spacing opening, or the zoom). */
  zoomOn: boolean;
  /** Letter spacing opens (reference) or the whole line zooms in. */
  holdMotion: SirHoldMotion;
  /** How much wider a held line gets by the next word, % (reference ~13). */
  zoomAmount: number;
  /** Shortest motion time, s: a word held less than this moves as if held this long (reference ~0.25). */
  zoomSec: number;
  /** Widest the motion may take the line, % W (reference 92). */
  maxWidth: number;

  bgTextOn: boolean;
  /** Background text size, % of the line (reference 195). */
  bgScale: number;
  /** Background text opacity, % (reference 20). */
  bgOpacity: number;
  /** Repeat the background text across the frame (reference: yes). */
  bgRepeat: boolean;
  /** Soft background text (drawn at half resolution; reference: yes). */
  bgSoft: boolean;
  bgAlign: SirBgAlign;

  /** Effect mix: only one effect, or picked per line. */
  only: SirOnly;
  /** Red stretching word on every Nth line (1-6; 0 = off). Reference ~3 (lines 1, 4, ...). */
  redEvery: number;
  wFit: number;
  wRedLine: number;
  wStretch: number;
  wTilt: number;
  /** Lines longer than this are cut into balanced parts. */
  maxWords: number;

  /** Red word: height when it lands / at the end, % H (reference 23 -> 43). */
  redFrom: number;
  redTo: number;
  /** Red word width, % W (reference 52). */
  redWidth: number;
  /** Line size while the red word shows, % H cap (reference 8). */
  redLineCap: number;
  /** Red glow, % of the reference. */
  redGlow: number;
  /** Red light in the background, % of the reference. */
  redBgGlow: number;
  /** The red word huge and faint behind, opacity % (reference 22). */
  redGhost: number;
  /** The red word stays alone after its line for this long, s (reference ~0.2). */
  redLinger: number;
  /** Share of red words that cut the background to the other colour as they land, % (reference ~30: "ARE", "DON'T"). */
  redCut: number;

  /** Stretching line: letters grow to this height, % (reference ~220). */
  stretchTo: number;
  /** Tilted line angle, degrees (reference 14 -> 25, clockwise). */
  tiltDeg: number;

  /** Hair cracks through the letters, % of the reference. */
  cracks: number;
  /** Share of words that break into slices for a few frames, %. */
  slices: number;
  /** Small grey blocks flickering, % of the reference. */
  blocks: number;

  wmShow: boolean;
  wmText: string;
  /** After the last line (reference) or always (bottom right). */
  wmPlace: SirWmPlace;
  wmSize: number;
  /** Draw the handle without its "@" (reference "SIR.EROK"). */
  wmHideAt: boolean;
  seed: number;
}

export const SIR_EROK_V1_DEFAULTS: SirErokV1Settings = {
  v: SIR_EROK_V1_VERSION,
  palette: 'noir-red',
  dark: SIR_PALETTES[0].dark,
  light: SIR_PALETTES[0].light,
  inkDark: SIR_PALETTES[0].inkDark,
  inkLight: SIR_PALETTES[0].inkLight,
  accent: SIR_PALETTES[0].accent,
  flipBy: 'line',
  startLight: false,
  gapDark: true,
  vignette: 100,
  font: 'vogue',
  fontWeight: 600,
  textCase: 'upper',
  tracking: 6,
  boxWidth: 74,
  maxCap: 24,
  minCap: 7,
  minSqueeze: 55,
  textY: 50,
  refitSec: 0,
  zoomOn: true,
  holdMotion: 'spacing',
  zoomAmount: 13,
  zoomSec: 0.25,
  maxWidth: 92,
  bgTextOn: true,
  bgScale: 195,
  bgOpacity: 20,
  bgRepeat: true,
  bgSoft: true,
  bgAlign: 'center',
  only: 'auto',
  redEvery: 3,
  wFit: 100,
  wRedLine: 15,
  wStretch: 18,
  wTilt: 12,
  maxWords: 6,
  redFrom: 23,
  redTo: 43,
  redWidth: 52,
  redLineCap: 8,
  redGlow: 100,
  redBgGlow: 100,
  redGhost: 22,
  redLinger: 0.2,
  redCut: 30,
  stretchTo: 220,
  tiltDeg: 18,
  cracks: 100,
  slices: 25,
  blocks: 100,
  wmShow: true,
  wmText: '',
  wmPlace: 'end',
  wmSize: 100,
  wmHideAt: true,
  seed: 1,
};

/** Slider ranges (the panel and the clamping read the same table). */
export const SIR_EROK_V1_SPEC = {
  vignette: { min: 0, max: 200, step: 1 },
  fontWeight: { min: 400, max: 900, step: 100 },
  tracking: { min: -5, max: 30, step: 1 },
  boxWidth: { min: 40, max: 95, step: 1 },
  maxCap: { min: 8, max: 45, step: 1 },
  minCap: { min: 3, max: 20, step: 1 },
  minSqueeze: { min: 30, max: 100, step: 1 },
  textY: { min: 25, max: 75, step: 1 },
  refitSec: { min: 0, max: 0.4, step: 0.01 },
  zoomAmount: { min: 0, max: 40, step: 1 },
  zoomSec: { min: 0.05, max: 2, step: 0.05 },
  maxWidth: { min: 60, max: 98, step: 1 },
  bgScale: { min: 110, max: 400, step: 5 },
  bgOpacity: { min: 3, max: 100, step: 1 },
  redEvery: { min: 0, max: 6, step: 1 },
  wFit: { min: 0, max: 100, step: 1 },
  wRedLine: { min: 0, max: 100, step: 1 },
  wStretch: { min: 0, max: 100, step: 1 },
  wTilt: { min: 0, max: 100, step: 1 },
  maxWords: { min: 2, max: 12, step: 1 },
  redFrom: { min: 8, max: 60, step: 1 },
  redTo: { min: 8, max: 85, step: 1 },
  redWidth: { min: 20, max: 90, step: 1 },
  redLineCap: { min: 4, max: 20, step: 1 },
  redGlow: { min: 0, max: 200, step: 1 },
  redBgGlow: { min: 0, max: 200, step: 1 },
  redGhost: { min: 0, max: 60, step: 1 },
  redLinger: { min: 0, max: 1, step: 0.05 },
  redCut: { min: 0, max: 100, step: 1 },
  stretchTo: { min: 100, max: 350, step: 5 },
  tiltDeg: { min: 2, max: 30, step: 1 },
  cracks: { min: 0, max: 300, step: 1 },
  slices: { min: 0, max: 100, step: 1 },
  blocks: { min: 0, max: 300, step: 1 },
  wmSize: { min: 40, max: 300, step: 1 },
} as const;
export type SirNumKey = keyof typeof SIR_EROK_V1_SPEC;
/** The choices of "red word every … lines" (0 = off is the switch). */
export const SIR_RED_EVERY_OPTIONS = [1, 2, 3, 4, 5, 6] as const;

const HEX = /^#[0-9a-fA-F]{6}$/;
const hex = (v: unknown, d: string) => (typeof v === 'string' && HEX.test(v) ? v.toUpperCase() : d);
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
const num = (v: unknown, k: SirNumKey, d: number) => {
  const sp = SIR_EROK_V1_SPEC[k];
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(sp.max, Math.max(sp.min, v)) : d;
};
const oneOf = <T extends string>(v: unknown, list: readonly T[], d: T): T => (typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : d);

/** The style's settings with every missing / broken field filled from the defaults. */
export function sirErokV1Settings(style: Pick<LyricStyleConfig, 'sirErokV1'> | null | undefined): SirErokV1Settings {
  const r = (style?.sirErokV1 && typeof style.sirErokV1 === 'object' ? style.sirErokV1 : {}) as Record<string, unknown>;
  const D = SIR_EROK_V1_DEFAULTS;
  const out = { ...D } as SirErokV1Settings;
  const o = out as unknown as Record<string, unknown>;
  for (const k of Object.keys(SIR_EROK_V1_SPEC) as SirNumKey[]) o[k] = num(r[k], k, D[k] as number);
  out.maxWords = Math.round(out.maxWords);
  // v1 / v2 had no redEvery: the red word was a weighted draw (wRed, 0 = off) that came out too rarely.
  // They move to the reference rhythm (every 3rd line), or stay off when wRed was switched off.
  if (typeof r.redEvery !== 'number' && r.wRed === 0) out.redEvery = 0;
  out.holdMotion = oneOf(r.holdMotion, ['spacing', 'zoom'] as const, D.holdMotion);
  out.fontWeight = Math.round(out.fontWeight / 100) * 100;
  for (const k of ['gapDark', 'startLight', 'zoomOn', 'bgTextOn', 'bgRepeat', 'bgSoft', 'wmShow', 'wmHideAt'] as const) out[k] = bool(r[k], D[k]);
  for (const k of ['dark', 'light', 'inkDark', 'inkLight', 'accent'] as const) out[k] = hex(r[k], D[k]);
  out.palette = typeof r.palette === 'string' && (r.palette === 'custom' || SIR_PALETTES.some((p) => p.id === r.palette)) ? r.palette : D.palette;
  out.flipBy = oneOf(r.flipBy, ['line', 'word', 'off'] as const, D.flipBy);
  out.textCase = oneOf(r.textCase, ['upper', 'asis'] as const, D.textCase);
  out.bgAlign = oneOf(r.bgAlign, ['center', 'left'] as const, D.bgAlign);
  out.only = oneOf(r.only, ['auto', ...SIR_EFFECTS] as const, D.only);
  out.wmPlace = oneOf(r.wmPlace, ['end', 'always'] as const, D.wmPlace);
  out.font = typeof r.font === 'string' && (FONT_IDS.includes(r.font) || /^custom:.{1,80}$/.test(r.font)) ? r.font : D.font;
  // v1 saves defaulted to Playfair Display (then the stand-in for Vogue): they move to Vogue, the
  // reference face (Bodoni Moda draws until it is uploaded)
  if (out.font === 'playfair' && !(typeof r.v === 'number' && r.v >= 2)) out.font = 'vogue';
  out.wmText = typeof r.wmText === 'string' ? r.wmText.slice(0, 64) : D.wmText;
  out.seed = typeof r.seed === 'number' && Number.isFinite(r.seed) ? Math.round(Math.min(99999, Math.max(0, r.seed))) : D.seed;
  if (out.redTo < out.redFrom) out.redTo = out.redFrom;
  out.v = SIR_EROK_V1_VERSION;
  return out;
}

/** The five colours in use (the palette's, or the custom ones). */
export function sirColors(s: Pick<SirErokV1Settings, 'palette' | 'dark' | 'light' | 'inkDark' | 'inkLight' | 'accent'>): Omit<SirPalette, 'id' | 'label'> {
  const p = SIR_PALETTES.find((x) => x.id === s.palette);
  if (p) return { dark: p.dark, light: p.light, inkDark: p.inkDark, inkLight: p.inkLight, accent: p.accent };
  return { dark: s.dark, light: s.light, inkDark: s.inkDark, inkLight: s.inkLight, accent: s.accent };
}

/** Mixes two #rrggbb colours (t = 0 -> a, 1 -> b). */
export function mixHex(a: string, b: string, t: number): string {
  const pa = parseInt(a.slice(1), 16);
  const pb = parseInt(b.slice(1), 16);
  const ch = (sh: number) => Math.round(((pa >> sh) & 255) * (1 - t) + ((pb >> sh) & 255) * t);
  return '#' + [16, 8, 0].map((sh) => ch(sh).toString(16).padStart(2, '0')).join('').toUpperCase();
}

/** The accent as it shows on the light background (reference #FD5E51 for #F41A0A on white: 75 % over it). */
export function sirAccentOnLight(accent: string, light: string): string {
  return mixHex(accent, light, 0.25);
}

/** Every look knob back to the reference (keeps the typed watermark, an uploaded face and the seed). */
export function sirResetToReference(s: SirErokV1Settings): SirErokV1Settings {
  return { ...SIR_EROK_V1_DEFAULTS, wmText: s.wmText, seed: s.seed, font: s.font.startsWith('custom:') ? s.font : SIR_EROK_V1_DEFAULTS.font };
}

// ---- plan --------------------------------------------------------------------------------------------------

export interface SirWord {
  text: string;
  start: number;
  end: number;
}
export interface SirSeg {
  index: number;
  effect: SirEffect;
  words: SirWord[];
  start: number;
  /** When the line leaves the screen. */
  until: number;
  /** Red word only: when the red word leaves (until + linger, before the next line). */
  redUntil: number;
  /** Is the background light for this line (flipBy line / off)? */
  light: boolean;
  /** Tilt direction (+1 clockwise). */
  tiltSign: number;
  /** Red word only: the background cuts to the other colour when it lands. */
  redCut: boolean;
}
export interface SirPlan {
  segs: SirSeg[];
  /** End of the last line (the end handle shows after it). */
  lastEnd: number;
  /** When the last word lands. */
  lastWord: number;
}

/** How long a line stays after its last word when the lyric gives no end. */
export const SIR_HOLD_SEC = 0.45;
const letters = (w: string) => w.replace(/[^\p{L}\p{N}]/gu, '');

export interface SirLineShape {
  nWords: number;
  /** Seconds the last word holds (to the line end). */
  lastHold: number;
  /** Letters in the last word. */
  lastLetters: number;
  /** Most times one word repeats in the line ("hey, hey, hey" = 3). */
  repeats: number;
  /** A "?" or "!" or capitals. */
  emphasis: boolean;
  /** Total letters. */
  chars: number;
}

/** How well a line suits an effect (0 = never). Tuned so the reference clip's mix comes out (~1 line in 4 red). */
export function sirShapeFit(e: SirEffect, sh: SirLineShape): number {
  const n = sh.nWords;
  switch (e) {
    case 'fit':
      // one or two words held a long time mostly stretch in the reference
      return n <= 2 && sh.lastHold >= 0.9 ? 0.35 : 1;
    case 'red':
      if (sh.lastLetters < 2 || n > 6) return 0.05;
      return (sh.lastHold >= 0.6 ? 1.25 : sh.lastHold >= 0.35 ? 0.85 : 0.35) * (n === 1 ? 0.6 : 1) * (sh.emphasis ? 1.25 : 1);
    case 'redLine':
      return n <= 2 ? 1 : n === 3 ? 0.6 : 0.1;
    case 'stretch':
      // one or two words held a long time ("'CAUSE I", "APHRODITE", "READY FOR")
      if (n <= 2 && sh.lastHold >= 0.9) return 2.4;
      return (n <= 3 ? 1 : n <= 5 ? 0.5 : 0.15) * (sh.lastHold >= 0.5 ? 1.2 : 0.7);
    default:
      return sh.repeats >= 3 ? 4 : sh.repeats === 2 ? 1.2 : 0.12;
  }
}

function weightOf(s: SirErokV1Settings, e: SirEffect): number {
  // the red word is placed by its own count (redEvery), never drawn
  return e === 'fit' ? s.wFit : e === 'red' ? 0 : e === 'redLine' ? s.wRedLine : e === 'stretch' ? s.wStretch : s.wTilt;
}

/** Can line's last word carry the red stretching word (it needs a letter or digit)? */
export function sirRedFits(sh: Pick<SirLineShape, 'lastLetters'>): boolean {
  return sh.lastLetters >= 1;
}

/**
 * The effect of line `i`. The red word comes on every `redEvery`-th line (`redDue`, counted by
 * planSirErok); the other lines are a seeded draw over weight x shape fit, never the same special
 * effect twice in a row.
 */
export function sirPickEffect(s: SirErokV1Settings, i: number, sh: SirLineShape, prev: SirEffect | null, redDue = false): SirEffect {
  if (s.only !== 'auto') return s.only;
  if (redDue) return 'red';
  const ws = SIR_EFFECTS.map((e) => {
    let w = weightOf(s, e) * sirShapeFit(e, sh);
    if (e !== 'fit' && e === prev) w *= 0.15;
    if ((e === 'red' || e === 'redLine') && (prev === 'red' || prev === 'redLine')) w *= 0.45;
    return Math.max(0, w);
  });
  const total = ws.reduce((a, b) => a + b, 0);
  if (total <= 0) return 'fit';
  let r = hash3(s.seed, i, 77) * total;
  for (let k = 0; k < ws.length; k++) {
    r -= ws[k];
    if (r < 0) return SIR_EFFECTS[k];
  }
  return SIR_EFFECTS[ws.length - 1];
}

function chunkWords<T>(words: T[], maxWords: number): T[][] {
  if (words.length <= maxWords) return [words];
  const n = Math.ceil(words.length / maxWords);
  const size = Math.ceil(words.length / n);
  const out: T[][] = [];
  for (let i = 0; i < words.length; i += size) out.push(words.slice(i, i + size));
  return out;
}

/** Plain words of a lyric line (word timings, or the line split evenly when it has none). */
export function lineWords(line: LyricLine): Array<SirWord & { holdEnd?: number }> {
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

/** Builds the plan: each lyric line (cut to maxWords) becomes one segment with its effect. */
export function planSirErok(lines: LyricLine[], s: SirErokV1Settings, durationSec = 0): SirPlan {
  const sorted = (Array.isArray(lines) ? lines : []).filter((l) => l && Number.isFinite(l.start)).slice().sort((a, b) => a.start - b.start);
  const parts: Array<{ words: SirWord[]; lineEnd: number }> = [];
  for (const line of sorted) {
    const ws = lineWords(line);
    if (!ws.length) continue;
    const chunks = chunkWords(ws, Math.max(2, s.maxWords));
    chunks.forEach((c, k) => {
      const last = c[c.length - 1];
      const lineEnd = k === chunks.length - 1 && Number.isFinite(line.end) ? Math.max(line.end, last.end) : last.end;
      parts.push({ words: c, lineEnd });
    });
  }
  const segs: SirSeg[] = [];
  let prev: SirEffect | null = null;
  let light = s.startLight;
  // "every N lines": the first line gets the red word (reference: "I KNEW YOU WERE"), then every Nth;
  // a line whose last word has no letter passes it on to the next line
  let redNext = 0;
  const redEvery = Math.round(s.redEvery);
  parts.forEach((p, i) => {
    const ws = p.words;
    const last = ws[ws.length - 1];
    const counts = new Map<string, number>();
    for (const w of ws) {
      const k = letters(w.text).toLowerCase();
      if (k) counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    const shape: SirLineShape = {
      nWords: ws.length,
      lastHold: Math.max(0, p.lineEnd - last.start),
      lastLetters: letters(last.text).length,
      repeats: Math.max(0, ...counts.values()),
      emphasis: ws.some((w) => /[?!]/.test(w.text)),
      chars: ws.reduce((a, w) => a + letters(w.text).length, 0),
    };
    const redDue = s.only === 'auto' && redEvery > 0 && i >= redNext && sirRedFits(shape);
    if (redDue) redNext = i + redEvery;
    const effect = sirPickEffect(s, i, shape, prev, redDue);
    prev = effect;
    const start = ws[0].start;
    segs.push({
      index: i,
      effect,
      words: ws.map((w) => ({ text: w.text, start: w.start, end: w.end })),
      start,
      until: Math.max(p.lineEnd, last.start + SIR_HOLD_SEC),
      redUntil: 0,
      light: s.flipBy === 'off' ? s.startLight : light,
      tiltSign: hash3(s.seed, i, 5) < 0.85 ? 1 : -1,
      redCut: effect === 'red' && s.flipBy !== 'off' && hash3(s.seed, i, 9) * 100 < s.redCut,
    });
    // the next line swaps from the colour this one ended on (a red word may have cut it already)
    if (!segs[segs.length - 1].redCut) light = !light;
  });
  for (let i = 0; i < segs.length; i++) {
    const next = segs[i + 1];
    const seg = segs[i];
    if (next) seg.until = Math.min(Math.max(seg.until, seg.start + 0.1), next.start);
    seg.redUntil = seg.effect === 'red' ? Math.min(seg.until + s.redLinger, next ? next.start : Number.POSITIVE_INFINITY) : seg.until;
  }
  const lastEnd = segs.length ? Math.max(segs[segs.length - 1].until, segs[segs.length - 1].redUntil) : 0;
  void durationSec;
  const ls = segs[segs.length - 1];
  return { segs, lastEnd, lastWord: ls ? ls.words[ls.words.length - 1].start : 0 };
}

/**
 * When the end handle takes over: after the last line, or (lines held to the end of the song by the
 * app's display hold) the last 2.7 s of the song, never before the last word has shown 0.33 s
 * (reference: last word 58.17 s, handle 58.5 -> 61.2 s).
 */
export function sirEndAt(plan: Pick<SirPlan, 'lastEnd' | 'lastWord' | 'segs'>, durationSec: number): number {
  if (!plan.segs.length) return 0.5;
  const byDuration = durationSec > 0 ? Math.max(plan.lastWord + 0.33, durationSec - 2.7) : Number.POSITIVE_INFINITY;
  return Math.min(plan.lastEnd + 0.15, byDuration);
}

/** The segment on screen at t (-1 = none). The red word's linger counts as on screen. */
export function sirSegAt(plan: Pick<SirPlan, 'segs'>, t: number): number {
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
  const sg = segs[found];
  return t < Math.max(sg.until, sg.redUntil) ? found : -1;
}

/** Words shown at t (0 = none yet) and when the last of them landed. */
export function sirShownAt(seg: SirSeg, t: number): { n: number; landed: number } {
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

/** Is the background light at t (segment colour, or per word when flipBy is 'word')? */
export function sirLightAt(seg: SirSeg | null, s: Pick<SirErokV1Settings, 'flipBy' | 'gapDark' | 'startLight'>, t: number, prevLight: boolean): boolean {
  if (!seg) return s.gapDark ? false : prevLight;
  const { n } = sirShownAt(seg, t);
  if (seg.redCut && n === seg.words.length) return !(s.flipBy === 'word' ? ((seg.index + Math.max(0, n - 2)) % 2 === 1 ? !s.startLight : s.startLight) : seg.light);
  if (s.flipBy !== 'word') return seg.light;
  return (seg.index + Math.max(0, n - 1)) % 2 === 1 ? !s.startLight : s.startLight;
}

// ---- motion ------------------------------------------------------------------------------------------------

/**
 * The held-line zoom: 1 when a word lands, growing as (dt / hold)^2.2 to 1 + amount by the time the
 * next word lands (or the line ends), so it starts slow and speeds up, short words zoom quickly and
 * long holds slowly. Measured: "OF ANYTHING" (1.13 s hold) +1 % at 0.33 s, +5.5 % at 0.7 s, +13 % at the
 * end; "I KNEW" (0.27 s) +8 %; "CAREFULLY" (0.77 s) +10.6 %. `minSec` keeps very short words calm.
 */
export function sirZoom(dt: number, hold: number, amountPct: number, minSec: number): number {
  if (dt <= 0 || amountPct <= 0) return 1;
  const u = Math.min(1.15, dt / Math.max(0.05, hold, minSec));
  return 1 + (amountPct / 100) * Math.pow(u, 2.2);
}

/**
 * The held-line letter-spacing opening (reference): the line's width factor, 1 when a word lands,
 * growing as (dt / hold)^1.75 to 1 + amount by the next word (or the line end); the cap height does
 * not change. Fitted on the clip: "COME TO ME" +3.0 % at half its 0.37 s hold, +7.0 % at 0.8, +10.4 %
 * by "AND"; "OF ANYTHING" +4.6 % / +9.4 % / +12.8 % over 1.13 s; 26 holds land at +6..14 % (median
 * +12 %). `minSec` keeps very short words calm (they open less).
 */
export function sirSpread(dt: number, hold: number, amountPct: number, minSec: number): number {
  if (dt <= 0 || amountPct <= 0) return 1;
  const u = Math.min(1.15, dt / Math.max(0.05, hold, minSec));
  return 1 + (amountPct / 100) * Math.pow(u, 1.75);
}

/**
 * Extra letter spacing (em) that makes a line `factor` x as wide: `adv1` is its advance at 1 px font
 * size with the base tracking, `perEm` how much that advance grows per em of tracking (the number of
 * spacings the canvas adds, measured, so it holds whether or not the face's canvas adds one after the
 * last letter). 0 for a single letter (nothing to open).
 */
export function sirSpreadTracking(adv1: number, perEm: number, factor: number): number {
  if (!(perEm > 0.5) || !(factor > 1) || !(adv1 > 0)) return 0;
  return (adv1 * (factor - 1)) / perEm;
}

/** Largest width factor that keeps a line `w` wide and `h` tall (turned `deg`) inside maxW (the height does not grow). */
export function sirMaxSpread(w: number, h: number, deg: number, maxW: number): number {
  const a = (Math.abs(deg) * Math.PI) / 180;
  const free = maxW - h * Math.sin(a);
  return Math.max(1, free / Math.max(1e-6, w * Math.cos(a)));
}

/** How long the newest shown word holds: to the next word, or to the end of the line. */
export function sirHoldOf(seg: SirSeg, n: number): number {
  if (n <= 0) return 0;
  const w = seg.words[n - 1];
  const next = seg.words[n];
  return Math.max(0.05, (next ? next.start : seg.until) - w.start);
}

/** Red word height (fraction of H) at u in 0..1 of its time on screen: accelerating growth (u^1.6). */
export function sirRedHeight(u: number, fromPct: number, toPct: number): number {
  const x = Math.max(0, Math.min(1, u));
  return (fromPct + (toPct - fromPct) * Math.pow(x, 1.6)) / 100;
}

/**
 * Stretching line: vertical scale at u in 0..1 of the line, 1 -> toPct / 100, the width kept (the
 * letters get taller and look condensed). Measured "'CAUSE I": cap 0.177 H -> 0.389 H over 1.2 s at a
 * constant 0.67 W, a little faster at first (u^0.85).
 */
export function sirStretch(u: number, toPct: number): number {
  const x = Math.max(0, Math.min(1, u));
  return 1 + (toPct / 100 - 1) * Math.pow(x, 0.85);
}

// ---- layout ------------------------------------------------------------------------------------------------

export interface SirFit {
  /** Font px. */
  px: number;
  /** Horizontal squeeze (1 = natural letter width). */
  sx: number;
  /** Drawn width / cap height in px at this fit (before any zoom). */
  w: number;
  cap: number;
}

/**
 * Word-type fit for a line `adv1` px wide at 1 px font size with cap height `capEm` em: the biggest
 * size that keeps cap <= maxCap and width <= box; below minCap the letters are squeezed instead
 * (down to minSqueeze), and only then made smaller. Always fits the box.
 */
export function sirFitLine(adv1: number, capEm: number, W: number, H: number, s: Pick<SirErokV1Settings, 'boxWidth' | 'maxCap' | 'minCap' | 'minSqueeze'>, boxScale = 1, capScale = 1): SirFit {
  const boxW = Math.max(1, (s.boxWidth / 100) * W * boxScale);
  const adv = Math.max(1e-6, adv1);
  const ce = Math.max(0.3, capEm);
  const pxCap = ((s.maxCap / 100) * H * capScale) / ce;
  let px = Math.min(pxCap, boxW / adv);
  let sx = 1;
  const pxMin = (Math.min(s.minCap, s.maxCap) / 100) * H * capScale / ce;
  if (px < pxMin) {
    px = pxMin;
    sx = boxW / (adv * px);
    const sMin = s.minSqueeze / 100;
    if (sx < sMin) {
      sx = sMin;
      px = boxW / (adv * sx);
    }
  }
  return { px, sx, w: adv * px * sx, cap: ce * px };
}

/** Largest zoom that keeps a `w` x `h` box (turned `deg`) inside maxW x maxH. */
export function sirMaxZoom(w: number, h: number, deg: number, maxW: number, maxH: number): number {
  const a = (Math.abs(deg) * Math.PI) / 180;
  const bw = w * Math.cos(a) + h * Math.sin(a);
  const bh = w * Math.sin(a) + h * Math.cos(a);
  return Math.max(0.05, Math.min(maxW / Math.max(1e-6, bw), maxH / Math.max(1e-6, bh)));
}

/** The text of a segment at word count n (as shown: capitals or as written). */
export function sirText(seg: SirSeg, n: number, textCase: SirCase): string {
  const t = seg.words
    .slice(0, n)
    .map((w) => w.text)
    .join(' ');
  return textCase === 'upper' ? t.toUpperCase() : t;
}

/** Slices glitch at t: the word step it belongs to (or -1) for the first frames after some landings. */
export function sirSlicesAt(seg: SirSeg, s: Pick<SirErokV1Settings, 'slices' | 'seed'>, t: number): number {
  if (s.slices <= 0) return -1;
  const { n, landed } = sirShownAt(seg, t);
  if (n <= 0) return -1;
  const dt = t - landed;
  if (dt < 0 || dt > 0.1) return -1;
  return hash3(s.seed, seg.index * 64 + n, 31) * 100 < s.slices ? seg.index * 64 + n : -1;
}

/** Grey blocks: deterministic short flickers (~1 every 1.4 s at 100 %, 2-3 frames each). */
export function sirBlocksAt(s: Pick<SirErokV1Settings, 'blocks' | 'seed'>, t: number): number {
  if (s.blocks <= 0) return -1;
  const slot = Math.floor(t / 0.1);
  const p = 0.07 * (s.blocks / 100);
  return hash3(s.seed, slot, 41) < p ? slot : -1;
}

/** A stable key for the segment's text (hash input for cracks). */
export function sirSegKey(seg: SirSeg): number {
  return strHash(seg.words.map((w) => w.text).join(' ')) ^ (seg.index * 2654435761);
}

// ---- fonts -------------------------------------------------------------------------------------------------

export const SIR_EROK_V1_FONT_LOADS: readonly string[] = ['600 64px "Bodoni Moda"', '700 64px "Bodoni Moda"', '400 48px "OPB Bebas Neue"'];

export function sirErokV1FontLoads(style: Pick<LyricStyleConfig, 'animationStyle' | 'sirErokV1'> | null | undefined): string[] {
  if (style?.animationStyle !== 'sir-erok-v1') return [];
  const s = sirErokV1Settings(style);
  const out = new Set<string>(SIR_EROK_V1_FONT_LOADS);
  const f = SIR_FONTS.find((x) => x.id === s.font);
  // shared-list rows carry a full load descriptor ('400 48px "..."'); the style's own rows only the family
  if (f && f.load) out.add(/^\d/.test(f.load) ? f.load : `${s.fontWeight} 64px ${f.load}`);
  else if (s.font.startsWith('custom:')) out.add(`${s.fontWeight} 64px "${s.font.slice(7).replace(/"/g, '')}"`);
  return [...out];
}
