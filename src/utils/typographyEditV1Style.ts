/**
 * "typography edit v1": pure settings, layout and camera logic (DOM-free, unit tested). Drawing lives
 * in typographyEditV1Renderer.ts. Every setting is nested in `style.typographyEditV1`.
 *
 * Measured frame by frame on the reference 1000033635 (720x720, 1:1, 30 fps, 14.9 s):
 *  - Heavy black caps (Roboto Black, weight 900) on a flat white page (#FDFDFD / #000000).
 *  - The clip fades up from near-black (#111) to white over 0.5 s and back down over the last 0.5 s.
 *  - Intro (2.4 s before the first lyric): a thick diagonal stroke (~58 deg, 2.8 % of the frame
 *    thick) sweeps down-left across the frame while a black bar grows in from the left edge at
 *    0.48 H; the bar becomes the underline the first word ("HER") sits on.
 *  - The words are laid out once in one big "world": a line runs left to right ("HER LOVE", "YOU
 *    LOST YOUR"), stacks one word a row with the rows justified to one width ("HER / LOST / YOU",
 *    "SCARED / YOUR / CAUSE"), sometimes stacking upwards, and a new block can sit turned 90 / 180 /
 *    30 deg to the last one ("COULDNT" upside down under "TELL", "THAT" at -30 deg).
 *  - A camera glides over that world from word to word (pan, zoom and roll, ~0.32 s ease, never a
 *    cut), framing the new word with the one before it; old words stay where they were, so when the
 *    camera rolls they turn on screen and slide off the edges.
 *  - A new word lands light grey (~#9A9A9A) and darkens to black in ~0.1 s, 6 % big then settling.
 *  - Sticker images (a hand, earrings, a bed) in the reference are clip art, not text: not drawn.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { hash3, normaliseSettings, typoFace, typoFaceLoads, typoWords, wordIndexAt, glide, angleDelta, easeOutCubic, easeInOutCubic, type NumSpec, type TypoFace, type TypoPalette, type TypoWord, sharedTypoFaces } from './typoEditCommon';

export const TYPO_V1_VERSION = 1;

export const TYPO_V1_PALETTES: TypoPalette[] = [
  { id: 'paper', label: 'Paper & Ink (reference)', bg: '#FDFDFD', bg2: '#111111', text: '#000000', accent: '#9A9A9A', accent2: '#000000' },
  { id: 'ink', label: 'Ink & Paper', bg: '#050505', bg2: '#000000', text: '#FAFAFA', accent: '#6E6E6E', accent2: '#FAFAFA' },
  { id: 'cream', label: 'Cream & Espresso', bg: '#F4ECDD', bg2: '#1A120C', text: '#22160E', accent: '#A8977F', accent2: '#22160E' },
  { id: 'news', label: 'Newsprint', bg: '#E9E6DF', bg2: '#151515', text: '#141414', accent: '#9C988F', accent2: '#141414' },
  { id: 'red', label: 'Red & White', bg: '#D7141A', bg2: '#2A0002', text: '#FFFFFF', accent: '#F19A9C', accent2: '#FFFFFF' },
  { id: 'cobalt', label: 'Cobalt & White', bg: '#1736D9', bg2: '#000A33', text: '#FFFFFF', accent: '#8C9BEC', accent2: '#FFFFFF' },
  { id: 'lime', label: 'Lime & Black', bg: '#D6F84C', bg2: '#101500', text: '#0B0B0B', accent: '#7B8F2B', accent2: '#0B0B0B' },
  { id: 'pink', label: 'Pink & Black', bg: '#FFC4DD', bg2: '#22000E', text: '#0D0D0D', accent: '#B37F95', accent2: '#0D0D0D' },
  { id: 'sky', label: 'Sky & Navy', bg: '#CDE6FB', bg2: '#020B1E', text: '#0A1B3F', accent: '#7C93B4', accent2: '#0A1B3F' },
  { id: 'butter', label: 'Butter & Brown', bg: '#FBE7A1', bg2: '#1F1300', text: '#3A2208', accent: '#B39A61', accent2: '#3A2208' },
  { id: 'grey', label: 'Concrete', bg: '#BEBEBE', bg2: '#0E0E0E', text: '#0A0A0A', accent: '#707070', accent2: '#0A0A0A' },
  { id: 'wine', label: 'Wine & Blush', bg: '#4A0B1C', bg2: '#0D0005', text: '#FAD4DC', accent: '#A3707C', accent2: '#FAD4DC' },
  { id: 'forest', label: 'Forest & Mint', bg: '#0C2A1C', bg2: '#020805', text: '#C9F2DA', accent: '#6E9C82', accent2: '#C9F2DA' },
  { id: 'orange', label: 'Orange & Black', bg: '#FF7A1A', bg2: '#200C00', text: '#0B0B0B', accent: '#A55418', accent2: '#0B0B0B' },
];

export const TYPO_V1_FACES: TypoFace[] = sharedTypoFaces([
  { id: 'roboto', label: 'Roboto Black (reference)', family: '"TypoEdit Roboto", Roboto, "Cadence Arial", Arial, sans-serif', weight: 900, load: '900 64px "TypoEdit Roboto"' },
  { id: 'robotoBold', label: 'Roboto Bold', family: '"TypoEdit Roboto", Roboto, "Cadence Arial", Arial, sans-serif', weight: 700, load: '700 64px "TypoEdit Roboto"' },
  { id: 'archivo', label: 'Archivo Black', family: '"OPB Archivo Black", "TypoEdit Roboto", sans-serif', weight: 400, load: '400 64px "OPB Archivo Black"' },
  { id: 'anton', label: 'Anton', family: '"Op2 Big", "OPB Bebas Neue", Impact, sans-serif', weight: 400, load: '400 64px "Op2 Big"' },
  { id: 'onest', label: 'Onest', family: '"Onest", "TypoEdit Roboto", sans-serif', weight: 800, load: '800 64px "Onest"' },
]);
const FACE_FALLBACK = '"TypoEdit Roboto", Arial, sans-serif';

export type TypoV1Underline = 'off' | 'first' | 'every';
export type TypoV1Case = 'upper' | 'asis';

export interface TypographyEditV1Settings {
  v: number;
  palette: string;
  bg: string;
  text: string;
  accent: string;
  font: string;
  textCase: TypoV1Case;
  /** Word size, % (100 = the reference). */
  wordSize: number;
  /** Space between stacked rows, % of the word height. */
  rowGap: number;
  /** How much of the frame the camera fills with the words it frames, %. */
  camFill: number;
  /** Camera glide time, s. */
  camSec: number;
  /** A slow push-in and sway between words. */
  driftOn: boolean;
  driftAmount: number;
  /** Stacking (one word a row, rows justified) vs running left to right. */
  stackChance: number;
  /** Chance a stack grows upwards. */
  stackUpChance: number;
  /** Words a row when a line runs left to right. */
  rowWords: number;
  /** Turned blocks (90 / 180 / 30 deg) and how often. */
  rollOn: boolean;
  rollChance: number;
  /** Allow upside-down (180 deg) blocks. */
  flipOn: boolean;
  /** New word: lands light and darkens. */
  landOn: boolean;
  landSec: number;
  landScale: number;
  /** Underline bar under the first line (or every line). */
  underline: TypoV1Underline;
  underlineSize: number;
  /** Intro strokes before the first lyric. */
  introOn: boolean;
  introSec: number;
  /** Camera motion blur while gliding. */
  camBlurOn: boolean;
  camBlur: number;
  /** Fade from / to black at the clip ends, s. */
  fadeIn: number;
  fadeOut: number;
  /** Older lines fade out once they are this many lines back (1-4). */
  keepLines: number;
  wmShow: boolean;
  wmText: string;
  wmSize: number;
  wmOpacity: number;
  seed: number;
}

