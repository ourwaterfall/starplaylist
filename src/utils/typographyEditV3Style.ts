/**
 * "typography edit v3": pure settings, card plan and motion maths (DOM-free, unit tested). Drawing
 * lives in typographyEditV3Renderer.ts. Every setting is nested in `style.typographyEditV3`.
 *
 * Measured frame by frame on the reference 1000033637 (1280x720, 16:9, 24 fps, 25.4 s, black):
 *  - One word (or two short ones: "TO SEE") at a time, white condensed caps (Oswald, ~weight 500),
 *    huge: up to ~0.86 of the frame width, cap height capped near 0.45 H.
 *  - Letters cascade in left to right (~0.055 s apart, each growing from ~30 % with a fade, so "SOME"
 *    shows S big, O smaller, M smaller... while the word types), spread over the word when it is sung
 *    long ("SOMETIMES" builds over 1 s).
 *  - Each card sits in 3D: turned 12-35 deg on its own axis and tilted in perspective (one end
 *    nearer, ~30 deg), and keeps turning slowly while it holds (no freeze).
 *  - Exit: the card whips on (another ~70 deg), grows ~2.2x and fades grey with a motion smear while
 *    the next card is already typing in; sometimes the letters vanish one by one instead ("WAIT" ->
 *    "A"), and a long last word breaks into its strokes that spin away ("WHILE" -> "WH I I I").
 *  - A handwritten signature ("Xlorix") fades in centred after the last line.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { hash3, normaliseSettings, typoChunks, typoFace, typoFaceLoads, typoWords, easeInCubic, easeOutCubic, easeInOutCubic, smooth, type NumSpec, type TypoFace, type TypoPalette, type TypoWord, sharedTypoFaces } from './typoEditCommon';

export const TYPO_V3_VERSION = 1;

export const TYPO_V3_PALETTES: TypoPalette[] = [
  { id: 'night', label: 'Black & White (reference)', bg: '#000000', bg2: '#000000', text: '#FFFFFF', accent: '#6B6B6B', accent2: '#FFFFFF' },
  { id: 'paper', label: 'White & Black', bg: '#F5F5F3', bg2: '#F5F5F3', text: '#0A0A0A', accent: '#9A9A9A', accent2: '#0A0A0A' },
  { id: 'smoke', label: 'Charcoal & Bone', bg: '#121212', bg2: '#1C1C1C', text: '#EDE6D8', accent: '#6F6A60', accent2: '#EDE6D8' },
  { id: 'red', label: 'Black & Red', bg: '#000000', bg2: '#0A0000', text: '#FF2B2B', accent: '#6E1414', accent2: '#FF2B2B' },
  { id: 'gold', label: 'Black & Gold', bg: '#050403', bg2: '#0B0804', text: '#E8C36A', accent: '#6E5A2E', accent2: '#E8C36A' },
  { id: 'ice', label: 'Midnight & Ice', bg: '#040A18', bg2: '#081530', text: '#D6ECFF', accent: '#5D7590', accent2: '#D6ECFF' },
  { id: 'pink', label: 'Black & Pink', bg: '#000000', bg2: '#0D0007', text: '#FF8FC8', accent: '#7A3E5C', accent2: '#FF8FC8' },
  { id: 'lime', label: 'Black & Lime', bg: '#000000', bg2: '#070A00', text: '#D4FF3F', accent: '#5E731C', accent2: '#D4FF3F' },
  { id: 'cyan', label: 'Black & Cyan', bg: '#000000', bg2: '#000A0D', text: '#5CE1FF', accent: '#266676', accent2: '#5CE1FF' },
  { id: 'lilac', label: 'Plum & Lilac', bg: '#12061C', bg2: '#1C0A2A', text: '#D9C4FF', accent: '#6B5A86', accent2: '#D9C4FF' },
  { id: 'blood', label: 'Oxblood & Blush', bg: '#220307', bg2: '#33060C', text: '#F7CFCB', accent: '#7E4A4A', accent2: '#F7CFCB' },
  { id: 'cobalt', label: 'Cobalt & White', bg: '#0A1F8F', bg2: '#0E2AB0', text: '#FFFFFF', accent: '#7385D6', accent2: '#FFFFFF' },
];

export const TYPO_V3_FACES: TypoFace[] = sharedTypoFaces([
  { id: 'oswald', label: 'Oswald (reference)', family: '"TypoEdit Oswald", "OPB Oswald", "League Gothic", sans-serif', weight: 500, load: '500 64px "TypoEdit Oswald"' },
  { id: 'oswaldBold', label: 'Oswald Bold', family: '"TypoEdit Oswald", "OPB Oswald", "League Gothic", sans-serif', weight: 700, load: '700 64px "TypoEdit Oswald"' },
  { id: 'bebas', label: 'Bebas Neue', family: '"OPB Bebas Neue", "League Gothic", Impact, sans-serif', weight: 400, load: '400 64px "OPB Bebas Neue"' },
  { id: 'league', label: 'League Gothic', family: '"League Gothic", "OPB Bebas Neue", Impact, sans-serif', weight: 400, load: '400 64px "League Gothic"' },
  { id: 'anton', label: 'Anton', family: '"Op2 Big", "OPB Bebas Neue", Impact, sans-serif', weight: 400, load: '400 64px "Op2 Big"' },
]);
const FALLBACK = '"TypoEdit Oswald", "League Gothic", sans-serif';

export const TYPO_V3_SIG_FACES: TypoFace[] = sharedTypoFaces([
  { id: 'allison', label: 'Allison (handwritten)', family: '"Allison", cursive', weight: 400, load: '400 64px "Allison"' },
  { id: 'sacramento', label: 'Sacramento', family: '"Thunder1 Hand", "Allison", cursive', weight: 400, load: '400 64px "Thunder1 Hand"' },
  { id: 'italianno', label: 'Italianno', family: '"Thunder Script", "Allison", cursive', weight: 400, load: '400 64px "Thunder Script"' },
]);

export interface TypographyEditV3Settings {
  v: number;
  palette: string;
  bg: string;
  text: string;
  accent: string;
  font: string;
  textCase: 'upper' | 'asis';
  /** Widest a card may be, % of the frame width. */
  fill: number;
  /** Tallest a card's caps may be, % of the frame height. */
  maxCap: number;
  letterSpacing: number;
  /** Two short words share a card ("TO SEE"). */
  pairWords: boolean;
  /** Letters type in one after another. */
  cascadeOn: boolean;
  cascadeStagger: number;
  cascadeSec: number;
  cascadeFrom: number;
  /** The letters ride a slight arc as they land. */
  cascadeArc: number;
  /** Cards sit turned and keep turning. */
  rollOn: boolean;
  rollRange: number;
  rollDrift: number;
  /** Cards tilt in perspective (one end nearer). */
  perspOn: boolean;
  perspY: number;
  perspX: number;
  /** Whip exit (turn on, grow, fade grey, smear). */
  whipOn: boolean;
  whipSec: number;
  whipTurn: number;
  whipScale: number;
  /** Motion smear copies (0 = none). */
  smear: number;
  /** Chance a card's letters vanish one by one instead of whipping. */
  vanishChance: number;
  /** A long last word breaks into strokes that spin away. */
  shatterOn: boolean;
  shatterChance: number;
  shatterSpread: number;
  /** Longest a card holds after its last word before it leaves anyway, s. */
  holdMax: number;
  /** Handwritten signature after the last line. */
  sigOn: boolean;
  sigText: string;
  sigFont: string;
  sigSize: number;
  sigSec: number;
  fadeIn: number;
  fadeOut: number;
  wmShow: boolean;
  wmText: string;
  wmSize: number;
  wmOpacity: number;
  seed: number;
}

