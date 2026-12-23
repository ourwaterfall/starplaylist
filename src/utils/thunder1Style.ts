/**
 * "thunderclouds v1" (night drive + CD case) style: pure settings, layout, timing and camera maths
 * (no DOM), so it can be unit tested. Drawing lives in thunder1Case.ts (cached case / disc /
 * sticker bitmaps) and thunder1Renderer.ts (the frame).
 *
 * Look, measured frame by frame from the six reference clips (1000032840 .. 1000032845,
 * 1280 x 720, 30 fps; numbers below are design px at 1920 x 1080 = 1.5x the clips):
 * - a dark navy night-drive video fills the frame (mean RGB ~ 6 / 10 / 17, highlights ~ 30);
 * - white glowing lyrics on the left (Roboto Condensed Italic in 4 of 6 clips; a brush-script
 *   bold and a rounded geometric bold in the others), left edge x ~ 300, rows 166 px apart,
 *   the whole phrase's rows centred on y ~ 582 from its first word (rows never move);
 *   each word fades in over ~5 frames (0.17 s), the phrase cuts out when the next one starts;
 * - a CD case on the right: body 596 x 582 at (1167, 225), disc centre (1485, 510), r 262,
 *   spinning clockwise at 9.4 rpm (19.4 rpm in two clips); six case looks across the clips;
 * - a handwritten handle under the case, centred on x ~ 1447, baseline ~ 910, with a glow;
 * - the case + handle "breathe": a triangle zoom between 0.875x and 1.03x about (1575, 546),
 *   each cycle a little faster than the last (clip 1000032840: 4.8 s, 4.3 s, 3.8 s, 3.5 s ...); the
 *   model (first cycle + speed-up) fits the tracked zoom of each clip to 0.6-0.8 % rms (clip 42: 4 %);
 * - a smooth hand-held shake (+-9 px) moves the lyrics and the case together (data/thunder1Camera.ts);
 * - intro: black, a glowing ring grows from the centre, white flash with a scan bar, then the frame
 *   (the background fades up over 0.3 s); the end fades to black.
 * Every setting is nested in ONE style field (`style.thunder1`) for the Firestore 80-key style cap.
 */
import type { LyricLine, LyricStyleConfig, TextCaseMode } from '../types/studio';
import { THUNDER1_SHAKE_FPS, THUNDER1_SHAKE_X, THUNDER1_SHAKE_Y } from '../data/thunder1Camera';
import { ARIAL_NARROW_STACK } from './fonts';
import { sanitizeClips, type OurClip } from './ourplaylistStyle';
import { CD_SIZE_MAX, CD_SIZE_MIN, cdFrameLayout, type CdDesign } from './cdLayout';

// ---- Settings ------------------------------------------------------------------------------------

export type Thunder1Case = 'smoke' | 'chrome' | 'outline' | 'gold' | 'amethyst' | 'frost';
export type Thunder1Sticker = 'label' | 'advisory' | 'none';
export type Thunder1Font = 'cond' | 'brush' | 'round';
export type Thunder1Align = 'left' | 'center';
/** 'video' = the user's own background (uploaded clip / photo, else the imported video, else black). */
export type Thunder1Bg = 'video' | 'solid';
export type Thunder1SpinDir = 'cw' | 'ccw';
export type Thunder1Look = 'v2' | 'v3' | 'v4' | 'v5' | 'v6' | 'v7';

