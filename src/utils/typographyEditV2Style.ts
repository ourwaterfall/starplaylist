/**
 * "typography edit v2": pure settings and scene rules (DOM-free, unit tested). Drawing lives in
 * typographyEditV2Renderer.ts (the glowing serif line itself is shared with v5: typoEditSerif.ts).
 * Every setting is nested in `style.typographyEditV2`.
 *
 * Measured frame by frame on the reference 1000033636 (1280x720, 16:9, 30 fps, 29.6 s):
 *  - Night background: near-black corners (#030303) under a soft teal-grey glow at the centre
 *    (#2C363C), which dies to black in the gaps between sections (3.5-6.3 s, 10.4-11.8 s ...).
 *  - White (#F4F9FC) transitional serif with a strong white glow (Old Standard is the closest free
 *    face), caps letter-spaced ~0.12 em ("N E V E R / L E A V E"), mixed case set normally.
 *  - Lines in staggered rows ("MADDIE / KLEIN" with the second row shifted right), floating in 3D:
 *    tilted ~25 deg in perspective, slowly orbiting, the group shrinking as words arrive ("Will he
 *    ever / pull her hair like she likes?" ends ~55 % of its first size).
 *  - Letters fly in one by one from the distance (~0.06 s apart, ~0.35 s each), smaller and lower.
 *  - The old line flies past the camera (2-3x, off the side, blurred) as the next one arrives.
 *  - Bokeh: ~70 white dots drifting towards the camera with depth of field, a few small outline
 *    stars, and a big glowing outline star spinning in 3D behind some lines.
 *  - Accent: "NEVER" turns yellow (#F5E70F) and extruded, tumbling in; then lies down as a yellow
 *    floor while "LEAVE" stands on it in red (#E0140C) with a red glow. A red word inside a white
 *    line ("she", #D1080F).
 */
import type { LyricStyleConfig } from '../types/studio';
import { hash3, normaliseSettings, typoFace, typoFaceLoads, type NumSpec, type TypoFace, type TypoPalette, sharedTypoFaces } from './typoEditCommon';

export const TYPO_V2_VERSION = 1;

/** bg = corners, bg2 = centre glow, text, accent = extruded word, accent2 = red word. */
export const TYPO_V2_PALETTES: TypoPalette[] = [
  { id: 'night', label: 'Night glow (reference)', bg: '#030303', bg2: '#2C363C', text: '#F4F9FC', accent: '#F5E70F', accent2: '#E0140C' },
  { id: 'ink', label: 'Pure black', bg: '#000000', bg2: '#15181A', text: '#FFFFFF', accent: '#F5E70F', accent2: '#E0140C' },
  { id: 'navy', label: 'Navy & Ice', bg: '#01030A', bg2: '#1A2C4D', text: '#E3F1FF', accent: '#7FD3FF', accent2: '#FF4F7A' },
  { id: 'rose', label: 'Rose night', bg: '#060205', bg2: '#3B1A2C', text: '#FFE9F2', accent: '#FF9CC8', accent2: '#FF2E63' },
  { id: 'gold', label: 'Gold night', bg: '#040302', bg2: '#3A2E14', text: '#FFF4DA', accent: '#FFC53D', accent2: '#FF5A1F' },
  { id: 'violet', label: 'Violet night', bg: '#04020A', bg2: '#2A1D4A', text: '#F2ECFF', accent: '#B99CFF', accent2: '#FF4FD8' },
  { id: 'emerald', label: 'Emerald night', bg: '#010503', bg2: '#163A2A', text: '#E8FFF2', accent: '#5CFFB0', accent2: '#FFE14D' },
  { id: 'crimson', label: 'Crimson', bg: '#060101', bg2: '#3D0A0C', text: '#FFECEC', accent: '#FF5A4F', accent2: '#FFD24D' },
  { id: 'teal', label: 'Teal glow', bg: '#000505', bg2: '#0F4A4C', text: '#E6FFFF', accent: '#4FF0E6', accent2: '#FF6B6B' },
  { id: 'mono', label: 'Silver', bg: '#050505', bg2: '#3A3A3A', text: '#FFFFFF', accent: '#CFCFCF', accent2: '#FFFFFF' },
  { id: 'sunset', label: 'Sunset', bg: '#070205', bg2: '#4A1F25', text: '#FFF1E6', accent: '#FFB347', accent2: '#FF3D6E' },
  { id: 'dawn', label: 'Dawn (light)', bg: '#9DA7AE', bg2: '#F2F5F7', text: '#11161A', accent: '#E0A100', accent2: '#C2120C' },
];

