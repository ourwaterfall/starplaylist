/**
 * vibey lyrics v1 — settings, palettes and the line plan (no drawing here; see vibeyRenderer.ts).
 *
 * The look: a dreamy, glowing night. A soft aura of slow-moving colour light (optionally run through the
 * app's Fractal Warp) sits behind floating bokeh and drifting light leaks; lyrics glow out of it.
 *  - every line is laid out once, then builds word by word on the word timings (rise / bloom / blur /
 *    type / slide / fade reveals, each with its own time, easing, blur, distance and scale);
 *  - the word being sung lights up (tint toward the accent, lift, scale, glow) and relaxes after;
 *  - one hero word per line (a held word, a shouted word, or the longest word, by chance) lands on its
 *    own row in an italic display serif, bigger, in the accent, with a tracking breath, depth echoes
 *    and a faint prism split;
 *  - lines leave with a transition (float / dissolve / sweep / zoom / fade), staggered per word;
 *  - a line sung again is marked: an echo of it floats behind, or it comes back in the accent, or in CAPS;
 *  - the whole video is alive: gentle camera drift with parallax, a small push on each new line, bloom,
 *    fine film grain, vignette, an intro bloom from black and an outro fade.
 *
 * Every knob lives in ONE nested field, `style.vibey` (Firestore caps a style map at 80 keys).
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { comboDistance, dedupeColorCombos, type ColorComboLike } from './colorDedupe';

export const VIBEY_VERSION = 1;

// ---- palettes ---------------------------------------------------------------------------------------------

export interface VibeyPalette {
  id: string;
  label: string;
  /** Deepest colour (fills the frame). */
  base: string;
  /** Main aura light. */
  aura: string;
  /** Second aura light. */
  aura2: string;
  /** Lyric colour. */
  text: string;
  /** Hero / active word colour (also tints the light leaks and bokeh). */
  accent: string;
}