export interface Thunder1Settings {
  v: 1;
  /** Last look preset applied (reference clip it copies); informational. */
  look: Thunder1Look;
  // lyrics
  font: Thunder1Font;
  textColor: string;
  /** Letter case of the lyrics (this style's own; 'none' = as written, the look before it existed). */
  textCase: TextCaseMode;
  /** Lyric em size, design px at 1080p. */
  textSize: number;
  /** Row pitch as a multiple of the em. */
  lineSpacing: number;
  /** Letters per row before wrapping (0 = width only). */
  maxChars: number;
  /** Widest row, design px. */
  maxWidth: number;
  maxRows: number;
  align: Thunder1Align;
  /** Left edge (left aligned) or centre (centred), design px. */
  textX: number;
  /** Vertical centre of the rows (mean baseline), design px. */
  textY: number;
  /** Glow strength percent (0 = none, 100 = reference). */
  glow: number;
  glowColor: string;
  /** Word fade-in, ms. */
  revealMs: number;
  /** Seconds a phrase stays after its last word when nothing follows. */
  holdSec: number;
  // disc
  spinRpm: number;
  spinDir: Thunder1SpinDir;
  mono: boolean;
  contrast: number;
  brightness: number;
  picZoom: number;
  // case
  caseLook: Thunder1Case;
  /** Case accent colour; '' = the look's own colour. */
  caseColor: string;
  /**
   * CD size: the case's height as a percent of the frame height at the zoom's 1.0 pose (53.9 = the
   * references, in every aspect ratio). Replaces `caseSize`, which is no longer read.
   */
  cdSize: number;
  /** Legacy (pre-cdSize) case size; kept only so old saves round-trip. Not used for layout. */
  caseSize: number;
  caseX: number;
  caseY: number;
  sticker: Thunder1Sticker;
  /** First line of the label sticker (blank = plain bars). */
  stickerText: string;
  // motion
  zoom: boolean;
  /** Zoom range, percent of the design size. */
  zoomMin: number;
  zoomMax: number;
  /** First zoom cycle, seconds. */
  zoomPeriod: number;
  /** 0..100 how much each cycle speeds up (0 = steady). */
  zoomSpeedUp: number;
  /** Shake amount / speed, percent (100 = reference). */
  shake: number;
  shakeSpeed: number;
  /** Text motion, percent (100 = reference): the lyrics breathe with the case zoom and drift. */
  textMotion: number;
  // background
  bgMode: Thunder1Bg;
  /** The user's own background (one video or photo, stored on the device). */
  clips: OurClip[];
  /** Video brightness / colour, percent. */
  bgBrightness: number;
  bgSaturation: number;
  bgTint: string;
  bgColor: string;
  // watermark
  wmText: string;
  /** Draw the watermark at all (blank text draws the creator handle; switch this off to hide it). */
  wmShow: boolean;
  wmSize: number;
  wmOpacity: number;
  wmColor: string;
  wmGlow: number;
  // frame
  intro: boolean;
  outro: boolean;
  /** Dedicated CD image (asset id of a photo stored on this device), printed on the spinning disc. '' = none (falls back, see cdImage.ts). */
  cdImageId: string;
}

export const THUNDER1_DEFAULTS: Thunder1Settings = {
  v: 1,
  look: 'v2',
  font: 'cond',
  textColor: '#FFFFFF',
  textCase: 'none',
  textSize: 147,
  lineSpacing: 1.16,
  maxChars: 15,
  maxWidth: 760,
  maxRows: 4,
  align: 'left',
  textX: 300,
  textY: 601,
  glow: 100,
  glowColor: '#FFFFFF',
  revealMs: 170,
  holdSec: 1.2,
  spinRpm: 19.4,
  spinDir: 'cw',
  mono: true,
  contrast: 120,
  brightness: 85,
  picZoom: 100,
  caseLook: 'smoke',
  caseColor: '',
  cdSize: 53.9,
  caseSize: 100,
  caseX: 0,
  caseY: 0,
  sticker: 'label',
  stickerText: '',
  zoom: true,
  zoomMin: 87.5,
  zoomMax: 103,
  zoomPeriod: 4.9,
  zoomSpeedUp: 65,
  shake: 100,
  shakeSpeed: 100,
  textMotion: 100,
  bgMode: 'video',
  clips: [],
  bgBrightness: 100,
  bgSaturation: 35,
  bgTint: '#5A7BB8',
  bgColor: '#05080F',
  wmText: '',
  wmShow: true,
  wmSize: 100,
  wmOpacity: 100,
  wmColor: '#FFFFFF',
  wmGlow: 100,
  intro: true,
  outro: true,
  cdImageId: '',
};

/**
 * One preset per reference clip: the case look, font, layout and spin each clip uses (measured).
 * Applied from the panel's "Look" row; everything stays editable afterwards.
 */
