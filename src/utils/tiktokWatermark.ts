/**
 * TikTok watermark, shared by every style that has it (primo v1 / v2 / v1 CD, kenn v1, rincvz v1,
 * natlusmd v1, evxlyrics v1, thunderclouds v1 / v2, ourplaylist v2, riri v1 / v2 / v3), so it looks
 * exactly the same on all of them:
 *
 *   a small glass circle (thin semi-transparent white ring, brighter top-left arc, faint inner
 *   tint and inner shadow) holding the white TikTok note, and "@username" in Arial Narrow to its
 *   right, white with a soft dark drop shadow. It sticks next to the lyric text on screen (smart
 *   random: a new spot around the text block on every lyric screen, see `tiktokPlace`), about a
 *   quarter of the lyric cap height tall, following the text's position / scale every frame; it fades in
 *   with the first lyric screen, floats a little, a diagonal glint sweeps left -> right across the
 *   logo and the name, and it fades out as the screen ends (the look of the TikTok "save" stamp
 *   in Brody's reference clip 1000033482).
 *
 * ilham v5 (Watermark position "Near the lyrics") and sir.erok v1 (opt-in) have it too.
 *
 * How the styles use it (one shared module, no per-style drawing):
 *   - each renderer reports where its first lyric line is with `noteTikTokAnchor` (left edge,
 *     baseline, cap height, which screen and when that screen starts / ends) plus the box of the
 *     text it shows this frame (`box`, grown with `extendTikTokBox`), in the coordinates of the
 *     context it draws to (its current transform is applied);
 *   - renderLyricFrame calls `beginTikTokFrame` before the style draws and `drawTikTokWatermark`
 *     after, before the raindrops, so the rain refracts it like the rest of the frame;
 *   - while the style draws, every piece of text that reaches the frame (directly, through layers or
 *     cached word sprites) is measured (textInk), and the stamp sits against THAT ink inside the
 *     reported line (`tiktokTextLayout`): the words on screen now, not the line's nominal layout box
 *     with words not sung yet. Spots below line up with the last row, spots above with the first,
 *     with a clear space proportional to the text (`tiktokGap`); overlays a style reports with
 *     `noteTikTokAvoid` (rain lyrics v1's paw print) are kept clear;
 *   - no lyric on screen: each stream (preview / export, by frame size) remembers its own last line,
 *     so 'Always' holds there while that screen fades and 'Every N s' holds there; before the first
 *     lyric both wait centred under the middle of the frame (`tiktokIdleBox`), never on one side.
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
import { op2StampShows } from './ourplaylist2Style';
import { INK_MIN_ALPHA, beginInkFrame, frameInk, watchTextInk, type InkRect } from './textInk';

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

// ---- settings ---------------------------------------------------------------------------------

/**
 * When it shows: the first lyric screen only, on every lyric line, on every Nth lyric line
 * ('lines', N = `everyLines`: lines 0, N, 2N, ...), all the time, or every N seconds.
 */
export type TikTokWmShow = 'first' | 'every' | 'lines' | 'always' | 'interval';

/**
 * Where the stamp sits around the lyric text currently on screen. 'smart' (default) picks one of
 * the fixed spots per lyric screen from a seeded hash of the screen index (the same in the preview
 * and the export), never the same spot twice in a row, flipping to another side when it would
 * leave the frame, and never on top of the text block.
 */
/**
 * 'follow' = "Like Watermark v1": the stamp takes the spot the style's Watermark v1 takes around the
 * text this frame (the renderer reports it as `followSpot`: jumps / end / centre / start / random), and
 * moves with the words exactly like v1. Styles that report no v1 spot take the spot their own watermark
 * takes (`tiktokFollowSpot`, else under the end of the text), still on the text box of this frame.
 */
export type TikTokWmPlace = 'smart' | 'follow' | 'below-left' | 'below-centre' | 'below-right' | 'above-left' | 'above-centre' | 'above-right' | 'beside';
/** A fixed spot around the text (what smart random and "Like Watermark v1" resolve to). */
export type TikTokWmSpotName = Exclude<TikTokWmPlace, 'smart' | 'follow'>;
/**
 * How the stamp follows the text when its spot moves (a new word grows the line, the big word changes,
 * the line wraps, a new line replaces the old one while it shows): 'smooth' (default) glides there
 * with an ease-in-out over `glide` s; 'instant' jumps. Both are worked out from the video time, so the
 * preview and the export agree.
 */
export type TikTokWmFollow = 'smooth' | 'instant';
/** The fixed spots (smart random picks among these). 'beside' = right of the line's end (left when it would clip). */
export type TikTokWmSpot = TikTokWmSpotName | 'beside-left';
export const TIKTOK_WM_SPOTS: readonly TikTokWmSpotName[] = ['below-left', 'below-centre', 'below-right', 'above-left', 'above-centre', 'above-right', 'beside'];

export interface TikTokWmSettings {
  enabled: boolean;
  /** The handle. Blank = the video's watermark text, else the style's creator handle. */
  username: string;
  show: TikTokWmShow;
  /** Where it sits around the lyric text (default smart random). */
  place: TikTokWmPlace;
  /** How it follows the text when its spot moves (default smooth glide). */
  follow: TikTokWmFollow;
  /** s the smooth glide takes. */
  glide: number;
  /** s after the screen starts (first / every) or after the video starts (always / interval). */
  start: number;
  /** s it stays; 0 = as long as the screen (first / every) or forever (always). */
  duration: number;
  /** s between appearances ('interval'). */
  every: number;
  /** 'lines': shows on every Nth lyric line (1 = every line). */
  everyLines: number;
  /**
   * "Warp the watermark too": on the styles with the app's Fractal warp, the stamp is drawn into the
   * warped frame / text layer so it bends with the lyrics (off: drawn straight over the warped frame).
   * rain lyrics v1 keeps this in its own `fxWarpWm` (shared by its Watermark v1 / v2 / v3).
   */
  warp: boolean;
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
  /**
   * Primo v1 / v2, riri v1 / v2: while the stamp is on, the style's old text handle (Watermark v1)
   * and its bottom symbol are not drawn, so the stamp is the only mark (default on).
   */
  hideOld: boolean;
}

/** Styles that get the TikTok watermark (on by default). */
export const TIKTOK_WM_STYLES: readonly LyricAnimationStyle[] = [
  'ilham-v5', // when its Watermark position is "Near the lyrics"
  'sir-erok-v1', // opt-in (off until switched on: the style had no stamp)
  'sir-erok-v2', // opt-in (off until switched on: the style draws its own handle above the case)
  'editorial', // Primo v1
  'riri-v4',
  'kinetic-flip', // Primo v2
  'primo-v1', // primo v1 CD
  'kenn-v1',
  'rincvz-v1',
  'ezret-v1',
  'natlusmd-v1',
  'evxlyrics-v1',
  'evxlyrics-v2',
  'thunderclouds-v1',
  'thunderclouds-v2',
  'ourplaylist-v2',
  'riri-v1',
  'riri-v2',
  'riri-v3',
  'rain-lyrics-v1', // when its Watermark style is v3
];

/** Styles with the TikTok stamp AND a Fractal warp: their stamp can bend with it ("Warp the watermark too"). */
export const TIKTOK_WM_WARP_STYLES: readonly LyricAnimationStyle[] = ['editorial', 'riri-v4', 'kinetic-flip', 'kenn-v1', 'ourplaylist-v2', 'rain-lyrics-v1'];

export function tiktokWmCanWarp(id: LyricAnimationStyle | string | undefined): boolean {
  return TIKTOK_WM_WARP_STYLES.includes(id as LyricAnimationStyle);
}

/** Styles whose old text handle and bottom symbol step aside for the stamp (Primo v1 / v2, riri v1 / v2). */
export const TIKTOK_WM_REPLACES_OLD: readonly LyricAnimationStyle[] = ['editorial', 'riri-v4', 'kinetic-flip', 'riri-v1', 'riri-v2'];

