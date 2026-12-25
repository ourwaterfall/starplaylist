/**
 * typography v1: kinetic typography on a white page. Black heavy Roboto caps are laid out one word
 * at a time on an endless 2D board (rows, stairs, stacks, words standing vertical after the camera
 * turns), and a perspective camera chases each new word: fast eased pans, zoom punches, 90 / 180
 * degree barrel turns, pull-backs at the end of a line. Thick black rules draw in under the first
 * word, a diagonal slash streaks across the intro, new words flash in grey, the clip fades in from
 * and out to black, words cut by the frame edge are part of the look.
 *
 * Reference: files/uploads/1000033635-2f5176ecd839.mp4 (720x720, 30 fps, 14.9 s).
 * Font: Roboto Black (`Typo Roboto` 900; the reference is Roboto). Archivo Black
 * (`OPB Archivo Black`) is the heavier alternative.
 *
 * How it works (all of it a pure function of the frame, so preview = export):
 *   1. `layoutV1(words, …)` (cached by its inputs) places every word on the board: a move per word
 *      (right / far right / up / down / diagonal / down-left / slide across / swap in place, plus
 *      line-start moves) chosen by rules from the line's mode (stairs, row, stack), the gaps in the
 *      timing (a long gap turns the camera) and the seed; collisions are pushed clear.
 *   2. Each word also gets a camera target (centre, zoom, roll). The camera at time t is the sum of
 *      eased steps from target to target (plus drifts and pull-backs), so seeking anywhere is exact.
 *   3. The frame: background, photo stickers (the imported backdrop, when there is one), rules,
 *      the words as 3D text quads through a perspective camera (optional tilt, extrusion, glow),
 *      the intro slash, fades.
 *
 * MODULE CONTRACT: docs/TYPOGRAPHY.md. Only this file, TypographyV1Panel.tsx, typographyV1.test.ts,
 * scripts/typography/lyrics/typography-v1.json and public/style-thumbs/typography-v1.webp belong
 * to this style.
 */
import type { LyricStyleConfig } from '../../types/studio';
import {
  clamp,
  clamp01,
  ease,
  fillBackground,
  flash,
  hash01,
  lerp,
  m4,
  measureEm,
  mixHex,
  noise1,
  normaliseSettings,
  progress,
  project,
  cameraMatrices,
  renderScene,
  type Camera,
  type CameraMatrices,
  type TextQuad,
  type TypoCombo,
  type TypoFont,
  type TypoSpec,
  type TypoWord,
  type TypographyFrame,
  type TypographyStyleModule,
  type Vec3,
} from './shared';

export const TYPOGRAPHY_V1_VERSION = 2;

export interface TypographyV1Settings {
  /** Settings version (internal). */
  v: number;
  /** Colour combo id (TYPOGRAPHY_V1_COMBOS). */
  combo: string;
  /** Overall motion amount: camera speed of the zoom variety, drift and wobble, 0-200 %. */
  intensity: number;
  /** Seed for every random choice (internal). */
  seed: number;
  /** Soft glow around the words, 0-100 %. */
  glow: number;
  /** 3D extrusion of the letters, 0-100 %. */
  extrude: number;
  /** 3D camera tilt: the camera swings in perspective as it chases the words, 0-100 %. */
  camera: number;
  /** Thick rules and slashes (intro rule, diagonal slash), 0 = off, 100 % = reference weight. */
  bars: number;
  /** Chance that each later line also opens on a drawn rule with a slash, 0-100 %. */
  lineBars: number;
  /** Camera turns (90 / 180 degree barrel rolls on pauses), 0 = never, 100 % = reference. */
  turns: number;
  /** Grey flash: fade in from / out to black and the grey flash of each new word, 0-100 %. */
  flash: number;
  /** Zoom punch: how hard the camera pulls back at line ends and varies its zoom, 0-100 %. */
  zoom: number;
  /** Photo stickers: size of the imported photo / video popping behind key words, 0-100 %. */
  sticker: number;
  /** Letter case: 'caps' (reference) or 'typed' (as in the lyrics). */
  caseMode: string;
  /** Face: 'roboto' (Roboto Black, reference) or 'archivo' (Archivo Black). */
  face: string;
}

export const TYPOGRAPHY_V1_COMBOS: TypoCombo[] = [
  { id: 'paper', label: 'Paper', bg: '#FFFFFF', text: '#000000', accent: '#000000' },
  { id: 'ink', label: 'Ink', bg: '#000000', text: '#FFFFFF', accent: '#FFFFFF' },
  { id: 'concrete', label: 'Concrete', bg: '#D9D9D9', text: '#111111', accent: '#E10600' },
  { id: 'signal', label: 'Signal', bg: '#FFFFFF', text: '#000000', accent: '#E10600' },
  { id: 'butter', label: 'Butter', bg: '#FFE45C', text: '#111111', accent: '#111111' },
];

export const TYPOGRAPHY_V1_DEFAULTS: TypographyV1Settings = {
  v: TYPOGRAPHY_V1_VERSION,
  combo: 'paper',
  intensity: 100,
  seed: 7920,
  glow: 0,
  extrude: 0,
  camera: 12,
  bars: 100,
  lineBars: 0,
  turns: 100,
  flash: 100,
  zoom: 100,
  sticker: 70,
  caseMode: 'caps',
  face: 'roboto',
};

const SPEC: TypoSpec<TypographyV1Settings> = {
  intensity: [0, 200],
  seed: [0, 2147483647],
  glow: [0, 100],
  extrude: [0, 100],
  camera: [0, 100],
  bars: [0, 100],
  lineBars: [0, 100],
  turns: [0, 100],
  flash: [0, 100],
  zoom: [0, 100],
  sticker: [0, 100],
  caseMode: ['caps', 'typed'],
  face: ['roboto', 'archivo'],
};