export const TYPO_V1_DEFAULTS: TypographyEditV1Settings = {
  v: TYPO_V1_VERSION,
  palette: 'paper',
  bg: '#FDFDFD',
  text: '#000000',
  accent: '#9A9A9A',
  font: 'roboto',
  textCase: 'upper',
  wordSize: 100,
  rowGap: 22,
  camFill: 78,
  camSec: 0.32,
  driftOn: true,
  driftAmount: 40,
  stackChance: 55,
  stackUpChance: 35,
  rowWords: 2,
  rollOn: true,
  rollChance: 30,
  flipOn: true,
  landOn: true,
  landSec: 0.1,
  landScale: 106,
  underline: 'first',
  underlineSize: 100,
  introOn: true,
  introSec: 2.4,
  camBlurOn: true,
  camBlur: 30,
  fadeIn: 0.5,
  fadeOut: 0.5,
  keepLines: 1,
  wmShow: false,
  wmText: '',
  wmSize: 100,
  wmOpacity: 60,
  seed: 1294,
};

export const TYPO_V1_SPEC: Record<string, NumSpec> = {
  wordSize: { min: 40, max: 220, step: 1 },
  rowGap: { min: 0, max: 120, step: 1 },
  camFill: { min: 30, max: 100, step: 1 },
  camSec: { min: 0.05, max: 1.2, step: 0.01 },
  driftAmount: { min: 0, max: 100, step: 1 },
  stackChance: { min: 0, max: 100, step: 1 },
  stackUpChance: { min: 0, max: 100, step: 1 },
  rowWords: { min: 1, max: 6, step: 1 },
  rollChance: { min: 0, max: 100, step: 1 },
  landSec: { min: 0, max: 0.5, step: 0.01 },
  landScale: { min: 100, max: 160, step: 1 },
  underlineSize: { min: 30, max: 300, step: 1 },
  introSec: { min: 0.5, max: 5, step: 0.1 },
  camBlur: { min: 0, max: 100, step: 1 },
  fadeIn: { min: 0, max: 2, step: 0.05 },
  fadeOut: { min: 0, max: 2, step: 0.05 },
  keepLines: { min: 1, max: 4, step: 1 },
  wmSize: { min: 40, max: 300, step: 1 },
  wmOpacity: { min: 5, max: 100, step: 1 },
  seed: { min: 0, max: 99999, step: 1 },
};
const ENUMS = { textCase: ['upper', 'asis'], underline: ['off', 'first', 'every'] } as const;