export function tiktokWmCanHideOld(id: LyricAnimationStyle | string | undefined): boolean {
  return TIKTOK_WM_REPLACES_OLD.includes(id as LyricAnimationStyle);
}

/**
 * Whether this frame leaves out the style's old text handle (Watermark v1). (The bottom symbol is NOT
 * hidden by it any more, 2026-12-28: it has its own Bottom symbol switch.)
 * Primo v1 / v2 and riri v1 / v2 with Watermark v3 on and "Hide the old text handle" on (default).
 */
export function tiktokHidesOldMarks(style: Pick<LyricStyleConfig, 'tiktokWm' | 'animationStyle'> | null | undefined): boolean {
  if (!tiktokWmCanHideOld(style?.animationStyle)) return false;
  const s = tiktokWmSettings(style);
  return s.enabled && s.hideOld;
}

export function hasTikTokWatermark(id: LyricAnimationStyle | string | undefined): boolean {
  return TIKTOK_WM_STYLES.includes(id as LyricAnimationStyle);
}

export const TIKTOK_WM_DEFAULTS: TikTokWmSettings = {
  enabled: true,
  username: '',
  // every lyric screen, so smart random placement lands somewhere new on each one
  show: 'every',
  place: 'smart',
  follow: 'smooth',
  // a short critically damped settle: keeps up with the words without snapping (0.35 s before Dec 2026)
  glide: 0.22,
  start: 0,
  duration: 0,
  every: 8,
  everyLines: 2,
  warp: true,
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
  hideOld: true,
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
  { key: 'glide', label: 'Glide time', min: 0.1, max: 1.5, step: 0.05, unit: ' s', digits: 2 },
  { key: 'start', label: 'Start after', min: 0, max: 30, step: 0.05, unit: ' s', digits: 2 },
  { key: 'duration', label: 'Duration (0 = whole screen)', min: 0, max: 30, step: 0.1, unit: ' s', digits: 1 },
  { key: 'every', label: 'Every', min: 1, max: 60, step: 0.5, unit: ' s', digits: 1 },
  { key: 'everyLines', label: 'On every Nth line', min: 1, max: 8, step: 1 },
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
  ['first', 'First line'],
  ['every', 'Every line'],
  ['lines', 'Every N lines'],
  ['always', 'Always'],
  ['interval', 'Every N s'],
];

export const TIKTOK_WM_FOLLOW_OPTIONS: Array<[TikTokWmFollow, string]> = [
  ['smooth', 'Smooth'],
  ['instant', 'Instant'],
];

export const TIKTOK_WM_PLACE_OPTIONS: Array<[TikTokWmPlace, string]> = [
  ['smart', 'Smart random'],
  ['follow', 'Like Watermark v1'],
  ['below-left', 'Below left'],
  ['below-centre', 'Below centre'],
  ['below-right', 'Below right'],
  ['above-left', 'Above left'],
  ['above-centre', 'Above centre'],
  ['above-right', 'Above right'],
  ['beside', 'Beside line end'],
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
  // ourplaylist v2 has a Watermark v1 / v2 / v3 picker: the stamp (v3) shows only when v3 is picked
  // (older saves that drew it beside their own watermark keep it: op2StampShows)
  if (style?.animationStyle === 'ourplaylist-v2' && !op2StampShows((style as { ourplaylist2?: unknown }).ourplaylist2)) out.enabled = false;
  // rain lyrics v1 has the same Watermark v1 / v2 / v3 picker: the stamp shows only when v3 is picked
  if (style?.animationStyle === 'rain-lyrics-v1') {
    const rl = ((style as { rainLyricsV1?: unknown }).rainLyricsV1 ?? {}) as { wmMode?: unknown; wmShow?: unknown };
    if (rl.wmMode !== 'v3' || rl.wmShow === false) out.enabled = false;
  }
  // ilham v5: its handle sits at the bottom centre (reference) or, with Watermark position "Near the
  // lyrics", as this stamp beside the line it is on
  if (style?.animationStyle === 'ilham-v5') {
    const v5 = ((style as { ilhamV5?: unknown }).ilhamV5 ?? {}) as { wmPos?: unknown; wmShow?: unknown };
    if (v5.wmPos !== 'lyrics' || v5.wmShow === false) out.enabled = false;
  }
  // sir.erok v1 never had a stamp: off until the user switches it on
  if (style?.animationStyle === 'sir-erok-v1' && r.enabled !== true) out.enabled = false;
  if (style?.animationStyle === 'sir-erok-v2' && r.enabled !== true) out.enabled = false;
  out.username = typeof r.username === 'string' ? r.username.slice(0, 40) : '';
  out.show = r.show === 'first' || r.show === 'every' || r.show === 'lines' || r.show === 'always' || r.show === 'interval' ? r.show : D.show;
  // saves from before the choice existed (or anything unknown) follow smoothly
  out.follow = r.follow === 'instant' ? 'instant' : 'smooth';
  out.place = TIKTOK_WM_PLACE_OPTIONS.some(([v]) => v === r.place) ? (r.place as TikTokWmPlace) : D.place;
  // rain lyrics v1's stamp takes Watermark v1's spot unless the user picked another placement
  if (style?.animationStyle === 'rain-lyrics-v1' && r.place === undefined) out.place = 'follow';
  for (const s of TIKTOK_WM_SLIDERS) (out as unknown as Record<string, number>)[s.key] = num(r[s.key], D[s.key] as number, s.min, s.max);
  // saves written before the glint was re-measured against the reference carry the old defaults
  // (0.35 s delay / 0.6 s crossing): they get the measured timing
  if (r.sweepDelay === 0.35 && r.sweepSpeed === 0.6) {
    out.sweepDelay = D.sweepDelay;
    out.sweepSpeed = D.sweepSpeed;
  }
  out.everyLines = Math.round(out.everyLines);
  out.warp = r.warp !== false;
  if (style?.animationStyle === 'rain-lyrics-v1') {
    const rl = ((style as { rainLyricsV1?: unknown }).rainLyricsV1 ?? {}) as { wmEvery?: unknown; fxWarpWm?: unknown };
    // rain lyrics v1's "Warp the watermark too" (Effects > Fractal warp) covers v1 / v2 / v3
    out.warp = rl.fxWarpWm !== false;
    // its old "On every Nth line" (set in its Watermark section before v3 had its own) carries over
    const n = typeof rl.wmEvery === 'number' && Number.isFinite(rl.wmEvery) ? Math.round(rl.wmEvery) : 1;
    if (r.everyLines === undefined && n > 1 && (r.show === undefined || r.show === 'every')) {
      out.show = 'lines';
      out.everyLines = Math.max(1, Math.min(8, n));
    }
  }
  out.sweep = r.sweep !== false;
  out.logoGlitch = r.logoGlitch === true;
  out.hideOld = r.hideOld !== false;
  out.textColor = typeof r.textColor === 'string' && HEX.test(r.textColor) ? r.textColor : D.textColor;
  out.logoColor = typeof r.logoColor === 'string' && HEX.test(r.logoColor) ? r.logoColor : D.logoColor;
  return out;
}

/**
 * The nested settings that hold each style's own Watermark text box (the box at the top of its
 * Watermark section). Styles not listed (Primo v1 / v2, riri v1 / v2) use the shared
 * `style.watermarkText`.
 */
const OWN_WM_FIELD: Partial<Record<LyricAnimationStyle, string>> = {
  'primo-v1': 'primo',
  'kenn-v1': 'kenn',
  'rincvz-v1': 'rincvzV1',
  'ezret-v1': 'ezretV1',
  'natlusmd-v1': 'natlus',
  'evxlyrics-v1': 'evx',
  'evxlyrics-v2': 'evx2',
  'thunderclouds-v1': 'thunder1',
  'thunderclouds-v2': 'thunder2',
  'ourplaylist-v2': 'ourplaylist2',
  'riri-v3': 'riri3',
  'rain-lyrics-v1': 'rainLyricsV1',
  'ilham-v5': 'ilhamV5',
  'sir-erok-v1': 'sirErokV1',
  'sir-erok-v2': 'sirErokV2',
};

