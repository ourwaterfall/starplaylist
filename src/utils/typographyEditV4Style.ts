/**
 * "typography edit v4": pure settings, card plan and motion maths (DOM-free, unit tested). Drawing
 * lives in typographyEditV4Renderer.ts. Every setting is nested in `style.typographyEditV4`.
 *
 * Measured frame by frame on the reference 1000033638 (1024x576, 16:9, 24 fps, 13.4 s, black):
 *  - White Bebas Neue caps, one card at a time: a word, or two short words together with the second
 *    a size smaller ("KISS me", "YOU lean"), sometimes stacked ("YOUR / CAR").
 *  - Entries: spin-zoom from a tiny turned word ("GET": 15 % and -70 deg -> full in 0.4 s), a flip
 *    over the X axis, letters converging from wide spacing ("Y O U R / C A R"), or a push from far.
 *  - Holds in 3D: tilted (perspective, ~25 deg) and slowly turning; a long hold ("BACKSEAT") swings
 *    round its vertical axis and dims as it turns away (grey when edge-on).
 *  - Exits: flies at the camera (3-4x, off the edge, grey, smeared), or shrinks away turning 90 deg,
 *    or the camera dives into a letter's counter ("FOR": the O fills the frame and the next words,
 *    "HOURS" / "AND LIE", are already inside its black hole).
 *  - The ending rewinds: the last ~4 s play backwards at ~1.5x speed ("BACKSEAT" -> "AND").
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { hash3, normaliseSettings, typoChunks, typoFace, typoFaceLoads, typoWords, easeOutCubic, easeOutBack, easeInCubic, easeInOutCubic, smooth, type NumSpec, type TypoFace, type TypoPalette, type TypoWord, sharedTypoFaces } from './typoEditCommon';

export const TYPO_V4_VERSION = 1;

export const TYPO_V4_PALETTES: TypoPalette[] = [
  { id: 'night', label: 'Black & White (reference)', bg: '#000000', bg2: '#000000', text: '#FFFFFF', accent: '#777777', accent2: '#FFFFFF' },
  { id: 'paper', label: 'White & Black', bg: '#F4F4F2', bg2: '#F4F4F2', text: '#0B0B0B', accent: '#A0A0A0', accent2: '#0B0B0B' },
  { id: 'red', label: 'Black & Red', bg: '#000000', bg2: '#000000', text: '#FF3030', accent: '#741818', accent2: '#FF3030' },
  { id: 'yellow', label: 'Black & Yellow', bg: '#000000', bg2: '#000000', text: '#FFE22E', accent: '#776A18', accent2: '#FFE22E' },
  { id: 'ice', label: 'Navy & Ice', bg: '#050B1A', bg2: '#050B1A', text: '#D6ECFF', accent: '#5B7088', accent2: '#D6ECFF' },
  { id: 'pink', label: 'Black & Pink', bg: '#000000', bg2: '#000000', text: '#FF8FC8', accent: '#7A3E5C', accent2: '#FF8FC8' },
  { id: 'mint', label: 'Black & Mint', bg: '#000000', bg2: '#000000', text: '#A8F5D2', accent: '#4E7564', accent2: '#A8F5D2' },
  { id: 'orange', label: 'Black & Orange', bg: '#000000', bg2: '#000000', text: '#FF9A3C', accent: '#7A4A1D', accent2: '#FF9A3C' },
  { id: 'cream', label: 'Espresso & Cream', bg: '#140D08', bg2: '#140D08', text: '#F3E3C6', accent: '#6E6250', accent2: '#F3E3C6' },
  { id: 'violet', label: 'Violet & White', bg: '#1A0B3B', bg2: '#1A0B3B', text: '#FFFFFF', accent: '#7C6BA3', accent2: '#FFFFFF' },
  { id: 'redbg', label: 'Red & White', bg: '#B3100E', bg2: '#B3100E', text: '#FFFFFF', accent: '#E6898A', accent2: '#FFFFFF' },
  { id: 'lime', label: 'Lime & Black', bg: '#D6F84C', bg2: '#D6F84C', text: '#0B0B0B', accent: '#7B8F2B', accent2: '#0B0B0B' },
];

export const TYPO_V4_FACES: TypoFace[] = sharedTypoFaces([
  { id: 'bebas', label: 'Bebas Neue (reference)', family: '"OPB Bebas Neue", "League Gothic", Impact, sans-serif', weight: 400, load: '400 64px "OPB Bebas Neue"' },
  { id: 'oswald', label: 'Oswald', family: '"TypoEdit Oswald", "OPB Oswald", sans-serif', weight: 600, load: '600 64px "TypoEdit Oswald"' },
  { id: 'league', label: 'League Gothic', family: '"League Gothic", "OPB Bebas Neue", Impact, sans-serif', weight: 400, load: '400 64px "League Gothic"' },
  { id: 'anton', label: 'Anton', family: '"Op2 Big", "OPB Bebas Neue", Impact, sans-serif', weight: 400, load: '400 64px "Op2 Big"' },
  { id: 'roboto', label: 'Roboto Black', family: '"TypoEdit Roboto", sans-serif', weight: 900, load: '900 64px "TypoEdit Roboto"' },
]);
const FALLBACK = '"OPB Bebas Neue", Impact, sans-serif';

export interface TypographyEditV4Settings {
  v: number;
  palette: string;
  bg: string;
  text: string;
  accent: string;
  font: string;
  textCase: 'upper' | 'asis';
  fill: number;
  maxCap: number;
  /** Two short words share a card; the second one this big, %. */
  pairWords: boolean;
  pairSize: number;
  stackChance: number;
  /** Entries (each on / off; the plan picks among the ones on). */
  spinIn: boolean;
  flipIn: boolean;
  spreadIn: boolean;
  pushIn: boolean;
  entrySec: number;
  spinTurn: number;
  spreadAmount: number;
  /** Hold: tilt + slow turn, the long-hold swing and the dimming as it turns away. */
  tiltOn: boolean;
  tilt: number;
  turnSpeed: number;
  swingOn: boolean;
  swingAmount: number;
  shadeOn: boolean;
  shade: number;
  /** Exits. */
  flyOut: boolean;
  awayOut: boolean;
  exitSec: number;
  flyScale: number;
  /** Dive into a letter's counter (O, D, A, R, B, P, Q...). */
  portalOn: boolean;
  portalChance: number;
  portalSec: number;
  /** Motion smear copies. */
  smear: number;
  /** Rewind the ending. */
  rewindOn: boolean;
  rewindLen: number;
  rewindSpeed: number;
  holdMax: number;
  fadeIn: number;
  fadeOut: number;
  wmShow: boolean;
  wmText: string;
  wmSize: number;
  wmOpacity: number;
  seed: number;
}