/** Normalised settings of a style (every key present and in range). */
export function typographyV1Settings(style: Pick<LyricStyleConfig, 'typographyV1'> | null | undefined): TypographyV1Settings {
  return normaliseSettings(style?.typographyV1, TYPOGRAPHY_V1_DEFAULTS, SPEC, TYPOGRAPHY_V1_COMBOS);
}

/** The lyric faces (registered in src/index.css and scripts/style-frames/render.ts). */
export const TYPOGRAPHY_V1_FONT: TypoFont = { family: 'Typo Roboto', weight: 900 };
export const TYPOGRAPHY_V1_FONT_ALT: TypoFont = { family: 'OPB Archivo Black', weight: 400 };
export const TYPOGRAPHY_V1_FONT_LOADS: readonly string[] = ['900 64px "Typo Roboto"', '700 64px "Typo Roboto"', '400 64px "OPB Archivo Black"'];

// =================================================================================================
// Layout: every word on the board, plus the camera path
// =================================================================================================

type Move = 'first' | 'right' | 'farRight' | 'up' | 'down' | 'diag' | 'downLeft' | 'slide' | 'swap' | 'nextRight' | 'nextBelow' | 'nextAbove';
type Mode = 'stair' | 'row' | 'stack';

/** One placed word. World units; `rot` is the frame orientation the word reads upright in. */
export interface V1Word {
  text: string;
  start: number;
  line: number;
  index: number;
  x: number;
  y: number;
  rot: number;
  size: number;
  /** Width / cap height in world units. */
  w: number;
  h: number;
  move: Move;
  /** Slide-across entry: local x offset (in the word's frame) it starts from. */
  slideFrom: number;
  /** Index (into words) of the word this one replaces (crossfade), or -1. */
  swapOf: number;
  /** Shows the photo sticker behind it (when a backdrop exists). */
  sticker: boolean;
}

interface CamState {
  x: number;
  y: number;
  /** log of the visible extent (world units) along the frame's shorter side. */
  lv: number;
  roll: number;
}

/** A camera step: eased from 0 to 1 between t0 and t0 + dur, adding `d`. `kind` picks the easing. */
interface CamStep {
  t0: number;
  dur: number;
  kind: 'move' | 'turn' | 'pull' | 'slow' | 'drift';
  d: CamState;
}

interface V1Bar {
  /** Index of the word it sits under. */
  word: number;
  /** Left end (local x relative to the word centre, in world units) and start of the draw-in. */
  x0: number;
  /** Length when fully drawn (world). */
  len: number;
  /** Time the draw-in starts and its duration; it keeps growing after at `grow` world / s. */
  t0: number;
  dur: number;
  grow: number;
  /** Thickness (world) and when it thins away. */
  thick: number;
  thinAt: number;
}

interface V1Slash {
  t0: number;
  dur: number;
  /** Screen-space path (fractions of the frame), head then tail travel along it. */
  ax: number;
  ay: number;
  bx: number;
  by: number;
  /** Width as a fraction of the frame's shorter side. */
  width: number;
}

export interface V1Layout {
  words: V1Word[];
  base: CamState;
  steps: CamStep[];
  bars: V1Bar[];
  slashes: V1Slash[];
  /** First word start (intro end). */
  introEnd: number;
  /** When each line leaves the board (the next line's third word lands). */
  leave: Map<number, number>;
}

const GAP_TURN = 0.58; // a pause this long (s) before a stacked word turns the camera
const CAP = 0.72; // cap height / em (Roboto Black, Archivo Black)
const MODES: Mode[] = ['stair', 'row', 'stack', 'stack'];

function fontFor(face: string): TypoFont {
  return face === 'archivo' ? TYPOGRAPHY_V1_FONT_ALT : TYPOGRAPHY_V1_FONT;
}

export function displayText(text: string, caseMode: string): string {
  return caseMode === 'typed' ? text : text.toLocaleUpperCase();
}

interface LayoutInput {
  words: readonly TypoWord[];
  lineCount: number;
  seed: number;
  font: TypoFont;
  caseMode: string;
  aspect: number;
  turns: number;
  zoom: number;
  intensity: number;
  bars: number;
  lineBars: number;
}

/** Rotate a local (frame) vector into the world. */
function toWorld(rot: number, lx: number, ly: number): [number, number] {
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  return [lx * c - ly * s, lx * s + ly * c];
}

/** Half extents of a placed word seen in a frame rotated by `rot`. */
function halfIn(wd: V1Word, rot: number): [number, number] {
  const d = wd.rot - rot;
  const c = Math.abs(Math.cos(d));
  const s = Math.abs(Math.sin(d));
  return [(c * wd.w + s * wd.h) / 2, (s * wd.w + c * wd.h) / 2];
}

function aabb(wd: V1Word): [number, number, number, number] {
  const [hx, hy] = halfIn(wd, 0);
  return [wd.x - hx, wd.y - hy, wd.x + hx, wd.y + hy];
}