/** What the user typed in the style's own Watermark text box ('' when blank). */
export function styleTypedWatermark(style: Pick<LyricStyleConfig, 'animationStyle' | 'watermarkText'> | null | undefined): string {
  const field = style?.animationStyle ? OWN_WM_FIELD[style.animationStyle] : undefined;
  const raw = field ? (style as unknown as Record<string, { wmText?: unknown } | undefined>)[field]?.wmText : style?.watermarkText;
  return typeof raw === 'string' ? raw.trim() : '';
}

/**
 * "@handle" to draw: the name typed in the stamp's own username box, else the handle typed in the
 * style's Watermark text box, else the shared watermark text, else the creator handle. A missing
 * "@" is added; a typed one is kept (never doubled).
 */
export function tiktokWmHandle(s: Pick<TikTokWmSettings, 'username'>, style: Pick<LyricStyleConfig, 'animationStyle' | 'watermarkCreator' | 'watermarkText'> | null | undefined): string {
  const typed = typeof s.username === 'string' ? s.username.trim() : '';
  const raw = typed || styleTypedWatermark(style) || resolveWatermarkText(style?.watermarkText, style ?? null);
  const t = raw.trim().replace(/^@+/, '').trim();
  return t ? `@${t}` : '@username';
}

// ---- anchors (reported by the renderers each frame) ---------------------------------------------

/** An axis-aligned box (x0 <= x1, y0 <= y1). */
export interface TikTokBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface TikTokAnchorInput {
  /** Left edge of the first lyric line (the whole text block's left edge). */
  x: number;
  /** Baseline of the first lyric line. */
  y: number;
  /** Cap height of the first line's font (px in the same coordinates). */
  cap: number;
  /** Which lyric screen this is (0 = the first lyric screen of the video). */
  screen: number;
  /** Which lyric line this is, for "Every N lines" (defaults to `screen`, which is the line index on every style). */
  line?: number;
  /** Video time (s) the screen starts / ends (end: when it is replaced or cleared). */
  start: number;
  end: number;
  /** Optional: top of the second line, so the stamp never runs into it. */
  nextTop?: number;
  /**
   * The box of the lyric text drawn this frame (every visible line, cap top to descenders), in the
   * same coordinates as x / y. The stamp is placed around it and never on top of it. Renderers that
   * draw their text in several pieces can grow it with `extendTikTokBox`.
   */
  box?: TikTokBox;
  /** The spot the style's Watermark v1 takes around the text this frame (for the 'follow' placement). */
  followSpot?: TikTokWmSpotName;
  /**
   * Optional: the colour the lyrics are drawn in this frame (#RRGGBB). While the stamp keeps its
   * default white name / note, it takes this colour, so it reads on a light background too (sir.erok
   * v1's light scenes, ilham v5's light colour combos).
   */
  ink?: string;
}

interface Anchor extends TikTokAnchorInput {
  /** Frame coordinates (device px of the frame). */
  fx: number;
  fy: number;
  fcap: number;
  fNextTop: number | null;
  /** The text box in frame px (null = not reported: estimated from the first line). */
  fbox: TikTokBox | null;
}

let frameAnchor: Anchor | null = null;
/** Overlays this frame (a paw print, a logo) the stamp keeps out of (frame px). */
let frameAvoid: TikTokBox[] = [];
/** The stamp was already drawn this frame (a style that warps it with its frame draws it itself). */
let drawnThisFrame = false;

/**
 * Called by renderLyricFrame before the style draws, with the frame's context: from here on the text
 * the style draws is measured (textInk), so the stamp can sit against the words really on screen.
 */
export function beginTikTokFrame(ctx?: unknown): void {
  if (ctx) {
    watchTextInk(ctx);
    beginInkFrame(ctx);
  }
  frameAnchor = null;
  frameAvoid = [];
  drawnThisFrame = false;
}

/** A renderer reports an overlay of its own (a paw print, a logo) the stamp should not sit on (`ctx`'s transform applied). */
export function noteTikTokAvoid(ctx: { getTransform?: () => DOMMatrix } | null, b: TikTokBox): void {
  const f = mapBox(matrixOf(ctx), b);
  if (f && frameAvoid.length < 8) frameAvoid.push(f);
}

type MatrixLike = Pick<DOMMatrix, 'a' | 'b' | 'c' | 'd' | 'e' | 'f'>;

function matrixOf(ctx: { getTransform?: () => DOMMatrix } | null): MatrixLike | null {
  const m = ctx && typeof ctx.getTransform === 'function' ? ctx.getTransform() : null;
  if (!m || (m.a === 1 && m.b === 0 && m.c === 0 && m.d === 1 && m.e === 0 && m.f === 0)) return null;
  return m;
}

/** The frame-px bounding box of a box drawn under transform m (its four corners mapped). */
function mapBox(m: MatrixLike | null, b: TikTokBox): TikTokBox | null {
  const vals = [b.x0, b.y0, b.x1, b.y1];
  if (!vals.every((v) => Number.isFinite(v))) return null;
  const x0 = Math.min(b.x0, b.x1);
  const x1 = Math.max(b.x0, b.x1);
  const y0 = Math.min(b.y0, b.y1);
  const y1 = Math.max(b.y0, b.y1);
  if (!m) return { x0, y0, x1, y1 };
  let ox0 = Infinity;
  let oy0 = Infinity;
  let ox1 = -Infinity;
  let oy1 = -Infinity;
  for (const [x, y] of [
    [x0, y0],
    [x1, y0],
    [x0, y1],
    [x1, y1],
  ]) {
    const fx = m.a * x + m.c * y + m.e;
    const fy = m.b * x + m.d * y + m.f;
    ox0 = Math.min(ox0, fx);
    oy0 = Math.min(oy0, fy);
    ox1 = Math.max(ox1, fx);
    oy1 = Math.max(oy1, fy);
  }
  return { x0: ox0, y0: oy0, x1: ox1, y1: oy1 };
}

/**
 * A renderer reports its first lyric line (and, ideally, the box of all the text it shows this
 * frame). `ctx`'s current transform is applied (pass the context you draw the line with, or null
 * when the values are already in frame pixels). The first report of a frame wins.
 */
export function noteTikTokAnchor(ctx: { getTransform?: () => DOMMatrix } | null, a: TikTokAnchorInput): void {
  if (frameAnchor) return;
  if (!Number.isFinite(a.x) || !Number.isFinite(a.y) || !(a.cap > 0)) return;
  let fx = a.x;
  let fy = a.y;
  let fcap = a.cap;
  let fNextTop: number | null = a.nextTop ?? null;
  const m = matrixOf(ctx);
  if (m) {
    fx = m.a * a.x + m.c * a.y + m.e;
    fy = m.b * a.x + m.d * a.y + m.f;
    const k = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) || 1;
    fcap = a.cap * k;
    if (a.nextTop !== undefined) fNextTop = m.b * a.x + m.d * a.nextTop + m.f;
  }
  const fbox = a.box ? mapBox(m, a.box) : null;
  frameAnchor = { ...a, fx, fy, fcap, fNextTop, fbox };
}

/**
 * Grows this frame's text box by a piece of text drawn under `ctx`'s transform (no-op before the
 * frame's anchor is reported). For renderers that draw a screen's text in several places.
 */
export function extendTikTokBox(ctx: { getTransform?: () => DOMMatrix } | null, b: TikTokBox): void {
  if (!frameAnchor) return;
  const f = mapBox(matrixOf(ctx), b);
  if (!f) return;
  const o = frameAnchor.fbox;
  frameAnchor.fbox = o ? { x0: Math.min(o.x0, f.x0), y0: Math.min(o.y0, f.y0), x1: Math.max(o.x1, f.x1), y1: Math.max(o.y1, f.y1) } : f;
}

/** Tests / harness: the anchor reported this frame. */
export function _tiktokAnchor(): Readonly<Anchor> | null {
  return frameAnchor;
}