export const TYPO_V4_DEFAULTS: TypographyEditV4Settings = {
  v: TYPO_V4_VERSION,
  palette: 'night',
  bg: '#000000',
  text: '#FFFFFF',
  accent: '#777777',
  font: 'bebas',
  textCase: 'upper',
  fill: 78,
  maxCap: 40,
  pairWords: true,
  pairSize: 72,
  stackChance: 30,
  spinIn: true,
  flipIn: true,
  spreadIn: true,
  pushIn: true,
  entrySec: 0.38,
  spinTurn: 70,
  spreadAmount: 100,
  tiltOn: true,
  tilt: 26,
  turnSpeed: 14,
  swingOn: true,
  swingAmount: 70,
  shadeOn: true,
  shade: 60,
  flyOut: true,
  awayOut: true,
  exitSec: 0.32,
  flyScale: 350,
  portalOn: true,
  portalChance: 35,
  portalSec: 0.45,
  smear: 55,
  rewindOn: true,
  rewindLen: 6,
  rewindSpeed: 1.5,
  holdMax: 2.5,
  fadeIn: 0.1,
  fadeOut: 0.35,
  wmShow: false,
  wmText: '',
  wmSize: 100,
  wmOpacity: 55,
  seed: 11,
};

export const TYPO_V4_SPEC: Record<string, NumSpec> = {
  fill: { min: 30, max: 100, step: 1 },
  maxCap: { min: 10, max: 70, step: 1 },
  pairSize: { min: 40, max: 100, step: 1 },
  stackChance: { min: 0, max: 100, step: 1 },
  entrySec: { min: 0.1, max: 1, step: 0.01 },
  spinTurn: { min: 0, max: 180, step: 1 },
  spreadAmount: { min: 20, max: 300, step: 1 },
  tilt: { min: 0, max: 60, step: 1 },
  turnSpeed: { min: 0, max: 60, step: 1 },
  swingAmount: { min: 0, max: 100, step: 1 },
  shade: { min: 0, max: 100, step: 1 },
  exitSec: { min: 0.1, max: 1, step: 0.01 },
  flyScale: { min: 120, max: 800, step: 1 },
  portalChance: { min: 0, max: 100, step: 1 },
  portalSec: { min: 0.2, max: 1.2, step: 0.01 },
  smear: { min: 0, max: 100, step: 1 },
  rewindLen: { min: 1, max: 10, step: 0.1 },
  rewindSpeed: { min: 0.5, max: 4, step: 0.1 },
  holdMax: { min: 0.3, max: 6, step: 0.1 },
  fadeIn: { min: 0, max: 2, step: 0.05 },
  fadeOut: { min: 0, max: 2, step: 0.05 },
  wmSize: { min: 40, max: 300, step: 1 },
  wmOpacity: { min: 5, max: 100, step: 1 },
  seed: { min: 0, max: 99999, step: 1 },
};
const ENUMS = { textCase: ['upper', 'asis'] } as const;