/** Lay out every word and build the camera path. Pure; cached by the caller. */
export function layoutV1(inp: LayoutInput): V1Layout {
  const { words, seed, font, caseMode } = inp;
  const k = clamp(inp.intensity / 100, 0, 2);
  const turnAmt = clamp01(inp.turns / 100);
  const zoomAmt = clamp01(inp.zoom / 100);
  const out: V1Word[] = [];
  const steps: CamStep[] = [];
  const bars: V1Bar[] = [];
  const slashes: V1Slash[] = [];
  const modeOffset = Math.abs(Math.floor(seed)) % MODES.length;
  const lineMode = (li: number): Mode => {
    if (li < MODES.length) return MODES[(li + modeOffset) % MODES.length];
    return MODES[Math.floor(hash01(seed, li, 17) * MODES.length) % MODES.length];
  };
  // words per line (for "last word of a long line" rules)
  const lineLen = new Map<number, number>();
  for (const w of words) lineLen.set(w.line, (lineLen.get(w.line) ?? 0) + 1);

  let rot = 0; // current frame orientation
  let size = 1;
  let lineTurns = 0;
  let lineSlid = false;
  let stackDir: 1 | -1 = -1;
  const targets: CamState[] = [];

  for (let i = 0; i < words.length; i++) {
    const src = words[i];
    const text = displayText(src.text, caseMode) || ' ';
    const prev = i > 0 ? out[i - 1] : null;
    const mode = lineMode(src.line);
    const kIn = src.index;
    const nInLine = lineLen.get(src.line) ?? 1;
    const isLast = kIn === nInLine - 1;
    const gap = prev ? src.start - prev.start : 99;
    if (kIn === 0) {
      lineTurns = 0;
      lineSlid = false;
    }

    // ---- pick the move ----
    let move: Move = 'first';
    let turn = 0;
    if (prev) {
      const prevMode = lineMode(prev.line);
      if (kIn === 0) {
        if (mode === 'row') move = 'nextRight';
        else if (mode === 'stack') move = prevMode === 'stack' ? 'nextAbove' : 'nextBelow';
        else move = 'diag';
        stackDir = move === 'nextAbove' ? 1 : -1;
      } else if (mode === 'stair') {
        move = isLast && nInLine >= 6 ? 'swap' : kIn % 2 === 1 ? 'right' : 'up';
      } else if (mode === 'row') {
        if (isLast && nInLine >= 6) move = 'swap';
        else move = (['downLeft', 'right', 'right', 'diag', 'farRight'] as Move[])[kIn % 5];
      } else {
        // stack: long pauses turn the camera, a long untouched line slides one word across
        const turnChance = turnAmt >= 1 ? 1 : turnAmt;
        if (gap >= GAP_TURN && lineTurns < 2 && turnAmt > 0 && hash01(seed, i, 5) < turnChance) {
          // the board turns clockwise under the camera, so the old words tip counter-clockwise
          turn = lineTurns === 0 ? -Math.PI : -Math.PI / 2;
          if (hash01(seed, i, 6) < 0.2) turn = -turn;
          lineTurns++;
          stackDir = 1;
        }
        if (!turn && kIn === 3 && lineTurns === 0 && !lineSlid && nInLine >= 6) {
          move = 'slide';
          lineSlid = true;
        } else move = stackDir > 0 ? 'up' : 'down';
        if (move === 'slide') stackDir = -1;
      }
    }
    rot += turn;
    if (turn) size *= turn === Math.PI || turn === -Math.PI ? 2 : 1.4;

    // ---- size ----
    const em = Math.max(0.2, measureEm(text, font));
    if (move === 'nextAbove') size = size * 2.4;
    else if (move === 'nextBelow' || move === 'nextRight' || move === 'diag') {
      // keep sizes from running away: drift back toward 1
      size = clamp(size, 0.5, 2.5);
      if (move === 'nextBelow' && size > 1.6) size /= 2.4;
    }
    size = clamp(size, 0.04, 30);
    let s = size;
    if (move === 'swap' && prev) {
      const pem = prev.w / prev.size;
      s = prev.size * clamp(pem / em, 0.7, 1.3);
    }
    const w = em * s;
    const h = CAP * s;
    const word: V1Word = { text, start: src.start, line: src.line, index: kIn, x: 0, y: 0, rot, size: s, w, h, move, slideFrom: 0, swapOf: -1, sticker: false };

    // ---- place it relative to the previous word, in the current frame ----
    let dir: [number, number] = [1, 0];
    if (prev) {
      const [phx, phy] = halfIn(prev, rot);
      const nhx = w / 2;
      const nhy = h / 2;
      const jit = (hash01(seed, i, 3) - 0.5) * 2;
      const big = Math.max(s, prev.size);
      let lx = 0;
      let ly = 0;
      switch (move) {
        case 'right':
          lx = phx + 0.3 * s + nhx;
          ly = -phy + nhy;
          break;
        case 'farRight':
          lx = phx + 1.35 * s + nhx;
          ly = -phy + nhy + 0.12 * s;
          break;
        case 'nextRight':
          lx = phx + 0.9 * s + nhx;
          ly = -phy + nhy - 0.05 * s;
          break;
        case 'up':
          lx = mode === 'stair' && nhx < phx ? -phx + nhx + 0.25 * s : jit * 0.3 * Math.min(phx, nhx);
          ly = phy + (mode === 'stair' ? 0.55 : 0.25) * big + nhy;
          dir = [0, 1];
          break;
        case 'down':
          lx = jit * 0.3 * Math.min(phx, nhx);
          ly = -(phy + 0.55 * big + nhy);
          dir = [0, -1];
          break;
        case 'nextAbove':
          lx = jit * 0.15 * phx;
          ly = phy + 0.16 * big + nhy;
          dir = [0, 1];
          break;
        case 'nextBelow':
          lx = jit * 0.2 * phx;
          ly = -(phy + (prev.swapOf >= 0 ? 1.6 : 0.55) * big + nhy);
          dir = [0, -1];
          break;
        case 'diag':
          lx = phx + 0.15 * s + nhx;
          ly = phy + 0.55 * s + nhy;
          dir = [0.7, 0.7];
          break;
        case 'downLeft':
          lx = -phx - 1.7 * s - nhx;
          ly = -(phy + 1.15 * s + nhy);
          dir = [-0.45, -0.9];
          break;
        case 'slide':
          lx = -(phx + 0.32 * s + nhx);
          ly = -phy + nhy;
          dir = [-1, 0];
          word.slideFrom = phx + nhx + 0.6 * s - lx;
          break;
        case 'swap':
          lx = 0;
          ly = 0;
          break;
        default:
          break;
      }
      const [wx, wy] = toWorld(rot, lx, ly);
      word.x = prev.x + wx;
      word.y = prev.y + wy;
      if (move === 'swap') word.swapOf = i - 1;
      else {
        // push clear of recent words
        const [dx, dy] = toWorld(rot, dir[0], dir[1]);
        const step = 0.3 * s;
        for (let it = 0; it < 48; it++) {
          const [ax0, ay0, ax1, ay1] = aabb(word);
          let hit = false;
          for (let j = Math.max(0, i - 18); j < i; j++) {
            const o = out[j];
            if (o.line < src.line - 1) continue; // off the board by now
            if (o.swapOf >= 0 && o.swapOf === j) continue;
            if (out.some((q, qi) => qi > j && qi < i && q.swapOf === j)) continue; // replaced, gone
            const [bx0, by0, bx1, by1] = aabb(o);
            const m = 0.06 * s;
            if (ax0 < bx1 + m && ax1 > bx0 - m && ay0 < by1 + m && ay1 > by0 - m) {
              hit = true;
              break;
            }
          }
          if (!hit) break;
          word.x += dx * step;
          word.y += dy * step;
        }
      }
    }
    out.push(word);

    // ---- camera target ----
    const variety = 1 + (hash01(seed, i, 9) - 0.5) * 0.24 * zoomAmt * Math.min(1, k);
    let fitShort = clamp(w / 0.85, (move === 'slide' ? 3.4 : 2.6) * s, Math.max(4.0 * s, w / 1.15)) * variety * (prev ? 1 : 1.25);
    // a row: keep the previous word in the frame too
    if (prev && move === 'right') fitShort = Math.max(fitShort, Math.min((prev.w + 0.3 * s + w) / 1.2, 4.4 * s));
    // dropping to a new line below: a wider establishing frame
    if (move === 'nextBelow' || (prev && prev.move === 'nextBelow' && prev.line === word.line)) fitShort *= 1.55;
    let cx = word.x;
    let cy = word.y;
    if (prev && (move === 'diag' || move === 'farRight' || move === 'downLeft')) {
      // a jump across the board: frame both words
      const [ax0, ay0, ax1, ay1] = aabb(word);
      const [bx0, by0, bx1, by1] = aabb(prev);
      const ux0 = Math.min(ax0, bx0);
      const uy0 = Math.min(ay0, by0);
      const ux1 = Math.max(ax1, bx1);
      const uy1 = Math.max(ay1, by1);
      const [ex, ey] = toWorld(-rot, ux1 - ux0, uy1 - uy0);
      fitShort = Math.max(fitShort, Math.min(Math.abs(ex) / 1.15, 6 * s), Math.min(Math.abs(ey) / 0.95, 6 * s));
      cx = lerp((ux0 + ux1) / 2, word.x, 0.25);
      cy = lerp((uy0 + uy1) / 2, word.y, 0.25);
    } else if (prev && move === 'up' && mode === 'stair') {
      // a stair step up: stay centred on the word below, rise halfway
      cx = prev.x;
      cy = lerp(word.y, prev.y, 0.5);
    } else if (prev) {
      const pull = move === 'up' && mode === 'stair' ? 0.5 : move === 'nextAbove' ? 0.42 : move === 'swap' || move.startsWith('next') ? 0.12 : move === 'slide' ? 0.2 : 0.35;
      cx = lerp(word.x, prev.x, pull);
      cy = lerp(word.y, prev.y, pull);
      // keep the new word inside the frame
      const lim = fitShort * 0.5 - w * 0.25;
      const [ox, oy] = [cx - word.x, cy - word.y];
      const len = Math.hypot(ox, oy);
      if (len > Math.max(0, lim)) {
        cx = word.x + (ox / len) * Math.max(0, lim);
        cy = word.y + (oy / len) * Math.max(0, lim);
      }
    } else {
      // first word: sits left of centre on its rule, with headroom below for the rule
      const [ox, oy] = toWorld(rot, fitShort * 0.17, -fitShort * 0.15);
      cx += ox;
      cy += oy;
    }
    const jx = (hash01(seed, i, 11) - 0.5) * 0.08 * fitShort * Math.min(1, k);
    const jy = (hash01(seed, i, 12) - 0.5) * 0.06 * fitShort * Math.min(1, k);
    const [jwx, jwy] = toWorld(rot, jx, jy);
    targets.push({ x: cx + jwx, y: cy + jwy, lv: Math.log(fitShort), roll: rot });
  }
  // every line without a swap gets its sticker on its last word
  {
    const seen = new Set<number>();
    for (const wd of out) if (wd.swapOf >= 0) seen.add(wd.line);
    for (let i = 0; i < out.length; i++) {
      const wd = out[i];
      const nInLine = lineLen.get(wd.line) ?? 1;
      wd.sticker = wd.swapOf >= 0 || (!seen.has(wd.line) && wd.index === nInLine - 1);
    }
  }

  // ---- camera path: base (intro framing) + eased steps ----
  const introEnd = words.length ? Math.max(0, words[0].start) : 0;
  let base: CamState = { x: 0, y: 0, lv: Math.log(4), roll: 0 };
  if (out.length) {
    const w0 = out[0];
    const t0 = targets[0];
    const vis = Math.exp(t0.lv) * 1.8;
    const visW = vis * Math.max(1, inp.aspect);
    const visH = vis * Math.max(1, 1 / inp.aspect);
    // the intro frame: the rule at ~47 % from the top, the first word lands at ~28 % from the left
    const barY = w0.y - w0.h / 2 - 0.05 * w0.size - 0.125 * w0.size;
    base = { x: w0.x + 0.15 * visW, y: barY - 0.025 * visH, lv: Math.log(vis), roll: 0 };
    if (inp.bars > 0) {
      const tau = Math.min(3, introEnd);
      const sc = tau / 3;
      bars.push({
        word: 0,
        x0: base.x - visW / 2 - w0.x,
        len: visW * 1.02,
        t0: introEnd - (3 - 0.6) * sc,
        dur: 2.0 * sc,
        grow: visW * 0.8,
        thick: 0.36 * w0.size * (inp.bars / 100),
        thinAt: words.length > 2 && words[2].line === words[0].line ? words[2].start : words.length > 1 ? words[1].start + 0.6 : introEnd + 1.2,
      });
      if (tau >= 0.9) {
        slashes.push({ t0: introEnd - (3 - 0.5) * sc, dur: 2.3 * sc, ax: 0.62, ay: -0.03, bx: -0.03, by: 1.0, width: 0.045 * (inp.bars / 100) });
      }
    }
  }
  let state: CamState = { ...base };
  const lineStartIdx = new Map<number, number>();
  out.forEach((wd, i) => {
    if (!lineStartIdx.has(wd.line)) lineStartIdx.set(wd.line, i);
  });
  for (let i = 0; i < out.length; i++) {
    const wd = out[i];
    const tg = targets[i];
    const next = out[i + 1];
    const tenure = next ? Math.max(0, next.start - wd.start) : 1.5;
    // turn first (starts before the word lands), then the move
    if (tg.roll !== state.roll) {
      const gapIn = i > 0 ? wd.start - out[i - 1].start : 0.6;
      steps.push({ t0: wd.start - Math.min(0.37, gapIn * 0.36), dur: gapIn >= 0.9 ? 0.34 : 0.4, kind: 'turn', d: { x: 0, y: 0, lv: 0, roll: tg.roll - state.roll } });
      state = { ...state, roll: tg.roll };
    }
    const first = i === 0;
    steps.push({
      t0: wd.start - (first ? Math.min(0.5, wd.start * 0.25) : 0.02),
      dur: first ? Math.min(1.6, Math.max(0.4, tenure + 0.9)) : 0.42,
      kind: first ? 'slow' : 'move',
      d: { x: tg.x - state.x, y: tg.y - state.y, lv: tg.lv - state.lv, roll: 0 },
    });
    state = { ...state, x: tg.x, y: tg.y, lv: tg.lv };
    // slow drift while the word holds (zoom creeps in or out)
    const drift = (hash01(seed, i, 13) - 0.5) * 0.14 * k;
    if (tenure > 0.05) {
      steps.push({ t0: wd.start, dur: tenure, kind: 'drift', d: { x: 0, y: 0, lv: drift * tenure, roll: 0 } });
      state = { ...state, lv: state.lv + drift * tenure };
    }
    // pull back at the end of a line (or before a long pause)
    const endOfLine = !next || next.line !== wd.line;
    if (next && endOfLine && tenure >= 0.4) {
      const amt = Math.log(1 + 0.8 * zoomAmt * Math.min(1.5, Math.max(0.5, k)));
      const pt0 = wd.start + Math.min(0.22, tenure * 0.3);
      const pdur = Math.max(0.12, Math.min(0.55, tenure - (pt0 - wd.start) - 0.04));
      if (amt > 0.001) {
        steps.push({ t0: pt0, dur: pdur, kind: 'pull', d: { x: 0, y: 0, lv: amt, roll: 0 } });
        state = { ...state, lv: state.lv + amt };
      }
    }
    // optional rule + slash opening later lines
    if (inp.bars > 0 && inp.lineBars > 0 && i > 0 && lineStartIdx.get(wd.line) === i && hash01(seed, wd.line, 31) < inp.lineBars / 100) {
      const nxt2 = out[i + 2];
      bars.push({
        word: i,
        x0: -wd.w / 2 - 0.6 * wd.size,
        len: wd.w + 2.4 * wd.size,
        t0: wd.start - 0.08,
        dur: 0.35,
        grow: 3 * wd.size,
        thick: 0.22 * wd.size * (inp.bars / 100),
        thinAt: nxt2 && nxt2.line === wd.line ? nxt2.start : wd.start + 0.8,
      });
      const sgn = hash01(seed, wd.line, 32) < 0.5 ? 1 : -1;
      slashes.push({ t0: wd.start - 0.25, dur: 0.75, ax: 0.5 + 0.18 * sgn, ay: -0.05, bx: 0.5 - 0.5 * sgn, by: 1.05, width: 0.03 * (inp.bars / 100) });
    }
  }
  const leave = new Map<number, number>();
  const byLine = new Map<number, V1Word[]>();
  for (const wd of out) {
    const arr = byLine.get(wd.line) ?? [];
    arr.push(wd);
    byLine.set(wd.line, arr);
  }
  const lines = [...byLine.keys()].sort((a, b) => a - b);
  lines.forEach((li, n) => {
    const nxt = byLine.get(lines[n + 1] ?? -1);
    const nxt2 = byLine.get(lines[n + 2] ?? -1);
    if (nxt && nxt.length > 2) leave.set(li, nxt[2].start);
    else if (nxt2) leave.set(li, nxt2[0].start);
  });
  return { words: out, base, steps, bars, slashes, introEnd, leave };
}