export function typographyEditV1Settings(style: Pick<LyricStyleConfig, 'typographyEditV1'> | null | undefined): TypographyEditV1Settings {
  return normaliseSettings(style?.typographyEditV1, TYPO_V1_DEFAULTS, TYPO_V1_SPEC, ENUMS, (r, out) => {
    out.v = TYPO_V1_VERSION;
    const pal = r.palette;
    out.palette = typeof pal === 'string' && (pal === 'custom' || TYPO_V1_PALETTES.some((p) => p.id === pal)) ? pal : TYPO_V1_DEFAULTS.palette;
    const f = r.font;
    out.font = typeof f === 'string' && (TYPO_V1_FACES.some((x) => x.id === f) || /^custom:.{1,80}$/.test(f)) ? f : TYPO_V1_DEFAULTS.font;
    out.rowWords = Math.round(out.rowWords as number);
    out.keepLines = Math.round(out.keepLines as number);
    out.seed = Math.round(out.seed as number);
  });
}

export function typoV1Colors(s: Pick<TypographyEditV1Settings, 'palette' | 'bg' | 'text' | 'accent'>): { bg: string; text: string; accent: string; dark: string } {
  const p = TYPO_V1_PALETTES.find((x) => x.id === s.palette);
  return p ? { bg: p.bg, text: p.text, accent: p.accent, dark: p.bg2 } : { bg: s.bg, text: s.text, accent: s.accent, dark: '#111111' };
}

export function typoV1Face(id: string): { family: string; weight: number } {
  return typoFace(TYPO_V1_FACES, id, FACE_FALLBACK);
}

// ---- layout ----------------------------------------------------------------------------------------

/** A word placed in the world (world units: the reference em is 100). */
export interface TypoV1Placed {
  w: TypoWord;
  text: string;
  /** Left end of the baseline. */
  x: number;
  y: number;
  /** Rotation, radians. */
  rot: number;
  /** Font size (world units). */
  em: number;
  /** Advance width (world units). */
  adv: number;
  /** Block index (= line). */
  block: number;
  /** Row index in its block. */
  row: number;
}

export interface TypoV1Plan {
  placed: TypoV1Placed[];
  /** Camera keys, one per word, applied from the word's start. */
  /** d: glide length factor (long moves glide longer). */
  cam: Array<{ t: number; x: number; y: number; zoom: number; rot: number; d: number }>;
  /** The underline bars (world, baseline frame of the row they sit under). */
  bars: Array<{ block: number; x0: number; x1: number; y: number; rot: number; ox: number; oy: number; thick: number; t: number }>;
}

/** Advance of a text at em 1 (the renderer passes a canvas measurer; tests pass an estimate). */
export type Measure = (text: string) => number;
/** Cap height / em of the face. */
export const TYPO_V1_CAP = 0.711;

const ROLLS = [Math.PI / 2, -Math.PI / 2, Math.PI, -Math.PI / 6, Math.PI / 6, -Math.PI / 5];

/** World point of a local point in a frame at (ox, oy) turned by rot. */
function wpt(ox: number, oy: number, rot: number, lx: number, ly: number): [number, number] {
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  return [ox + lx * c - ly * s, oy + lx * s + ly * c];
}

