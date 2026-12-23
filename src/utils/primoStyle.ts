/**
 * "primo v1" (CD case) style: pure settings, layout, timing and camera maths (no DOM), so it can be
 * unit tested. Drawing lives in primoCase.ts (cached case / disc / sticker bitmaps) and
 * primoRenderer.ts (the frame).
 *
 * Look, measured from the reference clip (1000032839, 1918 x 1080, 30 fps):
 * - pure black frame; condensed white sans lyrics (Arial Narrow), left aligned at x ~ 222 px,
 *   cap height 110 px (em ~155 px, a touch bolder), row pitch 175 px (1.13 em), block centred on y ~ 624 (baselines);
 *   a phrase builds word by word into up to 4 rows (~11 letters per row);
 * - a new word lands with a ~0.1 s horizontal smear; a new row re-centres the block with a fast
 *   (~0.1 s) vertical move and a strong vertical smear; a new phrase replaces the old one after a
 *   single smeared frame;
 * - a dark clear CD case (587 x 558 px at x 1025, y 276) on the right: disc centre (1334.5, 552.5),
 *   r 253, spinning clockwise at 6.83 rpm; white hub ring r 108..122, dark hub with rings; a sticker
 *   tab on its left; 4 screws;
 * - a handwritten watermark under the case, right aligned at x ~ 1603, baseline ~ 888;
 * - the whole frame moves on a 4.567 s camera loop (data/primoCamera.ts): scale 0.987..1.041,
 *   rotation -0.68..+1.18 deg, shift about 19 x 16 px;
 * - intro: a glowing ring grows from the centre (11 frames), white flash with a scan bar, then the
 *   frame; the outro plays it backwards.
 * Every setting is nested in ONE style field (`style.primo`) for the Firestore 80-key style cap.
 */
import type { LyricLine, LyricStyleConfig, TextCaseMode } from '../types/studio';
import {
  PRIMO_CAM_DX,
  PRIMO_CAM_DY,
  PRIMO_CAM_PERIOD_SEC,
  PRIMO_CAM_PIVOT,
  PRIMO_CAM_ROT_DEG,
  PRIMO_CAM_SCALE,
  PRIMO_CAM_T0,
} from '../data/primoCamera';
import { CD_SIZE_MAX, CD_SIZE_MIN, cdFrameLayout, type CdDesign } from './cdLayout';

// ---- Settings ------------------------------------------------------------------------------------

export type PrimoReveal = 'smear' | 'fade' | 'type';
export type PrimoWmFont = 'hand' | 'narrow';
export type PrimoSpinDir = 'cw' | 'ccw';
export type PrimoCaseLook = 'dark' | 'clear';