/** The text box to keep clear of: the reported one, else an estimate from the first line. */
export function tiktokTextBox(a: Pick<Anchor, 'fx' | 'fy' | 'fcap' | 'fNextTop' | 'fbox'>): TikTokBox {
  if (a.fbox && a.fbox.x1 > a.fbox.x0 && a.fbox.y1 > a.fbox.y0) {
    // the box always holds the first line's left edge / baseline it was reported with
    return a.fbox;
  }
  const bottom = a.fNextTop !== null && a.fNextTop > a.fy ? a.fNextTop - 0.05 * a.fcap : a.fy + 0.25 * a.fcap;
  return { x0: a.fx, y0: a.fy - a.fcap * 1.05, x1: a.fx + a.fcap * 3, y1: bottom };
}

/** The rows of text the stamp sits against: the whole block, its first row and its last row (frame px). */
export interface TikTokTextLayout {
  box: TikTokBox;
  first: TikTokBox;
  last: TikTokBox;
}

function area(b: TikTokBox): number {
  return Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0);
}

function meet(a: TikTokBox, b: TikTokBox): TikTokBox | null {
  const o = { x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0), x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1) };
  return o.x1 > o.x0 && o.y1 > o.y0 ? o : null;
}

function join(a: TikTokBox, b: TikTokBox): TikTokBox {
  return { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
}

/**
 * The text the stamp sits against, from what was really drawn this frame (`ink`: every piece of text
 * that reached the frame canvas, see textInk) instead of the line's nominal layout box (`ref`, the box
 * the renderer reported, which often holds words not sung yet, or a whole multi-row block). Only ink
 * on or next to the reported line counts, and only solid ink (faint or blurred copies are glows,
 * echoes and ghost words, not the line); a piece mostly outside the line's area is cut to it. Rows are
 * pieces that share a band of height, so a multi-row line gives its first and last row.
 * `estimated` = the renderer reported no box (it is a guess from the first line): any ink level with
 * the line counts. Null = no ink on the line this frame (use `ref` as it is). Pure; exported for tests.
 */
export function tiktokTextLayout(ref: TikTokBox, estimated: boolean, ink: readonly Pick<InkRect, 'x0' | 'y0' | 'x1' | 'y1' | 'a' | 'blur'>[], W: number, H: number): TikTokTextLayout | null {
  const h = Math.max(1, ref.y1 - ref.y0);
  const zone: TikTokBox = estimated ? { x0: 0, y0: ref.y0 - h, x1: W, y1: ref.y1 + h } : { x0: ref.x0 - 0.2 * h - 2, y0: ref.y0 - 0.2 * h - 2, x1: ref.x1 + 0.2 * h + 2, y1: ref.y1 + 0.2 * h + 2 };
  const frame: TikTokBox = { x0: 0, y0: 0, x1: W, y1: H };
  const kept: TikTokBox[] = [];
  for (const r of ink) {
    if (r.a < INK_MIN_ALPHA || r.blur) continue;
    const inFrame = meet(r, frame);
    if (!inFrame) continue;
    const inZone = meet(inFrame, zone);
    if (!inZone) continue;
    if (area(inZone) >= 0.5 * area(inFrame)) kept.push(inFrame);
    else {
      const cut = meet(inFrame, estimated ? zone : ref);
      if (cut) kept.push(cut);
    }
  }
  if (kept.length === 0) return null;
  // rows: pieces whose bands of height overlap by half the smaller one
  kept.sort((a, b) => (a.y0 + a.y1) / 2 - (b.y0 + b.y1) / 2);
  const rows: TikTokBox[] = [];
  for (const k of kept) {
    const row = rows.find((r) => Math.min(r.y1, k.y1) - Math.max(r.y0, k.y0) >= 0.5 * Math.min(r.y1 - r.y0, k.y1 - k.y0));
    if (row) Object.assign(row, join(row, k));
    else rows.push({ ...k });
  }
  let box = rows[0];
  let first = rows[0];
  let last = rows[0];
  for (const r of rows) {
    box = join(box, r);
    if (r.y0 < first.y0) first = r;
    if (r.y1 > last.y1) last = r;
  }
  return { box: { ...box }, first: { ...first }, last: { ...last } };
}

/**
 * The clear space between the stamp and the words: proportional to the text's size (0.35 x the cap
 * height of the row it sits against, a big poster word counting as a big line at most), never under
 * 3 px. Pure; exported for tests.
 */
export function tiktokGap(rowHeight: number, minWH: number): number {
  const cap = Math.min(Math.max(0, rowHeight) * 0.72, 0.12 * minWH);
  return Math.max(3, 0.35 * cap);
}

/**
 * Where the stamp waits when no lyric has been on screen yet (an 'Always' / 'Every N s' stamp in the
 * intro): a line-sized box at the middle of the frame, where the lyrics come in on almost every style,
 * so it sits centred under where the text will appear (never at a fixed spot on one side). Pure.
 */
export function tiktokIdleBox(W: number, H: number): { box: TikTokBox; cap: number } {
  const cap = Math.min(W, H) * 0.06;
  return { box: { x0: W * 0.3, y0: H / 2 - cap, x1: W * 0.7, y1: H / 2 + cap * 0.25 }, cap };
}

// ---- placement (pure; exported for tests) -------------------------------------------------------

/** 32-bit integer hash (lowbias32). */
function hash32(n: number): number {
  let x = (n | 0) ^ 0x5bd1e995;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d);
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b);
  x ^= x >>> 16;
  return x >>> 0;
}

const smartMemo: TikTokWmSpotName[] = [];

/**
 * Smart random's pick for a lyric screen: seeded by the screen index only (so every frame of a
 * screen, the preview and the export agree), never the same spot as the screen before.
 */
export function tiktokSmartSpot(screen: number): TikTokWmSpotName {
  const k = Math.max(0, Math.floor(Number.isFinite(screen) ? screen : 0));
  const N = TIKTOK_WM_SPOTS.length;
  if (smartMemo.length === 0) smartMemo.push(TIKTOK_WM_SPOTS[hash32(0x2545f491) % N]);
  for (let i = smartMemo.length; i <= k; i++) {
    const prev = TIKTOK_WM_SPOTS.indexOf(smartMemo[i - 1]);
    // one of the other N - 1 spots
    const j = hash32(i * 0x9e3779b1 + 0x2545f491) % (N - 1);
    smartMemo.push(TIKTOK_WM_SPOTS[j >= prev ? j + 1 : j]);
  }
  return smartMemo[k];
}

export interface TikTokPlaceInput {
  W: number;
  H: number;
  /** The text block (frame px). */
  box: TikTokBox;
  /** Baseline / cap of the first line (frame px), for 'beside'. */
  lineY: number;
  lineCap: number;
  /** The stamp: visible width (circle + name) and circle radius (px). */
  sw: number;
  r: number;
  /** Clear space between the stamp and the text (px). */
  gap: number;
  /** Clear space to the frame edges (px). */
  margin: number;
  place: TikTokWmPlace;
  screen: number;
  /** 'follow': the style's Watermark v1 spot this frame (else under the end of the text). */
  followSpot?: TikTokWmSpotName;
  /**
   * The first / last row of the text (default: the whole box). Spots below line up with the last
   * row's edges, spots above with the first row's, 'beside' sits level with the first row.
   */
  first?: TikTokBox;
  last?: TikTokBox;
  /** Overlays the stamp keeps out of (a paw print): counted like leaving the frame. */
  avoid?: readonly TikTokBox[];
}

export interface TikTokPlacement {
  /** Circle's left edge and centre line (frame px). */
  x0: number;
  cy: number;
  spot: TikTokWmSpot;
  /** Whether it fits inside the frame margins without touching the text. */
  fits: boolean;
}

/** The row a spot lines up with: the last row for spots below, the first row for the others. */
function rowFor(spot: TikTokWmSpot, o: Pick<TikTokPlaceInput, 'box' | 'first' | 'last'>): TikTokBox {
  return (spot.startsWith('below') ? o.last : o.first) ?? o.box;
}