export const TYPO_V2_FACES: TypoFace[] = sharedTypoFaces([
  { id: 'oldstandard', label: 'Old Standard (closest free)', family: '"TypoEdit Old Standard", "Playfair Display", Georgia, serif', weight: 400, load: '400 64px "TypoEdit Old Standard"' },
  { id: 'oldstandardBold', label: 'Old Standard Bold', family: '"TypoEdit Old Standard", "Playfair Display", Georgia, serif', weight: 700, load: '700 64px "TypoEdit Old Standard"' },
  { id: 'playfair', label: 'Playfair Display', family: '"Playfair Display", Georgia, serif', weight: 400, load: '400 64px "Playfair Display"' },
  { id: 'bodoni', label: 'Bodoni Moda', family: '"Bodoni Moda", "Playfair Display", serif', weight: 500, load: '500 64px "Bodoni Moda"' },
]);
export const TYPO_V2_FALLBACK = '"TypoEdit Old Standard", Georgia, serif';

export interface TypographyEditV2Settings {
  v: number;
  palette: string;
  bg: string;
  bg2: string;
  text: string;
  accent: string;
  accent2: string;
  font: string;
  textCase: 'asis' | 'upper' | 'lower';
  /** Text size, % (100 = the reference cap height, 9.5 % of the frame). */
  textSize: number;
  /** Widest a line may grow, % of the frame width. */
  fitWidth: number;
  /** Letters a row before it wraps. */
  rowChars: number;
  /** Row stagger, % of the em. */
  rowStagger: number;
  /** Letter spacing of all-caps words, % of the em. */
  capsSpacing: number;
  letterOn: boolean;
  letterStagger: number;
  letterSec: number;
  letterDepth: number;
  arriveSec: number;
  exitOn: boolean;
  exitSec: number;
  /** A gap longer than this fades the line (and the glow) out instead of flying it, s. */
  gapFade: number;
  holdMax: number;
  fitSec: number;
  orbitOn: boolean;
  tiltX: number;
  tiltY: number;
  roll: number;
  wander: number;
  smear: number;
  glow: number;
  bokehOn: boolean;
  bokehCount: number;
  bokehSize: number;
  bokehSpeed: number;
  bokehDof: number;
  starsOn: boolean;
  /** Big spinning outline star behind a line: chance per line, %. */
  bigStarChance: number;
  bigStarSize: number;
  smallStars: number;
  accentOn: boolean;
  /** Every Nth line gets the yellow extruded word + red word on a floor. */
  accentEvery: number;
  accentDepth: number;
  floorOn: boolean;
  redWordOn: boolean;
  redEvery: number;
  /** Centre glow brightness, %. */
  bgGlow: number;
  /** The glow dies in long gaps. */
  gapDark: boolean;
  vignette: number;
  fadeIn: number;
  fadeOut: number;
  wmShow: boolean;
  wmText: string;
  wmSize: number;
  wmOpacity: number;
  seed: number;
}

export const TYPO_V2_DEFAULTS: TypographyEditV2Settings = {
  v: TYPO_V2_VERSION,
  palette: 'night',
  bg: '#030303',
  bg2: '#2C363C',
  text: '#F4F9FC',
  accent: '#F5E70F',
  accent2: '#E0140C',
  font: 'oldstandard',
  textCase: 'asis',
  textSize: 100,
  fitWidth: 62,
  rowChars: 15,
  rowStagger: 30,
  capsSpacing: 12,
  letterOn: true,
  letterStagger: 0.06,
  letterSec: 0.35,
  letterDepth: 60,
  arriveSec: 0.5,
  exitOn: true,
  exitSec: 0.55,
  gapFade: 1.4,
  holdMax: 0.4,
  fitSec: 0.45,
  orbitOn: true,
  tiltX: 14,
  tiltY: 26,
  roll: 8,
  wander: 30,
  smear: 50,
  glow: 60,
  bokehOn: true,
  bokehCount: 70,
  bokehSize: 100,
  bokehSpeed: 30,
  bokehDof: 80,
  starsOn: true,
  bigStarChance: 45,
  bigStarSize: 100,
  smallStars: 5,
  accentOn: true,
  accentEvery: 4,
  accentDepth: 40,
  floorOn: true,
  redWordOn: true,
  redEvery: 3,
  bgGlow: 100,
  gapDark: true,
  vignette: 55,
  fadeIn: 0.3,
  fadeOut: 0.6,
  wmShow: false,
  wmText: '',
  wmSize: 100,
  wmOpacity: 45,
  seed: 5,
};