export interface PrimoSettings {
  v: number;
  // lyrics
  textColor: string;
  /** Letter case of the lyrics (this style's own; 'none' = as written, the look before it existed). */
  textCase: TextCaseMode;
  /** Lyric size in design px (em) at 1080p. */
  textSize: number;
  /** Horizontal squeeze / stretch of the lyric font, percent. */
  textWidth: number;
  /** Extra stroke weight on the letters, design px (the reference reads a touch bolder than plain Arial Narrow). */
  weight: number;
  /** Row pitch as a multiple of the em. */
  lineSpacing: number;
  /** Letters per row before wrapping (0 = width only). */
  maxChars: number;
  /** Rows shown at once; a longer phrase continues on a fresh block. */
  maxRows: number;
  /** Lyric block left edge / vertical shift, design px. */
  textX: number;
  textY: number;
  reveal: PrimoReveal;
  /** Word landing time, ms. */
  revealMs: number;
  /** Block slides to stay centred when a row is added (reference). Off: rows stack from the top. */
  recentre: boolean;
  /** 0..100 vertical smear while the block moves / swaps. */
  vSmear: number;
  /** 0..100 horizontal smear on a landing word. */
  hSmear: number;
  /** Seconds a phrase stays after its last word when nothing follows. */
  holdSec: number;
  // disc
  spinRpm: number;
  spinDir: PrimoSpinDir;
  /** Picture in black and white (reference). */
  mono: boolean;
  /** Picture contrast / brightness, percent. */
  contrast: number;
  brightness: number;
  /** Zoom of the picture on the disc, percent. */
  picZoom: number;
  // case
  caseLook: PrimoCaseLook;
  /**
   * CD size: the case's height as a percent of the frame height (51.7 = the reference, in every
   * aspect ratio). Replaces the old `caseSize` (a percent of a design scale that shrank with the
   * frame, and that saved projects could hold at its 50 % floor), which is no longer read.
   */
  cdSize: number;
  /** Legacy (pre-cdSize) case size; kept only so old saves round-trip. Not used for layout. */
  caseSize: number;
  /** Case position offset, design px. */
  caseX: number;
  caseY: number;
  /** Case body brightness, percent. */
  caseTone: number;
  screws: boolean;
  sticker: boolean;
  stickerTop: string;
  stickerMid: string;
  stickerBottom: string;
  // camera
  camera: boolean;
  /** Camera move amount and speed, percent (100 = reference). */
  camAmount: number;
  camSpeed: number;
  /** 0..100 motion blur on the camera move. */
  motionBlur: number;
  /** Camera glow (0-100, 50 = riri v1's reference strength): the case and lyrics bloom on each camera move. */
  camGlow: number;
  /** 0..100 steady halo on the lyrics that swells with the camera glow. */
  textGlow: number;
  // watermark
  wmText: string;
  /** Draw the watermark at all (blank text draws the creator handle; switch this off to hide it). */
  wmShow: boolean;
  wmFont: PrimoWmFont;
  wmSize: number;
  wmOpacity: number;
  wmColor: string;
  // frame
  bgColor: string;
  intro: boolean;
  /** Dedicated CD image (asset id of a photo stored on this device), printed on the spinning disc. '' = none (falls back, see cdImage.ts). */
  cdImageId: string;
}

export const PRIMO_DEFAULTS: PrimoSettings = {
  v: 2,
  textColor: '#FFFFFF',
  textCase: 'none',
  textSize: 155,
  textWidth: 100,
  weight: 2,
  lineSpacing: 1.13,
  maxChars: 11,
  maxRows: 4,
  textX: 222,
  textY: 0,
  reveal: 'smear',
  revealMs: 100,
  recentre: true,
  vSmear: 100,
  hSmear: 100,
  holdSec: 1.5,
  spinRpm: 6.8,
  spinDir: 'cw',
  mono: true,
  contrast: 135,
  brightness: 100,
  picZoom: 100,
  caseLook: 'dark',
  cdSize: 51.7,
  caseSize: 100,
  caseX: 0,
  caseY: 0,
  caseTone: 100,
  screws: true,
  sticker: true,
  stickerTop: 'PARENTAL',
  stickerMid: 'ADVISORY',
  stickerBottom: 'EXPLICIT CONTENT',
  camera: true,
  camAmount: 100,
  camSpeed: 100,
  motionBlur: 0,
  camGlow: 50,
  textGlow: 60,
  wmText: '',
  wmShow: true,
  wmFont: 'hand',
  wmSize: 100,
  wmOpacity: 100,
  wmColor: '#FFFFFF',
  bgColor: '#000000',
  intro: true,
  cdImageId: '',
};

const num = (v: unknown, d: number, lo: number, hi: number) => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : d;
  return Math.max(lo, Math.min(hi, n));
};
const hex = (v: unknown, d: string) => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v.toUpperCase() : d);
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
const str = (v: unknown, d: string, max = 40) => (typeof v === 'string' ? v.slice(0, max) : d);
function pick<T extends string>(v: unknown, opts: readonly T[], d: T): T {
  return typeof v === 'string' && (opts as readonly string[]).includes(v) ? (v as T) : d;
}