export function typographyEditV4Settings(style: Pick<LyricStyleConfig, 'typographyEditV4'> | null | undefined): TypographyEditV4Settings {
  return normaliseSettings(style?.typographyEditV4, TYPO_V4_DEFAULTS, TYPO_V4_SPEC, ENUMS, (r, out) => {
    out.v = TYPO_V4_VERSION;
    out.palette = typeof r.palette === 'string' && (r.palette === 'custom' || TYPO_V4_PALETTES.some((p) => p.id === r.palette)) ? r.palette : TYPO_V4_DEFAULTS.palette;
    out.font = typeof r.font === 'string' && (TYPO_V4_FACES.some((x) => x.id === r.font) || /^custom:.{1,80}$/.test(r.font)) ? r.font : TYPO_V4_DEFAULTS.font;
    out.seed = Math.round(out.seed as number);
  });
}

export function typoV4Colors(s: Pick<TypographyEditV4Settings, 'palette' | 'bg' | 'text' | 'accent'>): { bg: string; text: string; accent: string } {
  const p = TYPO_V4_PALETTES.find((x) => x.id === s.palette);
  return p ? { bg: p.bg, text: p.text, accent: p.accent } : { bg: s.bg, text: s.text, accent: s.accent };
}
export const typoV4Face = (id: string) => typoFace(TYPO_V4_FACES, id, FALLBACK);

// ---- plan ------------------------------------------------------------------------------------------------

export type TypoV4Entry = 'spin' | 'flip' | 'spread' | 'push';
export type TypoV4Exit = 'fly' | 'away' | 'portal' | 'cut';

export interface TypoV4Card {
  words: TypoWord[];
  start: number;
  leave: number;
  entry: TypoV4Entry;
  exit: TypoV4Exit;
  stacked: boolean;
  /** Hold tilt (radians) and turn direction. */
  rx: number;
  ry: number;
  rz: number;
  dir: number;
  /** Fly-out direction (radians on screen). */
  flyAng: number;
  /** Letter index (over the whole card) the portal dives into, -1 = none. */
  portal: number;
  i: number;
}

/** Letters with a closed counter the camera can dive through. */
export const TYPO_V4_COUNTERS = new Set(['O', 'D', 'A', 'R', 'B', 'P', 'Q', '0', '6', '8', '9', 'o', 'd', 'a', 'b', 'p', 'q', 'e', 'g']);

