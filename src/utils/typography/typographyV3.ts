/**
 * typography v3: black background, white tall condensed caps (Oswald Bold), kinetic 3D type.
 *
 * Reference: files/uploads/1000033637-6e33c0393d98.mp4 (1280x720, 24 fps, 25.4 s), the phrase
 * "sometimes you wait a little while to see what's wrong and right / you wait a little while", twice.
 *
 * What the reference does (and what this module reproduces, driven by any lyrics):
 *   - The words form a CHAIN in one 3D world. Each word (or a short word + the next, "TO SEE") is a
 *     "unit" with its own place and roll on screen; the camera travels from unit to unit, rolling with
 *     them, so the previous word swings / falls / zooms away while the next one comes in.
 *   - Transitions between consecutive units (a 15-step pattern taken from the reference, rotated by
 *     the seed, with fallbacks when a move does not apply):
 *       dive     the next word waits deep behind a letter of the current one; the camera flies through
 *                the giant letter (zoom-through, motion blurred) and the new word assembles far away.
 *       tumble   the current word falls back on its baseline (a 3D plane tipping over) while the next
 *                word rises out of it.
 *       emerge   the next word is a letter of the current one ("A" in "WAIT"): the other letters turn
 *                grey and fade, the shared letter stays white and becomes the new word.
 *       scatter  the letters of the next word fly in from scattered 3D positions / rotations and
 *                assemble (some fly past the camera as giant blurred letters).
 *       roll     the camera rolls 90 degrees; the new word sits beside / below the old one.
 *       flip     the next word appears UPSIDE DOWN (mirrored) under the current one, letter by letter,
 *                then the camera rolls 180 degrees so it reads upright and the old one hangs below.
 *       overlap  a quick word lands on top of the last one (both briefly visible, ghosted).
 *   - The first word after a pause builds letter by letter: each letter grows from small and grey to
 *     full white while the word plane swings in 3D.
 *   - A long-held word (end of a phrase, "WHILE") does the letter spiral: its first letters shrink,
 *     a narrow letter ("I") repeats in a fan / spiral staircase that rolls with the camera, then the
 *     last letters slam in from the camera ("LE") before the phrase fades out.
 *   - Old words stay in the world, turning grey, darker and softer with depth (depth fade), and fade.
 *   - Motion blur: every frame is the average of several sub-frame samples of the whole scene (camera
 *     included) over a shutter, only where something moves fast.
 *
 * MODULE CONTRACT (docs/TYPOGRAPHY.md): this file is the WHOLE style; the shared wiring only reads
 * `TYPOGRAPHY_V3` at the bottom. `drawTypographyV3` is a pure function of its frame.
 */
import type { LyricStyleConfig } from '../../types/studio';
import {
  clamp,
  clamp01,
  ease,
  fillBackground,
  hash01,
  isTypoGlAvailable,
  layoutLetters,
  lerp,
  m4,
  measureEm,
  mixHex,
  noise1,
  normaliseSettings,
  renderScene,
  smoothstep,
  typoRenderOptions,
  vignette,
  type Camera,
  type Mat4,
  type TextQuad,
  type TypoCombo,
  type TypoFont,
  type TypoSpec,
  type TypoWord,
  type TypographyFrame,
  type TypographyStyleModule,
  type Vec3,
} from './shared';

export const TYPOGRAPHY_V3_VERSION = 2;

export interface TypographyV3Settings {
  /** Settings version (internal). */
  v: number;
  /** Colour combo id (TYPOGRAPHY_V3_COMBOS). */
  combo: string;
  /** Overall motion / effect intensity, 0-200 %. */
  intensity: number;
  /** Seed for every random choice (internal). Rotates the transition pattern. */
  seed: number;
  /** Glow around the words, 0-100 %. */
  glow: number;
  /** 3D extrusion depth of the letters, 0-100 %. */
  extrude: number;
  /** Camera swing / roll drift, 0-100 %. */
  camera: number;
  /** Word size, 60-140 %. */
  size: number;
  /** Motion blur (shutter), 0-100 %. */
  motionBlur: number;
  /** Old / far words turn grey, dark and soft, 0-100 %. */
  depthFade: number;
  /** Next word shown upside down under the current one, then the camera flips (0 = off). */
  mirror: number;
  /** Camera flies through giant letters to the next word (0 = off). */
  zoomThrough: number;
  /** Long-held words do the letter spiral (0 = off, 100 = full). */
  spiral: number;
  /** How far letters scatter before assembling, 0-200 %. */
  scatter: number;
  /** Speed of the moves (transition length), 50-200 %. */
  speed: number;
  /** Letter weight: 'regular' (the reference) or 'bold'. */
  weight: string;
}

export const TYPOGRAPHY_V3_COMBOS: TypoCombo[] = [
  { id: 'mono', label: 'Mono', bg: '#000000', text: '#FFFFFF', accent: '#8A8A8A' },
  { id: 'paper', label: 'Paper', bg: '#F2F2F2', text: '#000000', accent: '#777777' },
  { id: 'ice', label: 'Ice', bg: '#03070D', text: '#DDF3FF', accent: '#4AA8FF' },
  { id: 'ember', label: 'Ember', bg: '#0A0302', text: '#FFE7CF', accent: '#FF5A1F' },
  { id: 'blood', label: 'Blood', bg: '#000000', text: '#FF2A2A', accent: '#6B0F0F' },
  { id: 'lime', label: 'Acid', bg: '#050805', text: '#D6FF3A', accent: '#4E6B10' },
];

export const TYPOGRAPHY_V3_DEFAULTS: TypographyV3Settings = {
  v: TYPOGRAPHY_V3_VERSION,
  combo: 'mono',
  intensity: 100,
  // seed % 15 === 0 starts the transition pattern exactly like the reference
  seed: 23760,
  glow: 0,
  extrude: 0,
  camera: 60,
  size: 100,
  motionBlur: 70,
  depthFade: 70,
  mirror: 100,
  zoomThrough: 100,
  spiral: 100,
  scatter: 100,
  speed: 100,
  weight: 'regular',
};

const SPEC: TypoSpec<TypographyV3Settings> = {
  intensity: [0, 200],
  seed: [0, 2147483647],
  glow: [0, 100],
  extrude: [0, 100],
  camera: [0, 100],
  size: [60, 140],
  motionBlur: [0, 100],
  depthFade: [0, 100],
  mirror: [0, 100],
  zoomThrough: [0, 100],
  spiral: [0, 100],
  scatter: [0, 200],
  speed: [50, 200],
  weight: ['regular', 'bold'],
};

