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
import type { LyricAnimationStyle, LyricStyleConfig } from '../types/studio';
import { ARIAL_NARROW_STACK } from './fonts';
import { newCanvas, scratchCanvas, type ScratchCanvas, type ScratchCtx } from './scratchCanvas';
import { resolveWatermarkText } from './watermarkCreator';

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
  /** s after it appears before the first glint. */
  sweepDelay: number;
  /** s one glint takes to cross. */
  sweepSpeed: number;
  /** s between glints (0 = once). */
  sweepEvery: number;
  /** 0 - 100: glint band width. */
  sweepWidth: number;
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
}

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
  fadeIn: 0.25,
  fadeOut: 0.3,
  size: 100,
  offsetX: 0,
  offsetY: 0,
  opacity: 100,
  ringOpacity: 100,
  glass: 70,
  shadow: 100,
  shadowOffset: 100,
  shadowBlur: 100,
  sweep: true,
  sweepDelay: 0.14,
  sweepSpeed: 0.8,
  sweepEvery: 0,
  sweepWidth: 30,
  sweepBright: 70,
  float: 35,
  tracking: 8,
  textColor: '#F2F2F2', // the reference's name is a soft white, a touch under the logo
  logoColor: '#FFFFFF',
  logoGlitch: false,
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
  { key: 'sweepSpeed', label: 'Glint duration', min: 0.15, max: 3, step: 0.05, unit: ' s', digits: 2 },
  { key: 'sweepEvery', label: 'Glint every (0 = once)', min: 0, max: 20, step: 0.5, unit: ' s', digits: 1 },
  { key: 'sweepWidth', label: 'Glint width', min: 5, max: 100, unit: '%' },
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
  for (const s of TIKTOK_WM_SLIDERS) (out as unknown as Record<string, number>)[s.key] = num(r[s.key], D[s.key] as number, s.min, s.max);
  // saves written before the glint was re-measured against the reference carry the old defaults
  // (0.35 s delay / 0.6 s crossing): they get the measured timing
  if (r.sweepDelay === 0.35 && r.sweepSpeed === 0.6) {
    out.sweepDelay = D.sweepDelay;
    out.sweepSpeed = D.sweepSpeed;
  }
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

/** Called by renderLyricFrame before the style draws. */
export function beginTikTokFrame(): void {
  frameAnchor = null;
}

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
  /** Time (s) it is gone (Infinity when it stays); the glint always finishes before its fade-out. */
  until: number;
}

/** Whether / how visible the stamp is at `t` for this frame's anchor (pure; exported for tests). */
export function tiktokWmState(s: TikTokWmSettings, t: number, anchor: Pick<TikTokAnchorInput, 'screen' | 'start' | 'end'> | null): TikTokWmState {
  const off = { alpha: 0, shownAt: 0, until: 0 };
  if (s.show === 'first' || s.show === 'every') {
    if (!anchor || (s.show === 'first' && anchor.screen !== 0)) return off;
    const t0 = anchor.start + s.start;
    const end = Number.isFinite(anchor.end) ? anchor.end : Number.POSITIVE_INFINITY;
    const t1 = s.duration > 0 ? Math.min(end, t0 + s.duration) : end;
    return { alpha: envelope(t, t0, t1, s.fadeIn, s.fadeOut), shownAt: t0, until: t1 };
  }
  if (s.show === 'always') {
    const t0 = s.start;
    const t1 = s.duration > 0 ? t0 + s.duration : Number.POSITIVE_INFINITY;
    // the stamp follows the first lyric line, so it "arrives" again with every new lyric screen:
    // the glint replays from that screen's start (every time it lands somewhere new)
    let shownAt = t0;
    if (anchor && Number.isFinite(anchor.start) && anchor.start > t0 && t >= anchor.start) shownAt = anchor.start;
    const until = anchor && Number.isFinite(anchor.end) && anchor.end > shownAt ? Math.min(t1, anchor.end) : t1;
    return { alpha: envelope(t, t0, t1, s.fadeIn, s.fadeOut), shownAt, until };
  }
  // interval: `duration` (default 3 s) every `every` s from `start`
  const len = s.duration > 0 ? s.duration : 3;
  const every = Math.max(len + 0.1, s.every);
  if (t < s.start) return off;
  const k = Math.floor((t - s.start) / every);
  const t0 = s.start + k * every;
  return { alpha: envelope(t, t0, t0 + len, s.fadeIn, s.fadeOut), shownAt: t0, until: t0 + len };
}