export function planTypoV4(lines: readonly LyricLine[], s: TypographyEditV4Settings): TypoV4Card[] {
  const words = typoWords(lines);
  const chunks = s.pairWords ? typoChunks(words, 2, 4) : words.map((w) => [w]);
  const entries: TypoV4Entry[] = [];
  if (s.spinIn) entries.push('spin');
  if (s.flipIn) entries.push('flip');
  if (s.spreadIn) entries.push('spread');
  if (s.pushIn) entries.push('push');
  const D = Math.PI / 180;
  const out: TypoV4Card[] = [];
  chunks.forEach((ws, i) => {
    const h = (k: number) => hash3(s.seed, i * 17 + 3, k);
    const next = chunks[i + 1]?.[0];
    const last = ws[ws.length - 1];
    const hold = Math.min(s.holdMax, Math.max(0.25, last.end - last.start + 0.1));
    let leave = next ? Math.min(next.start, last.start + hold + 0.2) : last.start + hold;
    const entry = entries.length ? entries[Math.floor(h(1) * entries.length) % entries.length] : 'push';
    // the first card of the clip spins in (the reference's "GET")
    const ent = i === 0 && s.spinIn ? 'spin' : entry;
    const text = ws.map((w) => w.text).join('');
    let portal = -1;
    let exit: TypoV4Exit = 'cut';
    const exits: TypoV4Exit[] = [];
    if (s.flyOut) exits.push('fly', 'fly');
    if (s.awayOut) exits.push('away');
    if (exits.length) exit = exits[Math.floor(h(2) * exits.length) % exits.length];
    if (s.portalOn && next && h(3) * 100 < s.portalChance) {
      const letters = Array.from(text.toUpperCase()).filter((c) => c.trim());
      const idx = letters.map((c, k) => (TYPO_V4_COUNTERS.has(c) ? k : -1)).filter((k) => k >= 0);
      if (idx.length) {
        portal = idx[Math.floor(h(4) * idx.length) % idx.length];
        exit = 'portal';
        // the dive starts a little before the next card so it is already inside the counter
        leave = Math.max(last.start + 0.1, Math.min(leave, next.start - s.portalSec * 0.45));
      }
    }
    const stacked = ws.length > 1 && h(5) * 100 < s.stackChance;
    out.push({
      words: ws,
      start: ws[0].start,
      leave,
      entry: ent,
      exit,
      stacked,
      rx: s.tiltOn ? (h(6) - 0.5) * 2 * s.tilt * 0.5 * D : 0,
      ry: s.tiltOn ? (h(7) < 0.5 ? -1 : 1) * s.tilt * (0.4 + 0.6 * h(8)) * D : 0,
      rz: s.tiltOn ? (h(9) - 0.5) * 2 * s.tilt * 0.8 * D : 0,
      dir: h(10) < 0.5 ? -1 : 1,
      flyAng: h(11) * Math.PI * 2,
      portal,
      i,
    });
  });
  return out;
}

export function typoV4ExitLen(c: Pick<TypoV4Card, 'exit'>, s: Pick<TypographyEditV4Settings, 'exitSec' | 'portalSec'>): number {
  // shrinking away (to a tenth while turning 90 deg) takes a little longer than flying past
  return c.exit === 'portal' ? s.portalSec : c.exit === 'cut' ? 0.05 : c.exit === 'away' ? s.exitSec * 1.5 : s.exitSec;
}

export function typoV4CardsAt(cards: readonly TypoV4Card[], s: Pick<TypographyEditV4Settings, 'exitSec' | 'portalSec'>, t: number): TypoV4Card[] {
  const out: TypoV4Card[] = [];
  for (const c of cards) {
    if (t < c.start - 0.001) break;
    if (t <= c.leave + typoV4ExitLen(c, s)) out.push(c);
  }
  return out;
}

export interface TypoV4Motion {
  rx: number;
  ry: number;
  rz: number;
  s: number;
  /** Screen offset, fraction of the frame. */
  x: number;
  y: number;
  /** Extra letter spacing, em. */
  spread: number;
  alpha: number;
  /** 0 = white .. 1 = fully dimmed (grey). */
  dim: number;
  /** Portal dive progress 0..1 (the renderer centres the counter while it scales). */
  dive: number;
}