export const TYPO_V3_DEFAULTS: TypographyEditV3Settings = {
  v: TYPO_V3_VERSION,
  palette: 'night',
  bg: '#000000',
  text: '#FFFFFF',
  accent: '#6B6B6B',
  font: 'oswald',
  textCase: 'upper',
  fill: 80,
  maxCap: 42,
  letterSpacing: 0,
  pairWords: true,
  cascadeOn: true,
  cascadeStagger: 0.055,
  cascadeSec: 0.22,
  cascadeFrom: 30,
  cascadeArc: 35,
  rollOn: true,
  rollRange: 30,
  rollDrift: 14,
  perspOn: true,
  perspY: 40,
  perspX: 12,
  whipOn: true,
  whipSec: 0.3,
  whipTurn: 70,
  whipScale: 220,
  smear: 55,
  vanishChance: 20,
  shatterOn: true,
  shatterChance: 70,
  shatterSpread: 100,
  holdMax: 1.6,
  sigOn: true,
  sigText: 'Xlorix',
  sigFont: 'allison',
  sigSize: 100,
  sigSec: 1.6,
  fadeIn: 0.15,
  fadeOut: 0.3,
  wmShow: false,
  wmText: '',
  wmSize: 100,
  wmOpacity: 55,
  seed: 3,
};