export const THUNDER1_LOOKS: Record<Thunder1Look, { label: string; patch: Partial<Thunder1Settings> }> = {
  v2: {
    label: 'Smoke',
    patch: { look: 'v2', caseLook: 'smoke', sticker: 'label', font: 'cond', align: 'left', textSize: 147, lineSpacing: 1.16, textX: 300, textY: 601, maxWidth: 760, maxChars: 15, spinRpm: 19.4, glow: 100, zoomPeriod: 4.9, zoomSpeedUp: 65 },
  },
  v3: {
    label: 'Chrome',
    patch: { look: 'v3', caseLook: 'chrome', sticker: 'none', font: 'cond', align: 'left', textSize: 152, lineSpacing: 1.21, textX: 334, textY: 605, maxWidth: 760, maxChars: 14, spinRpm: 9.4, glow: 100, zoomPeriod: 4.9, zoomSpeedUp: 65 },
  },
  v4: {
    label: 'Outline',
    patch: { look: 'v4', caseLook: 'outline', sticker: 'none', font: 'brush', align: 'left', textSize: 96, lineSpacing: 1.36, textX: 222, textY: 621, maxWidth: 680, maxChars: 14, spinRpm: 9.4, glow: 110, zoomPeriod: 4.2, zoomSpeedUp: 100 },
  },
  v5: {
    label: 'Gold',
    patch: { look: 'v5', caseLook: 'gold', sticker: 'advisory', font: 'round', align: 'center', textSize: 79, lineSpacing: 1.32, textX: 660, textY: 565, maxWidth: 560, maxChars: 18, spinRpm: 9.4, glow: 120, zoomPeriod: 5.2, zoomSpeedUp: 55 },
  },
  v6: {
    label: 'Amethyst',
    patch: { look: 'v6', caseLook: 'amethyst', sticker: 'none', font: 'cond', align: 'left', textSize: 116, lineSpacing: 1.14, textX: 305, textY: 645, maxWidth: 680, maxChars: 16, spinRpm: 9.4, glow: 100, zoomPeriod: 4.7, zoomSpeedUp: 65 },
  },
  v7: {
    label: 'Frost',
    patch: { look: 'v7', caseLook: 'frost', sticker: 'advisory', font: 'cond', align: 'left', textSize: 148, lineSpacing: 1.15, textX: 302, textY: 612, maxWidth: 760, maxChars: 15, spinRpm: 19.4, glow: 100, zoomPeriod: 4.2, zoomSpeedUp: 85 },
  },
};

export const THUNDER1_LOOK_IDS = Object.keys(THUNDER1_LOOKS) as Thunder1Look[];

const num = (v: unknown, d: number, lo: number, hi: number) => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : d;
  return Math.max(lo, Math.min(hi, n));
};
const hex = (v: unknown, d: string) => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v.toUpperCase() : d);
const hexOrBlank = (v: unknown, d: string) => (v === '' ? '' : hex(v, d));
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
const str = (v: unknown, d: string, max = 40) => (typeof v === 'string' ? v.slice(0, max) : d);
function pick<T extends string>(v: unknown, opts: readonly T[], d: T): T {
  return typeof v === 'string' && (opts as readonly string[]).includes(v) ? (v as T) : d;
}

/** Own backgrounds kept at once (the first one shows). */
export const THUNDER1_MAX_BG = 1;

export const THUNDER1_CASES: readonly Thunder1Case[] = ['smoke', 'chrome', 'outline', 'gold', 'amethyst', 'frost'];

/** Normalised settings (every field present and in range) from any saved / partial object. */
export function normalizeThunder1(raw: unknown): Thunder1Settings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = THUNDER1_DEFAULTS;
  const zoomMin = num(r.zoomMin, d.zoomMin, 50, 120);
  return {
    v: 1,
    look: pick(r.look, THUNDER1_LOOK_IDS, d.look),
    font: pick(r.font, ['cond', 'brush', 'round'] as const, d.font),
    textColor: hex(r.textColor, d.textColor),
    textCase: pick(r.textCase, ['none', 'lower', 'upper', 'title'] as const, d.textCase),
    textSize: num(r.textSize, d.textSize, 40, 260),
    lineSpacing: num(r.lineSpacing, d.lineSpacing, 0.85, 2),
    maxChars: Math.round(num(r.maxChars, d.maxChars, 0, 40)),
    maxWidth: num(r.maxWidth, d.maxWidth, 240, 1500),
    maxRows: Math.round(num(r.maxRows, d.maxRows, 1, 6)),
    align: pick(r.align, ['left', 'center'] as const, d.align),
    textX: num(r.textX, d.textX, 0, 1800),
    textY: num(r.textY, d.textY, 100, 1000),
    glow: num(r.glow, d.glow, 0, 250),
    glowColor: hex(r.glowColor, d.glowColor),
    revealMs: num(r.revealMs, d.revealMs, 0, 800),
    holdSec: num(r.holdSec, d.holdSec, 0.2, 6),
    spinRpm: num(r.spinRpm, d.spinRpm, 0, 60),
    spinDir: pick(r.spinDir, ['cw', 'ccw'] as const, d.spinDir),
    mono: bool(r.mono, d.mono),
    contrast: num(r.contrast, d.contrast, 50, 250),
    brightness: num(r.brightness, d.brightness, 40, 180),
    picZoom: num(r.picZoom, d.picZoom, 100, 250),
    caseLook: pick(r.caseLook, THUNDER1_CASES, d.caseLook),
    caseColor: hexOrBlank(r.caseColor, d.caseColor),
    cdSize: num(r.cdSize, d.cdSize, CD_SIZE_MIN, CD_SIZE_MAX),
    caseSize: num(r.caseSize, d.caseSize, 50, 150),
    caseX: num(r.caseX, d.caseX, -900, 600),
    caseY: num(r.caseY, d.caseY, -400, 400),
    sticker: pick(r.sticker, ['label', 'advisory', 'none'] as const, d.sticker),
    stickerText: str(r.stickerText, d.stickerText, 24),
    zoom: bool(r.zoom, d.zoom),
    zoomMin,
    zoomMax: num(r.zoomMax, d.zoomMax, zoomMin, 150),
    zoomPeriod: num(r.zoomPeriod, d.zoomPeriod, 1, 12),
    zoomSpeedUp: num(r.zoomSpeedUp, d.zoomSpeedUp, 0, 100),
    shake: num(r.shake, d.shake, 0, 300),
    shakeSpeed: num(r.shakeSpeed, d.shakeSpeed, 25, 300),
    textMotion: num(r.textMotion, d.textMotion, 0, 300),
    // the built-in night road is gone: old 'road' projects read as the user's own background
    bgMode: pick(r.bgMode, ['video', 'solid'] as const, d.bgMode),
    clips: sanitizeClips(r.clips).slice(0, THUNDER1_MAX_BG),
    bgBrightness: num(r.bgBrightness, d.bgBrightness, 20, 300),
    bgSaturation: num(r.bgSaturation, d.bgSaturation, 0, 150),
    bgTint: hex(r.bgTint, d.bgTint),
    bgColor: hex(r.bgColor, d.bgColor),
    wmText: str(r.wmText, d.wmText, 40),
    wmShow: bool(r.wmShow, d.wmShow),
    wmSize: num(r.wmSize, d.wmSize, 40, 250),
    wmOpacity: num(r.wmOpacity, d.wmOpacity, 10, 100),
    wmColor: hex(r.wmColor, d.wmColor),
    wmGlow: num(r.wmGlow, d.wmGlow, 0, 250),
    intro: bool(r.intro, d.intro),
    outro: bool(r.outro, d.outro),
    cdImageId: typeof r.cdImageId === 'string' ? r.cdImageId.slice(0, 80) : '',
  };
}