/** Normalised settings of a style (every key present and in range). */
export function typographyV3Settings(style: Pick<LyricStyleConfig, 'typographyV3'> | null | undefined): TypographyV3Settings {
  return normaliseSettings(style?.typographyV3, TYPOGRAPHY_V3_DEFAULTS, SPEC, TYPOGRAPHY_V3_COMBOS);
}

/** The lyric face (registered in src/index.css and scripts/style-frames/render.ts): Oswald Regular. */
export const TYPOGRAPHY_V3_FONT: TypoFont = { family: 'Typo Oswald', weight: 400 };
/** The Bold alternative (Settings: Weight). */
export const TYPOGRAPHY_V3_FONT_BOLD: TypoFont = { family: 'OPB Oswald', weight: 700 };
export const TYPOGRAPHY_V3_FONT_LOADS: readonly string[] = ['400 64px "Typo Oswald"', '700 64px "OPB Oswald"'];

let FONT: TypoFont = TYPOGRAPHY_V3_FONT;
function useFont(s: TypographyV3Settings): void {
  FONT = s.weight === 'bold' ? TYPOGRAPHY_V3_FONT_BOLD : TYPOGRAPHY_V3_FONT;
}
/** Oswald cap height / em (OS/2 capHeight 810 / 1000). */
const CAP = 0.81;
const FOV = 40;
const TAN = Math.tan((FOV * Math.PI) / 360);
const BASE_D = 10;

// =================================================================================================
// Plan: units (words / short word groups), their transition kinds and places in the world
// =================================================================================================

export type V3Kind = 'intro' | 'dive' | 'tumble' | 'emerge' | 'scatter' | 'roll' | 'flip' | 'overlap';

/** The reference's order of moves after a phrase's first word (YOU WAIT A LITTLE WHILE TO-SEE WHAT'S ...). */
const PATTERN: V3Kind[] = ['dive', 'tumble', 'emerge', 'scatter', 'roll', 'roll', 'roll', 'overlap', 'roll', 'scatter', 'dive', 'flip', 'emerge', 'scatter', 'roll'];

interface PLetter {
  ch: string;
  /** Centre x in em, relative to the unit centre. */
  x: number;
  w: number;
  /** Word index inside the unit. */
  word: number;
}

export interface V3Unit {
  i: number;
  text: string;
  letters: PLetter[];
  wordStarts: number[];
  start: number;
  end: number;
  /** Next unit's start (Infinity for the last). */
  next: number;
  /** Fades out on its own (a pause follows): fade window [fadeA, fadeB]. */
  fadeA: number;
  fadeB: number;
  kind: V3Kind;
  /** Units since the phrase's first unit (0 = intro). */
  k: number;
  P: Vec3;
  theta: number;
  /** Em size in world units. */
  s: number;
  /** Camera distance framing this unit. */
  D: number;
  widthEm: number;
  pre: number;
  post: number;
  sigma: number;
  /** In the previous unit: index of the letter this unit emerges from. */
  emergeFrom: number;
  /** How tilted the unit sits on screen (radians; the camera does not fully level it). */
  tilt: number;
  /** Letter spiral of a long-held unit. */
  spiral: null | { e: number; t0: number; ts: number; n: number };
  h: number;
}

interface Plan {
  units: V3Unit[];
}

function upper(s: string): string {
  return s.toUpperCase();
}

function containsLetters(hay: string, needle: string): number {
  // index in hay of needle's first letter, when every letter of needle is in hay; else -1
  const n = needle.replace(/[^A-Z0-9]/g, '');
  if (!n) return -1;
  for (const c of n) if (!hay.includes(c)) return -1;
  // nearest occurrence to the middle
  const mid = (hay.length - 1) / 2;
  let best = -1;
  for (let i = 0; i < hay.length; i++) if (hay[i] === n[0] && (best < 0 || Math.abs(i - mid) < Math.abs(best - mid))) best = i;
  return best;
}

function layoutUnit(text: string, wordBreaks: number[]): { letters: PLetter[]; widthEm: number } {
  const ls = layoutLetters(text, FONT);
  const total = ls.length ? ls[ls.length - 1].x + ls[ls.length - 1].width : 0;
  const letters: PLetter[] = [];
  let word = 0;
  ls.forEach((l, ci) => {
    while (word + 1 < wordBreaks.length && ci >= wordBreaks[word + 1]) word++;
    if (!l.char.trim()) return;
    letters.push({ ch: l.char, x: l.x + l.width / 2 - total / 2, w: l.width, word });
  });
  return { letters, widthEm: Math.max(0.2, total) };
}

const NARROW = 'I1!LJT|';