export const TYPO_V3_SPEC: Record<string, NumSpec> = {
  fill: { min: 30, max: 100, step: 1 },
  maxCap: { min: 10, max: 70, step: 1 },
  letterSpacing: { min: -5, max: 30, step: 1 },
  cascadeStagger: { min: 0, max: 0.2, step: 0.005 },
  cascadeSec: { min: 0.03, max: 0.8, step: 0.01 },
  cascadeFrom: { min: 0, max: 100, step: 1 },
  cascadeArc: { min: 0, max: 100, step: 1 },
  rollRange: { min: 0, max: 90, step: 1 },
  rollDrift: { min: 0, max: 60, step: 1 },
  perspY: { min: 0, max: 70, step: 1 },
  perspX: { min: 0, max: 60, step: 1 },
  whipSec: { min: 0.08, max: 0.8, step: 0.01 },
  whipTurn: { min: 0, max: 180, step: 1 },
  whipScale: { min: 100, max: 500, step: 1 },
  smear: { min: 0, max: 100, step: 1 },
  vanishChance: { min: 0, max: 100, step: 1 },
  shatterChance: { min: 0, max: 100, step: 1 },
  shatterSpread: { min: 20, max: 300, step: 1 },
  holdMax: { min: 0.3, max: 5, step: 0.1 },
  sigSize: { min: 40, max: 300, step: 1 },
  sigSec: { min: 0.4, max: 5, step: 0.1 },
  fadeIn: { min: 0, max: 2, step: 0.05 },
  fadeOut: { min: 0, max: 2, step: 0.05 },
  wmSize: { min: 40, max: 300, step: 1 },
  wmOpacity: { min: 5, max: 100, step: 1 },
  seed: { min: 0, max: 99999, step: 1 },
};
const ENUMS = { textCase: ['upper', 'asis'] } as const;

export function typographyEditV3Settings(style: Pick<LyricStyleConfig, 'typographyEditV3'> | null | undefined): TypographyEditV3Settings {
  return normaliseSettings(style?.typographyEditV3, TYPO_V3_DEFAULTS, TYPO_V3_SPEC, ENUMS, (r, out) => {
    out.v = TYPO_V3_VERSION;
    out.palette = typeof r.palette === 'string' && (r.palette === 'custom' || TYPO_V3_PALETTES.some((p) => p.id === r.palette)) ? r.palette : TYPO_V3_DEFAULTS.palette;
    out.font = typeof r.font === 'string' && (TYPO_V3_FACES.some((x) => x.id === r.font) || /^custom:.{1,80}$/.test(r.font)) ? r.font : TYPO_V3_DEFAULTS.font;
    out.sigFont = typeof r.sigFont === 'string' && (TYPO_V3_SIG_FACES.some((x) => x.id === r.sigFont) || /^custom:.{1,80}$/.test(r.sigFont)) ? r.sigFont : TYPO_V3_DEFAULTS.sigFont;
    out.sigText = typeof r.sigText === 'string' ? r.sigText.slice(0, 32) : TYPO_V3_DEFAULTS.sigText;
    out.seed = Math.round(out.seed as number);
  });
}

export function typoV3Colors(s: Pick<TypographyEditV3Settings, 'palette' | 'bg' | 'text' | 'accent'>): { bg: string; text: string; accent: string } {
  const p = TYPO_V3_PALETTES.find((x) => x.id === s.palette);
  return p ? { bg: p.bg, text: p.text, accent: p.accent } : { bg: s.bg, text: s.text, accent: s.accent };
}
export const typoV3Face = (id: string) => typoFace(TYPO_V3_FACES, id, FALLBACK);
export const typoV3SigFace = (id: string) => typoFace(TYPO_V3_SIG_FACES, id, '"Allison", cursive');

// ---- plan -----------------------------------------------------------------------------------------------

export type TypoV3Exit = 'whip' | 'vanish' | 'shatter';

export interface TypoV3Card {
  words: TypoWord[];
  start: number;
  /** When it starts leaving (the next card's start, or after its hold). */
  leave: number;
  exit: TypoV3Exit;
  /** Turn at the start and at the leave (radians), perspective tilts. */
  roll0: number;
  roll1: number;
  ry0: number;
  ry1: number;
  rx0: number;
  rx1: number;
  /** Which way it whips (+1 / -1). */
  dir: number;
  /** Index in the plan. */
  i: number;
}

