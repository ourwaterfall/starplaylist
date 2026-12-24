/**
 * TikTok watermark, shared by every style that has it (primo v1 / v2 / v1 CD, kenn v1, rincvz v1,
 * natlusmd v1, evxlyrics v1, thunderclouds v1 / v2, ourplaylist v2, riri v1 / v2 / v3), so it looks
 * exactly the same on all of them:
 *
 *   a small glass circle (thin semi-transparent white ring, brighter top-left arc, faint inner
 *   tint and inner shadow) holding the white TikTok note, and "@username" in Arial Narrow to its
 *   right, white with a soft dark drop shadow. It sits just under the first lyric line, its left
 *   edge on the text block's left edge, about a quarter of the lyric cap height tall; it fades in
 *   with the first lyric screen, floats a little, a diagonal glint sweeps left -> right across the
 *   logo and the name, and it fades out as the screen ends (the look of the TikTok "save" stamp
 *   in Brody's reference clip 1000033482).
 *
 * How the styles use it (one shared module, no per-style drawing):
 *   - each renderer reports where its first lyric line is with `noteTikTokAnchor` (left edge,
 *     baseline, cap height, which screen and when that screen starts / ends), in the coordinates
 *     of the context it draws to (its current transform is applied);
 *   - renderLyricFrame calls `beginTikTokFrame` before the style draws and `drawTikTokWatermark`
 *     after, before the raindrops, so the rain refracts it like the rest of the frame.
 *
 * Settings live in ONE nested field, `style.tiktokWm` (Firestore 80-key cap). Missing fields use
 * TIKTOK_WM_DEFAULTS; `enabled` defaults to ON for the styles listed in TIKTOK_WM_STYLES, so old
 * saved projects and custom presets open with it on and nothing else changes for other styles.
 *
 * Pure in time: alpha, float and glint are functions of the video time, so the preview and the
 * export match. The note is drawn from a vector path (Simple Icons "TikTok", CC0 1.0).
 */
import type { LyricAnimationStyle, LyricLine, LyricStyleConfig } from '../types/studio';
import { ARIAL_NARROW_STACK } from './fonts';
import { newCanvas, scratchCanvas, type ScratchCanvas, type ScratchCtx } from './scratchCanvas';
import { resolveWatermarkText } from './watermarkCreator';
import { installTextTrack, isTextTracking, resetTrackedText, setTextTracking, trackedText, type TrackedText } from './textTrack';

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

// ---- settings ---------------------------------------------------------------------------------

/** When it shows: the first lyric screen only, on every screen, all the time, or every N seconds. */
export type TikTokWmShow = 'first' | 'every' | 'always' | 'interval';

export interface TikTokWmSettings {
  enabled: boolean;
  /** The handle. Blank = the video's watermark text, else the style's creator handle. */
  username: string;
  show: TikTokWmShow;
  /** s after the screen starts (first / every) or after the video starts (always / interval). */
  start: number;
  /** s it stays; 0 = as long as the screen (first / every) or forever (always). */
  duration: number;
  /** s between appearances ('interval'). */
  every: number;
  fadeIn: number;
  fadeOut: number;
  /** % of the default size (100 = the username's cap height is ~1/4 of the lyric cap height). */
  size: number;
  /** Offsets in % of the circle's diameter (+x right, +y down). */
  offsetX: number;
  offsetY: number;
  /** 0 - 100 */
  opacity: number;
  /** 0 - 100: the glass ring. */
  ringOpacity: number;
  /** 0 - 100: glass detail (top-left highlight arc, inner tint, inner shadow). */
  glass: number;
  /** 0 - 100: drop shadow strength. */
  shadow: number;
  /** 0 - 300 %: drop shadow distance (100 = as in the reference). */
  shadowOffset: number;
  /** 0 - 300 %: drop shadow softness. */
  shadowBlur: number;
  sweep: boolean;
  /** s after it appears before the glint's centre reaches the circle's left edge. */
  sweepDelay: number;
  /** % of the reference travel speed (100 = 6.8 circle diameters per second, 7 px a frame at 30 fps on the reference's 31 px circle). */
  sweepRate: number;
  /** s between glints while it stays up (0 = one glint every time it appears). */
  sweepEvery: number;
  /** Band width (half-maximum) in % of the circle's diameter (reference: 32). */
  sweepWidth: number;
  /** Band lean in degrees from vertical, top to the right (reference: 28). */
  sweepAngle: number;
  /** 0 - 100: glint brightness. */
  sweepBright: number;
  /** 0 - 100: gentle float. */
  float: number;
  /** -10 - 40: letter spacing in % of the font size. */
  tracking: number;
  textColor: string;
  logoColor: string;
  /** Faint cyan / red offset copies behind the note (the TikTok logo's colours). */
  logoGlitch: boolean;
  /** Settings revision (2 = measured light sweep, no float / fade-in, follows the live text). */
  rev?: number;
}

/** Current settings revision. Saves without it get the revised timing / glint / float defaults. */
export const TIKTOK_WM_REV = 2;
/** Keys whose meaning or default changed in revision 2 (old saved values are dropped). */
const REV2_RESET: Array<keyof TikTokWmSettings> = ['sweepDelay', 'sweepWidth', 'sweepBright', 'sweepEvery', 'float', 'fadeIn', 'fadeOut'];

/** Styles that get the TikTok watermark (on by default). */
export const TIKTOK_WM_STYLES: readonly LyricAnimationStyle[] = [
  'editorial', // Primo v1
  'kinetic-flip', // Primo v2
  'primo-v1', // primo v1 CD
  'kenn-v1',
  'rincvz-v1',
  'natlusmd-v1',
  'evxlyrics-v1',
  'thunderclouds-v1',
  'thunderclouds-v2',
  'ourplaylist-v2',
  'riri-v1',
  'riri-v2',
  'riri-v3',
];