function spotXY(spot: TikTokWmSpot, o: TikTokPlaceInput): { x0: number; cy: number } {
  const { box, sw, r, gap } = o;
  const row = rowFor(spot, o);
  switch (spot) {
    case 'below-left':
      return { x0: row.x0, cy: box.y1 + gap + r };
    case 'below-centre':
      return { x0: (row.x0 + row.x1) / 2 - sw / 2, cy: box.y1 + gap + r };
    case 'below-right':
      return { x0: row.x1 - sw, cy: box.y1 + gap + r };
    case 'above-left':
      return { x0: row.x0, cy: box.y0 - gap - r };
    case 'above-centre':
      return { x0: (row.x0 + row.x1) / 2 - sw / 2, cy: box.y0 - gap - r };
    case 'above-right':
      return { x0: row.x1 - sw, cy: box.y0 - gap - r };
    case 'beside':
    case 'beside-left': {
      if (o.first) {
        // level with the middle of the first row, just past its end (or before its start)
        const cy = (o.first.y0 + o.first.y1) / 2;
        return spot === 'beside' ? { x0: o.first.x1 + gap, cy } : { x0: o.first.x0 - gap - sw, cy };
      }
      // level with the middle of the first line's capitals (never above / below the block)
      const mid = o.lineY - o.lineCap / 2;
      const cy = Math.max(box.y0 + r, Math.min(box.y1 - r, mid));
      return spot === 'beside' ? { x0: box.x1 + gap, cy: Number.isFinite(cy) ? cy : mid } : { x0: box.x0 - gap - sw, cy: Number.isFinite(cy) ? cy : mid };
    }
  }
}

/**
 * Smart random: besides the side, a seeded slide ALONG that edge of the text (up to a third of the
 * text's width / height), so it lands somewhere new right next to the words each lyric line instead
 * of always on the same corner. Seeded by the screen, so every frame of a line, the preview and the
 * export agree; it never moves off the text's edge.
 */
export function smartNudge(spot: TikTokWmSpot, x0: number, cy: number, o: Pick<TikTokPlaceInput, 'box' | 'sw' | 'r' | 'screen'>): { x0: number; cy: number } {
  const u = (hash32(Math.max(0, Math.floor(o.screen)) * 0x632be5ab + 0x1b873593) % 1000) / 1000; // 0..1
  const bw = o.box.x1 - o.box.x0;
  const bh = o.box.y1 - o.box.y0;
  const room = Math.max(0, bw - o.sw);
  if (spot.startsWith('below') || spot.startsWith('above')) {
    // left spots slide right, right spots slide left, centre ones either way (all stay on the text's span)
    const d = room * 0.35 * u;
    const nx = spot.endsWith('left') ? x0 + d : spot.endsWith('right') ? x0 - d : x0 + (u - 0.5) * room * 0.5;
    return { x0: Math.max(o.box.x0, Math.min(o.box.x0 + room, nx)), cy };
  }
  // beside: anywhere along the text's height
  const ny = o.box.y0 + o.r + (bh - 2 * o.r) * u;
  return { x0, cy: bh > 2 * o.r ? ny : cy };
}

/** How far a stamp at (x0, cy) leaves the frame margins (0 = fully inside). */
function clipAmount(x0: number, cy: number, o: TikTokPlaceInput): number {
  const m = o.margin;
  let c = Math.max(0, m - x0) + Math.max(0, x0 + o.sw - (o.W - m)) + Math.max(0, m - (cy - o.r)) + Math.max(0, cy + o.r - (o.H - m));
  for (const b of o.avoid ?? []) {
    const ov = meet({ x0, y0: cy - o.r, x1: x0 + o.sw, y1: cy + o.r }, b);
    if (ov) c += Math.min(ov.x1 - ov.x0, ov.y1 - ov.y0);
  }
  return c;
}

const FLIP_V: Record<string, TikTokWmSpot> = { 'below-left': 'above-left', 'below-centre': 'above-centre', 'below-right': 'above-right', 'above-left': 'below-left', 'above-centre': 'below-centre', 'above-right': 'below-right', beside: 'beside', 'beside-left': 'beside-left' };
const FLIP_H: Record<string, TikTokWmSpot> = { 'below-left': 'below-right', 'below-centre': 'below-left', 'below-right': 'below-left', 'above-left': 'above-right', 'above-centre': 'above-right', 'above-right': 'above-left', beside: 'beside-left', 'beside-left': 'beside' };

/**
 * Where the stamp goes for this frame: the chosen spot (smart random: this screen's pick), else
 * the nearest other side that stays inside the frame. Every spot is outside the text box by `gap`,
 * so the stamp never sits on the lyrics; it follows the box exactly, frame by frame.
 */