/**
 * Lays every word out in the world and makes one camera key per word (framing the new word with
 * the one before it in its block). Deterministic for the settings' seed.
 */
export function planTypoV1(lines: readonly LyricLine[], s: TypographyEditV1Settings, measure: Measure, displayText: (w: TypoWord) => string): TypoV1Plan {
  const words = typoWords(lines);
  const placed: TypoV1Placed[] = [];
  const cam: TypoV1Plan['cam'] = [];
  const bars: TypoV1Plan['bars'] = [];
  const base = 100 * (s.wordSize / 100);
  const gap = s.rowGap / 100;
  // the last block: its frame and its local bounding box (baseline coordinates)
  let prev: { ox: number; oy: number; rot: number; minX: number; maxX: number; minY: number; maxY: number; em: number } | null = null;
  const byLine = new Map<number, TypoWord[]>();
  for (const w of words) byLine.set(w.line, [...(byLine.get(w.line) ?? []), w]);
  let b = -1;
  for (const blockWords of byLine.values()) {
    b++;
    const h = (k: number) => hash3(s.seed, b * 31 + 7, k);
    const texts = blockWords.map(displayText);
    const stack = blockWords.length > 1 && h(1) * 100 < s.stackChance;
    const up = stack && b > 0 && h(2) * 100 < s.stackUpChance;
    const scale = b === 0 ? 1 : 0.8 + h(3) * 0.75;
    const em0 = base * scale;
    // 1. lay the block out locally: x centred on 0, the first row's baseline at y = 0
    type L = { x: number; y: number; em: number; adv: number; row: number };
    const loc: L[] = [];
    if (stack) {
      const blockW = Math.max(...texts.map((t) => measure(t) * em0)) * 0.92;
      let y = 0;
      let lastEm = em0;
      texts.forEach((t, i) => {
        const a1 = Math.max(0.05, measure(t));
        const em = Math.min(em0 * 1.9, Math.max(em0 * 0.6, blockW / a1));
        // baseline to baseline: the new word's cap height + the gap (down), or the last word's (up)
        if (i > 0) y += up ? -(lastEm * TYPO_V1_CAP + em * gap) : em * TYPO_V1_CAP + em * gap;
        loc.push({ x: (-a1 * em) / 2, y, em, adv: a1 * em, row: i });
        lastEm = em;
      });
    } else {
      let row = 0;
      let x = 0;
      let n = 0;
      let y = 0;
      const rowsStart: number[] = [0];
      texts.forEach((t) => {
        const a1 = Math.max(0.05, measure(t));
        if (n >= s.rowWords) {
          y += em0 * (TYPO_V1_CAP + gap);
          x = 0;
          n = 0;
          row++;
          rowsStart.push(loc.length);
        }
        loc.push({ x, y, em: em0, adv: a1 * em0, row });
        x += a1 * em0 + em0 * 0.28;
        n++;
      });
      // centre each row on x = 0
      for (let r = 0; r <= row; r++) {
        const ps = loc.filter((q) => q.row === r);
        const x0 = ps[0].x;
        const x1 = ps[ps.length - 1].x + ps[ps.length - 1].adv;
        for (const q of ps) q.x -= (x0 + x1) / 2;
      }
    }
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const q of loc) {
      minX = Math.min(minX, q.x);
      maxX = Math.max(maxX, q.x + q.adv);
      minY = Math.min(minY, q.y - q.em * TYPO_V1_CAP);
      maxY = Math.max(maxY, q.y);
    }
    // 2. place the block: under (or, growing upwards, over) the last block, maybe turned
    let ox = 0;
    let oy = 0;
    let rot = 0;
    if (prev) {
      let turn = 0;
      if (s.rollOn && h(4) * 100 < s.rollChance) {
        // a quarter turn reads away from the last block (down when stacking down, up when stacking up),
        // so its first word sits next to where the camera comes from
        const quarter = up ? -Math.PI / 2 : Math.PI / 2;
        const opts = ROLLS.filter((r) => (Math.abs(Math.abs(r) - Math.PI / 2) > 0.01 || r === quarter) && (s.flipOn || Math.abs(r) < Math.PI - 0.01));
        turn = opts[Math.floor(h(5) * opts.length) % opts.length];
      }
      rot = prev.rot + turn;
      const g = prev.em * gap * 1.2;
      const cx = (prev.minX + prev.maxX) / 2 + (h(6) - 0.5) * (prev.maxX - prev.minX) * 0.25;
      // the anchor sits outside the last block's box; the new block hangs from it on the far side
      let ax: number;
      let ay: number;
      if (up) {
        ax = cx;
        ay = prev.minY - g;
      } else {
        ax = cx;
        ay = prev.maxY + g;
      }
      // push the new (maybe turned) block off the anchor along the last block's "down" (or "up"),
      // so its nearest edge touches the anchor, and centre it sideways on the anchor
      const dirY = up ? -1 : 1;
      const [wx, wy] = wpt(prev.ox, prev.oy, prev.rot, ax, ay);
      const dx = -Math.sin(prev.rot) * dirY;
      const dy = Math.cos(prev.rot) * dirY;
      const ex = Math.cos(prev.rot);
      const ey = Math.sin(prev.rot);
      let minD = Infinity;
      let minE = Infinity;
      let maxE = -Infinity;
      for (const [lx, ly] of [
        [minX, minY],
        [maxX, minY],
        [minX, maxY],
        [maxX, maxY],
      ] as Array<[number, number]>) {
        const [vx, vy] = wpt(0, 0, rot, lx, ly);
        minD = Math.min(minD, vx * dx + vy * dy);
        const e = vx * ex + vy * ey;
        minE = Math.min(minE, e);
        maxE = Math.max(maxE, e);
      }
      const midE = (minE + maxE) / 2;
      ox = wx - dx * minD - ex * midE;
      oy = wy - dy * minD - ey * midE;
    }
    // 3. to world
    blockWords.forEach((w, i) => {
      const q = loc[i];
      const [x, y] = wpt(ox, oy, rot, q.x, q.y);
      placed.push({ w, text: texts[i], x, y, rot, em: q.em, adv: q.adv, block: b, row: q.row });
    });
    // underline bar under the first row
    if (s.underline === 'every' || (s.underline === 'first' && b === 0)) {
      const r0 = loc.filter((q) => q.row === 0);
      const lx0 = Math.min(...r0.map((q) => q.x));
      const lx1 = Math.max(...r0.map((q) => q.x + q.adv));
      const thick = r0[0].em * 0.16 * (s.underlineSize / 100);
      bars.push({ block: b, x0: lx0 - r0[0].em * (b === 0 ? 14 : 1.2), x1: lx1 + r0[0].em * 0.25, y: r0[0].em * 0.1, rot, ox, oy, thick, t: blockWords[0].start });
      maxY = Math.max(maxY, r0[0].em * 0.1 + thick);
    }
    prev = { ox, oy, rot, minX, maxX, minY, maxY, em: em0 };
  }
  // camera keys: frame the new word with the one before it (same block)
  for (let i = 0; i < placed.length; i++) {
    const p = placed[i];
    const q = i > 0 && placed[i - 1].block === p.block ? placed[i - 1] : null;
    // boxes in the new word's frame: the word itself, and the word with the one before it
    const c = Math.cos(-p.rot);
    const sn = Math.sin(-p.rot);
    const box = (zs: TypoV1Placed[]) => {
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const z of zs) {
        const h = z.em * TYPO_V1_CAP;
        for (const [lx, ly] of [
          [0, 0],
          [z.adv, 0],
          [0, -h],
          [z.adv, -h],
        ] as Array<[number, number]>) {
          const [x, y] = wpt(z.x, z.y, z.rot, lx, ly);
          const bx = x * c - y * sn;
          const by = x * sn + y * c;
          minX = Math.min(minX, bx);
          maxX = Math.max(maxX, bx);
          minY = Math.min(minY, by);
          maxY = Math.max(maxY, by);
        }
      }
      return { cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) };
    };
    const one = box([p]);
    const two = q ? box([q, p]) : one;
    const fill = s.camFill / 100;
    // the new word fills the frame (its caps at most ~0.2 of it); the one before stays mostly in view
    const zoom = Math.min(fill / one.w, 0.2 / Math.max(1, p.em * TYPO_V1_CAP), (fill * 1.55) / two.w, (fill * 0.95) / two.h);
    // centred on the new word, leaning towards the one before
    const cxl = one.cx + (two.cx - one.cx) * 0.35;
    const cyl = one.cy + (two.cy - one.cy) * 0.35;
    const [cx, cy] = wpt(0, 0, p.rot, cxl, cyl);
    // a long move (in frames at the new zoom) or a big turn glides longer, up to 2.2x
    const prevK = cam[cam.length - 1];
    let d = 1;
    if (prevK) {
      const dist = Math.hypot(cx - prevK.x, cy - prevK.y) * Math.min(zoom, prevK.zoom);
      const turn = Math.abs(angleDelta(prevK.rot, -p.rot));
      d = Math.min(2.2, Math.max(1, 1 + Math.log2(Math.max(1, dist / 0.6)) * 0.6 + turn * 0.25));
    }
    cam.push({ t: p.w.start - 0.04, x: cx, y: cy, zoom, rot: -p.rot, d });
  }
  return { placed, cam, bars };
}