/** Camera state at time t (sum of eased steps). */
export function cameraAt(L: V1Layout, t: number): CamState {
  const c = { ...L.base };
  for (const st of L.steps) {
    if (t <= st.t0) continue;
    const p = progress(t, st.t0, st.dur);
    const e = st.kind === 'move' ? ease.outQuart(p) : st.kind === 'turn' ? ease.inQuad(p) : st.kind === 'pull' ? ease.inOutSine(p) : st.kind === 'slow' ? ease.inOutSine(p) : p;
    c.x += st.d.x * e;
    c.y += st.d.y * e;
    c.lv += st.d.lv * e;
    c.roll += st.d.roll * e;
  }
  return c;
}

// ---- layout cache (keyed by everything layout reads) --------------------------------------------
let cacheKey = '';
let cacheVal: V1Layout | null = null;
function layoutFor(f: TypographyFrame<TypographyV1Settings>, font: TypoFont): V1Layout {
  const s = f.settings;
  const aspect = f.width / Math.max(1, f.height);
  let key = `${s.seed}|${s.caseMode}|${s.face}|${aspect.toFixed(3)}|${s.turns}|${s.zoom}|${s.intensity}|${s.bars}|${s.lineBars}|${f.words.length}`;
  for (const w of f.words) key += `|${w.text}@${w.start.toFixed(3)}#${w.line}`;
  if (key === cacheKey && cacheVal) return cacheVal;
  cacheVal = layoutV1({ words: f.words, lineCount: f.lyrics.length, seed: s.seed, font, caseMode: s.caseMode, aspect, turns: s.turns, zoom: s.zoom, intensity: s.intensity, bars: s.bars, lineBars: s.lineBars });
  cacheKey = key;
  return cacheVal;
}