export function thunder1Settings(style: Pick<LyricStyleConfig, 'thunder1'> | null | undefined): Thunder1Settings {
  return normalizeThunder1(style?.thunder1);
}

/** Settings with a look preset applied over them. */
export function applyThunder1Look(s: Thunder1Settings, look: Thunder1Look): Thunder1Settings {
  return normalizeThunder1({ ...s, ...THUNDER1_LOOKS[look].patch });
}

// ---- Fonts ---------------------------------------------------------------------------------------

/**
 * Lyric faces: Arial Narrow in every look (the device's own copy when installed; it is a commercial
 * Monotype font and is never bundled), else the bundled metric-compatible Liberation Sans Narrow.
 * The references' slant is drawn as a shear (`skew`, tan of the slant: Arial Narrow Italic leans
 * ~11 deg) over the upright face, so it looks the same whether or not an italic file exists.
 *  - cond: regular, slanted (clips 40, 41, 44, 45);
 *  - brush: bold, slanted (clip 42);
 *  - round: bold, upright (clip 43).
 */
export const THUNDER1_FONT_STACKS: Record<Thunder1Font, { stack: string; weight: number; skew: number; label: string }> = {
  cond: { stack: ARIAL_NARROW_STACK, weight: 400, skew: 0.19, label: 'Narrow italic' },
  brush: { stack: ARIAL_NARROW_STACK, weight: 700, skew: 0.19, label: 'Narrow bold italic' },
  round: { stack: ARIAL_NARROW_STACK, weight: 700, skew: 0, label: 'Narrow bold' },
};
export const THUNDER1_HAND_STACK = '"Thunder1 Hand", "Sacramento", "Segoe Script", cursive';

export function thunder1Font(font: Thunder1Font, px: number): string {
  const f = THUNDER1_FONT_STACKS[font];
  return `${f.weight} ${Math.round(px * 100) / 100}px ${f.stack}`;
}

/** Horizontal shear of the lyric face (x += -skew * y), 0 = upright. */
export function thunder1FontSkew(font: Thunder1Font): number {
  return THUNDER1_FONT_STACKS[font].skew;
}

// ---- Design geometry (design px, 1920 x 1080, at the zoom's 1.0 pose) ---------------------------