export interface TypoV1Camera {
  x: number;
  y: number;
  zoom: number;
  rot: number;
}

/**
 * The camera at t: summed eased glides between the per-word keys (pan in world units, zoom in log
 * space, roll by the shortest turn), plus a slow push-in and sway.
 */
export function typoV1CameraAt(plan: TypoV1Plan, s: Pick<TypographyEditV1Settings, 'camSec' | 'driftOn' | 'driftAmount' | 'seed'>, t: number): TypoV1Camera {
  const k = plan.cam;
  if (!k.length) return { x: 0, y: 0, zoom: 0.004, rot: 0 };
  const ease = (u: number) => easeInOutCubic(u) * 0.35 + easeOutCubic(u) * 0.65;
  const x = glide(k.map((c) => ({ t: c.t, v: c.x, d: c.d })), t, s.camSec, ease);
  const y = glide(k.map((c) => ({ t: c.t, v: c.y, d: c.d })), t, s.camSec, ease);
  const lz = glide(k.map((c) => ({ t: c.t, v: Math.log(c.zoom), d: c.d })), t, s.camSec, ease);
  // unwrap the roll keys so each glide takes the short way round
  const rk: Array<{ t: number; v: number; d: number }> = [];
  let acc = k[0].rot;
  rk.push({ t: k[0].t, v: acc, d: 1 });
  for (let i = 1; i < k.length; i++) {
    acc += angleDelta(k[i - 1].rot, k[i].rot);
    rk.push({ t: k[i].t, v: acc, d: k[i].d });
  }
  // the roll glides a little slower than the pan (the reference turns over ~0.45 s)
  let rot = glide(rk, t, s.camSec * 1.4, ease);
  let zoom = Math.exp(lz);
  if (s.driftOn && s.driftAmount > 0) {
    const a = s.driftAmount / 100;
    const i = Math.max(0, wordKeyIndex(k, t));
    const since = Math.max(0, t - k[i].t);
    zoom *= 1 + a * 0.05 * (1 - Math.exp(-since / 1.6));
    rot += a * 0.012 * Math.sin(t * 0.9 + s.seed);
  }
  return { x, y, zoom, rot };
}