/** Normalised settings (every field present and in range) from any saved / partial object. */
export function normalizePrimo(raw: unknown): PrimoSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = PRIMO_DEFAULTS;
  // v1 saves could hold a lyric size far under the reference (the text read tiny next to the CD):
  // they come back up to the reference size once; bigger sizes are kept
  const pre2 = !(typeof r.v === 'number' && r.v >= 2);
  const size = num(r.textSize, d.textSize, 60, 260);
  return {
    v: 2,
    textColor: hex(r.textColor, d.textColor),
    textCase: pick(r.textCase, ['none', 'lower', 'upper', 'title'] as const, d.textCase),
    textSize: pre2 ? Math.max(size, d.textSize) : size,
    textWidth: num(r.textWidth, d.textWidth, 60, 140),
    weight: num(r.weight, d.weight, 0, 8),
    lineSpacing: num(r.lineSpacing, d.lineSpacing, 0.85, 1.8),
    maxChars: Math.round(num(r.maxChars, d.maxChars, 0, 40)),
    maxRows: Math.round(num(r.maxRows, d.maxRows, 1, 6)),
    textX: num(r.textX, d.textX, 0, 900),
    textY: num(r.textY, d.textY, -400, 400),
    reveal: pick(r.reveal, ['smear', 'fade', 'type'] as const, d.reveal),
    revealMs: num(r.revealMs, d.revealMs, 0, 600),
    recentre: bool(r.recentre, d.recentre),
    vSmear: num(r.vSmear, d.vSmear, 0, 100),
    hSmear: num(r.hSmear, d.hSmear, 0, 100),
    holdSec: num(r.holdSec, d.holdSec, 0.2, 6),
    spinRpm: num(r.spinRpm, d.spinRpm, 0, 40),
    spinDir: pick(r.spinDir, ['cw', 'ccw'] as const, d.spinDir),
    mono: bool(r.mono, d.mono),
    contrast: num(r.contrast, d.contrast, 50, 250),
    brightness: num(r.brightness, d.brightness, 40, 180),
    picZoom: num(r.picZoom, d.picZoom, 100, 250),
    caseLook: pick(r.caseLook, ['dark', 'clear'] as const, d.caseLook),
    cdSize: num(r.cdSize, d.cdSize, CD_SIZE_MIN, CD_SIZE_MAX),
    caseSize: num(r.caseSize, d.caseSize, 50, 150),
    caseX: num(r.caseX, d.caseX, -600, 600),
    caseY: num(r.caseY, d.caseY, -400, 400),
    caseTone: num(r.caseTone, d.caseTone, 30, 300),
    screws: bool(r.screws, d.screws),
    sticker: bool(r.sticker, d.sticker),
    stickerTop: str(r.stickerTop, d.stickerTop, 24),
    stickerMid: str(r.stickerMid, d.stickerMid, 16),
    stickerBottom: str(r.stickerBottom, d.stickerBottom, 28),
    camera: bool(r.camera, d.camera),
    camAmount: num(r.camAmount, d.camAmount, 0, 300),
    camSpeed: num(r.camSpeed, d.camSpeed, 25, 300),
    motionBlur: num(r.motionBlur, d.motionBlur, 0, 100),
    camGlow: num(r.camGlow, d.camGlow, 0, 100),
    textGlow: num(r.textGlow, d.textGlow, 0, 100),
    wmText: str(r.wmText, d.wmText, 40),
    wmShow: bool(r.wmShow, d.wmShow),
    wmFont: pick(r.wmFont, ['hand', 'narrow'] as const, d.wmFont),
    wmSize: num(r.wmSize, d.wmSize, 40, 250),
    wmOpacity: num(r.wmOpacity, d.wmOpacity, 10, 100),
    wmColor: hex(r.wmColor, d.wmColor),
    bgColor: hex(r.bgColor, d.bgColor),
    intro: bool(r.intro, d.intro),
    cdImageId: str(r.cdImageId, d.cdImageId, 80),
  };
}

export function primoSettings(style: Pick<LyricStyleConfig, 'primo'> | null | undefined): PrimoSettings {
  return normalizePrimo(style?.primo);
}

// ---- Design geometry (design px, 1920 x 1080, measured at the camera's rest pose) --------------