/** Clear the layout cache (tests). */
export function resetTypographyV1Cache(): void {
  cacheKey = '';
  cacheVal = null;
}

// =================================================================================================
// Drawing
// =================================================================================================

const FOV = 34;

interface View {
  cm: CameraMatrices;
  visH: number;
  visW: number;
  roll: number;
  cx: number;
  cy: number;
}

function buildView(L: V1Layout, t: number, W: number, H: number, s: TypographyV1Settings, seed: number): View {
  const k = clamp(s.intensity / 100, 0, 2);
  const c = cameraAt(L, t);
  const aspect = W / Math.max(1, H);
  const vis = Math.exp(c.lv);
  const visH = aspect >= 1 ? vis : vis / aspect;
  const visW = visH * aspect;
  // gentle hand-held roll wobble (not during the intro: the rule draws in dead level)
  const settle = L.words.length ? clamp01((t - L.introEnd + 0.2) / 0.8) : 1;
  const roll = c.roll + ((noise1(seed + 3, t * 0.45) * 2.2 * Math.PI) / 180) * Math.min(1.5, k) * settle;
  // 3D tilt: the camera swings with its own velocity (finite difference, still pure of t)
  const tilt = clamp01(s.camera / 100);
  let yaw = 0;
  let pitch = 0;
  if (tilt > 0) {
    const c2 = cameraAt(L, t - 1 / 30);
    const [lvx, lvy] = toWorld(-c.roll, (c.x - c2.x) * 30, (c.y - c2.y) * 30);
    yaw = clamp(lvx / vis, -3, 3) * 0.09 * tilt + noise1(seed + 7, t * 0.3) * 0.07 * tilt * settle;
    pitch = clamp(lvy / vis, -3, 3) * 0.07 * tilt + noise1(seed + 9, t * 0.27) * 0.05 * tilt * settle;
  }
  const dist = visH / (2 * Math.tan((FOV * Math.PI) / 360));
  const [ox, oy] = toWorld(roll, Math.sin(yaw) * dist, Math.sin(pitch) * dist);
  const oz = Math.cos(yaw) * Math.cos(pitch) * dist;
  const up = toWorld(roll, 0, 1);
  const cam: Camera = { pos: [c.x + ox, c.y + oy, oz], target: [c.x, c.y, 0], up: [up[0], up[1], 0], fov: FOV, near: dist * 0.05, far: dist * 6 };
  return { cm: cameraMatrices(cam, W, H), visH, visW, roll, cx: c.x, cy: c.y };
}