export function tiktokPlace(o: TikTokPlaceInput): TikTokPlacement {
  const want: TikTokWmSpot = o.place === 'smart' ? tiktokSmartSpot(o.screen) : o.place === 'follow' ? (o.followSpot ?? 'below-right') : o.place;
  const prev: TikTokWmSpot | null = o.place === 'smart' && o.screen > 0 ? tiktokSmartSpot(o.screen - 1) : null;
  const order: TikTokWmSpot[] = [want, FLIP_V[want], FLIP_H[want], FLIP_H[FLIP_V[want]]];
  for (const sp of ['beside', 'beside-left', 'below-left', 'below-centre', 'below-right', 'above-left', 'above-centre', 'above-right'] as TikTokWmSpot[]) if (!order.includes(sp)) order.push(sp);
  // smart random: a flipped spot should not repeat the previous screen's spot either
  const ranked = prev ? [...order.filter((x) => x !== prev), ...order.filter((x) => x === prev)] : order;
  if (ranked[0] !== want) {
    // keep the screen's own pick first
    ranked.splice(ranked.indexOf(want), 1);
    ranked.unshift(want);
  }
  let best: TikTokPlacement | null = null;
  let bestClip = Infinity;
  for (const spot of ranked) {
    let { x0, cy } = spotXY(spot, o);
    if (o.place === 'smart') ({ x0, cy } = smartNudge(spot, x0, cy, { ...o, box: spot.startsWith('beside') ? o.box : rowFor(spot, o) }));
    const clip = clipAmount(x0, cy, o);
    if (clip <= 0.5) return { x0, cy, spot, fits: true };
    if (clip < bestClip) {
      bestClip = clip;
      best = { x0, cy, spot, fits: false };
    }
  }
  // nothing fits (the text fills the frame): the least clipped spot, pulled inside the frame
  const b = best as TikTokPlacement;
  const m = o.margin;
  return {
    ...b,
    x0: Math.max(m, Math.min(o.W - m - o.sw, b.x0)),
    cy: Math.max(m + o.r, Math.min(o.H - m - o.r, b.cy)),
  };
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
export function tiktokWmState(s: TikTokWmSettings, t: number, anchor: Pick<TikTokAnchorInput, 'screen' | 'start' | 'end' | 'line'> | null): TikTokWmState {
  const off = { alpha: 0, shownAt: 0, until: 0 };
  if (s.show === 'first' || s.show === 'every' || s.show === 'lines') {
    if (!anchor || (s.show === 'first' && anchor.screen !== 0)) return off;
    if (s.show === 'lines' && !tiktokOnLine(anchor, s.everyLines)) return off;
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
    return { alpha: envelope(t, t0, t1, s.fadeIn, s.fadeOut) * screenFade(s, t, anchor, t0), shownAt, until };
  }
  // interval: `duration` (default 3 s) every `every` s from `start`
  const len = s.duration > 0 ? s.duration : 3;
  const every = Math.max(len + 0.1, s.every);
  if (t < s.start) return off;
  const k = Math.floor((t - s.start) / every);
  const t0 = s.start + k * every;
  return { alpha: envelope(t, t0, t0 + len, s.fadeIn, s.fadeOut) * screenFade(s, t, anchor, t0), shownAt: t0, until: t0 + len };
}

/** "Every N lines": lines 0, N, 2N, ... of the video (the anchor's `line`, else its `screen`). */
export function tiktokOnLine(anchor: Pick<TikTokAnchorInput, 'screen' | 'line'>, everyLines: number): boolean {
  const i = Math.floor(anchor.line ?? anchor.screen);
  if (!Number.isFinite(i) || i < 0) return false;
  return i % Math.max(1, Math.round(everyLines || 1)) === 0;
}

/**
 * 'always' / 'interval': the stamp sticks to the lyric screen it is on, so when a new screen
 * replaces it, it fades out with the old text and fades in at its new spot (it never slides across
 * the frame). Quick (<= 0.2 s) so it reads as one stamp; 1 when no screen is on.
 */
function screenFade(s: TikTokWmSettings, t: number, anchor: Pick<TikTokAnchorInput, 'screen' | 'start' | 'end'> | null, shownAt: number): number {
  if (!anchor || anchor.screen < 0) return 1;
  const fi = Math.min(0.2, s.fadeIn);
  const fo = Math.min(0.2, s.fadeOut);
  let a = 1;
  // the first screen it appears on already has its own fade-in
  if (Number.isFinite(anchor.start) && anchor.start > shownAt + 1e-6 && fi > 0) a = Math.min(a, sstep(anchor.start, anchor.start + fi, t));
  if (Number.isFinite(anchor.end) && fo > 0) a = Math.min(a, 1 - sstep(anchor.end - fo, anchor.end, t));
  return a;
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
    if (delay + speed > room) {
      // a short showing still gets its glint: a shorter delay and a quicker crossing (a showing
      // shorter than the quickest crossing gets it straight away, crossing while it fades)
      const minSpeed = Math.min(0.28, s.sweepSpeed);
      const k = room > 0 ? room / (delay + speed) : 0;
      speed = Math.max(minSpeed, speed * k);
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

// ---- following the text (moves, glide, a glint on every appearance) -----------------------------

/** One stream's memory of the stamp (the preview and the export each have their own, by frame size). */
export interface TikTokFollowTrack {
  /** Video time of the last frame drawn. */
  t: number;
  /** Whether the stamp showed on that frame. */
  visible: boolean;
  /** The lyric screen it was on. */
  key: number;
  /** The side of the text it was on (a glide never crosses to another side). */
  side: string;
  /** Its spot next to the text (before the float) and where it was drawn (mid-glide: between two spots). */
  target: { x: number; y: number } | null;
  shown: { x: number; y: number } | null;
  /** The glide in progress: from where, since when. */
  from: { x: number; y: number } | null;
  jumpAt: number;
  /** When this appearance began: the glint counts from here. */
  appStart: number;
  /** The appearance before (its glint finishes while the next one waits its turn). */
  prevAppStart: number;
}

export interface TikTokFollowInput {
  t: number;
  visible: boolean;
  key: number;
  /** The side of the text the spot is on ('below-left', 'beside', ...). */
  side?: string;
  /** This frame's spot next to the text (circle's left edge, centre line). */
  x: number;
  y: number;
  /** Circle radius and min(W, H) (px): what counts as a move rather than the text drifting. */
  r: number;
  minWH: number;
  /** When the stamp is due on this screen (pure, from its timing settings). */
  shownAt: number;
  follow: TikTokWmFollow;
  glide: number;
  /** The glint of the current appearance is in its first half: a move keeps it going rather than restarting it. */
  keepGlint?: boolean;
  /**
   * A glint in its second half when the stamp moves: the new appearance's glint (its `appStart`) waits
   * until this time so the running one is never cut off mid-crossing (they play back to back).
   */
  queueAt?: number;
}

export interface TikTokFollowResult {
  track: TikTokFollowTrack;
  /** Where to draw the stamp (before the float). */
  x: number;
  y: number;
  /** When the current appearance began (glint timing). */
  appStart: number;
  /** The appearance before: a glint it started that is still crossing finishes first. */
  prevAppStart: number;
  /** This frame is a new appearance (it landed, moved, or changed line). */
  arrived: boolean;
}

/** A gap longer than this between two frames is a seek (or a different stream): start afresh. */
const SEEK_GAP = 0.25;

/**
 * The glide's progress 0..1 over its time: a critically damped settle (1 - (1 + w t) e^(-w t), scaled
 * to land exactly at 1), so it leaves at once with the words (no slow start that reads as lag) and
 * settles without overshoot. Pure in time: the same video time gives the same spot in the preview
 * and the export. Exported for tests.
 */
export function tiktokGlideEase(x: number): number {
  const k = x < 0 ? 0 : x > 1 ? 1 : x;
  const W = 5;
  const end = 1 - (1 + W) * Math.exp(-W);
  return Math.min(1, (1 - (1 + W * k) * Math.exp(-W * k)) / end);
}

/**
 * One frame of the stamp following the text (pure: the state goes in and comes out). A new
 * appearance is: the stamp landing (fade-in / after a seek), its lyric screen changing while it
 * shows, or its spot jumping (a new word grows the line, the big word changes, a new row): each one
 * restarts the glint, so it plays EVERY time. Smooth glides from where it was drawn to the new spot
 * (a critically damped settle over `glide` s, see tiktokGlideEase); instant jumps. Everything is timed from the video time, so a preview
 * at any frame rate and the export land within a frame of each other; after a seek it lands straight
 * on its spot and the glint counts from the screen's own start (the same as the export there).
 */
export function tiktokFollowStep(prev: TikTokFollowTrack | null, i: TikTokFollowInput): TikTokFollowResult {
  const P = { x: i.x, y: i.y };
  if (!i.visible) {
    const track: TikTokFollowTrack = { t: i.t, visible: false, key: i.key, side: '', target: null, shown: null, from: null, jumpAt: Number.NEGATIVE_INFINITY, appStart: i.shownAt, prevAppStart: Number.NEGATIVE_INFINITY };
    return { track, x: P.x, y: P.y, appStart: i.shownAt, prevAppStart: Number.NEGATIVE_INFINITY, arrived: false };
  }
  const seq = !!prev && i.t >= prev.t - 0.05 && i.t - prev.t <= SEEK_GAP;
  if (!prev || !seq || !prev.visible || !prev.shown || !prev.target) {
    // landing (or after a seek): on its spot. The glint counts from when it was due, unless it was
    // due before the last frame and only shows now (its text appeared late): then from now.
    const appStart = seq && prev && i.shownAt <= prev.t ? i.t : i.shownAt;
    const track: TikTokFollowTrack = { t: i.t, visible: true, key: i.key, side: i.side ?? '', target: P, shown: P, from: null, jumpAt: Number.NEGATIVE_INFINITY, appStart, prevAppStart: Number.NEGATIVE_INFINITY };
    return { track, x: P.x, y: P.y, appStart, prevAppStart: Number.NEGATIVE_INFINITY, arrived: true };
  }
  let { from, jumpAt, appStart, prevAppStart } = prev;
  let arrived = false;
  if (i.t > prev.t) {
    const dt = i.t - prev.t;
    const d = Math.hypot(P.x - prev.target.x, P.y - prev.target.y);
    // a jump, not the text drifting / zooming: well over a circle radius in one frame
    const thr = Math.max(1.2 * i.r, 0.5 * i.minWH * dt);
    const keyChanged = i.key !== prev.key;
    const sideChanged = (i.side ?? '') !== prev.side;
    if (keyChanged || sideChanged || d > thr) {
      arrived = true;
      // a glide stays on its side of the text: to another side (above <-> below) it jumps, so it
      // never slides across the words
      from = sideChanged ? null : prev.shown;
      jumpAt = i.t;
      const q = Number.isFinite(i.queueAt) ? (i.queueAt as number) : Number.NEGATIVE_INFINITY;
      const was = appStart;
      if (keyChanged) appStart = Math.max(i.shownAt > prev.t ? i.shownAt : i.t, q);
      else if (!i.keepGlint) appStart = Math.max(i.t, q);
      if (appStart !== was) prevAppStart = was;
    }
  }
  let x = P.x;
  let y = P.y;
  if (i.follow === 'smooth' && from && i.t < jumpAt + i.glide) {
    const k = tiktokGlideEase((i.t - jumpAt) / Math.max(0.01, i.glide));
    x = from.x + (P.x - from.x) * k;
    y = from.y + (P.y - from.y) * k;
  } else from = null;
  const track: TikTokFollowTrack = { t: Math.max(i.t, prev.t), visible: true, key: i.key, side: i.side ?? '', target: P, shown: { x, y }, from, jumpAt, appStart, prevAppStart };
  return { track, x, y, appStart, prevAppStart, arrived };
}

/**
 * Keeps a stamp at (x0, cy) on its side of the text box (`gap` clear), e.g. while it glides down to a
 * spot under a new row, so it never sits on the words. Pure; exported for tests.
 */
export function tiktokKeepClear(spot: TikTokWmSpot, x0: number, cy: number, box: TikTokBox, sw: number, r: number, gap: number): { x0: number; cy: number } {
  if (spot.startsWith('below')) return { x0, cy: Math.max(cy, box.y1 + gap + r) };
  if (spot.startsWith('above')) return { x0, cy: Math.min(cy, box.y0 - gap - r) };
  if (spot === 'beside') return { x0: Math.max(x0, box.x1 + gap), cy };
  return { x0: Math.min(x0, box.x0 - gap - sw), cy };
}

/**
 * The glint at `t` (0..1 across the stamp, or null): the current appearance's, else (while that one
 * waits its turn) the previous appearance's glint finishing its crossing. Pure; exported for tests.
 */
export function tiktokGlintAt(s: TikTokWmSettings, t: number, f: Pick<TikTokFollowResult, 'appStart' | 'prevAppStart'>, until = Number.POSITIVE_INFINITY): number | null {
  const cur = tiktokSweepAt(s, t, f.appStart, until);
  if (cur !== null || !Number.isFinite(f.prevAppStart) || t >= f.appStart + s.sweepDelay) return cur;
  return tiktokSweepAt(s, t, f.prevAppStart, until);
}

/**
 * What a move does to the glint of the appearance the stamp is on: still to start (it will play) or
 * crossing its first half -> keep it; crossing its second half -> the next glint is queued straight
 * after it (never cut off mid-crossing). Pure; exported for tests.
 */
export function tiktokGlintHold(s: TikTokWmSettings, t: number, prev: TikTokFollowTrack | null, until = Number.POSITIVE_INFINITY): Pick<TikTokFollowInput, 'keepGlint' | 'queueAt'> {
  if (!prev || !prev.visible || !s.sweep) return { keepGlint: false };
  const pending = t < prev.appStart + s.sweepDelay;
  const p = tiktokSweepAt(s, t, prev.appStart, until);
  if (p !== null && p >= 0.5) return { keepGlint: false, queueAt: t + (1 - p) * s.sweepSpeed - s.sweepDelay };
  return { keepGlint: pending || p !== null };
}

const followTracks = new Map<string, TikTokFollowTrack>();

/** Tests: forget every stream's memory. */
export function _resetTikTokFollow(): void {
  followTracks.clear();
  lastText.clear();
}

/** Each stream's last lyric text the stamp sat against (frame px of that stream), for the gaps. */
const lastText = new Map<string, { anchor: Anchor; layout: TikTokTextLayout | null }>();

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

/**
 * "Like Watermark v1" on a style whose renderer reports no Watermark v1 spot of its own: the spot its
 * own watermark (its "Watermark v1") takes around the text, read from its settings, else under the
 * end of the text. The stamp still sits on the text box the renderer reports THIS frame, so it moves,
 * grows and glides with the words exactly like the box. Pure; exported for tests.
 */
export function tiktokFollowSpot(style: Pick<LyricStyleConfig, 'animationStyle' | 'watermarkPosition'> | null | undefined, screen: number): TikTokWmSpotName {
  const st = (style ?? {}) as Record<string, unknown> & Pick<LyricStyleConfig, 'animationStyle' | 'watermarkPosition'>;
  const odd = Math.abs(Math.floor(Number.isFinite(screen) ? screen : 0)) % 2 === 1;
  const nested = (k: string) => ((st[k] ?? {}) as Record<string, unknown>);
  switch (st.animationStyle) {
    case 'ourplaylist-v2': {
      // its Watermark v1 place: jump = under the end of one line, the start of the next
      const p = nested('ourplaylist2').wmPlace ?? 'jump';
      if (p === 'right') return 'below-right';
      if (p === 'left') return 'below-left';
      if (p === 'centre') return 'below-centre';
      if (p === 'around') return tiktokSmartSpot(screen);
      return odd ? 'below-left' : 'below-right';
    }
    case 'rain-lyrics-v1':
      return 'below-right';
    case 'rincvz-v1':
      return nested('rincvzV1').wmPlace === 'bottom' ? 'below-centre' : 'below-left';
    case 'ezret-v1':
      // the @handle sits under the serif line, left or right, following the style's own side
      return nested('ezretV1').wmSide === 'right' ? 'below-right' : 'below-left';
    case 'thunderclouds-v2': {
      const p = nested('thunder2').wmSpot ?? 'both';
      return p === 'left' ? 'below-left' : p === 'right' ? 'below-right' : odd ? 'below-left' : 'below-right';
    }
    case 'riri-v1':
    case 'riri-v2': {
      const r = nested('riri');
      if ((r.wmPlace ?? 'player') === 'player') {
        const side = r.wmSide ?? 'right';
        return side === 'above' ? 'above-centre' : side === 'below' ? 'below-centre' : 'beside';
      }
      break;
    }
  }
  switch (st.watermarkPosition) {
    case 'block-below':
    case 'below':
    case 'frame-bottom-center':
      return 'below-centre';
    case 'block-above':
    case 'above':
    case 'frame-top-center':
      return 'above-centre';
    case 'frame-top-left':
    case 'top-left':
      return 'above-left';
    case 'frame-top-right':
    case 'top-right':
      return 'above-right';
    case 'frame-bottom-left':
    case 'bottom-left':
    case 'follow':
      return 'below-left';
    case 'player-right':
      return 'beside';
    default:
      return 'below-right';
  }
}

/** Whether the stamp bends with the style's Fractal warp this frame ("Warp the watermark too"). */
export function tiktokWarpsWithFrame(style: LyricStyleConfig): boolean {
  const s = tiktokWmSettings(style);
  return s.enabled && s.warp;
}

/** The stamp's name / note colours for a frame whose lyrics are drawn in `ink`: the default white takes dark lyrics' colour (so it reads on a light background); light lyrics and picked colours keep theirs. */
export function tiktokInkColours(s: Pick<TikTokWmSettings, 'textColor' | 'logoColor'>, ink: string | undefined): Pick<TikTokWmSettings, 'textColor' | 'logoColor'> {
  const keep = { textColor: s.textColor, logoColor: s.logoColor };
  if (!ink || !HEX.test(ink) || s.textColor !== TIKTOK_WM_DEFAULTS.textColor || s.logoColor !== TIKTOK_WM_DEFAULTS.logoColor) return keep;
  // light lyrics (on a dark background): the reference's soft white stays
  const n = parseInt(ink.slice(1), 16);
  const lum = (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
  if (lum >= 0.5) return keep;
  return { textColor: ink.toUpperCase(), logoColor: ink.toUpperCase() };
}

/** Where the stamp waits before the first lyric ('always' / 'interval'): centred under the middle of the frame. */
function idleAnchor(W: number, H: number): Anchor {
  const { box, cap } = tiktokIdleBox(W, H);
  return { x: box.x0, y: box.y1, cap, screen: -1, start: 0, end: Number.POSITIVE_INFINITY, fx: box.x0, fy: box.y1, fcap: cap, fNextTop: null, fbox: box, followSpot: 'below-centre' };
}

export const tiktokStats: { drawn: boolean; alpha: number; x: number; y: number; F: number; w: number; r: number; spot: TikTokWmSpot | null; box: TikTokBox | null; sweep: number | null; screen: number; shownAt: number; arrived: boolean } = { drawn: false, alpha: 0, x: 0, y: 0, F: 0, w: 0, r: 0, spot: null, box: null, sweep: null, screen: -1, shownAt: 0, arrived: false };

/**
 * Draws the stamp for this frame (after the style, before the raindrops). `t` = the lyric time
 * the style drew with (video time minus the timing offset).
 */
export function drawTikTokWatermark(ctx: Ctx2D, W: number, H: number, t: number, style: LyricStyleConfig, opts?: { scaleX?: number; scaleY?: number }): void {
  if (drawnThisFrame) return;
  tiktokStats.drawn = false;
  const s = tiktokWmSettings(style);
  if (!s.enabled || s.opacity <= 0) return;
  drawnThisFrame = true;
  const anchor = frameAnchor;
  const trackKey = `${Math.round(W)}x${Math.round(H)}`;
  const hidden = () => {
    followTracks.set(trackKey, tiktokFollowStep(followTracks.get(trackKey) ?? null, { t, visible: false, key: -1, x: 0, y: 0, r: 1, minWH: Math.min(W, H), shownAt: 0, follow: s.follow, glide: s.glide }).track);
  };
  // the text really drawn this frame (frame px), so the stamp sits against the words on screen
  // rather than the line's nominal layout box (words not sung yet, a whole block)
  let layout: TikTokTextLayout | null = null;
  if (anchor) {
    const kx = opts?.scaleX ?? 1;
    const ky = opts?.scaleY ?? 1;
    const ink = kx === 1 && ky === 1 ? frameInk(ctx) : frameInk(ctx).map((r) => ({ ...r, x0: r.x0 / kx, x1: r.x1 / kx, y0: r.y0 / ky, y1: r.y1 / ky }));
    layout = tiktokTextLayout(tiktokTextBox(anchor), !anchor.fbox, ink, W, H);
    lastText.set(trackKey, { anchor, layout });
  }
  // no lyric text on screen this frame. 'Every line' / 'First line' / 'Every N lines' fade out with
  // their screen (it is not drawn here); 'Always' holds at the last line's spot while that screen
  // fades out (never jumps elsewhere), 'Every N s' holds there; before the first lyric both wait
  // centred under the middle of the frame, where the text comes in.
  const held = anchor ? null : lastText.get(trackKey) ?? null;
  if (!anchor && held && s.show !== 'interval' && s.show !== 'always') return hidden();
  const st = tiktokWmState(s, t, anchor ?? (s.show === 'always' ? held?.anchor ?? null : null));
  if (st.alpha <= 0.002) return hidden();
  const a = anchor ?? held?.anchor ?? idleAnchor(W, H);
  if (held) layout = held.layout;
  Object.assign(s, tiktokInkColours(s, a.ink));
  kickFonts();
  const text = tiktokWmHandle(s, style);
  // username cap height = 26 % of the lyric cap height (reference: 17 px under a 65 px cap). A giant
  // word (a punch / poster word) counts as a big lyric line at most, so the stamp stays a stamp.
  const lyricCap = Math.min(a.fcap, 0.12 * Math.min(W, H));
  const F = Math.max(7, ((lyricCap * 0.26) / CAP) * (s.size / 100));
  const g = tiktokGeom(F);
  const sprite = spriteFor(s, text, F);
  if (!sprite) return hidden();

  // place it around the text on screen NOW (the box the renderer reported this frame, with its
  // transform), so it moves, scales and turns with the lyrics: smart random / fixed spot, a gap of
  // ~1/5 lyric cap, always inside the frame and never on the text
  const sw = sprite.w - sprite.ox * 2;
  const fl = s.float / 100;
  const floatX = 0.035 * g.D * fl;
  const floatY = 0.07 * g.D * fl;
  const box = layout?.box ?? tiktokTextBox(a);
  // sits right against the words: a clear space proportional to the row's size (plus the float's reach)
  const rowH = layout ? Math.min(layout.first.y1 - layout.first.y0, layout.last.y1 - layout.last.y0) : lyricCap / 0.72;
  const gap = tiktokGap(rowH, Math.min(W, H)) + Math.max(floatX, floatY);
  const margin = Math.max(3, 0.025 * Math.min(W, H)) + Math.max(floatX, floatY);
  // the intro's waiting spot: centred under where the text comes in, unless a fixed spot was picked
  const idle = a.screen === -1 && !anchor && !held;
  const place: TikTokWmPlace = idle && (s.place === 'smart' || s.place === 'follow') ? 'below-centre' : s.place;
  const followSpot = place === 'follow' ? a.followSpot ?? tiktokFollowSpot(style, a.screen) : undefined;
  const pl = tiktokPlace({ W, H, box, lineY: a.fy, lineCap: a.fcap, sw, r: g.r, gap, margin, place, screen: Math.max(0, a.screen), followSpot, first: layout?.first, last: layout?.last, avoid: frameAvoid });
  let x0 = pl.x0;
  let cy = pl.cy;
  // the user's nudge, relative to the chosen spot
  x0 += (s.offsetX / 100) * g.D;
  cy += (s.offsetY / 100) * g.D;
  // follow the text: smooth glide / instant jump to a new spot, and a new appearance (landing, a new
  // line, a move to a new word) restarts the glint so it plays every time
  const prevTrack = followTracks.get(trackKey) ?? null;
  const fol = tiktokFollowStep(prevTrack, {
    t,
    visible: true,
    key: a.screen,
    side: pl.spot,
    x: x0,
    y: cy,
    r: g.r,
    minWH: Math.min(W, H),
    shownAt: st.shownAt,
    follow: s.follow,
    glide: s.glide,
    ...tiktokGlintHold(s, t, prevTrack, st.until),
  });
  followTracks.set(trackKey, fol.track);
  x0 = fol.x;
  cy = fol.y;
  // mid-glide it stays clear of the words on screen now (the nudge sliders can still move it anywhere)
  if (fol.track.from && pl.fits && s.offsetX === 0 && s.offsetY === 0) ({ x0, cy } = tiktokKeepClear(pl.spot, x0, cy, box, sw, g.r, gap));
  // gentle float (slow figure-of-eight, < 0.1 D)
  if (fl > 0) {
    cy += Math.sin((t * Math.PI * 2) / 3.1) * floatY;
    x0 += Math.sin((t * Math.PI * 2) / 4.7 + 1.3) * floatX;
  }
  // keep it inside the frame
  x0 = Math.max(W * 0.015, Math.min(W * 0.985 - sw, x0));
  cy = Math.max(g.r + H * 0.01, Math.min(H * 0.99 - g.r, cy));

  const alpha = st.alpha * (s.opacity / 100);
  const dx = x0 - sprite.ox;
  const dy = cy - sprite.oy;
  ctx.save();
  // frame px; a scene buffer drawn at a reduced size (the warp's preview scale) passes its scale
  ctx.setTransform(opts?.scaleX ?? 1, 0, 0, opts?.scaleY ?? 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = 'none';
  ctx.shadowColor = 'rgba(0,0,0,0)';
  ctx.shadowBlur = 0;
  ctx.globalAlpha = alpha;
  ctx.drawImage(sprite.canvas as CanvasImageSource, dx, dy);

  // glint (the reference's light sweep): a narrow "/" band of white light, ~22 deg off vertical,
  // crossing left -> right. Only the glyphs catch it (ring, note, name): each lit glyph turns pure
  // white with a soft bloom around it that washes its drop shadow out, exactly like the clip.
  const sweep = tiktokGlintAt(s, t, fol, st.until);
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
  tiktokStats.w = sw;
  tiktokStats.r = g.r;
  tiktokStats.spot = pl.spot;
  tiktokStats.box = box;
  tiktokStats.sweep = sweep;
  tiktokStats.screen = a.screen;
  tiktokStats.shownAt = fol.appStart;
  tiktokStats.arrived = fol.arrived;
}