/** The card's whole motion at t: entry, hold (tilt, turn, swing) and exit. */
export function typoV4MotionAt(c: TypoV4Card, s: TypographyEditV4Settings, t: number): TypoV4Motion {
  const D = Math.PI / 180;
  const dt = t - c.start;
  const e = Math.min(1, Math.max(0, dt / s.entrySec));
  const holdLen = Math.max(0.2, c.leave - c.start);
  const hu = Math.max(0, dt) / holdLen;
  let rx = c.rx;
  let ry = c.ry;
  let rz = c.rz + c.dir * s.turnSpeed * D * Math.max(0, dt);
  let sc = 1 + 0.06 * easeInOutCubic(hu);
  let x = 0;
  let y = 0;
  let spread = 0;
  let alpha = 1;
  let dim = 0;
  // entry
  if (c.entry === 'spin') {
    const k = easeOutCubic(e);
    // grow in log space (an even zoom, not a jump out of nothing)
    sc *= Math.pow(0.14, 1 - k);
    rz += -c.dir * s.spinTurn * D * (1 - k);
    alpha *= smooth(e * 3);
  } else if (c.entry === 'flip') {
    const k = easeOutBack(e, 0.8);
    rx += (1 - k) * 85 * D * c.dir;
    alpha *= smooth(e * 2.5);
  } else if (c.entry === 'spread') {
    const k = easeOutCubic(e);
    spread = (1 - k) * 0.9 * (s.spreadAmount / 100);
    alpha *= smooth(e * 2);
    dim = Math.max(dim, (1 - k) * 0.5);
  } else {
    const k = easeOutCubic(e);
    sc *= Math.pow(0.45, 1 - k);
    alpha *= smooth(e * 2.5);
  }
  // a long hold swings round its vertical axis
  if (s.swingOn && holdLen > 1.2) {
    const amp = (s.swingAmount / 100) * 70 * D;
    ry += amp * Math.sin(Math.min(1, hu) * Math.PI * 1.5) * c.dir;
  }
  if (s.shadeOn) dim = Math.max(dim, (1 - Math.abs(Math.cos(ry))) * (s.shade / 100) * 1.4);
  // exit
  let dive = 0;
  const xl = typoV4ExitLen(c, s);
  if (t > c.leave) {
    const u = Math.min(1, (t - c.leave) / xl);
    if (c.exit === 'fly') {
      const k = easeInCubic(u);
      sc *= 1 + (s.flyScale / 100 - 1) * k;
      x += Math.cos(c.flyAng) * 0.45 * k;
      y += Math.sin(c.flyAng) * 0.35 * k;
      rz += c.dir * 25 * D * k;
      alpha *= 1 - smooth((u - 0.25) / 0.75);
      dim = Math.max(dim, 0.55 * k);
    } else if (c.exit === 'away') {
      const k = easeInOutCubic(u);
      sc *= Math.pow(0.1, k);
      rz += c.dir * 90 * D * k;
      alpha *= 1 - smooth((u - 0.5) / 0.5);
    } else if (c.exit === 'portal') {
      dive = u;
      // grey as it passes the camera
      dim = Math.max(dim, 0.45 * smooth((u - 0.5) / 0.5));
      alpha *= 1 - smooth((u - 0.85) / 0.15);
      // straighten while diving so the hole stays round
      rx *= 1 - u;
      ry *= 1 - u;
    } else alpha = 0;
  }
  return { rx, ry, rz, s: sc, x, y, spread, alpha, dim, dive };
}

/** Portal zoom factor at dive progress u (exponential, 1 -> ~70x). */
export function typoV4DiveScale(u: number): number {
  return Math.exp(Math.pow(Math.max(0, Math.min(1, u)), 1.6) * Math.log(70));
}

/** The lyric clock after the rewind: plays the last `rewindLen` s backwards once the lyrics end. */
export function typoV4RewindTime(s: Pick<TypographyEditV4Settings, 'rewindOn' | 'rewindLen' | 'rewindSpeed'>, lastEnd: number, t: number): number {
  if (!s.rewindOn || !(lastEnd > 0) || t <= lastEnd) return t;
  const back = (t - lastEnd) * s.rewindSpeed;
  return Math.max(lastEnd - s.rewindLen, lastEnd - back);
}

/** When the rewind has played out (the clip can fade), or Infinity. */
export function typoV4RewindEnd(s: Pick<TypographyEditV4Settings, 'rewindOn' | 'rewindLen' | 'rewindSpeed'>, lastEnd: number): number {
  return s.rewindOn ? lastEnd + s.rewindLen / s.rewindSpeed : Infinity;
}

export const TYPO_V4_FONT_LOADS: readonly string[] = ['400 64px "OPB Bebas Neue"'];
export function typographyEditV4FontLoads(style: Pick<LyricStyleConfig, 'animationStyle' | 'typographyEditV4'> | null | undefined): string[] {
  if (style?.animationStyle !== 'typography-edit-v4') return [];
  const s = typographyEditV4Settings(style);
  return [...new Set([...TYPO_V4_FONT_LOADS, ...typoFaceLoads(TYPO_V4_FACES, s.font)])];
}