/**
 * The glint's travel (the reference clip 1000033482, measured frame by frame at 30 fps): it enters
 * ~0.3 s after the stamp lands, crosses ring -> note -> '@' -> name in ~0.6 s at an almost constant
 * speed (a touch of ease at both ends), as a "/" band ~22 deg off vertical. Exported for tests.
 */
export const TIKTOK_SWEEP_ANGLE_DEG = 22;
function sweepEase(p: number): number {
  const sm = p * p * (3 - 2 * p);
  return p * 0.78 + sm * 0.22;
}

/**
 * Glint position 0..1 across the stamp (or null when no glint is passing) at `t`.
 * `until` (optional): when the stamp leaves. A screen too short for the full delay + crossing gets
 * a shorter delay and a quicker (never < 0.28 s) crossing, so the glint plays EVERY time the stamp
 * shows and is always finished before the fade-out starts.
 */
export function tiktokSweepAt(s: TikTokWmSettings, t: number, shownAt: number, until = Number.POSITIVE_INFINITY): number | null {
  if (!s.sweep) return null;
  let delay = s.sweepDelay;
  let speed = s.sweepSpeed;
  if (Number.isFinite(until)) {
    const room = until - Math.max(0.05, s.fadeOut * 0.6) - shownAt;
    if (room > 0 && delay + speed > room) {
      const k = room / (delay + speed);
      speed = Math.max(Math.min(0.28, s.sweepSpeed), speed * k);
      delay = Math.max(0, room - speed);
    }
  }
  const first = shownAt + delay;
  if (t < first) return null;
  let local = t - first;
  if (s.sweepEvery > 0) local %= Math.max(speed + 0.05, s.sweepEvery);
  if (local > speed) return null;
  return sweepEase(local / speed);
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

export const tiktokStats = { drawn: false, alpha: 0, x: 0, y: 0, F: 0 };

/**
 * Draws the stamp for this frame (after the style, before the raindrops). `t` = the lyric time
 * the style drew with (video time minus the timing offset).
 */
export function drawTikTokWatermark(ctx: Ctx2D, W: number, H: number, t: number, style: LyricStyleConfig): void {
  tiktokStats.drawn = false;
  const s = tiktokWmSettings(style);
  if (!s.enabled || s.opacity <= 0) return;
  const anchor = frameAnchor;
  if (anchor) lastAnchor = anchor;
  const st = tiktokWmState(s, t, anchor);
  if (st.alpha <= 0.002) return;
  const a = anchor ?? lastAnchor ?? defaultAnchor(W, H);
  kickFonts();
  const text = tiktokWmHandle(s, style);
  // username cap height = 26 % of the lyric cap height (reference: 17 px under a 65 px cap). A giant
  // word (a punch / poster word) counts as a big lyric line at most, so the stamp stays a stamp.
  const lyricCap = Math.min(a.fcap, 0.12 * Math.min(W, H));
  const F = Math.max(7, ((lyricCap * 0.26) / CAP) * (s.size / 100));
  const g = tiktokGeom(F);
  const sprite = spriteFor(s, text, F);
  if (!sprite) return;

  // circle centre ~0.6 lyric caps under the baseline (between line 1 and line 2 in the reference)
  let cy = a.fy + lyricCap * 0.6;
  if (a.fNextTop !== null && a.fNextTop > a.fy) cy = Math.min(cy, a.fNextTop - g.r * 0.9);
  cy = Math.max(cy, a.fy + g.r * 0.8);
  let x0 = a.fx;
  x0 += (s.offsetX / 100) * g.D;
  cy += (s.offsetY / 100) * g.D;
  // gentle float (slow figure-of-eight, < 0.1 D)
  const fl = s.float / 100;
  if (fl > 0) {
    cy += Math.sin((t * Math.PI * 2) / 3.1) * 0.07 * g.D * fl;
    x0 += Math.sin((t * Math.PI * 2) / 4.7 + 1.3) * 0.035 * g.D * fl;
  }
  // keep it inside the frame
  const sw = sprite.w - sprite.ox * 2;
  x0 = Math.max(W * 0.015, Math.min(W * 0.985 - sw, x0));
  cy = Math.max(g.r + H * 0.01, Math.min(H * 0.99 - g.r, cy));

  const alpha = st.alpha * (s.opacity / 100);
  const dx = x0 - sprite.ox;
  const dy = cy - sprite.oy;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = 'none';
  ctx.shadowColor = 'rgba(0,0,0,0)';
  ctx.shadowBlur = 0;
  ctx.globalAlpha = alpha;
  ctx.drawImage(sprite.canvas as CanvasImageSource, dx, dy);

  // glint (the reference's light sweep): a narrow "/" band of white light, ~22 deg off vertical,
  // crossing left -> right. Only the glyphs catch it (ring, note, name): each lit glyph turns pure
  // white with a soft bloom around it that washes its drop shadow out, exactly like the clip.
  const sweep = tiktokSweepAt(s, t, st.shownAt, st.until);
  if (sweep !== null && s.sweepBright > 0) {
    const sc = scratchCanvas('tiktok-wm-sweep', sprite.w, sprite.h);
    if (sc) {
      const c = sc.ctx;
      const th = (TIKTOK_SWEEP_ANGLE_DEG * Math.PI) / 180;
      const nx = Math.cos(th);
      const ny = Math.sin(th);
      // half width of the band across its own direction (reference: about one letter wide)
      const hw = (0.12 + 0.95 * (s.sweepWidth / 100)) * g.D * 0.5 * 1.7;
      // horizontal reach of the band's slanted ends over the stamp's height
      const reach = hw / nx + g.r * 1.15 * Math.tan(th);
      const x0s = sprite.ox - reach;
      const x1s = sprite.w - sprite.ox + reach;
      const bx = x0s + sweep * (x1s - x0s);
      const by = sprite.oy;
      c.save();
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.globalCompositeOperation = 'source-over';
      c.globalAlpha = 1;
      c.filter = 'none';
      c.clearRect(0, 0, sprite.w, sprite.h);
      c.drawImage(sprite.mask as CanvasImageSource, 0, 0);
      c.globalCompositeOperation = 'source-in';
      // across the band (n = right-down normal of a "/" line): a soft, bright core
      const grad = c.createLinearGradient(bx - nx * hw, by - ny * hw, bx + nx * hw, by + ny * hw);
      grad.addColorStop(0, 'rgba(255,255,255,0)');
      grad.addColorStop(0.22, 'rgba(255,255,255,0.16)');
      grad.addColorStop(0.4, 'rgba(255,255,255,0.72)');
      grad.addColorStop(0.5, 'rgba(255,255,255,1)');
      grad.addColorStop(0.6, 'rgba(255,255,255,0.72)');
      grad.addColorStop(0.78, 'rgba(255,255,255,0.16)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = grad;
      c.fillRect(0, 0, sprite.w, sprite.h);
      c.restore();
      // fade the light in / out at the two ends of its run so it never pops on or off
      const edge = Math.min(1, sweep / 0.08, (1 - sweep) / 0.08);
      const b = (s.sweepBright / 100) * Math.max(0, edge);
      // 1) wide bloom (the haze that spills under the lit letters), 2) a tighter glow,
      // 3) the lit glyphs themselves turned pure white, 4) a little extra light on top
      ctx.filter = `blur(${(0.22 * F).toFixed(2)}px)`;
      ctx.globalAlpha = alpha * Math.min(1, b * 1.25);
      ctx.drawImage(sc.canvas as CanvasImageSource, dx, dy + 0.05 * F);
      ctx.drawImage(sc.canvas as CanvasImageSource, dx - 0.04 * F, dy + 0.12 * F);
      ctx.filter = `blur(${(0.05 * F).toFixed(2)}px)`;
      ctx.globalAlpha = alpha * Math.min(1, b * 1.1);
      ctx.drawImage(sc.canvas as CanvasImageSource, dx, dy);
      ctx.filter = 'none';
      ctx.globalAlpha = alpha * Math.min(1, b);
      ctx.drawImage(sc.canvas as CanvasImageSource, dx, dy);
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = alpha * b * 0.4;
      ctx.drawImage(sc.canvas as CanvasImageSource, dx, dy);
    }
  }
  ctx.restore();
  tiktokStats.drawn = true;
  tiktokStats.alpha = alpha;
  tiktokStats.x = x0;
  tiktokStats.y = cy;
  tiktokStats.F = F;
}