export function hasTikTokWatermark(id: LyricAnimationStyle | string | undefined): boolean {
  return TIKTOK_WM_STYLES.includes(id as LyricAnimationStyle);
}

export const TIKTOK_WM_DEFAULTS: TikTokWmSettings = {
  enabled: true,
  username: '',
  show: 'first',
  start: 0,
  duration: 0,
  every: 8,
  // reference clip 1000033482: it pops in on the frame its line appears (no fade in) and fades out
  // over the last 5 frames (0.17 s) of the screen
  fadeIn: 0,
  fadeOut: 0.17,
  size: 100,
  offsetX: 0,
  offsetY: 0,
  opacity: 100,
  ringOpacity: 100,
  glass: 70,
  shadow: 100,
  shadowOffset: 100,
  shadowBlur: 100,
  // glint measured frame by frame on the reference (30 fps): its centre reaches the circle 0.26 s
  // (8 frames) after the stamp pops in, travels left -> right at a constant 7 px / frame on a 31 px
  // circle (6.8 diameters / s), the band is 0.32 diameters wide at half brightness and leans 28 deg
  // (top to the right), and it lights the ring, the note and the name (glyphs only, with a soft
  // bloom that hangs a little below the letters); one pass of ~0.6 s every time the stamp appears
  sweep: true,
  sweepDelay: 0.26,
  sweepRate: 100,
  sweepEvery: 0,
  sweepWidth: 32,
  sweepAngle: 28,
  sweepBright: 100,
  // the reference stamp has no motion of its own: it moves exactly with the lyric line
  float: 0,
  tracking: 8,
  textColor: '#F2F2F2', // the reference's name is a soft white, a touch under the logo
  logoColor: '#FFFFFF',
  logoGlitch: false,
  rev: TIKTOK_WM_REV,
};

export interface TikTokWmSlider {
  key: keyof TikTokWmSettings;
  label: string;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  digits?: number;
  hint?: string;
}

/** Every slider (shared by the Style-tab section and the effects registry). */
export const TIKTOK_WM_SLIDERS: TikTokWmSlider[] = [
  { key: 'start', label: 'Start after', min: 0, max: 30, step: 0.05, unit: ' s', digits: 2 },
  { key: 'duration', label: 'Duration (0 = whole screen)', min: 0, max: 30, step: 0.1, unit: ' s', digits: 1 },
  { key: 'every', label: 'Every', min: 1, max: 60, step: 0.5, unit: ' s', digits: 1 },
  { key: 'fadeIn', label: 'Fade in', min: 0, max: 2, step: 0.05, unit: ' s', digits: 2 },
  { key: 'fadeOut', label: 'Fade out', min: 0, max: 2, step: 0.05, unit: ' s', digits: 2 },
  { key: 'size', label: 'Size', min: 30, max: 300, step: 5, unit: '%' },
  { key: 'offsetX', label: 'Move left / right', min: -500, max: 500, step: 5, unit: '%' },
  { key: 'offsetY', label: 'Move up / down', min: -500, max: 500, step: 5, unit: '%' },
  { key: 'opacity', label: 'Opacity', min: 0, max: 100, unit: '%' },
  { key: 'ringOpacity', label: 'Ring opacity', min: 0, max: 100, unit: '%' },
  { key: 'glass', label: 'Glass highlight', min: 0, max: 100, unit: '%' },
  { key: 'shadow', label: 'Shadow strength', min: 0, max: 100, unit: '%' },
  { key: 'shadowOffset', label: 'Shadow distance', min: 0, max: 300, step: 5, unit: '%' },
  { key: 'shadowBlur', label: 'Shadow softness', min: 0, max: 300, step: 5, unit: '%' },
  { key: 'sweepDelay', label: 'Glint after', min: 0, max: 5, step: 0.05, unit: ' s', digits: 2 },
  { key: 'sweepRate', label: 'Glint speed', min: 25, max: 300, step: 5, unit: '%' },
  { key: 'sweepEvery', label: 'Glint again every (0 = once each time)', min: 0, max: 20, step: 0.5, unit: ' s', digits: 1 },
  { key: 'sweepWidth', label: 'Glint width', min: 5, max: 200, step: 5, unit: '%' },
  { key: 'sweepAngle', label: 'Glint angle', min: -60, max: 60, unit: '°' },
  { key: 'sweepBright', label: 'Glint brightness', min: 0, max: 100, unit: '%' },
  { key: 'float', label: 'Float', min: 0, max: 100, unit: '%' },
  { key: 'tracking', label: 'Letter spacing', min: -10, max: 40, unit: '%' },
];

export const TIKTOK_WM_SHOW_OPTIONS: Array<[TikTokWmShow, string]> = [
  ['first', 'First screen'],
  ['every', 'Every screen'],
  ['always', 'Always'],
  ['interval', 'Every N s'],
];

const HEX = /^#[0-9a-fA-F]{6}$/;
const num = (v: unknown, d: number, lo: number, hi: number) => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : d;
  return Math.max(lo, Math.min(hi, n));
};