export const PRIMO_DESIGN_W = 1920;
export const PRIMO_DESIGN_H = 1080;
/** Case body. */
export const PRIMO_CASE = { x: 1025, y: 276, w: 587, h: 558, r: 9 };
/** Disc centre / radius, and its parts (radii). */
export const PRIMO_DISC = { cx: 1334.5, cy: 552.5, r: 253, picIn: 122, ringIn: 108, hole: 11 };
/** Screws (centres). */
export const PRIMO_SCREWS: Array<[number, number]> = [
  [1075, 286],
  [1562, 290],
  [1068, 804],
  [1544, 763],
];
/** Sticker tab and its label. */
export const PRIMO_STICKER = { x: 1048, y: 478, w: 212, h: 160, labelX: 1056, labelY: 487, labelW: 192, labelH: 138, rotDeg: -2.2 };
/** Watermark: right edge and baseline (design px), em size. */
export const PRIMO_WM = { right: 1603, baseline: 884, em: 74 };
/** Lyric block: baselines are centred on this y. */
export const PRIMO_TEXT_CENTRE_Y = 624;
/** Widest row before wrapping, as em (a safety net under the letter limit). */
export const PRIMO_TEXT_MAX_W = 760;

// ---- Frame layout --------------------------------------------------------------------------------

export interface PrimoLayout {
  /** Frame px per design px. */
  s: number;
  /** Frame position of design (0, 0). */
  ox: number;
  oy: number;
  /** Case group: offset (design px) and scale about the case centre. */
  caseDX: number;
  caseDY: number;
  caseK: number;
  /** Lyric block offset (design px). */
  textDX: number;
  textDY: number;
  /** Widest lyric row (design px). */
  maxRowW: number;
  /** Camera pivot (design px). */
  pivotX: number;
  pivotY: number;
  portrait: boolean;
}

export const PRIMO_CASE_CX = PRIMO_CASE.x + PRIMO_CASE.w / 2;
export const PRIMO_CASE_CY = PRIMO_CASE.y + PRIMO_CASE.h / 2;

/** primo's measured geometry for the shared CD layout (cdLayout.ts). */
export const PRIMO_CD_DESIGN: CdDesign = {
  caseW: PRIMO_CASE.w,
  caseH: PRIMO_CASE.h,
  caseCy: PRIMO_CASE_CY,
  caseRight: PRIMO_CASE.x + PRIMO_CASE.w,
  textLeft: PRIMO_DEFAULTS.textX,
  textCy: PRIMO_TEXT_CENTRE_Y,
  gap: 60,
  // the handwritten watermark hangs ~75 px under the case
  wmBelow: 80,
  // three rows: two pitches + one em
  textBlockH: 2 * 175 + 155,
  // the lyrics stay at (nearly) the reference size whatever the CD size: a bigger case makes them
  // wrap into shorter rows instead of shrinking to a sliver
  minTextScale: 0.75,
};

/**
 * Maps the measured design onto any frame. The case is sized from the frame (`cdSize` = its height
 * as a percent of the frame height; 51.7 = the reference), so it is the same share of the frame in
 * 16:9, 4:3, 1:1, 4:5 and 9:16; 16:9 at the default is the reference exactly. Square and wider
 * frames keep the lyrics on the left (smaller where the frame is narrower); portrait stacks the
 * case above the lyrics (cdLayout.ts).
 */
