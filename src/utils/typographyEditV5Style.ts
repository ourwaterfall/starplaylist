/**
 * "typography edit v5": pure settings and scene rules (DOM-free, unit tested). Drawing lives in
 * typographyEditV5Renderer.ts (the glowing serif line is shared with v2: typoEditSerif.ts). Every
 * setting is nested in `style.typographyEditV5`.
 *
 * Measured frame by frame on the reference 1000033639 (1024x576, 16:9, 30 fps, 12.5 s; it carries a
 * "LEGENDAVFX" credit bottom left):
 *  - White glowing serif caps (Old Standard is the closest free face), letter-spaced ~0.08 em, two
 *    short words a row ("ONE / LOVE", "NO / SHIRT"), the rows staggered.
 *  - Two words at a time (a short word joins the next: "INSIDE" / "THIS PLACE" / "IS WARM").
 *  - Three scenes, five word groups each: grey (a big soft light in the middle, #9E9E9E -> #0B0B0B corners,
 *    white bokeh + small outline stars + a big glowing star outline behind the first line), cyan
 *    (#18BEBB light: outline triangles floating, snowflakes, a light tunnel of streaks as it starts),
 *    then grey again with little hearts floating.
 *  - Scene changes flash white (a bloom ~0.3 s, "TWO MOUTHS" at 7.8 s).
 *  - Letters fly in from the distance one by one; lines turn strongly in 3D ("DOWN" edge-on,
 *    "ONE LOOOVE": echoes of the letters trail behind while it turns) with a zoom blur on arrival
 *    and on the fly-past exit.
 */
import type { LyricStyleConfig } from '../types/studio';
import { normaliseSettings, typoFace, typoFaceLoads, type NumSpec, type TypoFace, type TypoPalette } from './typoEditCommon';
import { TYPO_V2_FACES, TYPO_V2_FALLBACK } from './typographyEditV2Style';

export const TYPO_V5_VERSION = 1;

/** bg = corners, bg2 = grey light, text, accent = cyan scene light, accent2 = cyan scene glow. */
export const TYPO_V5_PALETTES: TypoPalette[] = [
  { id: 'legend', label: 'Grey & Cyan (reference)', bg: '#0B0B0B', bg2: '#9E9E9E', text: '#FFFFFF', accent: '#18BEBB', accent2: '#2E6F70' },
  { id: 'night', label: 'Night & Ice', bg: '#020306', bg2: '#4A5866', text: '#FFFFFF', accent: '#7FD3FF', accent2: '#1D3D5C' },
  { id: 'rose', label: 'Smoke & Rose', bg: '#0B0709', bg2: '#8E7A82', text: '#FFFFFF', accent: '#FF7EB6', accent2: '#6B2A47' },
  { id: 'gold', label: 'Smoke & Gold', bg: '#0A0906', bg2: '#8F8A7A', text: '#FFFDF5', accent: '#FFC94A', accent2: '#6B5212' },
  { id: 'violet', label: 'Smoke & Violet', bg: '#08060C', bg2: '#857E96', text: '#FFFFFF', accent: '#A98BFF', accent2: '#3E2A75' },
  { id: 'lime', label: 'Smoke & Lime', bg: '#080A06', bg2: '#8B9480', text: '#FFFFFF', accent: '#B6F23C', accent2: '#3F5A10' },
  { id: 'red', label: 'Smoke & Red', bg: '#0A0505', bg2: '#8F7C7C', text: '#FFFFFF', accent: '#FF4B4B', accent2: '#6B1414' },
  { id: 'blue', label: 'Smoke & Blue', bg: '#05070B', bg2: '#7D8796', text: '#FFFFFF', accent: '#3E8BFF', accent2: '#123A75' },
  { id: 'mono', label: 'Mono', bg: '#050505', bg2: '#8A8A8A', text: '#FFFFFF', accent: '#D8D8D8', accent2: '#4A4A4A' },
  { id: 'sunset', label: 'Dusk & Peach', bg: '#0B0607', bg2: '#94807A', text: '#FFFFFF', accent: '#FF9E6B', accent2: '#6E3220' },
  { id: 'teal', label: 'Deep teal', bg: '#010908', bg2: '#4E7F7C', text: '#F4FFFE', accent: '#3EF0D8', accent2: '#0E4D47' },
  { id: 'paper', label: 'Paper (light)', bg: '#8C8C8C', bg2: '#F7F7F7', text: '#141414', accent: '#0FA3A0', accent2: '#BFE9E8' },
];

export const TYPO_V5_FACES: TypoFace[] = TYPO_V2_FACES;