/** The full (filled-in, clamped) settings of a style. Old saves without `tiktokWm` get the defaults. */
export function tiktokWmSettings(style: Pick<LyricStyleConfig, 'tiktokWm' | 'animationStyle'> | null | undefined): TikTokWmSettings {
  const r = (style?.tiktokWm ?? {}) as Partial<TikTokWmSettings>;
  const D = TIKTOK_WM_DEFAULTS;
  const out: TikTokWmSettings = { ...D };
  out.enabled = hasTikTokWatermark(style?.animationStyle) && r.enabled !== false;
  out.username = typeof r.username === 'string' ? r.username.slice(0, 40) : '';
  out.show = r.show === 'every' || r.show === 'always' || r.show === 'interval' ? r.show : 'first';
  const old = r.rev !== TIKTOK_WM_REV;
  for (const s of TIKTOK_WM_SLIDERS) {
    const v = old && REV2_RESET.includes(s.key) ? undefined : r[s.key];
    (out as unknown as Record<string, number>)[s.key] = num(v, D[s.key] as number, s.min, s.max);
  }
  out.rev = TIKTOK_WM_REV;
  out.sweep = r.sweep !== false;
  out.logoGlitch = r.logoGlitch === true;
  out.textColor = typeof r.textColor === 'string' && HEX.test(r.textColor) ? r.textColor : D.textColor;
  out.logoColor = typeof r.logoColor === 'string' && HEX.test(r.logoColor) ? r.logoColor : D.logoColor;
  return out;
}

/** "@handle" to draw: the typed name, else the video's watermark text, else the creator handle. */
export function tiktokWmHandle(s: Pick<TikTokWmSettings, 'username'>, style: Pick<LyricStyleConfig, 'animationStyle' | 'watermarkCreator' | 'watermarkText'> | null | undefined): string {
  const typed = s.username.trim();
  const raw = typed || resolveWatermarkText(style?.watermarkText, style ?? null);
  const t = raw.trim().replace(/^@+/, '');
  return t ? `@${t}` : '@username';
}

// ---- anchors (reported by the renderers each frame) ---------------------------------------------

export interface TikTokAnchorInput {
  /** Left edge of the first lyric line (the whole text block's left edge). */
  x: number;
  /** Baseline of the first lyric line. */
  y: number;
  /** Cap height of the first line's font (px in the same coordinates). */
  cap: number;
  /** Which lyric screen this is (0 = the first lyric screen of the video). */
  screen: number;
  /** Video time (s) the screen starts / ends (end: when it is replaced or cleared). */
  start: number;
  end: number;
  /** Optional: top of the second line, so the stamp never runs into it. */
  nextTop?: number;
}

interface Anchor extends TikTokAnchorInput {
  /** Frame coordinates (device px of the frame). */
  fx: number;
  fy: number;
  fcap: number;
  fNextTop: number | null;
}

let frameAnchor: Anchor | null = null;
let lastAnchor: Anchor | null = null;

/**
 * A renderer reports its first lyric line. `ctx`'s current transform is applied (pass the context
 * you draw the line with, or null when x / y are already in frame pixels). The first report of a
 * frame wins.
 */
export function noteTikTokAnchor(ctx: { getTransform?: () => DOMMatrix } | null, a: TikTokAnchorInput): void {
  if (frameAnchor) return;
  if (!Number.isFinite(a.x) || !Number.isFinite(a.y) || !(a.cap > 0)) return;
  let fx = a.x;
  let fy = a.y;
  let fcap = a.cap;
  let fNextTop: number | null = a.nextTop ?? null;
  const m = ctx && typeof ctx.getTransform === 'function' ? ctx.getTransform() : null;
  if (m && !(m.a === 1 && m.b === 0 && m.c === 0 && m.d === 1 && m.e === 0 && m.f === 0)) {
    fx = m.a * a.x + m.c * a.y + m.e;
    fy = m.b * a.x + m.d * a.y + m.f;
    const k = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) || 1;
    fcap = a.cap * k;
    if (a.nextTop !== undefined) fNextTop = m.b * a.x + m.d * a.nextTop + m.f;
  }
  frameAnchor = { ...a, fx, fy, fcap, fNextTop };
}

/** Tests / harness: the anchor reported this frame. */
export function _tiktokAnchor(): Readonly<Anchor> | null {
  return frameAnchor;
}

// ---- timing ------------------------------------------------------------------------------------

function sstep(a: number, b: number, x: number): number {
  let t = (x - a) / (b - a);
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return t * t * (3 - 2 * t);
}

/** Fade envelope for a window [t0, t1] (t1 may be Infinity). */
function envelope(t: number, t0: number, t1: number, fadeIn: number, fadeOut: number): number {
  if (t < t0 || t >= t1) return 0;
  const a = fadeIn > 0 ? sstep(t0, t0 + fadeIn, t) : 1;
  const b = Number.isFinite(t1) && fadeOut > 0 ? 1 - sstep(t1 - fadeOut, t1, t) : 1;
  return Math.min(a, b);
}

export interface TikTokWmState {
  alpha: number;
  /** Time (s) the stamp appeared (glint timing). */
  shownAt: number;
}

/** Whether / how visible the stamp is at `t` for this frame's anchor (pure; exported for tests). */
export function tiktokWmState(s: TikTokWmSettings, t: number, anchor: Pick<TikTokAnchorInput, 'screen' | 'start' | 'end'> | null): TikTokWmState {
  if (s.show === 'first' || s.show === 'every') {
    if (!anchor || (s.show === 'first' && anchor.screen !== 0)) return { alpha: 0, shownAt: 0 };
    const t0 = anchor.start + s.start;
    const end = Number.isFinite(anchor.end) ? anchor.end : Number.POSITIVE_INFINITY;
    const t1 = s.duration > 0 ? Math.min(end, t0 + s.duration) : end;
    return { alpha: envelope(t, t0, t1, s.fadeIn, s.fadeOut), shownAt: t0 };
  }
  if (s.show === 'always') {
    const t0 = s.start;
    const t1 = s.duration > 0 ? t0 + s.duration : Number.POSITIVE_INFINITY;
    return { alpha: envelope(t, t0, t1, s.fadeIn, s.fadeOut), shownAt: t0 };
  }
  // interval: `duration` (default 3 s) every `every` s from `start`
  const len = s.duration > 0 ? s.duration : 3;
  const every = Math.max(len + 0.1, s.every);
  if (t < s.start) return { alpha: 0, shownAt: 0 };
  const k = Math.floor((t - s.start) / every);
  const t0 = s.start + k * every;
  return { alpha: envelope(t, t0, t0 + len, s.fadeIn, s.fadeOut), shownAt: t0 };
}