export function primoLayout(width: number, height: number, ps: PrimoSettings = PRIMO_DEFAULTS): PrimoLayout {
  const f = cdFrameLayout(width, height, PRIMO_CD_DESIGN, ps.cdSize / 100, ps.wmText.trim().length > 0);
  const s = f.s;
  // design (0, 0) sits at the frame's top-left; everything below is in design px (frame px / s)
  const caseK = f.caseH / (PRIMO_CASE.h * s);
  const caseDX = f.caseCx / s - PRIMO_CASE_CX + ps.caseX;
  const caseDY = f.caseCy / s - PRIMO_CASE_CY + ps.caseY;
  const textDX = f.textLeft / s - PRIMO_DEFAULTS.textX;
  const textDY = f.textCy / s - PRIMO_TEXT_CENTRE_Y + ps.textY;
  const left = ps.textX + textDX;
  const caseLeft = PRIMO_CASE_CX + caseDX - (PRIMO_CASE.w * caseK) / 2;
  const right = f.portrait ? f.textRight / s : Math.min(f.textRight / s, caseLeft - PRIMO_CD_DESIGN.gap);
  return {
    s,
    ox: 0,
    oy: 0,
    caseDX,
    caseDY,
    caseK,
    textDX,
    textDY,
    maxRowW: Math.max(200, right - left),
    pivotX: (width * (PRIMO_CAM_PIVOT.x / PRIMO_DESIGN_W)) / s,
    pivotY: (height * (PRIMO_CAM_PIVOT.y / PRIMO_DESIGN_H)) / s,
    portrait: f.portrait,
  };
}

// ---- Camera -------------------------------------------------------------------------------------

export interface PrimoCamera {
  scale: number;
  /** Radians, clockwise on screen. */
  rot: number;
  dx: number;
  dy: number;
}

export const PRIMO_REST: PrimoCamera = { scale: 1, rot: 0, dx: 0, dy: 0 };

/** Camera pose at media time t (looped measured curve, Catmull-Rom between samples). */
export function primoCamera(t: number, ps: PrimoSettings = PRIMO_DEFAULTS): PrimoCamera {
  if (!ps.camera || ps.camAmount <= 0 || !Number.isFinite(t)) return PRIMO_REST;
  const n = PRIMO_CAM_SCALE.length;
  const speed = ps.camSpeed / 100;
  let f = (((t - PRIMO_CAM_T0) * speed) / PRIMO_CAM_PERIOD_SEC) * n;
  f = ((f % n) + n) % n;
  const i = Math.floor(f);
  const u = f - i;
  const at = (a: number[], j: number) => a[((j % n) + n) % n];
  const cr = (a: number[]) => {
    const p0 = at(a, i - 1);
    const p1 = at(a, i);
    const p2 = at(a, i + 1);
    const p3 = at(a, i + 2);
    return 0.5 * (2 * p1 + (-p0 + p2) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u * u + (-p0 + 3 * p1 - 3 * p2 + p3) * u * u * u);
  };
  const amt = ps.camAmount / 100;
  return {
    scale: 1 + (cr(PRIMO_CAM_SCALE) - 1) * amt,
    rot: ((cr(PRIMO_CAM_ROT_DEG) * Math.PI) / 180) * amt,
    dx: cr(PRIMO_CAM_DX) * amt,
    dy: cr(PRIMO_CAM_DY) * amt,
  };
}

// ---- Camera glow (the riri v1 effect, on primo's camera) ------------------------------------------

/** Lever arm (design px) that turns scale / rotation change into edge speed, as riri v1. */
export const PRIMO_MOTION_RADIUS = 300;
/** Camera speed below which nothing glows, and at which the glow is full (design px / s). */
export const PRIMO_GLOW_FLOOR_VEL = 25;
export const PRIMO_GLOW_FULL_VEL = 160;
/** Release (s), peak-hold step (s) and taps: the same envelope as riri v1 (ririGlowEnvelope). */
export const PRIMO_GLOW_RELEASE_SEC = 0.08;
export const PRIMO_GLOW_STEP_SEC = 0.02;
export const PRIMO_GLOW_TAPS = 12;

/** Camera speed at t (design px / s at the case's edge). */
export function primoCameraVelocity(t: number, ps: PrimoSettings = PRIMO_DEFAULTS, h = 0.01): number {
  const a = primoCamera(Math.max(0, t - h), ps);
  const b = primoCamera(t + h, ps);
  const dt = t - h < 0 ? t + h : 2 * h;
  const drift = Math.hypot(b.dx - a.dx, b.dy - a.dy);
  const zoom = Math.abs(b.scale - a.scale) * PRIMO_MOTION_RADIUS;
  const tilt = Math.abs(b.rot - a.rot) * PRIMO_MOTION_RADIUS;
  return (drift + zoom + tilt) / Math.max(1e-6, dt);
}