function buildPlan(words: readonly TypoWord[], s: TypographyV3Settings, aspect: number): Plan {
  useFont(s);
  const seed = s.seed;
  const k = clamp(s.intensity / 100, 0, 2);
  const speed = clamp(s.speed / 100, 0.5, 2);
  const offset = ((seed % PATTERN.length) + PATTERN.length) % PATTERN.length;
  const visH = 2 * BASE_D * TAN;
  const visW = visH * aspect;
  const sizeK = s.size / 100;
  // group words into units
  type Raw = { texts: string[]; starts: number[]; end: number; line: number };
  const raws: Raw[] = [];
  for (let wi = 0; wi < words.length; wi++) {
    const w = words[wi];
    const text = upper(w.text.trim());
    if (!text) continue;
    const prev = raws[raws.length - 1];
    const nw = words[wi + 1];
    const raw: Raw = { texts: [text], starts: [w.start], end: w.end, line: w.line };
    // a short word glued to the next one ("TO SEE"), unless it is a letter of the previous word
    const prevText = prev ? prev.texts.join(' ') : '';
    const emergeable = prev && text.length <= 2 && containsLetters(prevText, text) >= 0 && w.start - prev.end < 0.2;
    if (nw && !emergeable && text.replace(/[^A-Z0-9]/gi, '').length <= 2 && nw.line === w.line && nw.start - w.start < 0.3 && nw.text.trim()) {
      raw.texts.push(upper(nw.text.trim()));
      raw.starts.push(nw.start);
      raw.end = nw.end;
      wi++;
    }
    raws.push(raw);
  }
  const units: V3Unit[] = [];
  let kSince = 0;
  let prevKind: V3Kind = 'intro';
  raws.forEach((r, i) => {
    const text = r.texts.join(' ');
    const breaks: number[] = [];
    let c = 0;
    r.texts.forEach((t) => {
      breaks.push(c);
      c += Array.from(t).length + 1;
    });
    const { letters, widthEm } = layoutUnit(text, breaks);
    const start = r.starts[0];
    const nextStart = raws[i + 1]?.starts[0] ?? Infinity;
    const prev = units[i - 1];
    const gapBefore = prev ? start - prev.end : Infinity;
    // a new phrase: after a pause, or a new line after a long-held word
    const intro = !prev || gapBefore > 0.25 || (r.line !== raws[i - 1].line && prev.end - prev.start > 1.6);
    const h = hash01(seed, i, 17);
    // fit: caps about 34 % of the frame height, at most ~76 % of its width
    const sFit = Math.min((0.34 * visH) / CAP, (0.76 * visW) / widthEm) * sizeK;
    const u: V3Unit = {
      i,
      text,
      letters,
      wordStarts: r.starts,
      start,
      end: r.end,
      next: nextStart,
      fadeA: Infinity,
      fadeB: Infinity,
      kind: 'intro',
      k: 0,
      P: [0, 0, 0],
      theta: 0,
      s: sFit,
      D: BASE_D,
      widthEm,
      pre: 0,
      post: 0,
      sigma: hash01(seed, i, 3) < 0.5 ? -1 : 1,
      emergeFrom: -1,
      spiral: null,
      tilt: (hash01(seed, i, 21) < 0.5 ? -1 : 1) * (0.12 + 0.4 * hash01(seed, i, 22)) * (s.camera / 60) * Math.min(1.4, k),
      h,
    };
    if (intro) {
      kSince = 0;
      u.kind = 'intro';
      u.theta = (hash01(seed, i, 5) - 0.5) * 0.2 * k;
      u.tilt = 0;
      u.P = [0, 0, prev ? prev.P[2] - 40 : 0];
    } else {
      kSince++;
      let kind = PATTERN[(kSince - 1 + offset) % PATTERN.length];
      const ef = containsLetters(prev.text, text);
      if (kind === 'emerge' && !(text.replace(/[^A-Z0-9]/g, '').length <= 2 && ef >= 0)) kind = 'flip';
      if (kind === 'overlap' && start - prev.start > 0.45) kind = 'roll';
      if (kind === 'flip' && s.mirror <= 0) kind = 'roll';
      if (kind === 'dive' && s.zoomThrough <= 0) kind = 'scatter';
      if (kind === prevKind && (kind === 'dive' || kind === 'tumble' || kind === 'flip')) kind = 'scatter';
      u.kind = kind;
      u.k = kSince;
      const hP = prev.s * CAP;
      const wP = prev.s * prev.widthEm;
      const hN = u.s * CAP;
      const wN = u.s * widthEm;
      const r1 = hash01(seed, i, 7) * 2 - 1;
      const r2 = hash01(seed, i, 8) * 2 - 1;
      let off: Vec3 = [0, 0, 0];
      let dTheta = 0;
      switch (kind) {
        case 'dive': {
          // straight through one of the old word's letters
          const li = prev.letters.length ? Math.floor(hash01(seed, i, 9) * prev.letters.length) : 0;
          const lx = prev.letters[li] ? prev.letters[li].x * prev.s : 0;
          off = [lx, r2 * 0.12 * hP, -14 * (0.45 + 0.55 * s.zoomThrough / 100)];
          dTheta = r1 * 0.35 * k;
          break;
        }
        case 'tumble':
          off = [r1 * 0.08 * wP, 0.12 * hP, 0.8];
          dTheta = r2 * 0.25 * k;
          u.s = Math.min(u.s, sFit);
          break;
        case 'emerge': {
          const L = prev.letters[ef];
          off = [L ? L.x * prev.s : 0, 0, 0.02];
          u.s = prev.s;
          u.emergeFrom = ef;
          break;
        }
        case 'scatter':
          off = [r1 * 0.35 * (wP + wN) * 0.5, -0.35 * hP + r2 * 0.25 * hP, -0.6];
          dTheta = r2 * 0.45 * k;
          break;
        case 'roll':
          dTheta = u.sigma * (Math.PI / 2);
          off = [u.sigma * (0.42 * wP + 0.55 * hN), -0.35 * hP, 0];
          break;
        case 'flip':
          dTheta = u.sigma * Math.PI;
          off = [r1 * 0.05 * wP, -(0.5 * hP + 0.5 * hN + 0.22 * hP), 0];
          break;
        case 'overlap':
          off = [r1 * 0.04 * wP, r2 * 0.05 * hP, 0.15];
          dTheta = r1 * 0.12 * k;
          break;
        default:
          break;
      }
      const c0 = Math.cos(prev.theta);
      const s0 = Math.sin(prev.theta);
      u.P = [prev.P[0] + off[0] * c0 - off[1] * s0, prev.P[1] + off[0] * s0 + off[1] * c0, prev.P[2] + off[2]];
      u.theta = prev.theta + dTheta;
      // framing distance: an emerging letter keeps the old size, so the camera moves in
      u.D = BASE_D * (u.s / sFit);
    }
    // transition timing (pre: before the start, post: after)
    const T: Record<V3Kind, [number, number]> = {
      intro: [0, 0],
      dive: [0.32, 0.46],
      tumble: [0.06, 0.3],
      emerge: [0.03, 0.22],
      scatter: [0.06, 0.32],
      roll: [0.38, 0.3],
      flip: [0.26, 0.5],
      overlap: [0.0, 0.12],
    };
    const [pre, post] = T[u.kind];
    const room = prev ? start - prev.start : 1;
    u.pre = Math.min(pre / speed, 0.8 * room);
    u.post = Math.min(post / speed, 0.9 * Math.max(0.05, (Number.isFinite(nextStart) ? nextStart : start + 2) - start));
    prevKind = u.kind;
    units.push(u);
  });
  // fades before pauses, letter spirals on long holds
  units.forEach((u, i) => {
    const nx = units[i + 1];
    const pauseAfter = !nx || nx.kind === 'intro';
    if (pauseAfter) {
      const endish = nx ? Math.min(u.end, nx.start - 0.2) : u.end;
      u.fadeA = endish - 0.1;
      u.fadeB = Math.min(endish + 0.28, nx ? nx.start - 0.02 : endish + 0.28);
    }
    const visEnd = pauseAfter ? u.fadeA + 0.1 : u.next;
    const hold = visEnd - u.start;
    if (s.spiral > 0 && u.kind !== 'intro' && hold >= 1.6 && u.letters.length >= 3) {
      let e = -1;
      const mid = (u.letters.length - 1) / 2;
      u.letters.forEach((L, li) => {
        if (li === 0 || li === u.letters.length - 1) return;
        if (NARROW.includes(L.ch) && (e < 0 || Math.abs(li - mid) < Math.abs(e - mid))) e = li;
      });
      if (e < 0) e = Math.max(1, Math.min(u.letters.length - 2, Math.round(mid)));
      const t0 = u.start + 0.45;
      // the spiral takes at most ~1.4 s; a longer hold keeps the finished word on screen
      const ts = Math.min(visEnd - 0.32, t0 + 1.4);
      const n = Math.round(clamp((ts - t0) / 0.11, 3, 10) * (0.4 + 0.6 * s.spiral / 100));
      if (ts > t0 + 0.25) {
        u.spiral = { e, t0, ts, n: Math.max(3, n) };
        // a phrase-final word held very long (to the end of the clip) fades a while after its slam
        if (pauseAfter && u.fadeA > ts + 1.2) {
          u.fadeA = ts + 1.2;
          u.fadeB = ts + 1.6;
        }
      }
    }
  });
  return { units };
}