function imageSize(img: CanvasImageSource): [number, number] {
  const o = img as unknown as { videoWidth?: number; videoHeight?: number; naturalWidth?: number; naturalHeight?: number; width?: number | { baseVal?: { value: number } }; height?: number | { baseVal?: { value: number } } };
  if (o.videoWidth && o.videoHeight) return [o.videoWidth, o.videoHeight];
  if (o.naturalWidth && o.naturalHeight) return [o.naturalWidth, o.naturalHeight];
  const w = typeof o.width === 'number' ? o.width : (o.width?.baseVal?.value ?? 0);
  const h = typeof o.height === 'number' ? o.height : (o.height?.baseVal?.value ?? 0);
  return [w, h];
}

/** Fill a world-space rectangle (in a word's frame) through the camera. */
function fillWorldRect(ctx: CanvasRenderingContext2D, cm: CameraMatrices, ox: number, oy: number, rot: number, x0: number, y0: number, x1: number, y1: number, color: string, alpha: number): void {
  const pts: Vec3[] = [
    [x0, y0, 0],
    [x1, y0, 0],
    [x1, y1, 0],
    [x0, y1, 0],
  ].map(([lx, ly]) => {
    const [wx, wy] = toWorld(rot, lx, ly);
    return [ox + wx, oy + wy, 0] as Vec3;
  });
  const pr = pts.map((p) => project(cm, p));
  if (pr.some((p) => !p.visible)) return;
  ctx.save();
  ctx.globalAlpha = clamp01(alpha);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(pr[0].x, pr[0].y);
  for (let i = 1; i < 4; i++) ctx.lineTo(pr[i].x, pr[i].y);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/** Paint one frame of typography v1. */
export function drawTypographyV1(f: TypographyFrame<TypographyV1Settings>): void {
  const { ctx, width: W, height: H, timeSec: t, colors } = f;
  const s = f.settings;
  const font = fontFor(s.face);
  fillBackground(ctx, W, H, colors.bg);
  const L = layoutFor(f, font);
  const view = buildView(L, t, W, H, s, f.seed);
  const { cm } = view;
  const short = Math.min(W, H);
  const flashAmt = clamp01(s.flash / 100);
  const fadeColor = luminance(colors.bg) > 0.5 ? '#000000' : '#FFFFFF';

  // which lines are still on the board (the current one and the two before)
  let curLine = -1;
  for (const w of L.words) if (w.start <= t + 1e-6) curLine = w.line;
  const goneAt = (line: number): number => (line < curLine - 1 ? -Infinity : (L.leave.get(line) ?? Infinity));

  // ---- photo stickers (the imported backdrop) behind their words ----
  if (f.backdrop && s.sticker > 0) {
    const [iw, ih] = imageSize(f.backdrop);
    if (iw > 0 && ih > 0) {
      for (const w of L.words) {
        if (!w.sticker || w.start > t + 1e-6 || t >= goneAt(w.line)) continue;
        const a = (0.35 + 0.65 * progress(t, w.start, 0.1)) * (1 - progress(t, goneAt(w.line), 0.2));
        // a photo sticker (white border, slight tilt) tucked beside the word, overlapping a corner
        const hW = w.h * 3.6 * (s.sticker / 70);
        const wW = hW * clamp(iw / ih, 0.5, 2);
        const side = hash01(f.seed, w.start * 100, 41) < 0.5 ? -1 : 1;
        const tiltA = (hash01(f.seed, w.start * 100, 42) - 0.5) * 0.24;
        const pop = ease.outBack(progress(t, w.start, 0.22));
        const [ox, oy] = toWorld(w.rot, side * (w.w / 2 + wW * 0.36), w.h * 0.3 + hW * 0.1);
        const cx = w.x + ox;
        const cy = w.y + oy;
        const rr = w.rot + tiltA;
        const corner = (lx: number, ly: number) => {
          const [wx, wy] = toWorld(rr, lx * pop, ly * pop);
          return project(cm, [cx + wx, cy + wy, 0]);
        };
        const bw = Math.max(wW, hW) * 0.045;
        const tl = corner(-wW / 2 - bw, hW / 2 + bw);
        const tr = corner(wW / 2 + bw, hW / 2 + bw);
        const bl = corner(-wW / 2 - bw, -hW / 2 - bw);
        if (!tl.visible || !tr.visible || !bl.visible || pop <= 0.01) continue;
        const ow = iw * (1 + (2 * bw) / wW);
        const oh = ih * (1 + (2 * bw) / hW);
        ctx.save();
        ctx.globalAlpha = clamp01(a);
        ctx.setTransform((tr.x - tl.x) / ow, (tr.y - tl.y) / ow, (bl.x - tl.x) / oh, (bl.y - tl.y) / oh, tl.x, tl.y);
        // soft shadow + white border, then the photo
        ctx.fillStyle = 'rgba(0,0,0,0.12)';
        ctx.fillRect(ow * 0.02, oh * 0.03, ow, oh);
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, ow, oh);
        try {
          ctx.drawImage(f.backdrop, (ow - iw) / 2, (oh - ih) / 2, iw, ih);
        } catch {
          /* a video frame that is not ready yet */
        }
        ctx.restore();
      }
    }
  }

  // ---- rules under words ----
  for (const b of L.bars) {
    const w = L.words[b.word];
    if (!w || t < b.t0 || t >= goneAt(w.line)) continue;
    const p = ease.inOutSine(progress(t, b.t0, b.dur));
    const extra = t > b.t0 + b.dur ? (t - b.t0 - b.dur) * b.grow : 0;
    const len = b.len * p + extra;
    const thin = 1 - ease.outQuad(progress(t, b.thinAt, 0.35));
    const th = b.thick * thin;
    if (len <= 0 || th <= 1e-4) continue;
    const top = -w.h / 2 - 0.05 * w.size;
    fillWorldRect(ctx, cm, w.x, w.y, w.rot, b.x0, top - th, b.x0 + len, top, colors.text, 1);
  }

  // ---- the words ----
  const quads: TextQuad[] = [];
  const ext = clamp01(s.extrude / 100);
  const glow = clamp01(s.glow / 100);
  for (let i = 0; i < L.words.length; i++) {
    const w = L.words[i];
    if (w.start > t + 1e-6) break;
    if (t >= goneAt(w.line) + 0.2) continue;
    let alpha = flashAmt > 0 ? lerp(1, 0.32, flashAmt) + (1 - lerp(1, 0.32, flashAmt)) * ease.linear(progress(t, w.start, 0.1)) : 1;
    alpha *= 1 - progress(t, goneAt(w.line), 0.2);
    // replaced by a swap word: crossfade out
    const repl = L.words[i + 1];
    if (repl && repl.swapOf === i && repl.start <= t) alpha *= 1 - progress(t, repl.start, 0.1);
    if (alpha <= 0.002) continue;
    let lx = 0;
    if (w.slideFrom) lx = w.slideFrom * (1 - ease.outCubic(progress(t, w.start, 0.22)));
    const [ox, oy] = toWorld(w.rot, lx, 0);
    quads.push({
      text: w.text,
      font,
      size: w.size,
      model: m4.trs([w.x + ox, w.y + oy, 0], [0, 0, w.rot], 1),
      color: colors.text,
      alpha,
      extrude: ext > 0.005 ? { depth: 0.32 * ext, layers: 14, color: mixHex(colors.text, colors.bg, 0.55), back: mixHex(colors.text, colors.bg, 0.85) } : undefined,
      glow: glow > 0.005 ? { color: colors.accent === colors.text ? mixHex(colors.text, colors.bg, 0.5) : colors.accent, size: 0.6 * glow, alpha: 0.5 * glow } : undefined,
    });
  }
  if (quads.length) renderScene(ctx, quads, cm, W, H);

  // ---- slashes (screen space) ----
  for (const sl of L.slashes) {
    if (t < sl.t0 || t > sl.t0 + sl.dur) continue;
    const u = (t - sl.t0) / sl.dur;
    // head crosses in the first ~45 %, the tail follows from ~45 % to the end
    const head = ease.inQuad((u - 0.01) / 0.43);
    const tail = clamp01((u - 0.42) / 0.41);
    if (head - tail <= 0.001) continue;
    const x0 = lerp(sl.ax, sl.bx, tail) * W;
    const y0 = lerp(sl.ay, sl.by, tail) * H;
    const x1 = lerp(sl.ax, sl.bx, head) * W;
    const y1 = lerp(sl.ay, sl.by, head) * H;
    ctx.save();
    ctx.strokeStyle = colors.text;
    ctx.lineWidth = sl.width * short;
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    ctx.restore();
  }

  // ---- fades: in from black, out to black (grey frames between) ----
  if (flashAmt > 0) {
    const fin = Math.min(0.5, Math.max(0.15, L.introEnd * 0.5));
    flash(ctx, W, H, fadeColor, (1 - progress(t, 0, fin)) * flashAmt);
    const end = f.durationSec > 0 ? f.durationSec : Infinity;
    if (Number.isFinite(end)) flash(ctx, W, H, fadeColor, progress(t, end - 0.5, 0.5) * flashAmt);
  }
}