export function planTypoV3(lines: readonly LyricLine[], s: TypographyEditV3Settings): TypoV3Card[] {
  const words = typoWords(lines);
  const chunks = s.pairWords ? typoChunks(words, 2, 3) : words.map((w) => [w]);
  const out: TypoV3Card[] = [];
  const D = Math.PI / 180;
  chunks.forEach((ws, i) => {
    const h = (k: number) => hash3(s.seed, i * 13 + 5, k);
    const next = chunks[i + 1]?.[0];
    const last = ws[ws.length - 1];
    const lastInLine = !next || next.line !== last.line;
    const hold = Math.min(s.holdMax, Math.max(0.25, last.end - last.start + 0.15));
    const leave = next ? Math.min(next.start, last.start + hold + 0.3) : last.start + hold;
    const sign = h(1) < 0.5 ? -1 : 1;
    const roll0 = s.rollOn ? sign * s.rollRange * (0.35 + 0.65 * h(2)) * D : 0;
    const drift = s.rollOn ? -sign * s.rollDrift * (0.5 + h(3)) * D * Math.min(2.5, leave - ws[0].start) : 0;
    const py = s.perspOn ? (h(4) < 0.5 ? -1 : 1) * s.perspY * (0.4 + 0.6 * h(5)) * D : 0;
    const px = s.perspOn ? (h(6) - 0.5) * 2 * s.perspX * D : 0;
    let exit: TypoV3Exit = 'whip';
    const long = last.end - last.start > 0.7 || leave - last.start > 0.9;
    if (s.shatterOn && lastInLine && long && h(7) * 100 < s.shatterChance) exit = 'shatter';
    else if (h(8) * 100 < s.vanishChance) exit = 'vanish';
    out.push({ words: ws, start: ws[0].start, leave, exit, roll0, roll1: roll0 + drift, ry0: py, ry1: -py * 0.55, rx0: px, rx1: -px * 0.5, dir: h(9) < 0.5 ? -1 : 1, i });
  });
  return out;
}

/** Cards on screen at t (the one typing in and the ones still leaving). */
export function typoV3CardsAt(cards: readonly TypoV3Card[], s: Pick<TypographyEditV3Settings, 'whipSec'>, t: number): TypoV3Card[] {
  const out: TypoV3Card[] = [];
  for (const c of cards) {
    if (t < c.start - 0.001) break;
    if (t <= c.leave + exitLength(c, s)) out.push(c);
  }
  return out;
}

export function exitLength(c: Pick<TypoV3Card, 'exit'>, s: Pick<TypographyEditV3Settings, 'whipSec'>): number {
  return c.exit === 'shatter' ? s.whipSec * 1.8 : c.exit === 'vanish' ? s.whipSec * 1.2 : s.whipSec;
}

/** When letter k of a card (0-based over all its letters) starts landing. */
export function typoV3LetterStart(card: TypoV3Card, wordOf: number, inWord: number, letters: number, s: Pick<TypographyEditV3Settings, 'cascadeOn' | 'cascadeStagger'>): number {
  const w = card.words[wordOf];
  if (!s.cascadeOn) return w.start;
  // a long-sung word types over ~60 % of its length (at most 0.14 s a letter); a quick one at the stagger
  const span = Math.max(0, w.end - w.start) * 0.6;
  const st = letters > 1 ? Math.max(s.cascadeStagger, Math.min(0.14, span / (letters - 1))) : 0;
  return w.start + inWord * st;
}

/** Landing of a letter: 0 (just started) .. 1. */
export function typoV3LetterLand(s: Pick<TypographyEditV3Settings, 'cascadeOn' | 'cascadeSec'>, dt: number): number {
  if (dt < 0) return 0;
  if (!s.cascadeOn) return 1;
  return easeOutCubic(dt / Math.max(0.01, s.cascadeSec));
}

/** The card's own turn / tilt at t while it holds (smooth from start to leave). */
export function typoV3HoldPose(c: TypoV3Card, t: number): { roll: number; ry: number; rx: number } {
  const u = easeInOutCubic((t - c.start) / Math.max(0.2, c.leave - c.start));
  // keeps moving after the leave at the same speed (no stop before the whip)
  const extra = Math.max(0, t - c.leave) / Math.max(0.2, c.leave - c.start);
  return { roll: c.roll0 + (c.roll1 - c.roll0) * (u + extra * 0.6), ry: c.ry0 + (c.ry1 - c.ry0) * u, rx: c.rx0 + (c.rx1 - c.rx0) * u };
}

/** Exit progress 0..1 (0 before the leave). */
export function typoV3ExitAt(c: TypoV3Card, s: Pick<TypographyEditV3Settings, 'whipSec'>, t: number): number {
  if (t <= c.leave) return 0;
  return Math.min(1, (t - c.leave) / exitLength(c, s));
}
export const typoV3WhipEase = easeInCubic;
export const typoV3Smooth = smooth;

export const TYPO_V3_FONT_LOADS: readonly string[] = ['500 64px "TypoEdit Oswald"', '400 64px "Allison"'];
export function typographyEditV3FontLoads(style: Pick<LyricStyleConfig, 'animationStyle' | 'typographyEditV3'> | null | undefined): string[] {
  if (style?.animationStyle !== 'typography-edit-v3') return [];
  const s = typographyEditV3Settings(style);
  return [...new Set([...TYPO_V3_FONT_LOADS, ...typoFaceLoads(TYPO_V3_FACES, s.font), ...typoFaceLoads(TYPO_V3_SIG_FACES, s.sigFont)])];
}