/**
 * 0..1 glow envelope at t, exactly riri v1's: rises at once with the camera's speed (sqrt response)
 * and decays over ~0.08 s once it slows; a pure function of t (peak hold over the last frames), so
 * preview and export agree. primo's loop has a fast move every ~1.1 s, so it pulses with each one.
 */
export function primoGlowEnvelope(t: number, ps: PrimoSettings = PRIMO_DEFAULTS): number {
  if (!ps.camera || ps.camAmount <= 0) return 0;
  let e = 0;
  for (let j = 0; j < PRIMO_GLOW_TAPS; j++) {
    const tj = t - j * PRIMO_GLOW_STEP_SEC;
    if (tj < 0) break;
    const decay = Math.exp(-(j * PRIMO_GLOW_STEP_SEC) / PRIMO_GLOW_RELEASE_SEC);
    if (decay <= e) break;
    const v = Math.max(0, primoCameraVelocity(tj, ps) - PRIMO_GLOW_FLOOR_VEL) / (PRIMO_GLOW_FULL_VEL - PRIMO_GLOW_FLOOR_VEL);
    e = Math.max(e, Math.sqrt(Math.min(1, v)) * decay);
  }
  return e;
}

/** Glow strength for the frame: the slider (50 = reference) times the envelope; 0..2. */
export function primoGlowAmount(ps: Pick<PrimoSettings, 'camGlow'>, envelope: number): number {
  return (Math.max(0, Math.min(100, ps.camGlow)) / 50) * Math.max(0, Math.min(1, envelope));
}

/** Disc angle (radians, + = clockwise) at time t. */
export function primoDiscAngle(t: number, ps: PrimoSettings = PRIMO_DEFAULTS): number {
  if (!Number.isFinite(t)) return 0;
  const a = (t * ps.spinRpm * Math.PI * 2) / 60;
  return ps.spinDir === 'ccw' ? -a : a;
}

// ---- Intro / outro -------------------------------------------------------------------------------

/** Ring radius (px at 1080p) per frame at 30 fps, measured (frames 1..12 of the reference). */
const RING_R = [14, 15, 17, 24, 32, 45, 62, 85, 115, 153, 226, 400];
export const PRIMO_INTRO_RING_END = 11 / 30;
export const PRIMO_INTRO_FLASH_END = 13 / 30;
export const PRIMO_INTRO_END = 15 / 30;

export interface PrimoIntroState {
  /** 0..1 how much of the normal frame is visible. */
  content: number;
  /** Ring radius as a fraction of the frame height (0 = none). */
  ringR: number;
  /** 0..1 white flash. */
  white: number;
  /** Scan bar strength 0..1 and height (fraction of frame height). */
  bar: number;
  barH: number;
  /** 0..1 white glow leaving from the frame edges right after the flash. */
  edgeGlow: number;
  /** Scan bar centre as a fraction of the frame height. */
  barY: number;
}

const NO_INTRO: PrimoIntroState = { content: 1, ringR: 0, white: 0, bar: 0, barH: 0, edgeGlow: 0, barY: 0.5 };