const planCache = new WeakMap<readonly TypoWord[], { key: string; plan: Plan }>();

function getPlan(words: readonly TypoWord[], s: TypographyV3Settings, aspect: number): Plan {
  const key = `${s.weight}|${s.camera}|${s.seed}|${s.intensity}|${s.size}|${s.mirror > 0}|${s.zoomThrough}|${s.spiral}|${s.speed}|${aspect.toFixed(3)}|${words.length}|${words.map((w) => `${w.text}@${w.start.toFixed(3)}~${w.end.toFixed(3)}`).join(',')}`;
  const hit = planCache.get(words);
  if (hit && hit.key === key) return hit.plan;
  const plan = buildPlan(words, s, aspect);
  planCache.set(words, { key, plan });
  return plan;
}

/** The plan for a frame (exported for tests). */
export function typographyV3Plan(words: readonly TypoWord[], s: TypographyV3Settings, aspect = 16 / 9): V3Unit[] {
  useFont(s);
  return getPlan(words, s, aspect).units;
}

// =================================================================================================
// Camera
// =================================================================================================

interface Anchor {
  P: Vec3;
  theta: number;
  D: number;
  yaw: number;
  pitch: number;
}

/** Index of the unit whose transition has begun by t (-1 before any). */
function activeUnit(units: V3Unit[], t: number): number {
  let lo = 0;
  let hi = units.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (units[mid].start - units[mid].pre <= t) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

/** The unit's own camera framing at t (its idle drift / zoom and spiral framing included). */
function unitAnchor(u: V3Unit, t: number, s: TypographyV3Settings): Anchor {
  const cam = s.camera / 100;
  const k = clamp(s.intensity / 100, 0, 2);
  const since = Math.max(0, t - u.start);
  const hold = (Number.isFinite(u.next) ? Math.min(u.next, u.fadeB) : u.end + 1) - u.start;
  let D = u.D;
  let theta = u.theta - u.tilt;
  let P: Vec3 = [u.P[0], u.P[1], u.P[2]];
  if (u.kind === 'intro') {
    const p = ease.outCubic(clamp01(since / Math.max(0.4, hold)));
    D *= lerp(1.22, 0.96, p);
  } else {
    D *= 1 - 0.035 * Math.min(since, 2.5) * (0.5 + cam * 0.5);
    theta += u.sigma * 0.05 * cam * k * Math.min(since, 3);
  }
  if (u.spiral) {
    const sp = u.spiral;
    const L = u.letters[sp.e];
    const a = ease.inOutCubic(clamp01((t - sp.t0) / 0.5));
    // look at the spiral's pivot, pull back, keep rolling
    const px = (L ? L.x : 0) * u.s - 0.15 * u.s * CAP;
    const py = -0.3 * u.s * CAP;
    const c = Math.cos(u.theta);
    const sn = Math.sin(u.theta);
    P = [P[0] + (px * c - py * sn) * a, P[1] + (px * sn + py * c) * a, P[2]];
    D *= 1 - 0.08 * a;
    theta -= spiralRoll(u, t, k);
  }
  const yaw = 0.09 * cam * noise1(s.seed + 11, t * 0.35 + u.i * 0.7);
  const pitch = 0.06 * cam * noise1(s.seed + 29, t * 0.3 + u.i * 1.3);
  return { P, theta, D, yaw, pitch };
}

function anchorAt(units: V3Unit[], t: number, s: TypographyV3Settings): Anchor {
  const ai = activeUnit(units, t);
  if (ai < 0) return units.length ? unitAnchor(units[0], units[0].start, s) : { P: [0, 0, 0], theta: 0, D: BASE_D, yaw: 0, pitch: 0 };
  return anchorFor(units, ai, t, s, 3);
}

/** Camera at t heading for unit ai, starting from wherever the move towards ai-1 is (continuous). */
function anchorFor(units: V3Unit[], ai: number, t: number, s: TypographyV3Settings, depth: number): Anchor {
  const u = units[ai];
  const to = unitAnchor(u, t, s);
  if (u.kind === 'intro' || ai === 0) return to;
  const prev = units[ai - 1];
  const prevBusy = depth > 0 && prev.kind !== 'intro' && t < prev.start + prev.post;
  const from = prevBusy ? anchorFor(units, ai - 1, t, s, depth - 1) : unitAnchor(prev, t, s);
  const tA = u.start - u.pre;
  const tB = u.start + u.post;
  const raw = clamp01((t - tA) / Math.max(1e-3, tB - tA));
  let p: number;
  switch (u.kind) {
    case 'dive':
      p = ease.inOutSine(raw);
      break;
    case 'roll':
      p = ease.inOutCubic(raw);
      break;
    case 'flip':
      p = ease.inOutSine(raw);
      break;
    default:
      p = ease.outCubic(raw);
  }
  const bump = u.kind === 'flip' ? 0.12 : u.kind === 'roll' ? -0.12 : u.kind === 'scatter' ? 0.1 : 0;
  return {
    P: [lerp(from.P[0], to.P[0], p), lerp(from.P[1], to.P[1], p), lerp(from.P[2], to.P[2], p)],
    theta: lerp(from.theta, to.theta, p),
    D: lerp(from.D, to.D, p) * (1 + bump * Math.sin(Math.PI * p)),
    yaw: lerp(from.yaw, to.yaw, p),
    pitch: lerp(from.pitch, to.pitch, p),
  };
}

function viewMatrix(a: Anchor): Mat4 {
  const dir: Vec3 = [Math.sin(a.yaw) * Math.cos(a.pitch), Math.sin(a.pitch), Math.cos(a.yaw) * Math.cos(a.pitch)];
  const pos: Vec3 = [a.P[0] + dir[0] * a.D, a.P[1] + dir[1] * a.D, a.P[2] + dir[2] * a.D];
  const up: Vec3 = [-Math.sin(a.theta), Math.cos(a.theta), 0];
  return m4.lookAt(pos, a.P, up);
}

// =================================================================================================
// Scene: the quads of every visible unit at time t (in world space), with stable ids
// =================================================================================================

interface SQuad {
  id: string;
  text: string;
  model: Mat4;
  size: number;
  /** 0 = text colour, 1 = background (grey mix). */
  grey: number;
  alpha: number;
  blur: number;
  current: boolean;
}

function rotAbout(pivotY: number, rx: number): Mat4 {
  return m4.chain(m4.translate(0, pivotY, 0), m4.rotateX(rx), m4.translate(0, -pivotY, 0));
}

function unitModel(u: V3Unit, t: number, s: TypographyV3Settings, nextKind: V3Kind | null, nextStart: number): Mat4 {
  const cam = s.camera / 100;
  const k = clamp(s.intensity / 100, 0, 2);
  const since = t - u.start;
  let rotY = 0;
  let rotX = 0;
  let rotZ = 0;
  if (u.kind === 'intro') {
    const hold = Math.max(0.5, (Number.isFinite(u.next) ? Math.min(u.next, u.fadeB) : u.end + 0.5) - u.start);
    const p = ease.inOutSine(clamp01(since / hold));
    rotY = lerp(0.55, -0.62, p) * k;
    const pz = clamp01(since / hold);
    rotZ = (pz < 0.45 ? lerp(0.1, 0.3, ease.inOutSine(pz / 0.45)) : lerp(0.3, -0.14, ease.inOutSine((pz - 0.45) / 0.55))) * k;
    rotX = lerp(-0.15, 0.1, p) * k;
  } else {
    rotY = 0.45 * cam * k * noise1(s.seed + u.i * 13, t * 0.7 + u.i);
    rotX = 0.16 * cam * k * noise1(s.seed + u.i * 17 + 5, t * 0.6 + u.i * 2);
  }
  const parts: Mat4[] = [m4.translate(u.P[0], u.P[1], u.P[2]), m4.rotateZ(u.theta + rotZ), m4.rotateY(rotY), m4.rotateX(rotX)];
  // exit moves done by the unit itself
  if (nextKind === 'tumble' && t > nextStart - 0.05) {
    const e = ease.inOutCubic(clamp01((t - nextStart + 0.05) / 0.42));
    parts.push(m4.translate(-0.3 * u.s * e, -0.9 * u.s * e, 2.6 * e));
    parts.push(m4.rotateZ(0.35 * e));
    parts.push(rotAbout((-u.s * CAP) / 2, 1.2 * e * clamp(k, 0.4, 1.4)));
  }
  return m4.chain(...parts);
}

/** How far the camera has rolled during a unit's letter spiral (radians). */
function spiralRoll(u: V3Unit, t: number, k: number): number {
  const sp = u.spiral;
  if (!sp) return 0;
  return 0.8 * ease.inOutSine(clamp01((t - sp.t0) / Math.max(0.3, sp.ts - sp.t0 + 0.4))) * (0.5 + 0.5 * Math.min(k, 1.5));
}

function ex0(u: V3Unit, e: number): number {
  return (u.letters[e]?.x ?? 0) * u.s;
}

function letterModel(x: number, y: number, z: number, rx: number, ry: number, rz: number, sc: number): Mat4 {
  return m4.chain(m4.translate(x, y, z), m4.rotateY(ry), m4.rotateX(rx), m4.rotateZ(rz), m4.scale(sc));
}

function sceneAt(units: V3Unit[], t: number, s: TypographyV3Settings): SQuad[] {
  const out: SQuad[] = [];
  const ai = activeUnit(units, t);
  const k = clamp(s.intensity / 100, 0, 2);
  const scat = clamp(s.scatter / 100, 0, 2) * (0.35 + 0.65 * Math.min(k, 1.5));
  const depthK = s.depthFade / 100;
  const mirrorLead = 0.04 + 0.12 * (s.mirror / 100);
  const first = Math.max(0, ai - 3);
  const last = Math.min(units.length - 1, ai + 1);
  for (let j = first; j <= last; j++) {
    const u = units[j];
    const nx = units[j + 1] ?? null;
    const nextKind = nx && nx.kind !== 'intro' ? nx.kind : null;
    const nextStart = nx ? nx.start : Infinity;
    const isFuture = j > ai;
    // flip preview: the next word hangs upside down under the current one, letter by letter
    let preview = 0;
    if (isFuture || t < u.start - u.pre) {
      if (u.kind !== 'flip') continue;
      const pv0 = u.start - u.pre - mirrorLead;
      if (t < pv0) continue;
      preview = 1;
    }
    if (j < ai - 3) continue;
    // unit-level alpha / grey
    let alpha = 1;
    let grey = 0;
    const replaced = nx && nx.kind !== 'intro' && t >= nextStart - (nx.pre ?? 0) ? t - nextStart : null;
    if (replaced !== null) {
      const fadeDur = nextKind === 'overlap' ? 0.14 : nextKind === 'tumble' ? 0.5 : nextKind === 'emerge' ? 0.2 : nextKind === 'dive' ? 0.9 : 0.62;
      alpha *= 1 - smoothstep(0.02, fadeDur, replaced);
      const g0 = nextKind === 'dive' ? -(nx?.pre ?? 0) : -0.1;
      grey = Math.max(grey, (nextKind === 'overlap' ? 0.1 : 0.42) * smoothstep(g0, 0.18, replaced) * (0.4 + 0.6 * depthK));
    }
    if (Number.isFinite(u.fadeA)) {
      const fp = clamp01((t - u.fadeA) / Math.max(0.05, u.fadeB - u.fadeA));
      alpha *= 1 - smoothstep(0.25, 1, fp);
      grey = Math.max(grey, 0.55 * fp);
    }
    if (alpha <= 0.004) continue;
    const U = unitModel(u, t, s, nextKind, nextStart);
    const since = t - u.start;
    const n = u.letters.length;
    const capH = u.s * CAP;
    const sp = u.spiral;
    u.letters.forEach((L, li) => {
      let x = L.x * u.s;
      let y = 0;
      let z = 0;
      let rx = 0;
      let ry = 0;
      let rz = 0;
      let sc = 1;
      let a = 1;
      let g = grey;
      const wStart = u.wordStarts[L.word] ?? u.start;
      // letter index inside its own word
      let liw = 0;
      for (let q = li - 1; q >= 0 && u.letters[q].word === L.word; q--) liw++;
      const h1 = hash01(s.seed, u.i * 64 + li, 1);
      const h2 = hash01(s.seed, u.i * 64 + li, 2);
      const h3 = hash01(s.seed, u.i * 64 + li, 3);
      if (preview) {
        const pv0 = u.start - u.pre - mirrorLead;
        const ti = pv0 + (li / Math.max(1, n)) * (u.pre + mirrorLead - 0.05);
        const p = clamp01((t - ti) / 0.12);
        if (p <= 0) return;
        a = p * lerp(0.3, 1, clamp01((t - (u.start - 0.18)) / 0.2));
        g = Math.max(g, lerp(0.78, 0.1, clamp01((t - (u.start - 0.1)) / 0.25)));
        sc = lerp(0.7, 1, ease.outCubic(p));
      } else {
        switch (u.kind) {
          case 'intro': {
            const hold = Math.max(0.4, (Number.isFinite(u.next) ? Math.min(u.next, u.end) : u.end) - u.start);
            const stag = clamp((0.62 * hold) / (n + 2), 0.025, 0.11);
            const ti = wStart + liw * stag + (L.word > 0 ? 0 : 0);
            const p = ease.outCubic(clamp01((t - ti) / 0.3));
            if (t < ti) return;
            sc = lerp(0.38, 1, p);
            y = (-(1 - sc) * capH) / 2;
            z = lerp(-1.2, 0, p) * k;
            rz = lerp((h1 - 0.5) * 0.5, 0, p) * k;
            a = clamp01((t - ti) / 0.08);
            g = Math.max(g, lerp(0.55, 0, clamp01((t - ti) / 0.28)));
            break;
          }
          case 'dive': {
            const ti = wStart + liw * 0.045 - 0.1;
            const p = ease.outCubic(clamp01((t - ti) / 0.42));
            if (t < ti) return;
            z = lerp(-2.5, 0, p) * k;
            x *= lerp(1.45, 1, p);
            rz = lerp((h1 - 0.5) * 0.4, 0, p) * k;
            sc = lerp(0.6, 1, p);
            y = (-(1 - sc) * capH) / 2;
            a = clamp01((t - ti) / 0.1);
            g = Math.max(g, lerp(0.6, 0, p));
            break;
          }
          case 'tumble': {
            const p = ease.outCubic(clamp01((t - wStart + 0.06) / 0.32));
            if (t < wStart - 0.06) return;
            sc = lerp(0.35, 1, p);
            x *= sc;
            z = lerp(-0.6, 0, p);
            rx = lerp(0.6, 0, p) * k;
            a = clamp01((t - wStart + 0.06) / 0.08);
            break;
          }
          case 'emerge':
            if (t < wStart - 0.03) return;
            break;
          case 'scatter': {
            const ti = wStart - 0.08 + h1 * 0.08 + liw * 0.022;
            const dur = 0.24 + h2 * 0.1;
            if (t < ti - 0.05) return;
            const p = clamp01((t - ti) / dur);
            const pe = ease.outCubic(p);
            const pr = ease.outQuart(p);
            // most letters stream in from one side (the unit's direction), some from anywhere
            const dirU = hash01(s.seed, u.i, 31) * Math.PI * 2;
            const ang = h3 < 0.65 ? dirU + (h1 - 0.5) * 1.2 : h1 * Math.PI * 2;
            const rad = (0.6 + h3 * 1.2) * u.s * scat;
            // a little mess is left that settles over the whole hold
            const hold = Math.max(0.3, (Number.isFinite(u.next) ? u.next : u.end + 1) - u.start);
            const mess = 0.13 * Math.min(1.5, scat) * (1 - ease.inOutSine(clamp01((t - ti - dur * 0.5) / hold)));
            const fly = 1 - pe;
            x += Math.cos(ang) * rad * fly + (h2 - 0.5) * u.s * 0.9 * mess;
            y += Math.sin(ang) * rad * 0.7 * fly + (h3 - 0.5) * u.s * 1.1 * mess;
            // some letters start in front of the camera (giant, flying past), some deep behind
            z += lerp(h2 < 0.4 ? 3.2 * scat : -1.6 * scat, 0, pe);
            rx = (h2 - 0.5) * Math.PI * 1.4 * (1 - pr) * Math.min(1.5, scat);
            ry = (h3 - 0.5) * Math.PI * 1.4 * (1 - pr) * Math.min(1.5, scat);
            rz = (h1 - 0.5) * Math.PI * 1.0 * (1 - pr) * Math.min(1.5, scat) + (h1 - 0.5) * 1.6 * mess;
            a = clamp01((t - ti + 0.05) / 0.1);
            g = Math.max(g, 0.18 * (1 - pe));
            break;
          }
          case 'roll':
          case 'flip': {
            const ti = wStart - 0.03 + liw * 0.022;
            const p = ease.outCubic(clamp01((t - ti) / 0.28));
            if (u.kind === 'roll' && t < ti) return;
            if (u.kind === 'roll') {
              ry = lerp(0.6 * u.sigma, 0, p) * k;
              z = lerp(-0.8, 0, p);
              a = clamp01((t - ti) / 0.1);
            }
            g = Math.max(g, lerp(0.3, 0, clamp01((t - u.start + 0.1) / 0.25)));
            break;
          }
          case 'overlap': {
            const p = ease.outCubic(clamp01((t - wStart) / 0.16));
            if (t < wStart - 0.01) return;
            sc = lerp(1.12, 1, p);
            a = clamp01((t - wStart + 0.01) / 0.1);
            break;
          }
          default:
            break;
        }
      }
      // the shared letter of an "emerge": hidden in the old word once the new word has it
      if (nextKind === 'emerge' && nx) {
        if (li === nx.emergeFrom) {
          if (t >= nextStart - 0.03) return;
        } else {
          g = Math.max(g, 0.5 * smoothstep(nextStart - 0.32, nextStart - 0.02, t));
        }
      }
      // exit scatter: letters drift apart a little as the next word assembles
      if (nextKind === 'scatter' && t > nextStart - 0.05) {
        const e = ease.outCubic(clamp01((t - nextStart + 0.05) / 0.6));
        x += (h1 - 0.5) * u.s * 1.6 * e * k;
        y += (h2 - 0.5) * u.s * 1.2 * e * k;
        rz += (h3 - 0.5) * 0.8 * e * k;
      }
      // the letter spiral of a long-held word
      if (sp && !preview) {
        const ex = u.letters[sp.e].x * u.s;
        const shrink = lerp(1, 0.55, ease.outCubic(clamp01((t - sp.ts) / 0.22)));
        if (li <= sp.e) {
          sc *= shrink;
          x = ex - 0.15 * capH + (x - ex + 0.15 * capH) * shrink;
        }
        if (li < sp.e) {
          // the head shrinks into a small cluster by the spiral's foot
          const e = ease.inOutCubic(clamp01((t - sp.t0) / 0.5));
          sc *= lerp(1, 0.42, e);
          x = lerp(x, ex + (x - ex) * 0.42 - 0.12 * capH, e);
          y += -0.18 * capH * e;
          rz += 0.3 * e;
          g = Math.max(g, 0.35 * e);
          a *= 1 - 0.55 * e;
        } else if (li > sp.e) {
          // the tail hides during the spiral, then slams in from the camera over the spiral's foot
          const hideP = clamp01((t - sp.t0) / 0.12);
          if (t >= sp.t0 && t < sp.ts) {
            if (hideP >= 1) return;
            a *= 1 - hideP;
          } else if (t >= sp.ts) {
            const tailFirst = u.letters[sp.e + 1].x * u.s;
            const tailLast = u.letters[n - 1].x * u.s;
            const shift = ex - 0.15 * capH - (tailFirst + tailLast) / 2;
            const p = ease.outCubic(clamp01((t - sp.ts - (li - sp.e - 1) * 0.025) / 0.22));
            if (p <= 0) return;
            const pvx = ex - 0.15 * capH;
            const pvy = -0.55 * capH;
            const lx = (x + shift - pvx) * 1.3;
            const ly = (y - 0.25 * capH - pvy) * 1.3 + 0.3 * capH;
            const phi = -spiralRoll(u, t, k) * 0.85 - 0.32;
            x = pvx + lx * Math.cos(phi) - ly * Math.sin(phi);
            y = pvy + lx * Math.sin(phi) + ly * Math.cos(phi);
            sc *= 1.3;
            z += lerp(u.D * 0.62, 0, p);
            // land near upright on screen whatever the camera roll, with the reference's slight lean
            rz += lerp((h1 - 0.5) * 0.5, 0, p) + phi;
            a = Math.min(a, clamp01(p * 5));
          }
        }
      }
      if (a <= 0.004) return;
      const model = m4.chain(U, letterModel(x, y, z, rx, ry, rz, sc));
      out.push({ id: `${u.i}:${li}`, text: L.ch, model, size: u.s, grey: g, alpha: a * alpha, blur: 0, current: j === ai });
      // spiral copies of the echo letter: a fan / spiral staircase, newest biggest and brightest
      if (sp && li === sp.e && t >= sp.t0) {
        const shr = lerp(1, 0.55, ease.outCubic(clamp01((t - sp.ts) / 0.22)));
        const pivot: [number, number] = [ex0(u, sp.e) - 0.15 * capH, -capH * 0.55 * shr];
        const step = (sp.ts - sp.t0) / sp.n;
        const shown = Math.min(sp.n, Math.floor((t - sp.t0) / step) + 1);
        for (let c = 1; c <= shown; c++) {
          const tc = sp.t0 + (c - 1) * step;
          const pc = ease.outCubic(clamp01((t - tc) / 0.14));
          const phi = Math.PI / 2 - c * 0.32 * (0.7 + 0.3 * Math.min(k, 1.5));
          const r = capH * 0.62 * Math.pow(1.045, c) * shr;
          const scc = (0.55 + 0.05 * c) * lerp(0.6, 1, pc) * shr;
          const cx = pivot[0] + Math.cos(phi) * r;
          const cy = pivot[1] + Math.sin(phi) * r;
          const older = shown - c;
          const gc = clamp01(older * 0.1);
          const m = m4.chain(U, letterModel(cx, cy, 0.04 * c, 0, 0, phi - Math.PI / 2, scc));
          out.push({ id: `${u.i}:${li}:s${c}`, text: L.ch, model: m, size: u.s, grey: Math.max(grey, gc), alpha: alpha * clamp01(pc * 3) * (1 - clamp01(older * 0.07)), blur: 0, current: j === ai });
        }
      }
    });
  }
  return out;
}

// =================================================================================================
// Draw
// =================================================================================================

const IDENTITY_CAM: Camera = { pos: [0, 0, 0], target: [0, 0, -1], up: [0, 1, 0], fov: FOV, near: 0.05, far: 600 };

interface ViewQuad {
  q: SQuad;
  m: Mat4;
  depth: number;
}

function toView(quads: SQuad[], view: Mat4): ViewQuad[] {
  const out: ViewQuad[] = [];
  for (const q of quads) {
    const m = m4.mul(view, q.model);
    // corners of the letter box in view space (approx: em box with padding) to keep everything in front
    const hw = q.size * (measureEm(q.text, FONT) / 2 + 0.25);
    const hh = q.size * 1.0;
    let minD = Infinity;
    for (const [lx, ly] of [
      [-hw, hh],
      [hw, hh],
      [hw, -hh],
      [-hw, -hh],
    ]) {
      const z = m[2] * lx + m[6] * ly + m[14];
      minD = Math.min(minD, -z);
    }
    if (minD < 0.12) continue;
    out.push({ q, m, depth: -m[14] });
  }
  return out;
}

function screenPos(m: Mat4, H: number): [number, number] {
  const z = -m[14];
  const f = H / (2 * TAN * Math.max(0.05, z));
  return [m[12] * f, m[13] * f];
}

/** Paint one frame of typography v3. */
export function drawTypographyV3(f: TypographyFrame<TypographyV3Settings>): void {
  const { ctx, width: W, height: H, timeSec: t, colors } = f;
  const s = f.settings;
  fillBackground(ctx, W, H, colors.bg);
  if (f.backdrop) {
    ctx.save();
    ctx.globalAlpha = 0.35;
    try {
      ctx.drawImage(f.backdrop, 0, 0, W, H);
    } catch {
      /* not drawable yet */
    }
    ctx.restore();
  }
  useFont(s);
  const units = getPlan(f.words, s, W / Math.max(1, H)).units;
  if (!units.length) return;
  const glOk = !typoRenderOptions.forceCanvas2D && isTypoGlAvailable();
  const shutter = (s.motionBlur / 100) * 0.046;
  const depthK = s.depthFade / 100;
  // how many sub-frame samples: by how far things move on screen during the shutter
  const sampleAt = (ts: number) => {
    const a = anchorAt(units, ts, s);
    return { a, view: viewMatrix(a), quads: sceneAt(units, ts, s) };
  };
  const s0 = sampleAt(t);
  let N = 1;
  let shutterEff = shutter;
  if (shutter > 0.0005) {
    const s1 = sampleAt(t - shutter);
    const v0 = toView(s0.quads, s0.view);
    const v1 = new Map(toView(s1.quads, s1.view).map((v) => [v.q.id, v]));
    let maxD = 0;
    for (const v of v0) {
      const w = v1.get(v.q.id);
      if (!w) continue;
      const [x0, y0] = screenPos(v.m, H);
      const [x1, y1] = screenPos(w.m, H);
      // also the letter's far edge (rotation)
      const hw = v.q.size * 0.4;
      const ex0 = screenPos(m4.mul(v.m, m4.translate(hw, hw, 0)), H);
      const ex1 = screenPos(m4.mul(w.m, m4.translate(hw, hw, 0)), H);
      maxD = Math.max(maxD, Math.hypot(x0 - x1, y0 - y1), Math.hypot(ex0[0] - ex1[0], ex0[1] - ex1[1]));
    }
    const maxN = glOk ? (f.exporting ? 14 : 9) : 3;
    const stepPx = Math.max(2, H / 300);
    N = clamp(Math.ceil(maxD / stepPx) + 1, 1, maxN);
    // never let the samples separate into visible copies: shorten the shutter instead
    if (N > 1 && maxD / (N - 1) > stepPx * 1.5) shutterEff = shutter * ((N - 1) * stepPx * 1.5) / maxD;
  }
  const quads: TextQuad[] = [];
  const glow = s.glow > 0 ? { color: colors.accent, size: (s.glow / 100) * 0.5, alpha: 0.45 } : undefined;
  const extrude = s.extrude > 0 ? { depth: (s.extrude / 100) * 0.3, layers: f.exporting ? 14 : 10, color: mixHex(colors.text, colors.bg, 0.45), back: mixHex(colors.text, colors.bg, 0.85) } : undefined;
  for (let si = 0; si < N; si++) {
    const ts = N === 1 ? t : t - (shutterEff * si) / (N - 1);
    const smp = si === 0 ? s0 : sampleAt(ts);
    const focus = smp.a.D;
    const views = toView(smp.quads, smp.view);
    // draw order: sample 0 first (alpha 1), then sample k at 1/(k+1): an even average of all samples
    const order = si;
    const wgt = 1 / (order + 1);
    for (const v of views) {
      const q = v.q;
      const far = clamp01((v.depth - focus * 1.15) / (focus * 2.2));
      const near = clamp01((focus * 0.45 - v.depth) / (focus * 0.4));
      const g = clamp01(q.grey + far * 0.72 * depthK);
      const alphaDepth = 1 - smoothstep(focus * 2.5, focus * 5.5, v.depth) * (0.4 + 0.6 * depthK);
      quads.push({
        text: q.text,
        font: FONT,
        size: q.size,
        model: v.m,
        color: mixHex(colors.text, colors.bg, g),
        alpha: q.alpha * wgt * alphaDepth,
        blur: clamp01(far * 0.7 * depthK + near * 0.5),
        layer: order * 2,
        glow: q.current && glow && si === 0 ? glow : undefined,
        extrude: q.current && extrude ? extrude : undefined,
      });
    }
  }
  renderScene(ctx, quads, IDENTITY_CAM, W, H, { glows: Boolean(glow) });
  if (depthK > 0) vignette(ctx, W, H, 0.25 * depthK, colors.bg);
}

export const TYPOGRAPHY_V3: TypographyStyleModule<TypographyV3Settings> = {
  id: 'typography-v3',
  field: 'typographyV3',
  label: 'typography v3',
  defaults: TYPOGRAPHY_V3_DEFAULTS,
  combos: TYPOGRAPHY_V3_COMBOS,
  settings: typographyV3Settings,
  fontLoads: TYPOGRAPHY_V3_FONT_LOADS,
  effects: [
    { id: 'motionBlur', label: 'Motion blur', hint: 'Fast moves smear like a real camera shutter.', parts: [{ path: 'typographyV3.motionBlur', off: 0, on: 70 }] },
    { id: 'mirror', label: 'Mirror flip', hint: 'Next word hangs upside down under the word, then flips.', parts: [{ path: 'typographyV3.mirror', off: 0, on: 100 }] },
    { id: 'zoomThrough', label: 'Zoom through', hint: 'The camera flies through giant letters to the next word.', parts: [{ path: 'typographyV3.zoomThrough', off: 0, on: 100 }] },
    { id: 'spiral', label: 'Letter spiral', hint: 'Long words spin a letter into a spiral, then slam in.', parts: [{ path: 'typographyV3.spiral', off: 0, on: 100 }] },
    { id: 'depthFade', label: 'Depth fade', hint: 'Old and far letters turn grey, dark and soft.', parts: [{ path: 'typographyV3.depthFade', off: 0, on: 70 }] },
    { id: 'glow', label: 'Glow', hint: 'A soft glow around the words.', parts: [{ path: 'typographyV3.glow', off: 0, on: 60 }] },
    { id: 'extrude', label: '3D depth', hint: 'Letters get a solid extruded side.', parts: [{ path: 'typographyV3.extrude', off: 0, on: 70 }] },
  ],
  effectSettings: {
    motionBlur: [{ kind: 'slider', path: 'typographyV3.motionBlur', label: 'Shutter', min: 0, max: 100, unit: '%' }],
    mirror: [{ kind: 'slider', path: 'typographyV3.mirror', label: 'Amount', min: 0, max: 100, unit: '%' }],
    zoomThrough: [{ kind: 'slider', path: 'typographyV3.zoomThrough', label: 'Amount', min: 0, max: 100, unit: '%' }],
    spiral: [{ kind: 'slider', path: 'typographyV3.spiral', label: 'Copies', min: 0, max: 100, unit: '%' }],
    depthFade: [{ kind: 'slider', path: 'typographyV3.depthFade', label: 'Amount', min: 0, max: 100, unit: '%' }],
    glow: [{ kind: 'slider', path: 'typographyV3.glow', label: 'Amount', min: 0, max: 100, unit: '%' }],
    extrude: [{ kind: 'slider', path: 'typographyV3.extrude', label: 'Depth', min: 0, max: 100, unit: '%' }],
  },
  draw: drawTypographyV3,
};

/** The scene at t as plain data (letter ids, text, world matrix, grey, alpha): for tests and debugging. */
export function typographyV3Scene(words: readonly TypoWord[], s: TypographyV3Settings, t: number, aspect = 16 / 9): Array<{ id: string; text: string; model: number[]; grey: number; alpha: number }> {
  useFont(s);
  const units = getPlan(words, s, aspect).units;
  return sceneAt(units, t, s).map((q) => ({ id: q.id, text: q.text, model: Array.from(q.model), grey: q.grey, alpha: q.alpha }));
}