function wordKeyIndex(k: TypoV1Plan['cam'], t: number): number {
  let lo = 0;
  let hi = k.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (k[m].t <= t) {
      ans = m;
      lo = m + 1;
    } else hi = m - 1;
  }
  return ans;
}

/** How far a word has landed (0 just appeared .. 1 settled): colour and scale follow it. */
export function typoV1LandAt(s: Pick<TypographyEditV1Settings, 'landOn' | 'landSec'>, dt: number): number {
  if (!s.landOn || s.landSec <= 0) return dt >= 0 ? 1 : 0;
  if (dt < 0) return 0;
  return easeOutCubic(dt / s.landSec);
}

/** Intro progress (0..1) for the strokes before the first lyric, or -1 when not in the intro. */
export function typoV1IntroAt(s: Pick<TypographyEditV1Settings, 'introOn' | 'introSec'>, firstStart: number, t: number): number {
  if (!s.introOn) return -1;
  const sec = Math.min(s.introSec, Math.max(0.3, firstStart - 0.05));
  const t0 = firstStart - sec;
  if (t < t0 || t >= firstStart + 0.6) return -1;
  return Math.min(1, (t - t0) / sec);
}

export { wordIndexAt };

export const TYPO_V1_FONT_LOADS: readonly string[] = ['900 64px "TypoEdit Roboto"'];
export function typographyEditV1FontLoads(style: Pick<LyricStyleConfig, 'animationStyle' | 'typographyEditV1'> | null | undefined): string[] {
  if (style?.animationStyle !== 'typography-edit-v1') return [];
  const s = typographyEditV1Settings(style);
  return [...new Set([...TYPO_V1_FONT_LOADS, ...typoFaceLoads(TYPO_V1_FACES, s.font)])];
}