export function primoIntroAt(u: number): PrimoIntroState {
  if (!(u >= 0) || u >= PRIMO_INTRO_END) return NO_INTRO;
  if (u < PRIMO_INTRO_RING_END) {
    const f = u * 30;
    const i = Math.min(RING_R.length - 2, Math.floor(f));
    const k = f - i;
    const r = Math.exp(Math.log(RING_R[i]) * (1 - k) + Math.log(RING_R[i + 1]) * k);
    return { content: 0, ringR: r / 1080, white: 0, bar: 0, barH: 0, edgeGlow: 0, barY: 0.5 };
  }
  if (u < PRIMO_INTRO_FLASH_END) {
    const k = (u - PRIMO_INTRO_RING_END) / (PRIMO_INTRO_FLASH_END - PRIMO_INTRO_RING_END);
    // the glow outside the ring floods to white (white = how much of the outside), the core stays dark
    return { content: 0, ringR: (400 + 700 * k) / 1080, white: 0.8 + 0.2 * k, bar: 1, barH: 0.2 - 0.04 * k, edgeGlow: 0, barY: 0.5 };
  }
  const k = (u - PRIMO_INTRO_FLASH_END) / (PRIMO_INTRO_END - PRIMO_INTRO_FLASH_END);
  const ease = 1 - Math.pow(1 - k, 2);
  return {
    content: Math.min(1, 0.3 + 0.7 * ease),
    ringR: 0,
    white: 0,
    bar: Math.max(0, 1 - k),
    barH: 0.12 - 0.07 * ease,
    edgeGlow: Math.max(0, 1 - ease),
    barY: 0.5 + 0.12 * ease,
  };
}

/** Intro at the start, the same backwards at the end (when enabled and the song is long enough). */
export function primoIntro(t: number, durationSec: number | undefined, enabled: boolean): PrimoIntroState {
  if (!enabled || !Number.isFinite(t)) return NO_INTRO;
  if (t < PRIMO_INTRO_END) return primoIntroAt(Math.max(0, t));
  if (durationSec && durationSec > 2 * PRIMO_INTRO_END + 0.5 && t > durationSec - PRIMO_INTRO_END) {
    return primoIntroAt(Math.max(0, durationSec - t));
  }
  return NO_INTRO;
}

// ---- Lyrics ---------------------------------------------------------------------------------------

export interface PrimoWord {
  text: string;
  start: number;
  end: number;
  /** When the voice ends the word (display hold aside): syllable steps follow it. */
  sungEnd?: number;
}

export function primoWords(line: LyricLine | null | undefined): PrimoWord[] {
  if (!line) return [];
  const safeStart = Number.isFinite(line.start) ? line.start : 0;
  const safeEnd = Number.isFinite(line.end) && line.end > safeStart ? line.end : safeStart + 0.5;
  const ws = (Array.isArray(line.words) ? line.words : []).filter(
    (w) => w && String(w.text || '').trim().length > 0 && Number.isFinite(w.start) && Number.isFinite(w.end)
  );
  if (ws.length > 0) {
    return ws.map((w) => ({ text: String(w.text).trim(), start: w.start, end: Math.max(w.start, w.end), sungEnd: Math.max(w.start, Number.isFinite(w.sungEnd) ? (w.sungEnd as number) : w.end) }));
  }
  const parts = String(line.text || '').split(/\s+/).filter(Boolean);
  const span = Math.max(0.05, safeEnd - safeStart) / Math.max(1, parts.length);
  return parts.map((text, i) => ({ text, start: safeStart + i * span, end: safeStart + (i + 1) * span }));
}

/**
 * Greedy rows: a word joins the current row while the row stays within `maxChars` letters
 * (spaces counted; 0 = no limit) and `maxW` px. A word that is too long alone gets its own row.
 * Returns word indices per row.
 */
export function primoRows(words: string[], widths: number[], spaceW: number, maxChars: number, maxW: number): number[][] {
  const rows: number[][] = [];
  let cur: number[] = [];
  let chars = 0;
  let w = 0;
  words.forEach((word, i) => {
    const len = Array.from(word).length;
    const ww = widths[i] ?? 0;
    if (cur.length > 0) {
      const nChars = chars + 1 + len;
      const nW = w + spaceW + ww;
      if ((maxChars > 0 && nChars > maxChars) || nW > maxW) {
        rows.push(cur);
        cur = [i];
        chars = len;
        w = ww;
        return;
      }
      cur.push(i);
      chars = nChars;
      w = nW;
      return;
    }
    cur = [i];
    chars = len;
    w = ww;
  });
  if (cur.length) rows.push(cur);
  return rows;
}

/** Baseline of row i of n visible rows, centred on `centre`. */
export function primoRowBaseline(i: number, n: number, pitch: number, centre = PRIMO_TEXT_CENTRE_Y): number {
  return centre + (i - (n - 1) / 2) * pitch;
}