export const THUNDER1_DESIGN_W = 1920;
export const THUNDER1_DESIGN_H = 1080;
/** Case body. */
export const THUNDER1_CASE = { x: 1167, y: 225, w: 596, h: 582, r: 10 };
/** Disc centre / radius and its hub radii. */
export const THUNDER1_DISC = { cx: 1485, cy: 510, r: 262, hub: 92, hubRing: 104, hole: 10 };
/** Sticker box (label / advisory), on the case's left over the disc. */
export const THUNDER1_STICKER = { x: 1188, y: 432, w: 210, h: 168 };
/** Watermark centre x, baseline, em. */
export const THUNDER1_WM = { cx: 1447, baseline: 932, em: 117 };
/** Zoom pivot (fitted: the case and handle scale about this point). */
export const THUNDER1_PIVOT = { x: 1575, y: 546 };
export const THUNDER1_CASE_CX = THUNDER1_CASE.x + THUNDER1_CASE.w / 2;
export const THUNDER1_CASE_CY = THUNDER1_CASE.y + THUNDER1_CASE.h / 2;

export interface Thunder1Layout {
  /** Frame px per design px, and the frame position of design (0, 0). */
  s: number;
  ox: number;
  oy: number;
  /** Case group offset (design px) and scale about the case centre. */
  caseDX: number;
  caseDY: number;
  caseK: number;
  /** Lyric anchor x (left edge or centre), vertical centre, widest row (design px). */
  textX: number;
  textY: number;
  maxRowW: number;
  align: Thunder1Align;
  portrait: boolean;
}

/** thunderclouds v1's measured geometry for the shared CD layout (cdLayout.ts). */
export const THUNDER1_CD_DESIGN: CdDesign = {
  caseW: THUNDER1_CASE.w,
  caseH: THUNDER1_CASE.h,
  caseCy: THUNDER1_CASE_CY,
  caseRight: THUNDER1_CASE.x + THUNDER1_CASE.w,
  textLeft: 300,
  textCy: 601,
  gap: 50,
  // the glowing handle hangs ~160 px under the case
  wmBelow: 165,
  // three rows: two pitches + one em (v2 look)
  textBlockH: 2 * 171 + 147,
};

/**
 * Maps the measured design onto any frame. The case is sized from the frame (`cdSize` = its height
 * as a percent of the frame height at the zoom's 1.0 pose; 53.9 = the references), so it is the same
 * share of the frame in 16:9, 4:3, 1:1, 4:5 and 9:16; 16:9 at the default is the reference exactly.
 * Square and wider frames keep the lyrics on the left; portrait stacks the case above the lyrics.
 */
export function thunder1Layout(width: number, height: number, ps: Thunder1Settings = THUNDER1_DEFAULTS): Thunder1Layout {
  const f = cdFrameLayout(width, height, THUNDER1_CD_DESIGN, ps.cdSize / 100, ps.wmText.trim().length > 0);
  const s = f.s;
  const caseK = f.caseH / (THUNDER1_CASE.h * s);
  const caseDX = f.caseCx / s - THUNDER1_CASE_CX + ps.caseX;
  const caseDY = f.caseCy / s - THUNDER1_CASE_CY + ps.caseY;
  const centred = ps.align === 'center';
  if (!f.portrait) {
    const left0 = f.textLeft / s;
    const textX = left0 + (ps.textX - THUNDER1_CD_DESIGN.textLeft);
    const textY = f.textCy / s + (ps.textY - THUNDER1_CD_DESIGN.textCy);
    const caseLeft = THUNDER1_CASE_CX + caseDX - (THUNDER1_CASE.w * caseK) / 2;
    const room = Math.min(f.textRight / s, caseLeft - THUNDER1_CD_DESIGN.gap);
    const maxRowW = centred
      ? Math.min(ps.maxWidth, Math.max(240, 2 * Math.min(textX - left0 * 0.5, room - textX)))
      : Math.min(ps.maxWidth, Math.max(240, room - textX));
    return { s, ox: 0, oy: 0, caseDX, caseDY, caseK, textX, textY, maxRowW, align: ps.align, portrait: false };
  }
  const W = width / s;
  return {
    s,
    ox: 0,
    oy: 0,
    caseDX,
    caseDY,
    caseK,
    textX: centred ? W / 2 : f.textLeft / s + (ps.textX - THUNDER1_LOOKS.v2.patch.textX!) * 0.5,
    textY: f.textCy / s + (ps.textY - THUNDER1_CD_DESIGN.textCy) * 0.5,
    maxRowW: Math.min(ps.maxWidth * 1.15, (f.textRight - f.textLeft) / s),
    align: ps.align,
    portrait: true,
  };
}

// ---- Motion ----------------------------------------------------------------------------------------