export interface TypographyEditV5Settings {
  v: number;
  palette: string;
  bg: string;
  bg2: string;
  text: string;
  accent: string;
  accent2: string;
  font: string;
  textCase: 'asis' | 'upper' | 'lower';
  textSize: number;
  fitWidth: number;
  /** Words shown at a time (a short word joins the next; 0 = the whole line). */
  groupWords: number;
  rowChars: number;
  rowStagger: number;
  capsSpacing: number;
  letterOn: boolean;
  letterStagger: number;
  letterSec: number;
  letterDepth: number;
  arriveSec: number;
  exitOn: boolean;
  exitSec: number;
  gapFade: number;
  holdMax: number;
  fitSec: number;
  orbitOn: boolean;
  tiltX: number;
  tiltY: number;
  roll: number;
  wander: number;
  glow: number;
  /** Echo trail: earlier copies of the letters trail behind while the line turns. */
  echoOn: boolean;
  echoCount: number;
  echoGap: number;
  echoAlpha: number;
  /** Zoom blur on arrival / exit. */
  zoomBlurOn: boolean;
  zoomBlur: number;
  /** Scenes (grey / cyan / grey hearts), lines per scene. */
  scenesOn: boolean;
  sceneLines: number;
  flashOn: boolean;
  flash: number;
  tunnelOn: boolean;
  particlesOn: boolean;
  particleCount: number;
  particleSize: number;
  particleSpeed: number;
  dof: number;
  shapesOn: boolean;
  shapeCount: number;
  bigStarOn: boolean;
  /** Grey light brightness, %. */
  bgGlow: number;
  vignette: number;
  fadeIn: number;
  fadeOut: number;
  wmShow: boolean;
  wmText: string;
  wmSize: number;
  wmOpacity: number;
  seed: number;
}

export const TYPO_V5_DEFAULTS: TypographyEditV5Settings = {
  v: TYPO_V5_VERSION,
  palette: 'legend',
  bg: '#0B0B0B',
  bg2: '#9E9E9E',
  text: '#FFFFFF',
  accent: '#18BEBB',
  accent2: '#2E6F70',
  font: 'oldstandard',
  textCase: 'upper',
  textSize: 100,
  fitWidth: 58,
  groupWords: 2,
  rowChars: 6,
  rowStagger: 35,
  capsSpacing: 8,
  letterOn: true,
  letterStagger: 0.055,
  letterSec: 0.32,
  letterDepth: 90,
  arriveSec: 0.4,
  exitOn: true,
  exitSec: 0.45,
  gapFade: 1.2,
  holdMax: 0.4,
  fitSec: 0.4,
  orbitOn: true,
  tiltX: 18,
  tiltY: 38,
  roll: 10,
  wander: 30,
  glow: 70,
  echoOn: true,
  echoCount: 3,
  echoGap: 0.06,
  echoAlpha: 30,
  zoomBlurOn: true,
  zoomBlur: 60,
  scenesOn: true,
  sceneLines: 5,
  flashOn: true,
  flash: 80,
  tunnelOn: true,
  particlesOn: true,
  particleCount: 80,
  particleSize: 100,
  particleSpeed: 35,
  dof: 80,
  shapesOn: true,
  shapeCount: 6,
  bigStarOn: true,
  bgGlow: 100,
  vignette: 60,
  fadeIn: 0.3,
  fadeOut: 0.5,
  wmShow: true,
  wmText: 'LEGENDAVFX',
  wmSize: 70,
  wmOpacity: 28,
  seed: 9,
};