/** Block move when a row is added / phrase swaps. */
export const PRIMO_SHIFT_SEC = 0.12;
/** Single smeared frame of the outgoing phrase. */
export const PRIMO_SWAP_SEC = 0.05;

export function primoShiftProgress(t: number, t0: number): number {
  const k = Math.max(0, Math.min(1, (t - t0) / PRIMO_SHIFT_SEC));
  return 1 - Math.pow(1 - k, 2);
}

export interface PrimoWordState {
  alpha: number;
  /** 0..1 horizontal smear strength. */
  smear: number;
  /** Offset in em (lands from the right). */
  offsetEm: number;
}

/** Reveal of a word `age` s after it starts (null = not yet). */
export function primoWordReveal(age: number, ps: PrimoSettings = PRIMO_DEFAULTS): PrimoWordState | null {
  if (!(age >= 0)) return null;
  const dur = ps.revealMs / 1000;
  if (ps.reveal === 'type' || dur <= 0) return { alpha: 1, smear: 0, offsetEm: 0 };
  const k = Math.min(1, age / dur);
  const ease = 1 - Math.pow(1 - k, 3);
  if (ps.reveal === 'fade') return { alpha: ease, smear: 0, offsetEm: 0 };
  return { alpha: 0.35 + 0.65 * ease, smear: (1 - ease) * (ps.hSmear / 100), offsetEm: 0.1 * (1 - ease) * (ps.hSmear / 100) };
}

export interface PrimoPhraseWindow {
  /** Lyric line shown (-1 none). */
  lineIndex: number;
  /** Outgoing line during a swap (-1 none), and its 0..1 exit progress. */
  prevIndex: number;
  prevExit: number;
  /** 0..1 fade when the block leaves on its own. */
  fadeOut: number;
}

function lineStart(l: LyricLine): number {
  const ws = primoWords(l).map((w) => w.start);
  const base = Number.isFinite(l?.start) ? l.start : Infinity;
  return ws.length ? Math.min(base, ...ws) : base;
}
function lineEnd(l: LyricLine): number {
  const ws = primoWords(l).map((w) => w.end);
  const base = Number.isFinite(l?.end) ? l.end : Number.isFinite(l?.start) ? l.start + 0.5 : 0.5;
  return ws.length ? Math.max(base, ...ws) : base;
}

/** Which phrase is on screen at time t. */
export function findPrimoPhrase(lines: LyricLine[], t: number, holdSec = PRIMO_DEFAULTS.holdSec): PrimoPhraseWindow {
  const out: PrimoPhraseWindow = { lineIndex: -1, prevIndex: -1, prevExit: 0, fadeOut: 0 };
  if (!Array.isArray(lines) || lines.length === 0 || !Number.isFinite(t)) return out;
  let cur = -1;
  let curStart = -Infinity;
  let prev = -1;
  let nextStart = Infinity;
  for (let i = 0; i < lines.length; i++) {
    const s = lineStart(lines[i]);
    if (!Number.isFinite(s)) continue;
    if (s <= t) {
      if (s >= curStart) {
        prev = cur;
        cur = i;
        curStart = s;
      }
    } else if (s < nextStart) nextStart = s;
  }
  if (cur < 0) return out;
  const holdUntil = Math.min(nextStart, lineEnd(lines[cur]) + holdSec);
  if (t < holdUntil) out.lineIndex = cur;
  else if (t < holdUntil + PRIMO_SHIFT_SEC && nextStart > holdUntil + 0.001) {
    out.lineIndex = cur;
    out.fadeOut = (t - holdUntil) / PRIMO_SHIFT_SEC;
  }
  if (out.lineIndex === cur && prev >= 0 && t - curStart < PRIMO_SWAP_SEC) {
    if (lineEnd(lines[prev]) + holdSec >= curStart - 0.001) {
      out.prevIndex = prev;
      out.prevExit = (t - curStart) / PRIMO_SWAP_SEC;
    }
  }
  return out;
}