function luminance(hex: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return 1;
  const n = parseInt(m[1], 16);
  return (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
}

export const TYPOGRAPHY_V1: TypographyStyleModule<TypographyV1Settings> = {
  id: 'typography-v1',
  field: 'typographyV1',
  label: 'typography v1',
  defaults: TYPOGRAPHY_V1_DEFAULTS,
  combos: TYPOGRAPHY_V1_COMBOS,
  settings: typographyV1Settings,
  fontLoads: TYPOGRAPHY_V1_FONT_LOADS,
  effects: [
    { id: 'intensity', label: 'Motion', hint: 'How hard the camera chases, drifts and wobbles.', parts: [{ path: 'typographyV1.intensity', off: 0, on: 100 }] },
    { id: 'bars', label: 'Rules & slashes', hint: 'Thick black rules and a diagonal slash draw in.', parts: [{ path: 'typographyV1.bars', off: 0, on: 100 }] },
    { id: 'lineBars', label: 'Line rules', hint: 'Later lines also open on a drawn rule and slash.', parts: [{ path: 'typographyV1.lineBars', off: 0, on: 60 }] },
    { id: 'turns', label: 'Camera turns', hint: 'The camera rolls 90 or 180 degrees on pauses.', parts: [{ path: 'typographyV1.turns', off: 0, on: 100 }] },
    { id: 'flash', label: 'Grey flash', hint: 'Fades from and to black, new words flash in grey.', parts: [{ path: 'typographyV1.flash', off: 0, on: 100 }] },
    { id: 'zoom', label: 'Zoom punch', hint: 'The camera pulls back at line ends and varies zoom.', parts: [{ path: 'typographyV1.zoom', off: 0, on: 100 }] },
    { id: 'camera', label: '3D tilt', hint: 'The camera swings in perspective as it moves.', parts: [{ path: 'typographyV1.camera', off: 0, on: 45 }] },
    { id: 'extrude', label: '3D depth', hint: 'Letters get a solid extruded side.', parts: [{ path: 'typographyV1.extrude', off: 0, on: 60 }] },
    { id: 'glow', label: 'Glow', hint: 'A soft glow around the words.', parts: [{ path: 'typographyV1.glow', off: 0, on: 60 }] },
    { id: 'sticker', label: 'Photo stickers', hint: 'Your imported photo pops in behind key words.', parts: [{ path: 'typographyV1.sticker', off: 0, on: 70 }] },
  ],
  effectSettings: {
    intensity: [{ kind: 'slider', path: 'typographyV1.intensity', label: 'Amount', min: 0, max: 200, unit: '%' }],
    bars: [{ kind: 'slider', path: 'typographyV1.bars', label: 'Weight', min: 0, max: 100, unit: '%' }],
    lineBars: [{ kind: 'slider', path: 'typographyV1.lineBars', label: 'Chance', min: 0, max: 100, unit: '%' }],
    turns: [{ kind: 'slider', path: 'typographyV1.turns', label: 'Amount', min: 0, max: 100, unit: '%' }],
    flash: [{ kind: 'slider', path: 'typographyV1.flash', label: 'Amount', min: 0, max: 100, unit: '%' }],
    zoom: [{ kind: 'slider', path: 'typographyV1.zoom', label: 'Amount', min: 0, max: 100, unit: '%' }],
    camera: [{ kind: 'slider', path: 'typographyV1.camera', label: 'Amount', min: 0, max: 100, unit: '%' }],
    extrude: [{ kind: 'slider', path: 'typographyV1.extrude', label: 'Depth', min: 0, max: 100, unit: '%' }],
    glow: [{ kind: 'slider', path: 'typographyV1.glow', label: 'Amount', min: 0, max: 100, unit: '%' }],
    sticker: [{ kind: 'slider', path: 'typographyV1.sticker', label: 'Size', min: 0, max: 100, unit: '%' }],
  },
  draw: drawTypographyV1,
};