/** Reference glint speed: 6.8 circle diameters per second (7 px / frame at 30 fps on a 31 px circle). */
export const TIKTOK_SWEEP_D_PER_SEC = 6.8;

/**
 * Glint centre at `t`, in circle diameters from the circle's left edge (measured at the circle's
 * centre line), or null when no glint is running. Continuous in time (sub-pixel): it starts well left
 * of the stamp at `shownAt` and travels at a constant speed, like the reference. Every appearance
 * (`shownAt`) gets its own glint; `sweepEvery` > 0 repeats it while the stamp stays up.
 * `lengthD`: the stamp's length in diameters (circle + name), so the glint ends once it has left.
 */
export function tiktokSweepX(s: TikTokWmSettings, t: number, shownAt: number, lengthD = 6): number | null {
  if (!s.sweep) return null;
  const v = TIKTOK_SWEEP_D_PER_SEC * (s.sweepRate / 100);
  if (!(v > 0)) return null;
  const tilt = Math.tan((Math.abs(s.sweepAngle) * Math.PI) / 180) * 0.75; // half the stamp's height, leaned
  const reach = (s.sweepWidth / 100) * 1.3 + tilt; // band half-extent (3 sigma) + lean, in diameters
  const startX = -s.sweepDelay * v; // where it is when the stamp appears (centre at the circle after sweepDelay)
  const endX = lengthD + reach;
  const pass = (endX - startX) / v; // s one pass takes
  let local = t - shownAt;
  if (local < 0) return null;
  if (s.sweepEvery > 0 && local > pass) local %= Math.max(pass + 0.05, s.sweepEvery);
  if (local > pass) return null;
  const x = startX + local * v;
  return x < -reach ? null : x;
}

/** Back-compat: glint progress 0..1 across the stamp (null when none), from tiktokSweepX. */
export function tiktokSweepAt(s: TikTokWmSettings, t: number, shownAt: number, lengthD = 6): number | null {
  const x = tiktokSweepX(s, t, shownAt, lengthD);
  if (x === null) return null;
  return Math.max(0, Math.min(1, x / lengthD));
}

// ---- drawing -------------------------------------------------------------------------------------

/** Simple Icons "TikTok" (CC0 1.0), 24 x 24 box. */
const TIKTOK_PATH =
  'M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z';
/** Ink box of the path (24-unit box). */
const NOTE_BOX = { x0: 1.9, x1: 22.43, y0: 0, y1: 24 };

let notePath: Path2D | null | undefined;
function note(): Path2D | null {
  if (notePath !== undefined) return notePath;
  try {
    notePath = typeof Path2D !== 'undefined' ? new Path2D(TIKTOK_PATH) : null;
  } catch {
    notePath = null;
  }
  return notePath;
}

/** Arial Narrow metrics (Liberation Sans Narrow is metric-compatible). */
const CAP = 0.716;
const XH = 0.519;

/** Geometry of the stamp for a username font size F (px). Everything else follows from it. */
export function tiktokGeom(F: number) {
  const cap = CAP * F;
  const D = cap * 1.8; // circle diameter (reference: 31 px for a 17 px cap)
  const gap = 0.16 * D; // circle -> '@'
  // circle centred on the middle of the x-height, like the reference
  return { F, cap, D, r: D / 2, gap, textX: D + gap, cy: 0, baselineDy: (XH * F) / 2 };
}

function fontFor(F: number): string {
  return `400 ${Math.round(F * 100) / 100}px ${ARIAL_NARROW_STACK}`;
}

function textWidth(c: ScratchCtx, text: string, F: number, trackPx: number): number {
  c.font = fontFor(F);
  let w = 0;
  for (const ch of text) w += c.measureText(ch).width + trackPx;
  return Math.max(0, w - trackPx);
}

function drawTracked(c: ScratchCtx, text: string, x: number, y: number, trackPx: number): void {
  let cx = x;
  for (const ch of text) {
    c.fillText(ch, cx, y);
    cx += c.measureText(ch).width + trackPx;
  }
}

interface Sprite {
  key: string;
  canvas: ScratchCanvas;
  /** Glyphs only (ring, note, name) in white, for the glint. */
  mask: ScratchCanvas;
  /** Where the circle's left edge / centre line sit inside the sprite (sprite px). */
  ox: number;
  oy: number;
  w: number;
  h: number;
}

let spriteCache: Sprite | null = null;
let fontsKicked = false;

function kickFonts(): void {
  if (fontsKicked || typeof document === 'undefined') return;
  fontsKicked = true;
  const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
  if (!fonts?.load) return;
  void Promise.allSettled([fonts.load('400 24px "Liberation Sans Narrow"'), fonts.load('400 24px "Arial Narrow"')]).then(() => {
    spriteCache = null;
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('cadence-art-ready'));
  });
}

function fontReady(): boolean {
  if (typeof document === 'undefined') return true;
  const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
  if (!fonts?.check) return true;
  try {
    return fonts.check('400 24px "Arial Narrow"') || fonts.check('400 24px "Liberation Sans Narrow"');
  } catch {
    return true;
  }
}