/** Start of the first zoom cycle (at its smallest), seconds; measured -0.3 .. -0.8 s across clips. */
export const THUNDER1_ZOOM_T0 = -0.55;
/** Each cycle tends to this fraction of the first one (measured ~2.6 s of 4.8 s). */
const ZOOM_FLOOR_FRAC = 0.54;

/** Length of zoom cycle k (seconds): P0 shrinking geometrically towards a floor. */
export function thunder1CycleLen(k: number, ps: Pick<Thunder1Settings, 'zoomPeriod' | 'zoomSpeedUp'>): number {
  const p0 = ps.zoomPeriod;
  const su = ps.zoomSpeedUp / 100;
  if (su <= 0) return p0;
  const q = 1 - 0.44 * su; // 50 % -> 0.78 (measured)
  const floor = p0 * (1 - (1 - ZOOM_FLOOR_FRAC) * Math.min(1, su * 2));
  return floor + (p0 - floor) * Math.pow(q, k);
}

/**
 * Zoom phase at time t: 0 = smallest, 0.5 = largest, 1 = smallest again (triangle), and the
 * cycle index. Cycles are summed up from THUNDER1_ZOOM_T0 (cheap: cycles only get shorter to a floor).
 */
export function thunder1ZoomPhase(t: number, ps: Pick<Thunder1Settings, 'zoomPeriod' | 'zoomSpeedUp'>): { k: number; u: number } {
  if (!Number.isFinite(t)) return { k: 0, u: 0 };
  let start = THUNDER1_ZOOM_T0;
  let k = 0;
  let len = thunder1CycleLen(0, ps);
  if (t < start) {
    const u = 1 - (((start - t) / len) % 1);
    return { k: -1, u: u >= 1 ? 0 : u };
  }
  while (t >= start + len) {
    start += len;
    k++;
    len = thunder1CycleLen(k, ps);
    if (k >= 60) {
      // by now the length sits on its floor: jump the remaining whole cycles in one step
      const n = Math.floor((t - start) / len);
      start += n * len;
      k += n;
      break;
    }
  }
  return { k, u: (t - start) / len };
}

/** Triangle 0..1..0 with softly rounded turns (the reference turns within ~3 frames). */
export function thunder1Triangle(u: number): number {
  const x = u < 0.5 ? u * 2 : 2 - u * 2;
  const e = 0.08;
  let f: number;
  if (x < e) f = e / 2 + (x * x) / (2 * e);
  else if (x > 1 - e) f = 1 - e / 2 - ((1 - x) * (1 - x)) / (2 * e);
  else f = x;
  return Math.max(0, Math.min(1, (f - e / 2) / (1 - e)));
}

/** Case group zoom at time t (1 = design size). */
export function thunder1Zoom(t: number, ps: Thunder1Settings = THUNDER1_DEFAULTS): number {
  if (!ps.zoom) return 1;
  const { u } = thunder1ZoomPhase(t, ps);
  const tri = thunder1Triangle(u);
  return (ps.zoomMin + (ps.zoomMax - ps.zoomMin) * tri) / 100;
}

/**
 * Re-measured Dec 2026 (ECC fit of the case, clips 40 / 41): the case wanders +-9 px at 720 p, i.e.
 * +-13 design px; the stored table (+-9 design px) under-shot it by ~1.4x.
 */
export const THUNDER1_SHAKE_GAIN = 1.4;

/** Hand-held shake at time t, design px (looped measured table, linear between samples). */
export function thunder1Shake(t: number, ps: Thunder1Settings = THUNDER1_DEFAULTS): { dx: number; dy: number } {
  if (ps.shake <= 0 || !Number.isFinite(t)) return { dx: 0, dy: 0 };
  const n = THUNDER1_SHAKE_X.length;
  let f = t * THUNDER1_SHAKE_FPS * (ps.shakeSpeed / 100);
  f = ((f % n) + n) % n;
  const i = Math.floor(f);
  const u = f - i;
  const j = (i + 1) % n;
  const a = (ps.shake / 100) * THUNDER1_SHAKE_GAIN;
  return {
    dx: (THUNDER1_SHAKE_X[i] * (1 - u) + THUNDER1_SHAKE_X[j] * u) * a,
    dy: (THUNDER1_SHAKE_Y[i] * (1 - u) + THUNDER1_SHAKE_Y[j] * u) * a,
  };
}

/**
 * Lyric motion on top of the shared shake (measured on clip 41, a held phrase at 6.2-7.2 s: the
 * words scale by ~2 % per second while the case zooms ~6 % per second, and drift ~25 design px in a
 * second): the lyric block breathes with a third of the case zoom about its own centre and floats
 * on a slow Lissajous drift. `textMotion` scales both (0 = rows stay put apart from the shake).
 */