/** Named colour combos, in display order. Kept free of look-alikes (see colorDedupe and the test). */
export const VIBEY_PALETTES: VibeyPalette[] = [
  { id: 'midnight-bloom', label: 'Midnight Bloom', base: '#0B0820', aura: '#5B2A86', aura2: '#1E3A8A', text: '#F5EFFF', accent: '#FFB3E6' },
  { id: 'peach-haze', label: 'Peach Haze', base: '#1A0E14', aura: '#E8875A', aura2: '#B8436B', text: '#FFF3EA', accent: '#FFD3A8' },
  { id: 'ocean-dream', label: 'Ocean Dream', base: '#04121C', aura: '#0E6E8C', aura2: '#1B3B7A', text: '#EAFBFF', accent: '#8FF3FF' },
  { id: 'lavender-fog', label: 'Lavender Fog', base: '#120E1E', aura: '#8E7CC3', aura2: '#4B3F8F', text: '#F7F3FF', accent: '#E2D4FF' },
  { id: 'golden-hour', label: 'Golden Hour', base: '#1C0E05', aura: '#D98A2B', aura2: '#8C3B1E', text: '#FFF6E5', accent: '#FFD27A' },
  { id: 'rose-quartz', label: 'Rose Quartz', base: '#1D0B12', aura: '#D46A8E', aura2: '#7A3456', text: '#FFF0F5', accent: '#FFC2D6' },
  { id: 'aurora', label: 'Aurora', base: '#03140F', aura: '#1FAF8A', aura2: '#3B4BC8', text: '#EFFFF8', accent: '#9CFFD9' },
  { id: 'neon-tokyo', label: 'Neon Tokyo', base: '#0A0418', aura: '#FF2E88', aura2: '#3A1CFF', text: '#FFF0FA', accent: '#6EF2FF' },
  { id: 'cherry-cola', label: 'Cherry Cola', base: '#160406', aura: '#A3122F', aura2: '#5C0A2E', text: '#FFECEE', accent: '#FF7A8A' },
  { id: 'matcha', label: 'Matcha', base: '#0B140A', aura: '#6E9B4E', aura2: '#2F5A3A', text: '#F4FFEE', accent: '#D8F5A2' },
  { id: 'cotton-candy', label: 'Cotton Candy', base: '#170C1C', aura: '#F29AC4', aura2: '#8AB6F9', text: '#FFF5FB', accent: '#BFE0FF' },
  { id: 'sunset-drive', label: 'Sunset Drive', base: '#150616', aura: '#FF6B4A', aura2: '#9B2C8E', text: '#FFF2EC', accent: '#FFC15E' },
  { id: 'deep-sea', label: 'Deep Sea', base: '#020A14', aura: '#145A8C', aura2: '#0B2A4A', text: '#E3F2FF', accent: '#6FC3FF' },
  { id: 'velvet', label: 'Velvet', base: '#12030E', aura: '#7A1450', aura2: '#3A0A3A', text: '#FFEFF7', accent: '#FF8CC6' },
  { id: 'mint-mist', label: 'Mint Mist', base: '#06140F', aura: '#5FD3B0', aura2: '#2A7F8F', text: '#F0FFFA', accent: '#FFFFFF' },
  { id: 'ember-glow', label: 'Ember Glow', base: '#140603', aura: '#E0471B', aura2: '#7A1E08', text: '#FFF0E8', accent: '#FFAA6B' },
  { id: 'iris', label: 'Iris', base: '#0A0A1F', aura: '#5A5AE0', aura2: '#9B5DE5', text: '#F3F2FF', accent: '#C9B8FF' },
  { id: 'champagne', label: 'Champagne', base: '#15110B', aura: '#C9A86A', aura2: '#6E5A3A', text: '#FFF9EE', accent: '#FFF0C8' },
  { id: 'arctic', label: 'Arctic', base: '#08121A', aura: '#9CC9E8', aura2: '#4E7FA8', text: '#F5FBFF', accent: '#FFFFFF' },
  { id: 'tropical', label: 'Tropical', base: '#04130F', aura: '#00B39B', aura2: '#FF7A59', text: '#F0FFFB', accent: '#FFD166' },
  { id: 'wine-bar', label: 'Wine Bar', base: '#10040A', aura: '#6B1A3A', aura2: '#3A1030', text: '#F8E9EF', accent: '#E8C07A' },
  { id: 'electric-lime', label: 'Electric Lime', base: '#081004', aura: '#8FD11B', aura2: '#1F6B3A', text: '#F7FFE8', accent: '#E6FF7A' },
  { id: 'blue-hour', label: 'Blue Hour', base: '#070B1C', aura: '#3459C9', aura2: '#7A4FB5', text: '#EEF2FF', accent: '#FFD6A5' },
  { id: 'desert-rose', label: 'Desert Rose', base: '#160C0A', aura: '#C2735C', aura2: '#7C4A5A', text: '#FFF3EE', accent: '#BFE6D6' },
  { id: 'mono-noir', label: 'Mono Noir', base: '#050505', aura: '#3A3A3A', aura2: '#1A1A1A', text: '#F4F4F4', accent: '#FFFFFF' },
  { id: 'ultraviolet', label: 'Ultraviolet', base: '#0B0216', aura: '#7B2FF7', aura2: '#F72585', text: '#FBF2FF', accent: '#FFE66D' },
  { id: 'forest-fog', label: 'Forest Fog', base: '#060F0B', aura: '#2E5E4E', aura2: '#1B3A33', text: '#EAF5EF', accent: '#F2E3B3' },
  { id: 'coral-reef', label: 'Coral Reef', base: '#120808', aura: '#FF7F6B', aura2: '#2A9D8F', text: '#FFF4F1', accent: '#A8FFF0' },
  { id: 'plum-dusk', label: 'Plum Dusk', base: '#100818', aura: '#8A3B7A', aura2: '#2C1A4A', text: '#FBEFFF', accent: '#FFE4A8' },
  { id: 'steel-blue', label: 'Steel Blue', base: '#0A0E12', aura: '#4A6278', aura2: '#263544', text: '#EEF3F7', accent: '#B7E3FF' },
  { id: 'candlelight', label: 'Candlelight', base: '#0F0905', aura: '#A8642A', aura2: '#3D2412', text: '#FFF1DE', accent: '#FFF3C4' },
  { id: 'cyber-mint', label: 'Cyber Mint', base: '#020E12', aura: '#00E5C7', aura2: '#7A00FF', text: '#EFFFFC', accent: '#FF7AF6' },
  { id: 'lilac-sunrise', label: 'Lilac Sunrise', base: '#140C1A', aura: '#C79BFF', aura2: '#FF9E7A', text: '#FFF6FF', accent: '#FFE0B8' },
  { id: 'red-room', label: 'Red Room', base: '#0C0202', aura: '#E0101E', aura2: '#4A0008', text: '#FFF2F2', accent: '#FFFFFF' },
  // light, daytime combos
  { id: 'daydream', label: 'Daydream (light)', base: '#F6EEF6', aura: '#F7B7D2', aura2: '#B9C8F7', text: '#2A1E3A', accent: '#8A3FB8' },
  { id: 'linen', label: 'Linen (light)', base: '#F4EFE6', aura: '#E9C9A0', aura2: '#C7D9C2', text: '#2B241C', accent: '#B05A2A' },
  { id: 'sky', label: 'Sky (light)', base: '#EAF4FB', aura: '#9DD3F0', aura2: '#F7D6E0', text: '#14283A', accent: '#2B6FB0' },
  { id: 'pistachio', label: 'Pistachio (light)', base: '#EFF6E8', aura: '#BFE0A8', aura2: '#F2E2A0', text: '#1E2A16', accent: '#4E8A2E' },
  { id: 'blush-paper', label: 'Blush Paper (light)', base: '#FBEDEA', aura: '#F4B6A8', aura2: '#E8C7F0', text: '#3A1E22', accent: '#C2405A' },
];