function rgba(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, a))})`;
}

/** Draws the circle + note + name with the circle's left edge at (x0, cy - r .. cy + r). */
function paintStamp(c: ScratchCtx, s: TikTokWmSettings, text: string, F: number, x0: number, cy: number, maskOnly: boolean): void {
  const g = tiktokGeom(F);
  const { D, r } = g;
  const cx = x0 + r;
  const ring = s.ringOpacity / 100;
  const glass = s.glass / 100;
  const sh = maskOnly ? 0 : s.shadow / 100;
  const shOff = (s.shadowOffset / 100) * 0.08 * F;
  const shBlur = (s.shadowBlur / 100) * 0.06 * F;
  const lw = Math.max(0.9, 0.05 * D);

  // ---- glass circle
  if (!maskOnly) {
    // faint inner tint, lighter at the top-left
    const tint = c.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
    tint.addColorStop(0, `rgba(255,255,255,${0.07 * glass})`);
    tint.addColorStop(0.5, `rgba(255,255,255,0)`);
    tint.addColorStop(1, `rgba(0,0,0,${0.06 * glass})`);
    c.fillStyle = tint;
    c.beginPath();
    c.arc(cx, cy, r - lw * 0.5, 0, Math.PI * 2);
    c.fill();
    // inner shadow: a dark band just inside the ring (reference: ~25 % darker, 2 - 3 px wide)
    const inner = c.createRadialGradient(cx, cy, Math.max(0, r - lw - 0.17 * D), cx, cy, r - lw * 0.5);
    inner.addColorStop(0, 'rgba(0,0,0,0)');
    inner.addColorStop(0.45, `rgba(0,0,0,${0.1 * glass})`);
    inner.addColorStop(1, `rgba(0,0,0,${0.42 * glass})`);
    c.fillStyle = inner;
    c.beginPath();
    c.arc(cx, cy, r - lw * 0.5, 0, Math.PI * 2);
    c.fill();
    // soft drop shadow of the ring itself
    if (sh > 0 && ring > 0) {
      c.save();
      c.strokeStyle = `rgba(0,0,0,${0.35 * sh * ring})`;
      c.lineWidth = lw;
      c.filter = shBlur > 0.3 ? `blur(${shBlur.toFixed(2)}px)` : 'none';
      c.beginPath();
      c.arc(cx + shOff * 0.6, cy + shOff * 0.6, r, 0, Math.PI * 2);
      c.stroke();
      c.restore();
    }
  }
  if (ring > 0) {
    // the ring: white, semi-transparent, a little brighter top-left and bottom-right
    const rg = c.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
    const a = maskOnly ? 1 : ring;
    rg.addColorStop(0, `rgba(255,255,255,${0.66 * a})`);
    rg.addColorStop(0.5, `rgba(255,255,255,${0.42 * a})`);
    rg.addColorStop(1, `rgba(255,255,255,${0.62 * a})`);
    c.strokeStyle = rg;
    c.lineWidth = lw;
    c.beginPath();
    c.arc(cx, cy, r, 0, Math.PI * 2);
    c.stroke();
    // highlight arc (top-left)
    if (glass > 0 && !maskOnly) {
      c.save();
      c.lineCap = 'round';
      c.strokeStyle = `rgba(255,255,255,${0.55 * glass * ring})`;
      c.lineWidth = lw * 1.15;
      c.shadowColor = `rgba(255,255,255,${0.6 * glass * ring})`;
      c.shadowBlur = 0.12 * D;
      c.beginPath();
      c.arc(cx, cy, r, Math.PI * 1.08, Math.PI * 1.42);
      c.stroke();
      c.restore();
    }
  }

  // ---- the note
  const p = note();
  const noteH = 0.68 * D;
  const k = noteH / 24;
  const nW = (NOTE_BOX.x1 - NOTE_BOX.x0) * k;
  const nx = cx - nW / 2 - NOTE_BOX.x0 * k - 0.01 * D;
  const ny = cy - noteH / 2 + 0.015 * D;
  const drawNote = (dx: number, dy: number, fill: string) => {
    c.save();
    c.translate(nx + dx, ny + dy);
    c.scale(k, k);
    c.fillStyle = fill;
    if (p) c.fill(p);
    else {
      // no Path2D: a plain eighth note
      c.beginPath();
      c.arc(9, 18, 5, 0, Math.PI * 2);
      c.fill();
      c.fillRect(12, 1, 3.2, 17);
      c.fillRect(12, 1, 8, 3.5);
    }
    c.restore();
  };
  if (!maskOnly && sh > 0) {
    c.save();
    c.filter = shBlur > 0.3 ? `blur(${(shBlur * 0.6).toFixed(2)}px)` : 'none';
    drawNote(shOff * 0.9, shOff * 0.9, `rgba(0,0,0,${0.9 * sh})`);
    c.restore();
  }
  if (!maskOnly && s.logoGlitch) {
    drawNote(-0.045 * D, -0.03 * D, 'rgba(37,244,238,0.85)');
    drawNote(0.045 * D, 0.03 * D, 'rgba(254,44,85,0.85)');
  }
  drawNote(0, 0, maskOnly ? '#fff' : s.logoColor);

  // ---- @username
  const track = (s.tracking / 100) * F;
  const tx = x0 + g.textX;
  const ty = cy + g.baselineDy;
  c.font = fontFor(F);
  c.textAlign = 'left';
  c.textBaseline = 'alphabetic';
  if (!maskOnly && sh > 0) {
    c.save();
    c.fillStyle = `rgba(0,0,0,${0.95 * sh})`;
    c.filter = shBlur > 0.3 ? `blur(${shBlur.toFixed(2)}px)` : 'none';
    drawTracked(c, text, tx + shOff, ty + shOff * 1.1, track);
    c.restore();
  }
  c.fillStyle = maskOnly ? '#fff' : s.textColor;
  drawTracked(c, text, tx, ty, track);
  // a hair of extra weight: the reference's name reads slightly heavier than Arial Narrow Regular
  c.strokeStyle = c.fillStyle;
  c.lineWidth = 0.016 * F;
  c.lineJoin = 'round';
  let sx = tx;
  for (const ch of text) {
    c.strokeText(ch, sx, ty);
    sx += c.measureText(ch).width + track;
  }
}

function spriteFor(s: TikTokWmSettings, text: string, F: number): Sprite | null {
  const key = [text, F.toFixed(2), s.ringOpacity, s.glass, s.shadow, s.shadowOffset, s.shadowBlur, s.tracking, s.textColor, s.logoColor, s.logoGlitch ? 1 : 0].join('|');
  if (spriteCache && spriteCache.key === key) return spriteCache;
  const probe = scratchCanvas('tiktok-wm-measure', 4, 4);
  if (!probe) return null;
  const g = tiktokGeom(F);
  const tw = textWidth(probe.ctx, text, F, (s.tracking / 100) * F);
  const pad = Math.ceil(0.5 * F + 4);
  const w = Math.ceil(g.D + g.gap + tw + pad * 2);
  const h = Math.ceil(g.D + pad * 2);
  const canvas = newCanvas(w, h);
  const mask = newCanvas(w, h);
  if (!canvas || !mask) return null;
  const c = canvas.getContext('2d') as ScratchCtx | null;
  const m = mask.getContext('2d') as ScratchCtx | null;
  if (!c || !m) return null;
  const ox = pad;
  const oy = pad + g.r;
  paintStamp(c, s, text, F, ox, oy, false);
  paintStamp(m, s, text, F, ox, oy, true);
  const out: Sprite = { key, canvas, mask, ox, oy, w, h };
  if (fontReady()) spriteCache = out;
  return out;
}

/** Fallback spot when no lyric is on screen ('always' / 'interval' before any line). */
function defaultAnchor(W: number, H: number): Anchor {
  const cap = Math.min(W, H) * 0.075;
  return { x: W * 0.12, y: H * 0.42, cap, screen: -1, start: 0, end: Number.POSITIVE_INFINITY, fx: W * 0.12, fy: H * 0.42, fcap: cap, fNextTop: null };
}

export const tiktokStats = { drawn: false, alpha: 0, x: 0, y: 0, F: 0, ang: 0, live: false, sweepX: null as number | null };

// ---- following the live text ------------------------------------------------------------------

/** Lower-case letters / digits only, words split on anything else. */
function normWords(text: string): string[] {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/**
 * The lyric words around `t` (lines that are, were or will shortly be on screen), so the style's own
 * non-lyric text (its handle, titles, the stamp) is never taken for the lyric line.
 */
export function tiktokLyricBlob(lyrics: ReadonlyArray<Pick<LyricLine, 'text' | 'start' | 'end'>> | null | undefined, t: number): string | null {
  if (!Array.isArray(lyrics) || !lyrics.length) return null;
  const words: string[] = [];
  for (let i = 0; i < lyrics.length; i++) {
    const l = lyrics[i];
    if (!l || typeof l.text !== 'string') continue;
    const st = Number.isFinite(l.start) ? l.start : 0;
    const nx = lyrics[i + 1];
    const en = Math.max(Number.isFinite(l.end) ? l.end : st, nx && Number.isFinite(nx.start) ? nx.start : st);
    if (st > t + 1.5 || en < t - 6) continue;
    words.push(...normWords(l.text));
  }
  return words.length ? ` ${words.join(' ')} ` : null;
}

function isLyricText(text: string, blob: string | null): boolean {
  const w = normWords(text);
  if (!w.length) return false;
  if (!blob) return true;
  return w.every((x) => blob.includes(x));
}

interface Live {
  fx: number;
  fy: number;
  fcap: number;
  ang: number;
  nextTop: number | null;
}

/**
 * Where the first lyric line really is on `canvas` this frame (left end of its baseline, its cap
 * height, its rotation), from the text the style actually drew (textTrack.ts): the top row of lyric
 * text, so every bounce, pop, zoom, shake, sway and transition is followed exactly.
 */
export function tiktokLiveAnchor(canvas: object | null | undefined, blob: string | null, near?: { x: number; y: number } | null): Live | null {
  const all = trackedText(canvas).filter((it) => it.cap > 0.5 && !it.soft && isLyricText(it.text, blob));
  if (!all.length) return null;
  // the lyrics are the big text: small print (a CD rim, credits, a style's own tag) that happens to
  // spell lyric letters is not the line
  const maxCap = Math.max(...all.map((it) => it.cap));
  const items = all.filter((it) => it.cap >= 0.4 * maxCap);
  const sorted = [...items].sort((p, q) => p.by - q.by);
  const rows: TrackedText[][] = [];
  for (const it of sorted) {
    const row = rows[rows.length - 1];
    if (row) {
      // one row: baselines within half a cap and about the same size (a giant backdrop word on a
      // nearby baseline is a row of its own)
      const rc = row[0].cap;
      const same = Math.max(it.cap, rc) / Math.max(1e-6, Math.min(it.cap, rc)) < 1.6;
      if (same && Math.abs(it.by - row[0].by) < 0.55 * Math.min(it.cap, rc)) {
        row.push(it);
        continue;
      }
    }
    rows.push([it]);
  }
  // the row the style reported as its first line (nearest to its laid-out spot), so echoes, ghosts
  // and blurred copies of the lyrics elsewhere in the frame are never taken for it; else the top row
  const leftOf = (r: TrackedText[]) => r.reduce((m, it) => (it.bx < m.bx ? it : m), r[0]);
  let ri = 0;
  if (near && Number.isFinite(near.x) && Number.isFinite(near.y)) {
    let best = Infinity;
    rows.forEach((r, i) => {
      const l = leftOf(r);
      const d = Math.hypot((l.bx - near.x) * 0.5, l.by - near.y);
      if (d < best) {
        best = d;
        ri = i;
      }
    });
  }
  const row = rows[ri];
  const left = leftOf(row);
  const caps = row.map((r) => r.cap).sort((p, q) => p - q);
  const cap = caps[Math.floor(caps.length / 2)];
  const next = rows[ri + 1];
  const nextTop = next ? Math.min(...next.map((r) => r.y0)) : null;
  return { fx: left.bx, fy: left.by, fcap: cap, ang: left.ang, nextTop };
}

// ---- per-frame state ----------------------------------------------------------------------------

let stampedThisFrame = false;

/** Called by renderLyricFrame before the style draws (ctx: the frame's context). */
export function beginTikTokFrame(ctx?: { canvas?: unknown } | null, style?: Pick<LyricStyleConfig, 'tiktokWm' | 'animationStyle'> | null): void {
  frameAnchor = null;
  stampedThisFrame = false;
  // tracked on every frame of a stamp style, on or off, so text sprites a style caches are already
  // known the moment the stamp is switched on
  const on = Boolean(style) && hasTikTokWatermark(style?.animationStyle);
  if (on) installTextTrack(ctx as object | null);
  setTextTracking(on);
  const c = ctx && typeof ctx === 'object' ? (ctx as { canvas?: unknown }).canvas : null;
  if (c && typeof c === 'object') resetTrackedText(c);
}

/** Called by renderLyricFrame after the frame (tracking off until the next frame). */
export function endTikTokFrame(): void {
  setTextTracking(false);
}

/**
 * Draws the stamp for this frame. `ctx` is the canvas it goes on: the frame itself (after the style,
 * before the raindrops) or, with Fractal warp on, the style's scene buffer just before it is warped
 * (`stampTikTokBeforeWarp`), so the warp bends it with the lyrics. `t` = the lyric time the style
 * drew with. `lyrics`: the display lyrics, to tell lyric text from the style's other text.
 */
export function drawTikTokWatermark(
  ctx: Ctx2D,
  W: number,
  H: number,
  t: number,
  style: LyricStyleConfig,
  lyrics?: ReadonlyArray<Pick<LyricLine, 'text' | 'start' | 'end'>> | null
): void {
  if (stampedThisFrame) return;
  tiktokStats.drawn = false;
  const s = tiktokWmSettings(style);
  if (!s.enabled || s.opacity <= 0) return;
  const anchor = frameAnchor;
  if (anchor) lastAnchor = anchor;
  const st = tiktokWmState(s, t, anchor);
  if (st.alpha <= 0.002) return;
  const canvas = (ctx as { canvas?: { width?: number; height?: number } }).canvas ?? null;
  // canvas px per frame px (a reduced preview scene buffer is smaller than the frame)
  const cw = Number(canvas?.width) || W;
  const ch = Number(canvas?.height) || H;
  const live = tiktokLiveAnchor(canvas, tiktokLyricBlob(lyrics, t), anchor ? { x: anchor.fx, y: anchor.fy } : null);
  const base = anchor ?? lastAnchor ?? defaultAnchor(W, H);
  const a: Live = live ?? { fx: base.fx, fy: base.fy, fcap: base.fcap, ang: 0, nextTop: base.fNextTop };
  const was = setTextTrackingPaused();
  try {
    paintFrameStamp(ctx, cw, ch, Math.min(cw / W, ch / H) || 1, t, s, st, a, style);
  } finally {
    restoreTextTracking(was);
  }
  tiktokStats.live = Boolean(live);
}

/** With Fractal warp on: puts the stamp into the scene buffer just before the warp. */
export function stampTikTokBeforeWarp(
  sceneCtx: Ctx2D | null | undefined,
  W: number,
  H: number,
  t: number,
  style: LyricStyleConfig,
  lyrics?: ReadonlyArray<Pick<LyricLine, 'text' | 'start' | 'end'>> | null
): void {
  if (!sceneCtx || stampedThisFrame || !hasTikTokWatermark(style.animationStyle)) return;
  drawTikTokWatermark(sceneCtx, W, H, t, style, lyrics);
  stampedThisFrame = true;
}

function setTextTrackingPaused(): boolean {
  const was = isTextTracking();
  setTextTracking(false);
  return was;
}
function restoreTextTracking(was: boolean): void {
  setTextTracking(was);
}

function paintFrameStamp(
  ctx: Ctx2D,
  W: number,
  H: number,
  scale: number,
  t: number,
  s: TikTokWmSettings,
  st: TikTokWmState,
  a: Live,
  style: LyricStyleConfig
): void {
  kickFonts();
  const text = tiktokWmHandle(s, style);
  // username cap height = 26 % of the lyric cap height (reference: 17 px under a 65 px cap). A giant
  // word (a punch / poster word) counts as a big lyric line at most, so the stamp stays a stamp.
  const lyricCap = Math.min(a.fcap, 0.12 * Math.min(W, H));
  const F = Math.max(7 * scale, ((lyricCap * 0.26) / CAP) * (s.size / 100));
  // the sprite is drawn at a quarter-pixel font size and scaled the rest of the way, so a zooming
  // line scales the stamp smoothly without re-drawing it every frame
  const Fq = Math.max(4, Math.round(F * 4) / 4);
  const k = F / Fq;
  const g = tiktokGeom(F);
  const sprite = spriteFor(s, text, Fq);
  if (!sprite) return;

  // local frame: origin at the left end of the first line's baseline, x along the line (its rotation)
  // circle centre ~0.6 lyric caps under the baseline (between line 1 and line 2 in the reference)
  let cy = lyricCap * 0.6;
  const cos = Math.cos(a.ang);
  const sin = Math.sin(a.ang);
  if (a.nextTop !== null) {
    const gapLocal = (a.nextTop - a.fy) * cos; // straight lines: how far the next row's top is below
    if (gapLocal > 0) cy = Math.min(cy, gapLocal - g.r * 0.9);
  }
  cy = Math.max(cy, g.r * 0.8);
  let x0 = (s.offsetX / 100) * g.D;
  cy += (s.offsetY / 100) * g.D;
  const fl = s.float / 100;
  if (fl > 0) {
    cy += Math.sin((t * Math.PI * 2) / 3.1) * 0.07 * g.D * fl;
    x0 += Math.sin((t * Math.PI * 2) / 4.7 + 1.3) * 0.035 * g.D * fl;
  }
  let ox = a.fx + x0 * cos - cy * sin;
  let oy = a.fy + x0 * sin + cy * cos;
  // keep it inside the frame (level text only; a turned line keeps its exact spot)
  const sw = (sprite.w - sprite.ox * 2) * k;
  if (Math.abs(a.ang) < 0.02) {
    ox = Math.max(W * 0.015, Math.min(W * 0.985 - sw, ox));
    oy = Math.max(g.r + H * 0.01, Math.min(H * 0.99 - g.r, oy));
  }

  const alpha = st.alpha * (s.opacity / 100);
  ctx.save();
  // sprite px -> canvas px: scale k, rotate with the line, circle (left edge, centre line) at (ox, oy)
  ctx.setTransform(k * cos, k * sin, -k * sin, k * cos, ox - (sprite.ox * cos - sprite.oy * sin) * k, oy - (sprite.ox * sin + sprite.oy * cos) * k);
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = 'none';
  ctx.shadowColor = 'rgba(0,0,0,0)';
  ctx.shadowBlur = 0;
  ctx.imageSmoothingEnabled = true;
  ctx.globalAlpha = alpha;
  ctx.drawImage(sprite.canvas as CanvasImageSource, 0, 0);

  // glint: a soft bright band leaning top-right, crossing left -> right at a constant speed, lighting
  // only the glyphs (ring, note, name) with a soft bloom, like the reference
  const lengthD = (sprite.w - sprite.ox * 2) / tiktokGeom(Fq).D;
  const sx = tiktokSweepX(s, t, st.shownAt, lengthD);
  tiktokStats.sweepX = sx;
  if (sx !== null && s.sweepBright > 0) paintSweep(ctx, sprite, Fq, sx, lengthD, s, alpha);
  ctx.restore();
  tiktokStats.drawn = true;
  tiktokStats.alpha = alpha;
  tiktokStats.x = ox;
  tiktokStats.y = oy;
  tiktokStats.F = F;
  tiktokStats.ang = a.ang;
}

function paintSweep(ctx: Ctx2D, sprite: Sprite, F: number, xD: number, lengthD: number, s: TikTokWmSettings, alpha: number): void {
  const sc = scratchCanvas('tiktok-wm-sweep', sprite.w, sprite.h);
  if (!sc) return;
  const D = tiktokGeom(F).D;
  const c = sc.ctx;
  c.save();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalCompositeOperation = 'source-over';
  c.globalAlpha = 1;
  c.filter = 'none';
  c.clearRect(0, 0, sprite.w, sprite.h);
  c.drawImage(sprite.mask as CanvasImageSource, 0, 0);
  c.globalCompositeOperation = 'source-in';
  // band: Gaussian across its normal, half-maximum width = sweepWidth % of D, leaning sweepAngle
  // (top to the right); centre line through (circle left + xD * D, circle centre line)
  const th = (s.sweepAngle * Math.PI) / 180;
  const nx = Math.cos(th);
  const ny = Math.sin(th);
  const cx = sprite.ox + xD * D;
  const cy = sprite.oy;
  const sigma = Math.max(0.5, ((s.sweepWidth / 100) * D) / 2.355);
  const L = 3 * sigma;
  const grad = c.createLinearGradient(cx - nx * L, cy - ny * L, cx + nx * L, cy + ny * L);
  for (let i = 0; i <= 12; i++) {
    const u = -3 + i * 0.5; // sigmas
    grad.addColorStop(i / 12, `rgba(255,255,255,${Math.exp(-0.5 * u * u).toFixed(4)})`);
  }
  c.fillStyle = grad;
  c.fillRect(0, 0, sprite.w, sprite.h);
  c.restore();
  // ease the glint in as it reaches the stamp and out as it leaves it (no hard start / stop)
  const ease = sstep(-0.9, 0.25, xD) * (1 - sstep(lengthD - 0.25, lengthD + 0.9, xD));
  const b = (s.sweepBright / 100) * ease;
  if (b <= 0.002) return;
  const blur = (px: number) => `blur(${Math.max(0.1, px).toFixed(2)}px)`;
  // bloom: the lit glyphs blurred into a soft white haze that washes the drop shadow out (wider,
  // then tighter), then the lit glyphs themselves pushed to white
  ctx.filter = blur(0.11 * F);
  ctx.globalAlpha = alpha * Math.min(1, b * 1.1);
  ctx.drawImage(sc.canvas as CanvasImageSource, 0, 0.05 * F);
  ctx.filter = blur(0.045 * F);
  ctx.drawImage(sc.canvas as CanvasImageSource, 0, 0);
  ctx.filter = 'none';
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = alpha * b * 0.6;
  ctx.drawImage(sc.canvas as CanvasImageSource, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
}