export const TYPO_V5_SPEC: Record<string, NumSpec> = {
  textSize: { min: 40, max: 250, step: 1 },
  fitWidth: { min: 30, max: 100, step: 1 },
  groupWords: { min: 0, max: 8, step: 1 },
  rowChars: { min: 3, max: 30, step: 1 },
  rowStagger: { min: 0, max: 150, step: 1 },
  capsSpacing: { min: 0, max: 50, step: 1 },
  letterStagger: { min: 0, max: 0.2, step: 0.005 },
  letterSec: { min: 0.05, max: 1, step: 0.01 },
  letterDepth: { min: 0, max: 300, step: 1 },
  arriveSec: { min: 0, max: 1.5, step: 0.05 },
  exitSec: { min: 0.15, max: 1.5, step: 0.01 },
  gapFade: { min: 0.3, max: 5, step: 0.1 },
  holdMax: { min: 0.1, max: 6, step: 0.1 },
  fitSec: { min: 0.05, max: 1.5, step: 0.01 },
  tiltX: { min: 0, max: 60, step: 1 },
  tiltY: { min: 0, max: 80, step: 1 },
  roll: { min: 0, max: 45, step: 1 },
  wander: { min: 0, max: 100, step: 1 },
  glow: { min: 0, max: 100, step: 1 },
  echoCount: { min: 1, max: 8, step: 1 },
  echoGap: { min: 0.01, max: 0.2, step: 0.005 },
  echoAlpha: { min: 5, max: 80, step: 1 },
  zoomBlur: { min: 0, max: 100, step: 1 },
  sceneLines: { min: 1, max: 8, step: 1 },
  flash: { min: 0, max: 100, step: 1 },
  particleCount: { min: 0, max: 250, step: 1 },
  particleSize: { min: 20, max: 300, step: 1 },
  particleSpeed: { min: 0, max: 100, step: 1 },
  dof: { min: 0, max: 100, step: 1 },
  shapeCount: { min: 0, max: 20, step: 1 },
  bgGlow: { min: 0, max: 200, step: 1 },
  vignette: { min: 0, max: 100, step: 1 },
  fadeIn: { min: 0, max: 2, step: 0.05 },
  fadeOut: { min: 0, max: 2, step: 0.05 },
  wmSize: { min: 40, max: 300, step: 1 },
  wmOpacity: { min: 5, max: 100, step: 1 },
  seed: { min: 0, max: 99999, step: 1 },
};
const ENUMS = { textCase: ['asis', 'upper', 'lower'] } as const;

export function typographyEditV5Settings(style: Pick<LyricStyleConfig, 'typographyEditV5'> | null | undefined): TypographyEditV5Settings {
  return normaliseSettings(style?.typographyEditV5, TYPO_V5_DEFAULTS, TYPO_V5_SPEC, ENUMS, (r, out) => {
    out.v = TYPO_V5_VERSION;
    out.palette = typeof r.palette === 'string' && (r.palette === 'custom' || TYPO_V5_PALETTES.some((p) => p.id === r.palette)) ? r.palette : TYPO_V5_DEFAULTS.palette;
    out.font = typeof r.font === 'string' && (TYPO_V5_FACES.some((x) => x.id === r.font) || /^custom:.{1,80}$/.test(r.font)) ? r.font : TYPO_V5_DEFAULTS.font;
    for (const k of ['groupWords', 'rowChars', 'echoCount', 'sceneLines', 'particleCount', 'shapeCount', 'seed']) out[k] = Math.round(out[k] as number);
  });
}

export function typoV5Colors(s: Pick<TypographyEditV5Settings, 'palette' | 'bg' | 'bg2' | 'text' | 'accent' | 'accent2'>): { bg: string; bg2: string; text: string; accent: string; accent2: string } {
  const p = TYPO_V5_PALETTES.find((x) => x.id === s.palette);
  return p ? { bg: p.bg, bg2: p.bg2, text: p.text, accent: p.accent, accent2: p.accent2 } : { bg: s.bg, bg2: s.bg2, text: s.text, accent: s.accent, accent2: s.accent2 };
}
export const typoV5Face = (id: string) => typoFace(TYPO_V5_FACES, id, TYPO_V2_FALLBACK);

export type TypoV5Scene = 'grey' | 'cyan' | 'hearts';
const CYCLE: TypoV5Scene[] = ['grey', 'cyan', 'hearts'];
/** The scene of line li. */
export function typoV5SceneOf(s: Pick<TypographyEditV5Settings, 'scenesOn' | 'sceneLines'>, li: number): TypoV5Scene {
  if (!s.scenesOn || li < 0) return 'grey';
  return CYCLE[Math.floor(li / Math.max(1, s.sceneLines)) % CYCLE.length];
}
/** Is line li the first of a new scene (after line 0)? */
export function typoV5SceneStarts(s: Pick<TypographyEditV5Settings, 'scenesOn' | 'sceneLines'>, li: number): boolean {
  return s.scenesOn && li > 0 && li % Math.max(1, s.sceneLines) === 0;
}

export const TYPO_V5_FONT_LOADS: readonly string[] = ['400 64px "TypoEdit Old Standard"'];
export function typographyEditV5FontLoads(style: Pick<LyricStyleConfig, 'animationStyle' | 'typographyEditV5'> | null | undefined): string[] {
  if (style?.animationStyle !== 'typography-edit-v5') return [];
  const s = typographyEditV5Settings(style);
  return [...new Set([...TYPO_V5_FONT_LOADS, ...typoFaceLoads(TYPO_V5_FACES, s.font)])];
}