export const TYPO_V2_SPEC: Record<string, NumSpec> = {
  textSize: { min: 40, max: 250, step: 1 },
  fitWidth: { min: 30, max: 100, step: 1 },
  rowChars: { min: 4, max: 30, step: 1 },
  rowStagger: { min: 0, max: 150, step: 1 },
  capsSpacing: { min: 0, max: 50, step: 1 },
  letterStagger: { min: 0, max: 0.2, step: 0.005 },
  letterSec: { min: 0.05, max: 1, step: 0.01 },
  letterDepth: { min: 0, max: 300, step: 1 },
  arriveSec: { min: 0, max: 1.5, step: 0.05 },
  exitSec: { min: 0.15, max: 1.5, step: 0.01 },
  gapFade: { min: 0.3, max: 5, step: 0.1 },
  holdMax: { min: 0.3, max: 6, step: 0.1 },
  fitSec: { min: 0.05, max: 1.5, step: 0.01 },
  tiltX: { min: 0, max: 60, step: 1 },
  tiltY: { min: 0, max: 70, step: 1 },
  roll: { min: 0, max: 45, step: 1 },
  wander: { min: 0, max: 100, step: 1 },
  smear: { min: 0, max: 100, step: 1 },
  glow: { min: 0, max: 100, step: 1 },
  bokehCount: { min: 0, max: 250, step: 1 },
  bokehSize: { min: 20, max: 300, step: 1 },
  bokehSpeed: { min: 0, max: 100, step: 1 },
  bokehDof: { min: 0, max: 100, step: 1 },
  bigStarChance: { min: 0, max: 100, step: 1 },
  bigStarSize: { min: 30, max: 250, step: 1 },
  smallStars: { min: 0, max: 30, step: 1 },
  accentEvery: { min: 2, max: 12, step: 1 },
  accentDepth: { min: 0, max: 150, step: 1 },
  redEvery: { min: 1, max: 12, step: 1 },
  bgGlow: { min: 0, max: 200, step: 1 },
  vignette: { min: 0, max: 100, step: 1 },
  fadeIn: { min: 0, max: 2, step: 0.05 },
  fadeOut: { min: 0, max: 2, step: 0.05 },
  wmSize: { min: 40, max: 300, step: 1 },
  wmOpacity: { min: 5, max: 100, step: 1 },
  seed: { min: 0, max: 99999, step: 1 },
};
const ENUMS = { textCase: ['asis', 'upper', 'lower'] } as const;

export function typographyEditV2Settings(style: Pick<LyricStyleConfig, 'typographyEditV2'> | null | undefined): TypographyEditV2Settings {
  return normaliseSettings(style?.typographyEditV2, TYPO_V2_DEFAULTS, TYPO_V2_SPEC, ENUMS, (r, out) => {
    out.v = TYPO_V2_VERSION;
    out.palette = typeof r.palette === 'string' && (r.palette === 'custom' || TYPO_V2_PALETTES.some((p) => p.id === r.palette)) ? r.palette : TYPO_V2_DEFAULTS.palette;
    out.font = typeof r.font === 'string' && (TYPO_V2_FACES.some((x) => x.id === r.font) || /^custom:.{1,80}$/.test(r.font)) ? r.font : TYPO_V2_DEFAULTS.font;
    for (const k of ['rowChars', 'smallStars', 'accentEvery', 'redEvery', 'bokehCount', 'seed']) out[k] = Math.round(out[k] as number);
  });
}

export function typoV2Colors(s: Pick<TypographyEditV2Settings, 'palette' | 'bg' | 'bg2' | 'text' | 'accent' | 'accent2'>): { bg: string; bg2: string; text: string; accent: string; accent2: string } {
  const p = TYPO_V2_PALETTES.find((x) => x.id === s.palette);
  return p ? { bg: p.bg, bg2: p.bg2, text: p.text, accent: p.accent, accent2: p.accent2 } : { bg: s.bg, bg2: s.bg2, text: s.text, accent: s.accent, accent2: s.accent2 };
}
export const typoV2Face = (id: string) => typoFace(TYPO_V2_FACES, id, TYPO_V2_FALLBACK);

/** Accent line: the yellow extruded word + red word on the floor (lines 1, 1 + N, 1 + 2N ...). */
export function typoV2IsAccent(s: Pick<TypographyEditV2Settings, 'accentOn' | 'accentEvery'>, li: number, words: number): boolean {
  return s.accentOn && words >= 2 && li % s.accentEvery === 1 % s.accentEvery;
}

/** The red word of a line (-1 = none): lines 2, 2 + N ...; a word picked by the seed. */
export function typoV2RedWord(s: Pick<TypographyEditV2Settings, 'redWordOn' | 'redEvery' | 'seed'>, li: number, words: number): number {
  if (!s.redWordOn || words < 3 || li % s.redEvery !== 2 % s.redEvery) return -1;
  return 1 + Math.floor(hash3(s.seed, li, 41) * (words - 2));
}

/** Big star behind a line? */
export function typoV2HasBigStar(s: Pick<TypographyEditV2Settings, 'starsOn' | 'bigStarChance' | 'seed'>, li: number): boolean {
  return s.starsOn && (li === 0 || hash3(s.seed, li, 43) * 100 < s.bigStarChance);
}

export const TYPO_V2_FONT_LOADS: readonly string[] = ['400 64px "TypoEdit Old Standard"'];
export function typographyEditV2FontLoads(style: Pick<LyricStyleConfig, 'animationStyle' | 'typographyEditV2'> | null | undefined): string[] {
  if (style?.animationStyle !== 'typography-edit-v2') return [];
  const s = typographyEditV2Settings(style);
  return [...new Set([...TYPO_V2_FONT_LOADS, ...typoFaceLoads(TYPO_V2_FACES, s.font)])];
}