export const THUNDER1_TEXT_ZOOM_FOLLOW = 0.33;
export function thunder1TextMotion(t: number, ps: Thunder1Settings = THUNDER1_DEFAULTS): { k: number; dx: number; dy: number } {
  const m = ps.textMotion / 100;
  if (!(m > 0) || !Number.isFinite(t)) return { k: 1, dx: 0, dy: 0 };
  const z = thunder1Zoom(t, ps);
  const mid = (ps.zoomMin + ps.zoomMax) / 200;
  return {
    k: 1 + (z - mid) * THUNDER1_TEXT_ZOOM_FOLLOW * m,
    dx: (13 * Math.sin((2 * Math.PI * t) / 3.4 + 0.7) + 5 * Math.sin((2 * Math.PI * t) / 1.7)) * m,
    dy: (8 * Math.sin((2 * Math.PI * t) / 2.6 + 2.1) + 3 * Math.sin((2 * Math.PI * t) / 1.3 + 0.4)) * m,
  };
}

/** Disc angle (radians, + = clockwise) at time t. */
export function thunder1DiscAngle(t: number, ps: Thunder1Settings = THUNDER1_DEFAULTS): number {
  if (!Number.isFinite(t)) return 0;
  const a = (t * ps.spinRpm * Math.PI * 2) / 60;
  return ps.spinDir === 'ccw' ? -a : a;
}

// ---- Intro / outro -------------------------------------------------------------------------------

/** Ring radius (px at 1080p) per frame at 30 fps, measured (frames 6..14 of the references). */
const RING_R = [9, 11, 14, 17, 24, 32, 45, 62, 85, 115, 153, 226, 400];
/** Black frames before the ring. */
export const THUNDER1_INTRO_LEAD = 5 / 30;
export const THUNDER1_INTRO_RING_END = THUNDER1_INTRO_LEAD + 10 / 30;
export const THUNDER1_INTRO_FLASH_END = THUNDER1_INTRO_RING_END + 2 / 30;
export const THUNDER1_INTRO_END = THUNDER1_INTRO_FLASH_END + 2 / 30;
/** The background fades up from black after the flash. */
export const THUNDER1_BG_FADE_SEC = 0.3;
export const THUNDER1_OUTRO_SEC = 0.4;

export interface Thunder1IntroState {
  /** 0..1 how much of the frame (case, lyrics) is visible; 0..1 the background video. */
  content: number;
  bg: number;
  /** Ring radius as a fraction of the frame height (0 = none). */
  ringR: number;
  /** 0..1 white flash; scan bar strength, height and centre (fractions of the frame height). */
  white: number;
  bar: number;
  barH: number;
  barY: number;
  /** 0..1 white glow leaving from the frame edges right after the flash. */
  edgeGlow: number;
}

const NO_INTRO: Thunder1IntroState = { content: 1, bg: 1, ringR: 0, white: 0, bar: 0, barH: 0, barY: 0.5, edgeGlow: 0 };

export function thunder1IntroAt(u: number): Thunder1IntroState {
  if (!(u >= 0)) return NO_INTRO;
  if (u < THUNDER1_INTRO_LEAD) return { ...NO_INTRO, content: 0, bg: 0 };
  if (u < THUNDER1_INTRO_RING_END) {
    const f = (u - THUNDER1_INTRO_LEAD) * 30;
    const i = Math.min(RING_R.length - 2, Math.floor(f));
    const k = f - i;
    const r = Math.exp(Math.log(RING_R[i]) * (1 - k) + Math.log(RING_R[i + 1]) * k);
    return { ...NO_INTRO, content: 0, bg: 0, ringR: r / 1080 };
  }
  if (u < THUNDER1_INTRO_FLASH_END) {
    const k = (u - THUNDER1_INTRO_RING_END) / (THUNDER1_INTRO_FLASH_END - THUNDER1_INTRO_RING_END);
    return { content: 0, bg: 0, ringR: (400 + 700 * k) / 1080, white: 0.8 + 0.2 * k, bar: 1, barH: 0.2 - 0.04 * k, barY: 0.5, edgeGlow: 0 };
  }
  const bg = Math.min(1, (u - THUNDER1_INTRO_FLASH_END) / THUNDER1_BG_FADE_SEC);
  if (u < THUNDER1_INTRO_END) {
    const k = (u - THUNDER1_INTRO_FLASH_END) / (THUNDER1_INTRO_END - THUNDER1_INTRO_FLASH_END);
    const ease = 1 - Math.pow(1 - k, 2);
    return { content: Math.min(1, 0.3 + 0.7 * ease), bg, ringR: 0, white: 0, bar: Math.max(0, 1 - k), barH: 0.12 - 0.07 * ease, barY: 0.5 + 0.12 * ease, edgeGlow: Math.max(0, 1 - ease) };
  }
  return { ...NO_INTRO, bg };
}