/** The combo as colorDedupe sees it: the frame's overall colour (base lit by the aura) and the hero colour. */
export function vibeyComboOf(p: Pick<VibeyPalette, 'id' | 'base' | 'aura' | 'accent'>): ColorComboLike {
  return { id: p.id, bg: mixHex(p.base, p.aura, 0.45), fg: p.accent };
}

/** Look-alike combos (should be none; guarded by the test). */
export function vibeyDuplicateCombos(): Array<{ id: string; duplicateOf: string; distance: number }> {
  return dedupeColorCombos(VIBEY_PALETTES.map(vibeyComboOf)).removed.map((r) => ({ id: r.combo.id, duplicateOf: r.duplicateOf.id, distance: r.distance }));
}

export { comboDistance };

// ---- colour helpers -------------------------------------------------------------------------------------------

const HEX = /^#[0-9a-fA-F]{6}$/;
export function hexRgb(hex: string): [number, number, number] {
  const h = HEX.test(hex) ? hex : '#000000';
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export function rgbHex(r: number, g: number, b: number): string {
  const c = (v: number) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`.toUpperCase();
}
export function mixHex(a: string, b: string, t: number): string {
  const x = hexRgb(a);
  const y = hexRgb(b);
  return rgbHex(x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t);
}
export function rgba(hex: string, a: number): string {
  const [r, g, b] = hexRgb(hex);
  return `rgba(${r},${g},${b},${Math.max(0, Math.min(1, a)).toFixed(4)})`;
}
/** Relative luminance 0..1. */
export function luma(hex: string): number {
  const [r, g, b] = hexRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// ---- settings ---------------------------------------------------------------------------------------------------

export type VibeyEase = 'smooth' | 'expo' | 'back' | 'sine' | 'elastic' | 'linear';
export type VibeyReveal = 'rise' | 'bloom' | 'blur' | 'type' | 'slide' | 'fade';
export type VibeyOut = 'float' | 'dissolve' | 'sweep' | 'zoom' | 'fade';
export type VibeyHeroIn = 'bloom' | 'expand' | 'rise' | 'drop';
export type VibeyFont = 'outfit' | 'instrument' | 'playfair' | 'onest' | 'narrow' | 'allison' | 'custom';
export type VibeyCase = 'none' | 'lower' | 'upper' | 'title';
export type VibeyAlign = 'center' | 'left' | 'right';
export type VibeyLayout = 'balanced' | 'cascade' | 'single';
export type VibeyRepeat = 'echo' | 'accent' | 'caps' | 'off';
export type VibeyUpcoming = 'hidden' | 'ghost';
export type VibeyHeroColor = 'accent' | 'gradient' | 'text';
export type VibeyIntro = 'bloom' | 'fade' | 'none';
export type VibeyOutro = 'black' | 'white' | 'none';
export type VibeyWarpTarget = 'backdrop' | 'all';

export interface VibeySettings {
  v: number;
  seed: number;
  // colours
  palette: string;
  /** Custom colours (palette 'custom'). */
  cBase: string;
  cAura: string;
  cAura2: string;
  cText: string;
  cAccent: string;

  // lyrics typography
  font: VibeyFont;
  weight: number;
  textCase: VibeyCase;
  textSize: number;
  tracking: number;
  lineSpacing: number;
  align: VibeyAlign;
  layout: VibeyLayout;
  maxWidth: number;
  posX: number;
  posY: number;
  textShadow: number;

  // word reveal (line builds)
  revealOn: boolean;
  reveal: VibeyReveal;
  revealMs: number;
  revealEase: VibeyEase;
  revealBlur: number;
  revealDist: number;
  revealScale: number;
  /** Reveal a little before the word is sung (ms). */
  revealLead: number;
  upcoming: VibeyUpcoming;
  upcomingAlpha: number;

  // active (being sung) word
  activeOn: boolean;
  activeTint: number;
  activeGlow: number;
  activeLift: number;
  activeScale: number;
  activeDecayMs: number;
  /** Opacity of words already sung (%). */
  sungAlpha: number;

  // hero words
  heroOn: boolean;
  heroChance: number;
  /** A word held at least this long (s) is a hero. */
  heroHold: number;
  heroFont: VibeyFont;
  heroItalic: boolean;
  heroScale: number;
  heroColor: VibeyHeroColor;
  heroGlow: number;
  heroIn: VibeyHeroIn;
  heroMs: number;
  heroEase: VibeyEase;
  heroTrack: number;
  heroEcho: number;
  heroChroma: number;
  heroOwnRow: boolean;

  // line transitions
  outOn: boolean;
  out: VibeyOut;
  outMs: number;
  outEase: VibeyEase;
  outBlur: number;
  outDist: number;
  outStagger: number;
  /** How long a finished line stays before it leaves when nothing follows (s). */
  holdSec: number;

  // repeated lines
  repeat: VibeyRepeat;
  repeatEcho: number;

  // whole video: backdrop
  auraOn: boolean;
  auraIntensity: number;
  auraSpeed: number;
  auraSize: number;
  bokehOn: boolean;
  bokehCount: number;
  bokehSize: number;
  bokehSpeed: number;
  bokehAlpha: number;
  leakOn: boolean;
  leakIntensity: number;
  leakSpeed: number;
  warpTarget: VibeyWarpTarget;

  // whole video: post
  bloomOn: boolean;
  bloom: number;
  bloomRadius: number;
  grainOn: boolean;
  grain: number;
  grainSize: number;
  vignetteOn: boolean;
  vignette: number;
  vignetteSoft: number;

  // camera
  cameraOn: boolean;
  camDrift: number;
  camSpeed: number;
  camZoom: number;
  camRotate: number;
  parallax: number;
  lineKick: number;

  // intro / outro
  intro: VibeyIntro;
  introSec: number;
  outro: VibeyOutro;
  outroSec: number;
}

export const VIBEY_DEFAULTS: VibeySettings = {
  v: VIBEY_VERSION,
  seed: 11,
  palette: 'midnight-bloom',
  cBase: '#0B0820',
  cAura: '#5B2A86',
  cAura2: '#1E3A8A',
  cText: '#F5EFFF',
  cAccent: '#FFB3E6',

  font: 'outfit',
  weight: 300,
  textCase: 'lower',
  textSize: 100,
  tracking: 2,
  lineSpacing: 118,
  align: 'center',
  layout: 'balanced',
  maxWidth: 78,
  posX: 0,
  posY: 0,
  textShadow: 35,

  revealOn: true,
  reveal: 'rise',
  revealMs: 520,
  revealEase: 'expo',
  revealBlur: 60,
  revealDist: 40,
  revealScale: 20,
  revealLead: 60,
  upcoming: 'hidden',
  upcomingAlpha: 14,

  activeOn: true,
  activeTint: 55,
  activeGlow: 60,
  activeLift: 25,
  activeScale: 25,
  activeDecayMs: 600,
  sungAlpha: 82,

  heroOn: true,
  heroChance: 70,
  heroHold: 0.7,
  heroFont: 'instrument',
  heroItalic: true,
  heroScale: 205,
  heroColor: 'gradient',
  heroGlow: 70,
  heroIn: 'bloom',
  heroMs: 800,
  heroEase: 'expo',
  heroTrack: 45,
  heroEcho: 40,
  heroChroma: 30,
  heroOwnRow: true,

  outOn: true,
  out: 'float',
  outMs: 650,
  outEase: 'smooth',
  outBlur: 70,
  outDist: 45,
  outStagger: 35,
  holdSec: 2.2,

  repeat: 'echo',
  repeatEcho: 45,

  auraOn: true,
  auraIntensity: 70,
  auraSpeed: 35,
  auraSize: 60,
  bokehOn: true,
  bokehCount: 26,
  bokehSize: 50,
  bokehSpeed: 30,
  bokehAlpha: 45,
  leakOn: true,
  leakIntensity: 40,
  leakSpeed: 30,
  warpTarget: 'backdrop',

  bloomOn: true,
  bloom: 55,
  bloomRadius: 55,
  grainOn: true,
  grain: 22,
  grainSize: 1.4,
  vignetteOn: true,
  vignette: 55,
  vignetteSoft: 60,

  cameraOn: true,
  camDrift: 40,
  camSpeed: 35,
  camZoom: 35,
  camRotate: 20,
  parallax: 50,
  lineKick: 30,

  intro: 'bloom',
  introSec: 1.6,
  outro: 'black',
  outroSec: 1.6,
};

const EASES: VibeyEase[] = ['smooth', 'expo', 'back', 'sine', 'elastic', 'linear'];
const REVEALS: VibeyReveal[] = ['rise', 'bloom', 'blur', 'type', 'slide', 'fade'];
const OUTS: VibeyOut[] = ['float', 'dissolve', 'sweep', 'zoom', 'fade'];
const HERO_INS: VibeyHeroIn[] = ['bloom', 'expand', 'rise', 'drop'];
export const VIBEY_FONTS: Array<[VibeyFont, string]> = [
  ['outfit', 'Outfit (soft sans)'],
  ['instrument', 'Instrument Serif'],
  ['playfair', 'Playfair Display'],
  ['onest', 'Onest'],
  ['narrow', 'Arial Narrow'],
  ['allison', 'Allison (script)'],
  ['custom', 'My uploaded font'],
];
const FONTS = VIBEY_FONTS.map(([f]) => f);

function num(v: unknown, lo: number, hi: number, d: number): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : d;
  return Math.min(hi, Math.max(lo, n));
}
function pick<T extends string>(v: unknown, list: readonly T[], d: T): T {
  return typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : d;
}
function bool(v: unknown, d: boolean): boolean {
  return typeof v === 'boolean' ? v : d;
}
function hex(v: unknown, d: string): string {
  return typeof v === 'string' && HEX.test(v) ? v.toUpperCase() : d;
}

/** The style's settings, every value clamped; missing / bad values fall back to the defaults. */
export function vibeySettings(style: Partial<LyricStyleConfig> | null | undefined): VibeySettings {
  const r = ((style as { vibey?: Partial<VibeySettings> } | null | undefined)?.vibey ?? {}) as Partial<VibeySettings>;
  const D = VIBEY_DEFAULTS;
  const palette = typeof r.palette === 'string' && (r.palette === 'custom' || VIBEY_PALETTES.some((p) => p.id === r.palette)) ? r.palette : D.palette;
  const weight = num(r.weight, 300, 700, D.weight);
  return {
    v: VIBEY_VERSION,
    seed: Math.round(num(r.seed, 0, 99999, D.seed)),
    palette,
    cBase: hex(r.cBase, D.cBase),
    cAura: hex(r.cAura, D.cAura),
    cAura2: hex(r.cAura2, D.cAura2),
    cText: hex(r.cText, D.cText),
    cAccent: hex(r.cAccent, D.cAccent),

    font: pick(r.font, FONTS, D.font),
    weight: weight < 400 ? 300 : weight < 600 ? 500 : 700,
    textCase: pick(r.textCase, ['none', 'lower', 'upper', 'title'] as const, D.textCase),
    textSize: num(r.textSize, 40, 220, D.textSize),
    tracking: num(r.tracking, -10, 40, D.tracking),
    lineSpacing: num(r.lineSpacing, 80, 200, D.lineSpacing),
    align: pick(r.align, ['center', 'left', 'right'] as const, D.align),
    layout: pick(r.layout, ['balanced', 'cascade', 'single'] as const, D.layout),
    maxWidth: num(r.maxWidth, 40, 96, D.maxWidth),
    posX: num(r.posX, -40, 40, D.posX),
    posY: num(r.posY, -40, 40, D.posY),
    textShadow: num(r.textShadow, 0, 100, D.textShadow),

    revealOn: bool(r.revealOn, D.revealOn),
    reveal: pick(r.reveal, REVEALS, D.reveal),
    revealMs: num(r.revealMs, 60, 2000, D.revealMs),
    revealEase: pick(r.revealEase, EASES, D.revealEase),
    revealBlur: num(r.revealBlur, 0, 100, D.revealBlur),
    revealDist: num(r.revealDist, 0, 100, D.revealDist),
    revealScale: num(r.revealScale, 0, 100, D.revealScale),
    revealLead: num(r.revealLead, 0, 400, D.revealLead),
    upcoming: pick(r.upcoming, ['hidden', 'ghost'] as const, D.upcoming),
    upcomingAlpha: num(r.upcomingAlpha, 0, 60, D.upcomingAlpha),

    activeOn: bool(r.activeOn, D.activeOn),
    activeTint: num(r.activeTint, 0, 100, D.activeTint),
    activeGlow: num(r.activeGlow, 0, 100, D.activeGlow),
    activeLift: num(r.activeLift, 0, 100, D.activeLift),
    activeScale: num(r.activeScale, 0, 100, D.activeScale),
    activeDecayMs: num(r.activeDecayMs, 0, 2000, D.activeDecayMs),
    sungAlpha: num(r.sungAlpha, 30, 100, D.sungAlpha),

    heroOn: bool(r.heroOn, D.heroOn),
    heroChance: num(r.heroChance, 0, 100, D.heroChance),
    heroHold: num(r.heroHold, 0.2, 3, D.heroHold),
    heroFont: pick(r.heroFont, FONTS, D.heroFont),
    heroItalic: bool(r.heroItalic, D.heroItalic),
    heroScale: num(r.heroScale, 100, 320, D.heroScale),
    heroColor: pick(r.heroColor, ['accent', 'gradient', 'text'] as const, D.heroColor),
    heroGlow: num(r.heroGlow, 0, 100, D.heroGlow),
    heroIn: pick(r.heroIn, HERO_INS, D.heroIn),
    heroMs: num(r.heroMs, 100, 2500, D.heroMs),
    heroEase: pick(r.heroEase, EASES, D.heroEase),
    heroTrack: num(r.heroTrack, 0, 100, D.heroTrack),
    heroEcho: num(r.heroEcho, 0, 100, D.heroEcho),
    heroChroma: num(r.heroChroma, 0, 100, D.heroChroma),
    heroOwnRow: bool(r.heroOwnRow, D.heroOwnRow),

    outOn: bool(r.outOn, D.outOn),
    out: pick(r.out, OUTS, D.out),
    outMs: num(r.outMs, 80, 2000, D.outMs),
    outEase: pick(r.outEase, EASES, D.outEase),
    outBlur: num(r.outBlur, 0, 100, D.outBlur),
    outDist: num(r.outDist, 0, 100, D.outDist),
    outStagger: num(r.outStagger, 0, 100, D.outStagger),
    holdSec: num(r.holdSec, 0.3, 8, D.holdSec),

    repeat: pick(r.repeat, ['echo', 'accent', 'caps', 'off'] as const, D.repeat),
    repeatEcho: num(r.repeatEcho, 0, 100, D.repeatEcho),

    auraOn: bool(r.auraOn, D.auraOn),
    auraIntensity: num(r.auraIntensity, 0, 100, D.auraIntensity),
    auraSpeed: num(r.auraSpeed, 0, 100, D.auraSpeed),
    auraSize: num(r.auraSize, 0, 100, D.auraSize),
    bokehOn: bool(r.bokehOn, D.bokehOn),
    bokehCount: Math.round(num(r.bokehCount, 0, 80, D.bokehCount)),
    bokehSize: num(r.bokehSize, 0, 100, D.bokehSize),
    bokehSpeed: num(r.bokehSpeed, 0, 100, D.bokehSpeed),
    bokehAlpha: num(r.bokehAlpha, 0, 100, D.bokehAlpha),
    leakOn: bool(r.leakOn, D.leakOn),
    leakIntensity: num(r.leakIntensity, 0, 100, D.leakIntensity),
    leakSpeed: num(r.leakSpeed, 0, 100, D.leakSpeed),
    warpTarget: pick(r.warpTarget, ['backdrop', 'all'] as const, D.warpTarget),

    bloomOn: bool(r.bloomOn, D.bloomOn),
    bloom: num(r.bloom, 0, 100, D.bloom),
    bloomRadius: num(r.bloomRadius, 0, 100, D.bloomRadius),
    grainOn: bool(r.grainOn, D.grainOn),
    grain: num(r.grain, 0, 100, D.grain),
    grainSize: num(r.grainSize, 1, 3, D.grainSize),
    vignetteOn: bool(r.vignetteOn, D.vignetteOn),
    vignette: num(r.vignette, 0, 100, D.vignette),
    vignetteSoft: num(r.vignetteSoft, 0, 100, D.vignetteSoft),

    cameraOn: bool(r.cameraOn, D.cameraOn),
    camDrift: num(r.camDrift, 0, 100, D.camDrift),
    camSpeed: num(r.camSpeed, 0, 100, D.camSpeed),
    camZoom: num(r.camZoom, 0, 100, D.camZoom),
    camRotate: num(r.camRotate, 0, 100, D.camRotate),
    parallax: num(r.parallax, 0, 100, D.parallax),
    lineKick: num(r.lineKick, 0, 100, D.lineKick),

    intro: pick(r.intro, ['bloom', 'fade', 'none'] as const, D.intro),
    introSec: num(r.introSec, 0.2, 5, D.introSec),
    outro: pick(r.outro, ['black', 'white', 'none'] as const, D.outro),
    outroSec: num(r.outroSec, 0.2, 5, D.outroSec),
  };
}

export interface VibeyColors {
  base: string;
  aura: string;
  aura2: string;
  text: string;
  accent: string;
  /** A light (daytime) palette: dark type, soft light instead of glow. */
  light: boolean;
}

export function vibeyColors(s: VibeySettings): VibeyColors {
  const p =
    s.palette === 'custom'
      ? { base: s.cBase, aura: s.cAura, aura2: s.cAura2, text: s.cText, accent: s.cAccent }
      : VIBEY_PALETTES.find((x) => x.id === s.palette) ?? VIBEY_PALETTES[0];
  return { base: p.base, aura: p.aura, aura2: p.aura2, text: p.text, accent: p.accent, light: luma(p.base) > 0.4 };
}

// ---- easing / timing -------------------------------------------------------------------------------------------

const c01 = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x);

export function vibeyEase(e: VibeyEase, x: number): number {
  const t = c01(x);
  switch (e) {
    case 'linear':
      return t;
    case 'sine':
      return -(Math.cos(Math.PI * t) - 1) / 2;
    case 'expo':
      return t >= 1 ? 1 : 1 - Math.pow(2, -10 * t);
    case 'back': {
      const k = 1.70158;
      return 1 + (k + 1) * Math.pow(t - 1, 3) + k * Math.pow(t - 1, 2);
    }
    case 'elastic':
      return t === 0 || t === 1 ? t : Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1;
    case 'smooth':
    default:
      return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }
}

/** Stable 0..1 hash. */
export function vibeyHash(seed: number, i: number, salt: number): number {
  let x = (seed * 374761393 + i * 668265263 + salt * 1442695041) | 0;
  x = Math.imul(x ^ (x >>> 13), 1274126177);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}

/** Raw (uneased) reveal progress of a word at time t. */
export function vibeyRevealRaw(wordStart: number, t: number, s: Pick<VibeySettings, 'revealOn' | 'revealMs' | 'revealLead'>): number {
  const t0 = wordStart - s.revealLead / 1000;
  if (t < t0) return 0;
  if (!s.revealOn) return 1;
  return c01((t - t0) / (s.revealMs / 1000));
}

/**
 * How much a word is "being sung" (0..1): eases up over ~90 ms at its start, holds while sung, and
 * relaxes over activeDecayMs after it ends.
 */
export function vibeyActive(w: { start: number; end: number }, t: number, decayMs: number): number {
  if (t < w.start - 0.04) return 0;
  if (t < w.start + 0.09) return vibeyEase('sine', (t - (w.start - 0.04)) / 0.13);
  if (t <= w.end) return 1;
  if (decayMs <= 0) return 0;
  return 1 - vibeyEase('sine', (t - w.end) / (decayMs / 1000));
}

// ---- plan ------------------------------------------------------------------------------------------------------

export interface VibeyWord {
  text: string;
  start: number;
  end: number;
}

export interface VibeyLine {
  index: number;
  words: VibeyWord[];
  /** First word start (reveal starts slightly before). */
  start: number;
  /** Last word end. */
  sungEnd: number;
  /** When the leave transition starts / is done. */
  outStart: number;
  end: number;
  /** Hero word (index into words) or -1. */
  hero: number;
  /** Times this line was already sung just before (0 = new). */
  repeat: number;
  /** Plan index of the earlier copy of this line (echo source) or -1. */
  repeatOf: number;
}

export interface VibeyPlan {
  lines: VibeyLine[];
}

function wordsOf(l: LyricLine): VibeyWord[] {
  const ws = Array.isArray(l.words) && l.words.length ? l.words : null;
  if (ws) {
    return ws
      .map((w) => ({ text: String(w.text ?? '').trim(), start: Number(w.start), end: Number(w.end) }))
      .filter((w) => w.text && Number.isFinite(w.start) && Number.isFinite(w.end))
      .map((w) => ({ ...w, end: Math.max(w.end, w.start + 0.05) }));
  }
  const parts = String(l.text ?? '').trim().split(/\s+/).filter(Boolean);
  const s = Number(l.start);
  const e = Math.max(s + 0.1, Number(l.end));
  const step = (e - s) / Math.max(1, parts.length);
  return parts.map((text, i) => ({ text, start: s + i * step, end: s + (i + 1) * step }));
}

export const vibeyNorm = (t: string) => t.toLowerCase().replace(/[^a-z0-9' ]/g, '').replace(/\s+/g, ' ').trim();
const letters = (t: string) => t.replace(/[^A-Za-z0-9\u00C0-\u024F]/g, '');
const STOP = new Set(['a', 'an', 'the', 'and', 'or', 'but', 'to', 'of', 'in', 'on', 'at', 'i', 'im', "i'm", 'my', 'me', 'you', 'is', 'it', 'its', 'be', 'so', 'we', 'for', 'with', 'that', 'this', 'just', 'like', 'up', 'do', 'oh']);

/**
 * The hero word of a line, or -1. A held word (>= heroHold s) or a shouted one (CAPS, "!", "~")
 * always qualifies; otherwise the strongest word wins by chance (heroChance). One-word lines are
 * their own hero.
 */
export function vibeyPickHero(words: VibeyWord[], s: Pick<VibeySettings, 'heroOn' | 'heroChance' | 'heroHold' | 'seed'>, lineIndex: number): number {
  if (!s.heroOn || !words.length) return -1;
  if (words.length === 1) return letters(words[0].text).length ? 0 : -1;
  let best = -1;
  let bestScore = -Infinity;
  let forced = false;
  words.forEach((w, k) => {
    const L = letters(w.text);
    if (!L.length) return;
    const held = w.end - w.start;
    const caps = L.length >= 2 && L === L.toUpperCase() && /[A-Z]/.test(L);
    const shout = /[!~]/.test(w.text) || caps;
    const isForced = held >= s.heroHold || shout;
    const stop = STOP.has(vibeyNorm(w.text));
    const score = (isForced ? 100 : 0) + held * 6 + Math.min(L.length, 10) * 0.6 + (k === words.length - 1 ? 1.2 : 0) - (stop ? 8 : 0);
    if (score > bestScore) {
      bestScore = score;
      best = k;
      forced = isForced && !stop;
    }
  });
  if (best < 0) return -1;
  if (forced) return best;
  if (letters(words[best].text).length < 4 || STOP.has(vibeyNorm(words[best].text))) return -1;
  return vibeyHash(s.seed, lineIndex, 3) * 100 < s.heroChance ? best : -1;
}

export function buildVibeyPlan(raw: LyricLine[], s: VibeySettings, duration: number): VibeyPlan {
  const valid = (Array.isArray(raw) ? raw : []).filter((l) => l && Number.isFinite(Number(l.start)));
  const prepared = valid.map((l) => ({ l, words: wordsOf(l) })).filter((x) => x.words.length);
  const lines: VibeyLine[] = [];
  const outSec = s.outOn ? s.outMs / 1000 : 0.12;
  prepared.forEach((x, i) => {
    const words = x.words;
    const start = words[0].start;
    const sungEnd = Math.max(words[words.length - 1].end, start + 0.1);
    const next = prepared[i + 1];
    const nextStart = next ? next.words[0].start - s.revealLead / 1000 : duration > 0 ? Math.max(duration, sungEnd + 0.5) : sungEnd + s.holdSec + outSec;
    // leave by the next line's first reveal; with a long gap, hold for holdSec then leave
    const end = Math.max(sungEnd + 0.08, Math.min(nextStart + outSec * 0.35, sungEnd + s.holdSec + outSec));
    const outStart = Math.max(sungEnd, end - outSec);
    const key = vibeyNorm(x.l.text ?? words.map((w) => w.text).join(' '));
    let repeat = 0;
    let repeatOf = -1;
    for (let k = lines.length - 1; k >= Math.max(0, lines.length - 4); k--) {
      const o = prepared[k];
      const ok = vibeyNorm(o.l.text ?? o.words.map((w) => w.text).join(' '));
      if (key && ok === key) {
        repeatOf = repeatOf < 0 ? k : repeatOf;
        repeat = lines[k].repeat + 1;
        break;
      }
    }
    lines.push({ index: i, words, start, sungEnd, outStart, end, hero: vibeyPickHero(words, s, i), repeat, repeatOf });
  });
  return { lines };
}

/** Indexes of the lines on screen at t (an outgoing line and the incoming one can overlap). */
export function vibeyLinesAt(plan: VibeyPlan, t: number, leadSec: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < plan.lines.length; i++) {
    const l = plan.lines[i];
    if (l.start - leadSec - 0.001 > t) break;
    if (t < l.end) out.push(i);
  }
  return out;
}

/** The most recent line that started at or before t (camera kick / echo source), or -1. */
export function vibeyCurrentLine(plan: VibeyPlan, t: number): number {
  let lo = 0;
  let hi = plan.lines.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (plan.lines[mid].start <= t) {
      best = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return best;
}

// ---- row layout (pure, measured by a callback) ---------------------------------------------------------------

export interface VibeyRowItem {
  /** Word index in the line. */
  word: number;
  hero: boolean;
}

/**
 * Break a line into rows. The hero (when it gets its own row) sits alone on its row, the other words
 * wrap into balanced rows that fit maxW (or stay on one row in 'single' layout, shrinking instead).
 */
export function vibeyRows(widths: number[], hero: number, ownRow: boolean, maxW: number, space: number, layout: VibeyLayout): VibeyRowItem[][] {
  const n = widths.length;
  const rows: VibeyRowItem[][] = [];
  const flush = (from: number, to: number) => {
    if (to <= from) return;
    const seg = widths.slice(from, to);
    const total = seg.reduce((a, b) => a + b, 0) + space * (seg.length - 1);
    if (layout === 'single' || total <= maxW) {
      rows.push(seg.map((_, k) => ({ word: from + k, hero: from + k === hero })));
      return;
    }
    const count = Math.max(2, Math.ceil(total / maxW));
    const target = total / count;
    let row: VibeyRowItem[] = [];
    let w = 0;
    let made = 0;
    for (let k = from; k < to; k++) {
      const add = (row.length ? space : 0) + widths[k];
      if (row.length && (w + add > maxW || (w + add / 2 > target && count - made > 1))) {
        rows.push(row);
        made++;
        row = [];
        w = 0;
      }
      row.push({ word: k, hero: k === hero });
      w += (row.length > 1 ? space : 0) + widths[k];
    }
    if (row.length) rows.push(row);
  };
  if (hero >= 0 && ownRow && n > 1) {
    flush(0, hero);
    rows.push([{ word: hero, hero: true }]);
    flush(hero + 1, n);
  } else flush(0, n);
  return rows;
}