/** Intro at the start (when enabled), fade to black at the end (when enabled). */
export function thunder1Intro(t: number, durationSec: number | undefined, ps: Pick<Thunder1Settings, 'intro' | 'outro'>, enabled: boolean): Thunder1IntroState {
  if (!enabled || !Number.isFinite(t)) return NO_INTRO;
  let st = ps.intro ? thunder1IntroAt(Math.max(0, t)) : NO_INTRO;
  if (ps.outro && durationSec && durationSec > THUNDER1_INTRO_END + THUNDER1_OUTRO_SEC + 0.5) {
    const left = durationSec - t;
    if (left < THUNDER1_OUTRO_SEC) {
      const a = Math.max(0, left / THUNDER1_OUTRO_SEC);
      st = { ...st, content: st.content * a, bg: st.bg * a };
    }
  }
  return st;
}

// ---- Lyrics ---------------------------------------------------------------------------------------

export interface Thunder1Word {
  text: string;
  start: number;
  end: number;
}

export function thunder1Words(line: LyricLine | null | undefined): Thunder1Word[] {
  if (!line) return [];
  const safeStart = Number.isFinite(line.start) ? line.start : 0;
  const safeEnd = Number.isFinite(line.end) && line.end > safeStart ? line.end : safeStart + 0.5;
  const ws = (Array.isArray(line.words) ? line.words : []).filter(
    (w) => w && String(w.text || '').trim().length > 0 && Number.isFinite(w.start) && Number.isFinite(w.end)
  );
  if (ws.length > 0) return ws.map((w) => ({ text: String(w.text).trim(), start: w.start, end: Math.max(w.start, w.end) }));
  const parts = String(line.text || '').split(/\s+/).filter(Boolean);
  const span = Math.max(0.05, safeEnd - safeStart) / Math.max(1, parts.length);
  return parts.map((text, i) => ({ text, start: safeStart + i * span, end: safeStart + (i + 1) * span }));
}

/**
 * Greedy rows: a word joins the current row while the row stays within `maxChars` letters
 * (spaces counted; 0 = no limit) and `maxW` px. A word too long alone gets its own row.
 * Returns word indices per row.
 */
export function thunder1Rows(words: string[], widths: number[], spaceW: number, maxChars: number, maxW: number): number[][] {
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

/**
 * Baseline of row i of a page of n rows, centred on `centre` (mean baseline). The reference lays the
 * phrase out for ALL its rows from the first word on, so rows never move as words arrive.
 */
export function thunder1RowBaseline(i: number, n: number, pitch: number, centre: number): number {
  return centre + (i - (n - 1) / 2) * pitch;
}

/** Word alpha `age` s after it starts (0 before), linear fade (measured: 5 frames). */
export function thunder1WordAlpha(age: number, ps: Pick<Thunder1Settings, 'revealMs'> = THUNDER1_DEFAULTS): number {
  if (!(age >= 0)) return 0;
  const dur = ps.revealMs / 1000;
  if (dur <= 0) return 1;
  return Math.min(1, age / dur);
}

function lineStart(l: LyricLine): number {
  const ws = thunder1Words(l).map((w) => w.start);
  const base = Number.isFinite(l?.start) ? l.start : Infinity;
  return ws.length ? Math.min(base, ...ws) : base;
}
function lineEnd(l: LyricLine): number {
  const ws = thunder1Words(l).map((w) => w.end);
  const base = Number.isFinite(l?.end) ? l.end : Number.isFinite(l?.start) ? l.start + 0.5 : 0.5;
  return ws.length ? Math.max(base, ...ws) : base;
}

/** Index of the phrase on screen at time t (-1 none): the latest started one, until the next starts or its hold ends. */
export function findThunder1Phrase(lines: LyricLine[], t: number, holdSec = THUNDER1_DEFAULTS.holdSec): number {
  if (!Array.isArray(lines) || lines.length === 0 || !Number.isFinite(t)) return -1;
  let cur = -1;
  let curStart = -Infinity;
  let nextStart = Infinity;
  for (let i = 0; i < lines.length; i++) {
    const s = lineStart(lines[i]);
    if (!Number.isFinite(s)) continue;
    if (s <= t) {
      if (s >= curStart) {
        cur = i;
        curStart = s;
      }
    } else if (s < nextStart) nextStart = s;
  }
  if (cur < 0) return -1;
  return t < Math.min(nextStart, lineEnd(lines[cur]) + holdSec) ? cur : -1;
}
