/**
 * Renderer for "ilham v1 glow" and "ilham v2" (logic and measurements in ilhamFx.ts).
 *
 * Frame pipeline (identical in the live preview and the export; everything is a pure function of
 * the media time):
 *  1. Background: the imported video or the user's photos (cover-fit, slow push-in, photos change
 *     per phrase with a short cross-fade), desaturated, darkened and cooled, plus a vignette.
 *  2. Lyrics into a transparent text layer, and a second "glow source" layer that says how much
 *     each word glows (v1: the coloured bottom row glows hardest, as in the reference). v1's colour
 *     row carries the Fractal Ridges (WebGL2, Canvas 2D fallback) masked to its glyphs.
 *  3. v1: optional glass seams, then the measured float / sway moves both layers together.
 *     v2: the text card is projected in 3D (perspective strips) so it bends and turns.
 *  4. The Deep Glow engine adds the lyric bloom in linear light (WebGL2; Canvas 2D fallback),
 *     then the watermark and the clip fades. Phrase exits fade text + glow over `fadeOut`.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import type { PreparedPhoto } from './photoBackdrop';
import {
  applyHomography,
  capitalizeFirst,
  capitalizeRowStarts,
  findFxPhrase,
  fxIntroFade,
  fxRidgesAt,
  fxTokens,
  fxSlotGlyphs,
  ilhamFxSettings,
  ridgeDisplacement,
  ridgeMeander,
  ridgedFbm,
  splitV1Rows,
  v1BottomWordLook,
  fxFadeOutAlpha,
  v1FloatPose,
  v1Particles,
  v1TopWordLook,
  v1Tracking,
  ilhamV2Tracking,
  projectBounce,
  v2BouncePose,
  type V2BouncePose,
  v2Homography,
  v2Pose,
  v2WordLook,
  balanceRows,
  type FxRidge,
  type FxToken,
  type IlhamFxSettings,
} from './ilhamFx';
import { applyDeepGlowToCanvas } from './deepGlow';
import { shuffledIndex } from './shuffleOrder';
import { drawStyleWatermark } from './watermark';
import { maskCurseWord, shouldBlurLyricWord } from './profanity';
import { applyTextCase } from './lyrics';
import { formatCanvasFontStack, isFontFamilyAvailable } from './fonts';
import { gifFrameAt, gifFramesFor, previewVideoFor } from './movingBackdrop';
import { renderFractalRidges, type FractalRidgesSettings } from './fractalRidges';
import {
  ilhamV2Accent,
  ilhamV2AccentRow,
  ilhamV2Cracks,
  ILHAM_V2_SEGMENTS,
  ilhamV2BigLand,
  ilhamV2Hud,
  ilhamV2FlashMix,
  ilhamV2Inverted,
  ilhamV2WordLand,
  ilhamV2Zoom,
} from './ilhamV2';
import {
  RIRI_V2_BIG_SCALE,
  RIRI_V2_FONT_H,
  RIRI_V2_MAX_ROW,
  RIRI_V2_PITCH,
  ririV2BigLook,
  ririV2FrontLook,
  ririV2LightPools,
  ririV2Rows,
  ririV2Tracking,
} from './ririV2';

export const ILHAM_V1_FONT_STACK = '"Playfair Display", "Bodoni Moda", "Didot", Georgia, serif';
export const ILHAM_V2_FONT_STACK = '"Mickten", "Berkshire Swash", "Lobster Two", Georgia, cursive';

/** Font size as a share of the frame height at text size 70 (measured: cap height 0.067 H). */
const V1_FONT_H = 0.094;
const V2_FONT_H = 0.122;
/** Mickten (the reference face); both sizes re-fitted on the lotus clip (text block width within ~2 %). */
const V2_MICKTEN_FONT_H = 0.122;
const V2_MICKTEN_HSCALE = 0.88;
/** Horizontal squeeze (the reference faces are narrower than the free fonts). */
const V1_HSCALE = 0.82;
const V2_HSCALE = 0.88;

export interface IlhamFxFrameOptions {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  /** Media time with the project's timing offset already applied. */
  timeSec: number;
  lyrics: LyricLine[];
  style: LyricStyleConfig;
  backdropVideo?: HTMLVideoElement | null;
  backdropImage?: HTMLImageElement | HTMLCanvasElement | null;
  backdropPhotos?: PreparedPhoto[] | null;
  durationSec?: number;
  bpm?: number;
  /** Fade from / to black at the clip ends (export only). */
  clipFades?: boolean;
  /** Timeline time (before the lyric offset): the moving background loops on this clock. */
  mediaTimeSec?: number;
  /** Preview transport state (keeps the moving-background video playing / paused with it). */
  isPlaying?: boolean;
  /** True in the export: `backdropVideo` is then the moving background decoded frame-accurately. */
  exporting?: boolean;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

// ---- canvases --------------------------------------------------------------------------------

const CANVASES = new Map<string, HTMLCanvasElement>();
function layer(name: string, w: number, h: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  let c = CANVASES.get(name);
  if (!c) {
    c = document.createElement('canvas');
    CANVASES.set(name, c);
  }
  const W = Math.max(1, Math.ceil(w));
  const H = Math.max(1, Math.ceil(h));
  if (c.width !== W || c.height !== H) {
    c.width = W;
    c.height = H;
  }
  return c;
}

// ---- colour ----------------------------------------------------------------------------------

interface Rgb {
  r: number;
  g: number;
  b: number;
}
function rgb(hex: string): Rgb {
  const h = /^#[0-9a-fA-F]{6}$/.test(hex) ? hex : '#FFFFFF';
  return { r: parseInt(h.slice(1, 3), 16), g: parseInt(h.slice(3, 5), 16), b: parseInt(h.slice(5, 7), 16) };
}
function mixRgb(a: Rgb, b: Rgb, k: number): Rgb {
  return { r: a.r + (b.r - a.r) * k, g: a.g + (b.g - a.g) * k, b: a.b + (b.b - a.b) * k };
}
function css(c: Rgb, a = 1): string {
  return `rgba(${Math.round(c.r)},${Math.round(c.g)},${Math.round(c.b)},${clamp01(a).toFixed(3)})`;
}
const WHITE: Rgb = { r: 255, g: 255, b: 255 };
const BLACK: Rgb = { r: 0, g: 0, b: 0 };

// ---- background ------------------------------------------------------------------------------

function videoReady(v?: HTMLVideoElement | null): v is HTMLVideoElement {
  return Boolean(v && v.readyState >= 2 && v.videoWidth > 0 && v.videoHeight > 0);
}

function drawCover(
  ctx: CanvasRenderingContext2D,
  src: CanvasImageSource,
  sw: number,
  sh: number,
  W: number,
  H: number,
  zoom: number,
  alpha = 1
) {
  if (sw <= 0 || sh <= 0) return;
  const s = Math.max(W / sw, H / sh) * zoom;
  const dw = sw * s;
  const dh = sh * s;
  ctx.globalAlpha = alpha;
  ctx.drawImage(src, (W - dw) / 2, (H - dh) / 2, dw, dh);
  ctx.globalAlpha = 1;
}

let vignette: { w: number; h: number; c: HTMLCanvasElement } | null = null;
function getVignette(W: number, H: number): HTMLCanvasElement | null {
  if (vignette && vignette.w === W && vignette.h === H) return vignette.c;
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(W / 4));
  c.height = Math.max(1, Math.round(H / 4));
  const x = c.getContext('2d');
  if (!x) return null;
  const g = x.createRadialGradient(c.width / 2, c.height / 2, Math.min(c.width, c.height) * 0.3, c.width / 2, c.height / 2, Math.hypot(c.width, c.height) * 0.62);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, 'rgba(0,0,0,0.6)');
  x.fillStyle = g;
  x.fillRect(0, 0, c.width, c.height);
  vignette = { w: W, h: H, c };
  return c;
}

function drawBackground(
  ctx: CanvasRenderingContext2D,
  o: IlhamFxFrameOptions,
  s: IlhamFxSettings,
  phraseIndex: number,
  phraseStart: number,
  kind: 'v1' | 'riri' | 'ilham2',
  timeLeft = Infinity
) {
  const riri = kind !== 'v1';
  const { width: W, height: H, timeSec: t } = o;
  ctx.save();
  ctx.fillStyle = '#05070B';
  ctx.fillRect(0, 0, W, H);
  const push = 1.04 + 0.02 * Math.sin((2 * Math.PI * t) / 23);
  let drew = false;
  const photos = (o.backdropPhotos ?? []).filter((p) => p && p.sharp && p.width > 0);
  const mt = o.mediaTimeSec ?? t;
  try {
    // 1) the moving background the user picked (video or GIF), looping on the timeline clock
    if (s.bgMediaId && s.bgMediaKind === 'gif') {
      const g = gifFramesFor(s.bgMediaId);
      const f = g ? gifFrameAt(g, mt) : null;
      if (g && f) {
        drawCover(ctx, f, g.width, g.height, W, H, 1);
        drew = true;
      }
    } else if (s.bgMediaId && s.bgMediaKind === 'video') {
      const v = o.exporting ? (videoReady(o.backdropVideo) ? o.backdropVideo : null) : previewVideoFor(s.bgMediaId, mt, Boolean(o.isPlaying));
      if (v) {
        drawCover(ctx, v, v.videoWidth, v.videoHeight, W, H, 1);
        drew = true;
      }
    }
    if (drew) {
      // moving background drawn
    } else if (photos.length) {
      const idx = Math.max(0, phraseIndex);
      // photos in a shuffled order (every photo once per round, never the same one twice in a row)
      const cur = photos[shuffledIndex(idx, photos.length, 3)];
      const prev = photos[shuffledIndex(Math.max(0, idx - 1), photos.length, 3)];
      const k = phraseIndex > 0 && photos.length > 1 ? clamp01((t - phraseStart) / 0.3) : 1;
      const kb = 1.05 + 0.04 * clamp01((t - phraseStart) / 6);
      if (k < 1) drawCover(ctx, prev.sharp, prev.width, prev.height, W, H, kb + 0.04);
      drawCover(ctx, cur.sharp, cur.width, cur.height, W, H, kb, k);
      drew = true;
    } else if (riri) {
      // riri v2 draws its own navy light-pool background (below) unless media was picked
    } else if (videoReady(o.backdropVideo)) {
      drawCover(ctx, o.backdropVideo, o.backdropVideo.videoWidth, o.backdropVideo.videoHeight, W, H, push);
      drew = true;
    } else if (o.backdropImage) {
      const img = o.backdropImage as HTMLImageElement;
      const iw = (img as HTMLImageElement).naturalWidth || img.width;
      const ih = (img as HTMLImageElement).naturalHeight || img.height;
      if (iw > 0 && ih > 0) {
        drawCover(ctx, img, iw, ih, W, H, push);
        drew = true;
      }
    }
  } catch {
    drew = false;
  }
  if (!drew && kind === 'riri') {
    drawRiriV2Background(ctx, W, H, t, s.bgColor);
  } else if (!drew && kind === 'ilham2') {
    drawIlhamV2Background(ctx, W, H, t, s, phraseIndex, phraseStart, timeLeft);
  } else if (!drew) {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    const bg = s.bgColor ? rgb(s.bgColor) : null;
    g.addColorStop(0, bg ? css(bg) : '#141922');
    g.addColorStop(1, bg ? css(mixRgb(bg, BLACK, 0.75)) : '#040507');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }
  // Grade: the background keeps its own colours (no desaturation, no tint); only darken.
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  ctx.fillStyle = `rgba(2,3,6,${(clamp01(s.bgDim / 100) * 0.82).toFixed(3)})`;
  ctx.fillRect(0, 0, W, H);
  const vig = getVignette(W, H);
  if (vig) ctx.drawImage(vig, 0, 0, W, H);
  ctx.restore();
}

/** Draw one squared seven-segment glyph (the HUD face) with its top-left at (x, y), height h. */
function drawSegGlyph(ctx: CanvasRenderingContext2D, ch: string, x: number, y: number, h: number, outline: boolean) {
  const w = h * 0.62;
  const segs = ILHAM_V2_SEGMENTS[ch];
  const lw = outline ? Math.max(1, h * 0.035) : Math.max(1, h * 0.09);
  ctx.lineWidth = lw;
  if (ch === '<' || ch === '>') {
    ctx.beginPath();
    const l = ch === '<';
    ctx.moveTo(x + (l ? w * 0.8 : w * 0.2), y + h * 0.2);
    ctx.lineTo(x + (l ? w * 0.2 : w * 0.8), y + h * 0.5);
    ctx.lineTo(x + (l ? w * 0.8 : w * 0.2), y + h * 0.8);
    ctx.stroke();
    return;
  }
  if (ch === '/') {
    ctx.beginPath();
    ctx.moveTo(x + w * 0.85, y + h * 0.05);
    ctx.lineTo(x + w * 0.15, y + h * 0.95);
    ctx.stroke();
    return;
  }
  if (!segs) return;
  const m = h * 0.5;
  // segment rectangles (squared, thick for outline digits)
  const t = outline ? h * 0.14 : 0;
  const S2: Record<string, [number, number, number, number]> = {
    a: [x, y, x + w, y],
    b: [x + w, y, x + w, y + m],
    c: [x + w, y + m, x + w, y + h],
    d: [x, y + h, x + w, y + h],
    e: [x, y + m, x, y + h],
    f: [x, y, x, y + m],
    g: [x, y + m, x + w, y + m],
  };
  ctx.beginPath();
  for (const sg of segs) {
    const [x0, y0, x1, y1] = S2[sg];
    if (outline) {
      // hollow bars like the references' big LCD digits
      const horiz = y0 === y1;
      if (horiz) ctx.rect(Math.min(x0, x1), y0 - t / 2, Math.abs(x1 - x0), t);
      else ctx.rect(x0 - t / 2, Math.min(y0, y1), t, Math.abs(y1 - y0));
    } else {
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
    }
  }
  ctx.stroke();
}

/**
 * ilham v2 background: black (white on the flash part of a flash phrase), a haze of the phrase colour
 * and the flickering "matrix glitch" HUD: squared digit strings, big hollow LCD digits at the edges,
 * blurred light blocks, thin rules and chevrons, each cutting in and out in short time slices and
 * sometimes tearing sideways.
 */
function drawIlhamV2Background(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  t: number,
  s: IlhamFxSettings,
  phraseIndex: number,
  phraseStart: number,
  timeLeft = Infinity
) {
  // The white flash eases in and out (ilhamV2FlashMix) instead of a 1-frame cut, and lasts only
  // while its phrase is on screen (it never lingers in a gap).
  const fm = timeLeft > 0 ? ilhamV2FlashMix(t - phraseStart, timeLeft, ilhamV2Inverted(phraseIndex, s.invertEvery)) : 0;
  ctx.fillStyle = s.bgColor || '#010101';
  ctx.fillRect(0, 0, W, H);
  if (fm < 0.999) drawIlhamV2Hud(ctx, W, H, t, s, phraseIndex);
  if (fm > 0.001) {
    ctx.save();
    ctx.globalAlpha = fm;
    ctx.fillStyle = '#F2F2F2';
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }
}

/** ilham v2's colour haze + "matrix glitch" HUD (drawn under the white flash while it eases in). */
function drawIlhamV2Hud(ctx: CanvasRenderingContext2D, W: number, H: number, t: number, s: IlhamFxSettings, phraseIndex: number) {
  const k = clamp01(s.hud / 100);
  const acc = rgb(ilhamV2Accent(Math.max(0, phraseIndex), s.palette, s.accentColor, s.textColors, s.colorOrder));
  // colour haze around the text
  const g = ctx.createRadialGradient(W / 2, H * 0.48, 0, W / 2, H * 0.48, Math.max(W, H) * 0.55);
  g.addColorStop(0, css(acc, 0.16));
  g.addColorStop(0.5, css(acc, 0.05));
  g.addColorStop(1, css(acc, 0));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  if (k <= 0) return;
  const dim = mixRgb(acc, BLACK, 0.3);
  // Two passes for speed (a canvas blur per element is far too slow on phones): sharp elements
  // straight onto the frame, soft ones (light blocks, big LCD digits, out-of-focus strings) into a
  // quarter-size layer that is blurred once and scaled up.
  const q = 4;
  const SW = Math.max(8, Math.round(W / q));
  const SH = Math.max(8, Math.round(H / q));
  const soft = layer('fx-il2-hud-soft', SW, SH);
  const sc = soft?.getContext('2d') ?? null;
  if (sc) {
    sc.setTransform(1, 0, 0, 1, 0, 0);
    sc.clearRect(0, 0, SW, SH);
    sc.setTransform(1 / q, 0, 0, 1 / q, 0, 0);
  }
  ctx.save();
  for (const it of ilhamV2Hud(phraseIndex, t)) {
    const isSoft = it.kind === 'block' || it.kind === 'digit' || it.blur > 0.003;
    const c = isSoft ? sc : ctx;
    if (!c) continue;
    const draw = (dx: number, alphaK: number) => {
      c.globalAlpha = clamp01(it.alpha * k * alphaK * (isSoft && it.kind === 'code' ? 1.4 : 1));
      c.strokeStyle = css(it.kind === 'digit' ? acc : dim);
      c.fillStyle = css(acc);
      const x = it.x * W + dx;
      const y = it.y * H;
      if (it.kind === 'code') {
        const h = it.size * H;
        let gx = x;
        for (const ch of it.text) {
          drawSegGlyph(c, ch, gx, y, h, false);
          gx += h * 0.62 + h * 0.3;
        }
      } else if (it.kind === 'digit') {
        drawSegGlyph(c, it.text, x, y, it.size * H, true);
      } else if (it.kind === 'block') {
        c.fillRect(x, y, it.w * W, it.size * H);
      } else if (it.kind === 'vline') {
        c.lineWidth = Math.max(1, H * 0.0022);
        c.beginPath();
        c.moveTo(x, 0);
        c.lineTo(x, H);
        c.stroke();
      } else if (it.kind === 'chevron') {
        c.strokeStyle = css(mixRgb(acc, WHITE, 0.35));
        drawSegGlyph(c, it.text, x, y, it.size * H, false);
      } else {
        c.lineWidth = Math.max(1, H * 0.002);
        c.strokeRect(x, y, it.w * W, it.size * H);
      }
    };
    if (it.tear) {
      // glitch tear: the element shown twice, offset sideways, one copy ghosted
      draw(0, 0.5);
      draw(it.tear * W, 0.85);
    } else draw(0, 1);
  }
  ctx.globalAlpha = 1;
  if (soft && sc) {
    ctx.filter = `blur(${Math.max(1, H * 0.006).toFixed(2)}px)`;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(soft, 0, 0, SW, SH, 0, 0, W, H);
    ctx.filter = 'none';
  }
  ctx.restore();
}

/** riri v2 background: near-black navy with a moving gradient of four wandering, breathing blue light pools (ririV2LightPools). */
function drawRiriV2Background(ctx: CanvasRenderingContext2D, W: number, H: number, t: number, bgColor = '') {
  // a colour combo's background tints the field: the pools take that colour, the floor a deep shade of it
  const tint = bgColor ? rgb(bgColor) : null;
  const tintMax = tint ? Math.max(1, tint.r, tint.g, tint.b) : 1;
  ctx.fillStyle = tint ? css(mixRgb(BLACK, tint, 0.12)) : '#010307';
  ctx.fillRect(0, 0, W, H);
  const diag = Math.hypot(W, H);
  ctx.globalCompositeOperation = 'lighter';
  for (const p of ririV2LightPools(t)) {
    const x = p.x * W;
    const y = p.y * H;
    const r = p.r * diag;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    // default pools peak at ~66/255 in blue; a tint keeps its hue at the same relative strength
    const pk = Math.max(...p.color) / 66;
    const [cr, cg, cb] = tint
      ? [tint.r, tint.g, tint.b].map((v) => Math.round(Math.min(255, (v / tintMax) * Math.max(66, tintMax) * pk)))
      : p.color;
    // soft, wide falloff (gaussian-like stops) so no ring or banding shows
    for (const [k, a] of [[0, 1], [0.2, 0.82], [0.4, 0.52], [0.6, 0.25], [0.8, 0.08], [1, 0]] as const) {
      g.addColorStop(k, `rgba(${cr},${cg},${cb},${(a * p.a).toFixed(4)})`);
    }
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }
  ctx.globalCompositeOperation = 'source-over';
}

// ---- text helpers ----------------------------------------------------------------------------

const ADV_CACHE = new Map<string, number[]>();
/** Kerned per-character advances (advance of c_i = width(c_i c_i+1) − width(c_i+1)). */
function kernedAdvances(ctx: CanvasRenderingContext2D, font: string, text: string): number[] {
  const ready = typeof document !== 'undefined' && document.fonts ? document.fonts.check(font) : true;
  const key = `${font}|${ready ? 1 : 0}|${text}`;
  const hit = ADV_CACHE.get(key);
  if (hit) return hit;
  const chars = Array.from(text);
  const w = (s: string) => ctx.measureText(s).width;
  const out = chars.map((c, i) => (i < chars.length - 1 ? w(c + chars[i + 1]) - w(chars[i + 1]) : w(c)));
  if (ADV_CACHE.size > 600) {
    const first = ADV_CACHE.keys().next().value;
    if (first !== undefined) ADV_CACHE.delete(first);
  }
  ADV_CACHE.set(key, out);
  return out;
}

function trackedWidth(adv: number[], ls: number): number {
  if (!adv.length) return 0;
  return adv.reduce((a, b) => a + b, 0) + ls * (adv.length - 1);
}

/**
 * Per-character advances with the word gaps opened up: the reference's gaps between words grow
 * about twice as fast as the letter spacing ("IGNORE  ALL").
 */
function rowAdvances(adv: number[], text: string, ls: number, px: number): number[] {
  const chars = Array.from(text);
  return adv.map((a, i) => (chars[i] === ' ' ? a + Math.max(0, ls) * 1.6 + px * 0.06 : a));
}

function setSpacing0(ctx: CanvasRenderingContext2D) {
  if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = '0px';
}

/** Draws text one glyph at a time with tracking `ls` (px), `blur` 0..1 faked with 3 offset passes. */
function drawTracked(
  ctx: CanvasRenderingContext2D,
  /** the text, or one glyph per slot ('' = empty slot; see fxSlotGlyphs) */
  text: string | string[],
  adv: number[],
  x: number,
  y: number,
  ls: number,
  color: string,
  alpha: number,
  blurPx: number
) {
  const chars = typeof text === 'string' ? Array.from(text) : text;
  const passes: Array<[number, number]> = blurPx > 0.4 ? [[-blurPx, 0.3], [0, 0.4], [blurPx, 0.3]] : [[0, 1]];
  ctx.fillStyle = color;
  for (const [off, a] of passes) {
    ctx.globalAlpha = clamp01(alpha * a * (passes.length > 1 ? 1.15 : 1));
    let cx = x + off;
    for (let i = 0; i < chars.length; i++) {
      if (chars[i]) ctx.fillText(chars[i], cx, y);
      cx += adv[i] + ls;
    }
  }
  ctx.globalAlpha = 1;
}

/**
 * The word as laid out (`shown` false: the finished word while a word finisher shows part of it)
 * or as drawn (`shown` true: "per-").
 */
function displayWord(tok: FxToken, style: LyricStyleConfig, mode: 'upper' | 'none', shown = false): string {
  let w = shown ? tok.text : tok.layout ?? tok.text;
  if (style.blurProfanity !== false && shouldBlurLyricWord(w, true)) w = maskCurseWord(w);
  const tc = style.textCase && style.textCase !== 'none' ? style.textCase : mode;
  return applyTextCase(w, tc);
}

// ---- ridges ----------------------------------------------------------------------------------

/**
 * Slices one ridge seam through `layers` (same size) in place: pixels inside a thin vertical band
 * are re-sampled from a horizontally displaced position (derivative-of-gaussian pull towards the
 * meandering seam, modulated by a ridged fractal along its length).
 */
function applyRidge(
  layers: HTMLCanvasElement[],
  ridge: FxRidge,
  seamX: number,
  top: number,
  bottom: number,
  widthPx: number
) {
  const W = layers[0].width;
  const H = layers[0].height;
  const meanderMax = widthPx * 1.6;
  const x0 = Math.max(0, Math.floor(seamX - widthPx * 3.2 - meanderMax));
  const x1 = Math.min(W, Math.ceil(seamX + widthPx * 3.2 + meanderMax));
  const y0 = Math.max(0, Math.floor(top));
  const y1 = Math.min(H, Math.ceil(bottom));
  const bw = x1 - x0;
  const bh = y1 - y0;
  if (bw < 4 || bh < 4) return;
  // Per-row seam offset and per-pixel displacement are shared by every layer.
  const disp = new Float32Array(bw * bh);
  for (let yy = 0; yy < bh; yy++) {
    const yn = yy / Math.max(1, bh - 1);
    const sx = seamX + ridgeMeander(ridge, yn, widthPx) - x0;
    // fade the seam out at the band ends
    const endFade = Math.min(1, yn / 0.12, (1 - yn) / 0.12);
    for (let xx = 0; xx < bw; xx++) {
      disp[yy * bw + xx] = ridgeDisplacement(ridge, yn, xx - sx, widthPx) * Math.max(0, endFade);
    }
  }
  for (const c of layers) {
    const ctx = c.getContext('2d');
    if (!ctx) continue;
    let img: ImageData;
    try {
      img = ctx.getImageData(x0, y0, bw, bh);
    } catch {
      return;
    }
    const src = img.data;
    const out = new Uint8ClampedArray(src.length);
    for (let yy = 0; yy < bh; yy++) {
      const row = yy * bw;
      for (let xx = 0; xx < bw; xx++) {
        const fx = xx + disp[row + xx];
        const ix = Math.floor(fx);
        const f = fx - ix;
        const a = Math.max(0, Math.min(bw - 1, ix));
        const b = Math.max(0, Math.min(bw - 1, ix + 1));
        const pa = (row + a) * 4;
        const pb = (row + b) * 4;
        const po = (row + xx) * 4;
        out[po] = src[pa] + (src[pb] - src[pa]) * f;
        out[po + 1] = src[pa + 1] + (src[pb + 1] - src[pa + 1]) * f;
        out[po + 2] = src[pa + 2] + (src[pb + 2] - src[pa + 2]) * f;
        out[po + 3] = src[pa + 3] + (src[pb + 3] - src[pa + 3]) * f;
      }
    }
    img.data.set(out);
    ctx.putImageData(img, x0, y0);
  }
}

/** The bright hairline the reference's seams catch where they cross the glow. */
function drawRidgeHairline(
  ctx: CanvasRenderingContext2D,
  ridge: FxRidge,
  seamX: number,
  top: number,
  bottom: number,
  widthPx: number,
  color: string
) {
  const steps = 48;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineWidth = Math.max(1, widthPx * 0.13);
  for (let i = 0; i < steps; i++) {
    const a = i / steps;
    const b = (i + 1) / steps;
    const crest = ridgedFbm(a * 3.2 + ridge.age * 0.9, ridge.seed);
    const alpha = ridge.strength * Math.max(0, crest - 0.25) * 1.4;
    if (alpha < 0.02) continue;
    ctx.globalAlpha = Math.min(1, alpha);
    ctx.beginPath();
    ctx.moveTo(seamX + ridgeMeander(ridge, a, widthPx) * 0.92, top + (bottom - top) * a);
    ctx.lineTo(seamX + ridgeMeander(ridge, b, widthPx) * 0.92, top + (bottom - top) * b);
    ctx.stroke();
  }
  ctx.restore();
}

// ---- glow ------------------------------------------------------------------------------------

function textGlowSettings(s: IlhamFxSettings, v2: boolean, kind: 'v1' | 'riri' | 'ilham2' = 'v1') {
  if (kind === 'ilham2') {
    return {
      enabled: true,
      // deep glow: strong coloured bloom from the accent row and landing words
      radius: 70 + (s.glowSize / 100) * 600,
      exposure: (s.glow / 100) * 2.6,
      threshold: 0,
      thresholdSmooth: 0,
      repeatEdgePixels: true,
      colorMode: 'original' as const,
      glowColor: '#FFFFFF',
      falloff: 32,
      saturation: 130,
      aspect: 0,
      chromatic: 0,
    };
  }
  if (kind === 'riri') {
    return {
      enabled: true,
      // fitted to the reference: a tight white halo on the front text, a wide soft blue haze on the big copy
      radius: 50 + (s.glowSize / 100) * 420,
      exposure: (s.glow / 100) * 1.9,
      threshold: 0,
      thresholdSmooth: 0,
      repeatEdgePixels: true,
      colorMode: 'original' as const,
      glowColor: '#FFFFFF',
      falloff: 40,
      saturation: 100,
      aspect: 0,
      chromatic: 0,
    };
  }
  return {
    enabled: true,
    // v1 fitted to the reference's halo profile (added light at 1–180 px from the glyphs).
    radius: v2 ? 90 + (s.glowSize / 100) * 520 : 60 + (s.glowSize / 100) * 700,
    exposure: (s.glow / 100) * (v2 ? 1.7 : 2.5),
    threshold: 0,
    thresholdSmooth: 0,
    repeatEdgePixels: true,
    colorMode: 'original' as const,
    glowColor: '#FFFFFF',
    falloff: v2 ? 45 : 30,
    saturation: v2 ? 100 : 125,
    aspect: 0,
    chromatic: 0,
  };
}

// ---- v1 --------------------------------------------------------------------------------------

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** Deep, saturated version of the accent: how a colour-row word looks the moment it lands. */
function deepen(c: Rgb): Rgb {
  const f = (v: number) => 255 * Math.pow(v / 255, 1.6);
  return { r: f(c.r), g: f(c.g), b: f(c.b) };
}

function renderV1Text(
  T: CanvasRenderingContext2D,
  G: CanvasRenderingContext2D,
  o: IlhamFxFrameOptions,
  s: IlhamFxSettings,
  line: LyricLine,
  phraseStart: number,
  timeLeft: number,
  lineIndex: number
): Box | null {
  const { width: W, height: H, timeSec: t, style } = o;
  const toks = fxTokens(line);
  if (!toks.length) return null;
  const words = toks.map((k) => displayWord(k, style, 'upper'));
  const shownWords = toks.map((k) => displayWord(k, style, 'upper', true));
  const split = splitV1Rows(words);
  const rows = [words.slice(0, split).map((_, i) => i), words.slice(split).map((_, i) => i + split)].filter((r) => r.length);
  const sizeK = Math.max(0.4, Math.min(1.8, (style.normalTextSize ?? 70) / 70));
  let px = H * V1_FONT_H * sizeK;
  const age = t - phraseStart;
  const fontStack = v1FontStack(style);
  // Fit once per phrase (not per frame): the widest row at its widest spacing stays inside 90 %.
  const fitFont = `700 ${px}px ${fontStack}`;
  T.font = fitFont;
  setSpacing0(T);
  const maxLs = v1Tracking(8, s.expand, 0) * px;
  let widest = 0;
  for (const r of rows) {
    const txt = r.map((i) => words[i]).join(' ');
    widest = Math.max(widest, trackedWidth(rowAdvances(kernedAdvances(T, fitFont, txt), txt, maxLs, px), maxLs) * V1_HSCALE);
  }
  if (widest > W * 0.9) px *= (W * 0.9) / widest;
  const font = `700 ${px}px ${fontStack}`;
  for (const c of [T, G]) {
    c.font = font;
    c.textAlign = 'left';
    c.textBaseline = 'alphabetic';
    setSpacing0(c);
  }
  // Closed-form layout: spacing is a smooth function of time, positions stay fractional.
  const ls = v1Tracking(age, s.expand, timeLeft) * px;
  const vPos = (style.verticalPosition ?? 50) / 50;
  const topCenter = H * 0.44 * vPos;
  const pitch = px * 1.02;
  const capH = px * 0.71;
  const accent = rgb(s.accentColor);
  const deep = deepen(accent);
  const textC = rgb(s.textColor);
  const exitAlpha = fxFadeOutAlpha(timeLeft, s.fadeOut);
  const box: Box = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
  const R2 = layer('fx-row2', W, H);
  const r2 = R2?.getContext('2d') ?? null;
  if (r2) {
    r2.setTransform(1, 0, 0, 1, 0, 0);
    r2.clearRect(0, 0, W, H);
    r2.font = font;
    r2.textAlign = 'left';
    r2.textBaseline = 'alphabetic';
    setSpacing0(r2);
  }
  let row2Drawn = false;
  let row2Box: Box | null = null;

  rows.forEach((row, ri) => {
    const bottomRow = ri === 1;
    const txt = row.map((i) => words[i]).join(' ');
    const adv = rowAdvances(kernedAdvances(T, font, txt), txt, ls, px);
    const total = trackedWidth(adv, ls) * V1_HSCALE;
    const baseY = topCenter + ri * pitch + capH / 2;
    const rowLeft = W / 2 - total / 2;
    box.left = Math.min(box.left, rowLeft);
    box.right = Math.max(box.right, rowLeft + total);
    box.top = Math.min(box.top, baseY - capH);
    box.bottom = Math.max(box.bottom, baseY);
    if (bottomRow) row2Box = { left: rowLeft, right: rowLeft + total, top: baseY - capH, bottom: baseY };
    let charIdx = 0;
    row.forEach((wi, k) => {
      const w = words[wi];
      const n = Array.from(w).length;
      const wordAdv = adv.slice(charIdx, charIdx + n);
      let xOff = 0;
      for (let i = 0; i < charIdx; i++) xOff += adv[i] + ls;
      const wAge = t - toks[wi].start;
      const look = bottomRow ? v1BottomWordLook(wAge) : v1TopWordLook(wAge);
      if (look.alpha > 0.003) {
        // The colour row's own fill stays a little deeper than the accent: the fractal ridges light it up.
        const col = bottomRow ? mixRgb(deep, accent, look.color * (s.fractal.enabled ? 0.42 : 1)) : mixRgb(accent, textC, look.color);
        const a = look.alpha * exitAlpha;
        const blurPx = look.blur * px * 0.05;
        // text
        const tc = bottomRow && r2 ? r2 : T;
        tc.save();
        tc.translate(rowLeft, baseY);
        tc.scale(V1_HSCALE, 1);
        const glyphs = shownWords[wi] === w ? w : fxSlotGlyphs(w, shownWords[wi]);
        drawTracked(tc, glyphs, wordAdv, xOff, 0, ls, css(col), a, blurPx);
        tc.restore();
        if (bottomRow) row2Drawn = true;
        // glow source: the colour row glows hardest; a landing top word glows in the accent first
        G.save();
        G.translate(rowLeft, baseY);
        G.scale(V1_HSCALE, 1);
        const gcol = bottomRow ? accent : mixRgb(accent, textC, look.color);
        const ga = a * (bottomRow ? 0.25 + 0.75 * look.glow : 0.32 * look.glow);
        drawTracked(G, glyphs, wordAdv, xOff, 0, ls, css(gcol), ga, blurPx);
        G.restore();
      }
      charIdx += n + (k < row.length - 1 ? 1 : 0);
    });
  });

  // Particles drift inside the colour row's letters (clipped to the glyphs with source-atop).
  if (r2 && R2 && row2Drawn && row2Box) {
    const rb = row2Box as Box;
    const amount = s.particles;
    if (amount > 0) {
      const em = px;
      const parts = v1Particles(t, (rb.right - rb.left) / em, amount, lineIndex);
      const capTop = rb.top - capH * 0.08;
      const bandH = capH * 1.16;
      const blobCol = mixRgb(accent, WHITE, 0.72);
      r2.save();
      r2.globalCompositeOperation = 'source-atop';
      for (const p of parts) {
        if (p.alpha < 0.01) continue;
        const x = rb.left + p.x * em;
        const y = capTop + p.y * bandH;
        if (p.speck) {
          const rr = Math.max(0.6, p.r * em);
          r2.globalAlpha = p.alpha;
          r2.fillStyle = 'rgba(255,255,255,1)';
          r2.beginPath();
          r2.arc(x, y, rr, 0, Math.PI * 2);
          r2.fill();
        } else {
          const rr = p.r * em;
          const g = r2.createRadialGradient(x, y, 0, x, y, rr);
          g.addColorStop(0, css(blobCol, 1));
          g.addColorStop(0.45, css(blobCol, 0.55));
          g.addColorStop(1, css(blobCol, 0));
          r2.globalAlpha = p.alpha;
          r2.fillStyle = g;
          r2.fillRect(x - rr, y - rr, rr * 2, rr * 2);
        }
      }
      r2.restore();
    }
    // Fractal Ridges (Alight Motion ridges2) inside the colour row's glyphs.
    const fr = s.fractal;
    if (fr.enabled && fr.opacity > 0) {
      const pad = px * 0.35;
      const bx = Math.max(0, Math.floor(rb.left - pad));
      const by = Math.max(0, Math.floor(rb.top - capH * 0.35));
      const bw = Math.min(W, Math.ceil(rb.right + pad)) - bx;
      const bh = Math.min(H, Math.ceil(rb.bottom + capH * 0.35)) - by;
      const noise = bw > 2 && bh > 2 ? renderFractalRidges(bx, by, bw, bh, H, t, fr) : null;
      const M = noise ? layer('fx-ridges-mask', bw, bh) : null;
      const m = M?.getContext('2d');
      if (noise && M && m) {
        m.setTransform(1, 0, 0, 1, 0, 0);
        m.globalCompositeOperation = 'copy';
        m.globalAlpha = 1;
        m.drawImage(noise, 0, 0, bw, bh);
        // multiply by the text layer's alpha: only inside the glyphs
        m.globalCompositeOperation = 'destination-in';
        m.drawImage(R2, bx, by, bw, bh, 0, 0, bw, bh);
        m.globalCompositeOperation = 'source-over';
        r2.save();
        r2.globalCompositeOperation = fr.blend === 'add' ? 'lighter' : fr.blend === 'normal' ? 'source-atop' : fr.blend;
        r2.globalAlpha = clamp01(fr.opacity / 100);
        r2.drawImage(M, bx, by);
        // Crest bloom: a soft copy of the masked crests added on top so the white streaks shine
        // (they stay readable even on thin strokes and small text). Same field, so it moves with them.
        if (fr.blend === 'add' || fr.blend === 'screen') {
          r2.filter = `blur(${Math.max(1, px * 0.045).toFixed(2)}px)`;
          r2.globalAlpha = clamp01(fr.opacity / 100) * 0.65;
          r2.globalCompositeOperation = 'lighter';
          r2.drawImage(M, bx, by);
          r2.filter = 'none';
        }
        r2.restore();
      }
    }
    T.drawImage(R2, 0, 0);
  }
  return box;
}

// ---- riri v2 ---------------------------------------------------------------------------------

/**
 * The stacked styles (riri v2, ilham v2; see ririV2.ts / ilhamV2.ts): a huge copy of the phrase (front
 * layout ×2.4 about the frame centre) drawn straight onto the scene, the front text onto `T`, both
 * feeding the glow layer `G`. riri v2: steel-blue big copy with Fractal Ridges, white front text.
 * ilham v2: phrase colour palette, landing tint, translucent big copy greying out, zoom, wave warp,
 * white flash phrases. Returns the front block (frame coordinates).
 */
function renderStacked(
  mode: 'riri' | 'ilham2',
  S: CanvasRenderingContext2D,
  T: CanvasRenderingContext2D,
  G: CanvasRenderingContext2D,
  o: IlhamFxFrameOptions,
  s: IlhamFxSettings,
  line: LyricLine,
  phraseStart: number,
  timeLeft: number,
  phraseIndex: number
): Box | null {
  const { width: W, height: H, timeSec: t, style } = o;
  const il2 = mode === 'ilham2';
  const toks = fxTokens(line);
  if (!toks.length) return null;
  const words = toks.map((k) => displayWord(k, style, 'upper'));
  const shownWords = toks.map((k) => displayWord(k, style, 'upper', true));
  const sizeK = Math.max(0.4, Math.min(1.8, (style.normalTextSize ?? 70) / 70));
  // ilham v2 front caps are ~0.042 H in the references; riri v2's ~0.051 H
  const px = H * (il2 ? 0.06 : RIRI_V2_FONT_H) * sizeK;
  // ilham v2's Didone is condensed: draw the whole composition squeezed horizontally
  const hs = il2 && !(style.fontFamily === 'Vogue' && fontResolvesFamily('Vogue')) ? 0.86 : 1;
  const fontStack = v1FontStack(style);
  // single-weight display faces (Vogue, uploads) draw at their own weight: no faux bold
  const ownWeight = style.fontFamily === 'Vogue' && fontResolvesFamily('Vogue');
  const custom = Boolean((style.customFontFamily || '').trim());
  const font = `${ownWeight || custom ? 400 : il2 ? 600 : 700} ${px}px ${fontStack}`;
  const bigPx = px * RIRI_V2_BIG_SCALE;
  const bigFont = `${ownWeight || custom ? 400 : 600} ${bigPx}px ${fontStack}`;
  const age = t - phraseStart;
  // ilham v2: hold ~0.3 s, then an eased expand (~1.1 s) that stops; riri v2 keeps its linear creep
  const ls = (il2 ? ilhamV2Tracking(age, s.expand) : ririV2Tracking(age, s.expand)) * px;
  // wrap once per phrase (stable rows, never re-wraps mid-phrase)
  const life = Number.isFinite(timeLeft) ? age + Math.max(0, timeLeft) : age + 3;
  const lsEnd = (il2 ? ilhamV2Tracking(life, s.expand) : ririV2Tracking(Math.min(life, 1.5), s.expand)) * px;
  T.setTransform(1, 0, 0, 1, 0, 0);
  T.font = font;
  T.textAlign = 'left';
  T.textBaseline = 'alphabetic';
  setSpacing0(T);
  const widths = words.map((w) => trackedWidth(kernedAdvances(T, font, w), lsEnd));
  const spaceW = T.measureText(' ').width + lsEnd * 2;
  const rows = ririV2Rows(widths, spaceW, px, (W * RIRI_V2_MAX_ROW) / hs);
  const pitch = px * RIRI_V2_PITCH;
  const capH = px * 0.71;
  const vPos = (style.verticalPosition ?? 50) / 50;
  const cy = H * 0.5 * vPos;
  const cx = W / 2;
  // ilham v2: the big copy (~2.6x) creeps bigger through the phrase, faster than the front zoom
  const SC = il2 ? 2.55 * (1 + 0.05 * Math.min(Math.max(0, age), 4)) : RIRI_V2_BIG_SCALE;
  const flashPhrase = il2 && ilhamV2Inverted(phraseIndex, s.invertEvery);
  // 0..1 eased white flash (was a hard cut at ILHAM_V2_FLASH_AT)
  const fm = il2 ? ilhamV2FlashMix(age, timeLeft, flashPhrase) : 0;
  const phraseAccent = rgb(il2 ? ilhamV2Accent(phraseIndex, s.palette, s.accentColor, s.textColors, s.colorOrder) : s.accentColor);
  const DARK = rgb('#141414');
  const textNormal = rgb(s.textColor);
  const textC = mixRgb(textNormal, DARK, fm);
  const grey = mixRgb(textC, BLACK, 0.45);
  const accent = phraseAccent;
  const exitAlpha = fxFadeOutAlpha(timeLeft, s.fadeOut);
  const zoom = il2 ? ilhamV2Zoom(age, phraseIndex, s.zoom, flashPhrase) : 1;
  const box: Box = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
  const bigBox: Box = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };

  const B = layer('fx-riri-big', W, H);
  const b = B?.getContext('2d') ?? null;
  // zoom about the frame centre (both layers), applied as a canvas transform
  const zt: [number, number, number, number, number, number] = [zoom * hs, 0, 0, zoom, cx - cx * zoom * hs, cy - cy * zoom];
  if (b) {
    b.setTransform(1, 0, 0, 1, 0, 0);
    b.clearRect(0, 0, W, H);
    b.setTransform(...zt);
    b.font = bigFont;
    b.textAlign = 'left';
    b.textBaseline = 'alphabetic';
    setSpacing0(b);
  }
  T.setTransform(...zt);
  G.setTransform(...zt);
  G.font = font;
  G.textAlign = 'left';
  G.textBaseline = 'alphabetic';
  setSpacing0(G);

  const n = rows.length;
  rows.forEach((row, ri) => {
    const txt = row.map((i) => words[i]).join(' ');
    const chars = Array.from(txt);
    const adv = kernedAdvances(T, font, txt);
    const bigAdv = b ? kernedAdvances(b, bigFont, txt) : adv;
    const total = trackedWidth(adv, ls);
    const left = cx - total / 2;
    const baseY = cy - ((n - 1) * pitch) / 2 + ri * pitch + capH / 2;
    box.left = Math.min(box.left, left);
    box.right = Math.max(box.right, left + total);
    box.top = Math.min(box.top, baseY - capH);
    box.bottom = Math.max(box.bottom, baseY);
    const bigBase = cy + (baseY - cy) * SC;
    const accentRow = il2 && ilhamV2AccentRow(n, ri, row.length);
    const owner: number[] = [];
    // what each character slot draws: the laid-out word, or a finisher's "per-" in its slots
    const glyph: string[] = [];
    row.forEach((wi, k) => {
      const g = fxSlotGlyphs(words[wi], shownWords[wi]);
      for (let j = 0; j < g.length; j++) {
        owner.push(wi);
        glyph.push(g[j]);
      }
      if (k < row.length - 1) {
        owner.push(-1);
        glyph.push(' ');
      }
    });
    let x = left;
    for (let i = 0; i < chars.length; i++) {
      const wi = owner[i];
      if (wi >= 0 && chars[i] !== ' ' && glyph[i]) {
        const wAge = t - toks[wi].start;
        let a: number;
        let col: Rgb;
        let glowA: number;
        let glowCol: Rgb;
        if (il2) {
          const wl = ilhamV2WordLand(wAge);
          a = wl.alpha * exitAlpha;
          const final = accentRow ? mixRgb(accent, WHITE, 0.08) : textNormal;
          const landing = mixRgb(mixRgb(accent, BLACK, 0.45), mixRgb(accent, WHITE, 0.6), wl.tint);
          col = mixRgb(mixRgb(landing, final, wl.settle), DARK, fm);
          glowCol = mixRgb(accentRow ? accent : mixRgb(accent, WHITE, 0.3 + 0.7 * wl.settle), BLACK, fm);
          // white flash: a soft dark haze around the black letters (reference), not a light glow
          glowA = a * (accentRow ? 1 : 0.12 + 0.4 * wl.glow) * (1 - 0.97 * fm);
        } else {
          const fl = ririV2FrontLook(wAge);
          a = fl.alpha * exitAlpha;
          col = mixRgb(grey, textC, fl.color);
          glowCol = col;
          glowA = a * 0.6;
        }
        if (a > 0.003) {
          T.globalAlpha = a;
          T.fillStyle = css(col);
          T.fillText(glyph[i], x, baseY);
          G.globalAlpha = clamp01(glowA);
          G.fillStyle = css(glowCol);
          G.fillText(glyph[i], x, baseY);
        }
        let ba: number;
        let bcol: Rgb;
        if (il2) {
          const bl = ilhamV2BigLand(wAge);
          // big copy of a white row is translucent grey, of the colour row a dim deep colour
          ba = bl.alpha * exitAlpha * ((accentRow ? 0.8 : 0.6) * (1 - fm) + 0.75 * fm);
          bcol = mixRgb(accentRow ? mixRgb(accent, BLACK, 0.5) : rgb('#8A8A8E'), rgb('#8C8C8C'), fm);
        } else {
          const bl = ririV2BigLook(wAge);
          ba = bl.alpha * exitAlpha;
          bcol = mixRgb(BLACK, accent, Math.min(1.3, 0.72 * bl.gain));
        }
        if (b && ba > 0.003) {
          const fx = x + adv[i] / 2;
          // the reference's big face is lighter but as wide as the scaled front glyphs: stretch to ~95 %
          const hs = bigAdv[i] > 0 ? Math.max(0.9, Math.min(1.3, (adv[i] * RIRI_V2_BIG_SCALE * 0.95) / bigAdv[i])) * (SC / RIRI_V2_BIG_SCALE) : 1;
          const bx = cx + (fx - cx) * SC - (bigAdv[i] * hs) / 2;
          b.globalAlpha = ba;
          b.fillStyle = css(bcol);
          b.save();
          b.translate(bx, bigBase);
          if (hs !== 1) b.scale(hs, 1);
          b.fillText(glyph[i], 0, 0);
          b.restore();
          bigBox.left = Math.min(bigBox.left, bx);
          bigBox.right = Math.max(bigBox.right, bx + bigAdv[i] * hs);
          bigBox.top = Math.min(bigBox.top, bigBase - bigPx * 0.95);
          bigBox.bottom = Math.max(bigBox.bottom, bigBase + bigPx * 0.08);
        }
      }
      x += adv[i] + ls;
    }
  });
  T.globalAlpha = 1;
  G.globalAlpha = 1;
  T.setTransform(1, 0, 0, 1, 0, 0);
  G.setTransform(1, 0, 0, 1, 0, 0);
  if (b) b.setTransform(1, 0, 0, 1, 0, 0);
  const zmap = (bx: Box): Box => ({
    left: cx + (bx.left - cx) * zoom * hs,
    right: cx + (bx.right - cx) * zoom * hs,
    top: cy + (bx.top - cy) * zoom,
    bottom: cy + (bx.bottom - cy) * zoom,
  });
  const fbox = zmap(box);

  // ilham v2: Fractal Ridges through the front lyrics (the references' thin flowing hairlines).
  if (il2 && s.fractal.enabled && s.fractal.opacity > 0 && fbox.right > fbox.left) {
    const zpx = px * zoom;
    const fx0 = Math.max(0, Math.floor(fbox.left - zpx * 0.4));
    const fy0 = Math.max(0, Math.floor(fbox.top - zpx * 0.5));
    const fw = Math.min(W, Math.ceil(fbox.right + zpx * 0.4)) - fx0;
    const fh = Math.min(H, Math.ceil(fbox.bottom + zpx * 0.35)) - fy0;
    if (fw > 2 && fh > 2) {
      // a finer field than the big copy's: front glyphs are ~1/2.6 the size
      const fr = s.fractal;
      const noise = renderFractalRidges(fx0, fy0, fw, fh, H, t, fr);
      const M = noise ? layer('fx-il2-front-ridges', fw, fh) : null;
      const m = M?.getContext('2d');
      if (noise && M && m) {
        m.setTransform(1, 0, 0, 1, 0, 0);
        m.globalCompositeOperation = 'copy';
        m.globalAlpha = 1;
        m.drawImage(noise, 0, 0, fw, fh);
        m.globalCompositeOperation = 'destination-in';
        m.drawImage(T.canvas, fx0, fy0, fw, fh, 0, 0, fw, fh);
        m.globalCompositeOperation = 'source-over';
        T.save();
        T.setTransform(1, 0, 0, 1, 0, 0);
        T.globalCompositeOperation = ridgeComposite(s.fractal.blend);
        T.globalAlpha = clamp01(s.fractal.opacity / 100) * exitAlpha;
        T.drawImage(M, fx0, fy0);
        T.restore();
      }
    }
  }

  // ilham v2 seam tears: along a jagged seam the letters on one side slip by a couple of pixels
  // (the references' broken "ÉTERNEL" / "LUNGS" strokes). Driven by the Warp slider.
  if (il2 && s.warp > 0 && fbox.right > fbox.left) {
    const k = clamp01(s.warp / 100) * 2;
    const zpx = px * zoom;
    const x0 = Math.max(0, Math.floor(fbox.left - zpx * 0.5));
    const y0 = Math.max(0, Math.floor(fbox.top - zpx * 0.5));
    const ww = Math.min(W, Math.ceil(fbox.right + zpx * 0.5)) - x0;
    const hh = Math.min(H, Math.ceil(fbox.bottom + zpx * 0.4)) - y0;
    const cracks = ilhamV2Cracks(phraseIndex, t).slice(0, 2);
    if (ww > 4 && hh > 4 && cracks.length) {
      for (const [src, name] of [[T, 'fx-tear-t'], [G, 'fx-tear-g']] as const) {
        const tmp = layer(name, ww, hh);
        const tc = tmp?.getContext('2d');
        if (!tmp || !tc) continue;
        for (let ci = 0; ci < cracks.length; ci++) {
          const cr = cracks[ci];
          tc.setTransform(1, 0, 0, 1, 0, 0);
          tc.globalCompositeOperation = 'copy';
          tc.drawImage(src.canvas, x0, y0, ww, hh, 0, 0, ww, hh);
          tc.globalCompositeOperation = 'source-over';
          const dx = (ci % 2 ? -1 : 1) * Math.max(1, H * 0.0016) * k * cr.alpha;
          const dy = (ci % 2 ? 1 : -1) * Math.max(1, H * 0.0012) * k * cr.alpha;
          src.save();
          src.setTransform(1, 0, 0, 1, 0, 0);
          src.beginPath();
          const n = cr.path.length;
          const bw = fbox.right - fbox.left;
          const hgt = hh;
          for (let j = 0; j < n; j++) {
            const x = fbox.left + cr.x * bw + cr.path[j] * hgt * 0.35;
            const y = y0 + (j / (n - 1)) * hgt;
            if (j === 0) src.moveTo(x, y);
            else src.lineTo(x, y);
          }
          src.lineTo(x0 + ww, y0 + hh);
          src.lineTo(x0 + ww, y0);
          src.closePath();
          src.clip();
          src.clearRect(x0, y0, ww, hh);
          src.drawImage(tmp, x0 + dx, y0 + dy);
          src.restore();
        }
      }
    }
  }

  // ilham v2 bounce: the front lyrics (text + glow) bob, sway side to side, tilt and roll together
  // around the block centre (v2BouncePose; eased in from rest, smooth on the media clock).
  let outBox = fbox;
  if (il2 && s.bounce > 0 && fbox.right > fbox.left) {
    const pose = v2BouncePose(t, s.bounce, s.speed);
    if (pose.tx || pose.ty || pose.rotX || pose.rotY || pose.rotZ || pose.scale !== 1) {
      const pcx = (fbox.left + fbox.right) / 2;
      const pcy = (fbox.top + fbox.bottom) / 2;
      const zpx = px * zoom;
      const mx = zpx * 1.2;
      const rx0 = Math.max(0, Math.floor(fbox.left - mx));
      const ry0 = Math.max(0, Math.floor(fbox.top - mx));
      const rw = Math.min(W, Math.ceil(fbox.right + mx)) - rx0;
      const rh = Math.min(H, Math.ceil(fbox.bottom + mx)) - ry0;
      const dx = pose.tx * W;
      const dy = pose.ty * H;
      const focal = Math.max(W, H) * 1.25;
      if (rw > 2 && rh > 2) {
        for (const [ctxL, name] of [[T, 'fx-il2-bounce-t'], [G, 'fx-il2-bounce-g']] as const) {
          const tmp = layer(name, rw, rh);
          const tc = tmp?.getContext('2d');
          if (!tmp || !tc) continue;
          tc.setTransform(1, 0, 0, 1, 0, 0);
          tc.globalCompositeOperation = 'copy';
          tc.globalAlpha = 1;
          tc.drawImage(ctxL.canvas, rx0, ry0, rw, rh, 0, 0, rw, rh);
          tc.globalCompositeOperation = 'source-over';
          ctxL.save();
          ctxL.setTransform(1, 0, 0, 1, 0, 0);
          ctxL.globalAlpha = 1;
          ctxL.clearRect(rx0, ry0, rw, rh);
          ctxL.imageSmoothingEnabled = true;
          drawBounce(ctxL, tmp, rx0 - pcx, ry0 - pcy, pcx + dx, pcy + dy, pose, focal);
          ctxL.restore();
        }
        outBox = { left: fbox.left + dx, right: fbox.right + dx, top: fbox.top + dy, bottom: fbox.bottom + dy };
      }
    }
  }

  // white flash: the black letters sit in a soft dark haze (reference)
  if (il2 && fm > 0.01) {
    S.save();
    S.filter = `blur(${Math.max(1, px * zoom * 0.14).toFixed(2)}px)`;
    S.globalAlpha = 0.55 * fm;
    S.drawImage(T.canvas, 0, 0);
    S.filter = 'none';
    S.restore();
  }

  if (b && B && bigBox.right > bigBox.left) {
    const zb = zmap(bigBox);
    const zbig = bigPx * zoom;
    // Fractal Ridges flowing through the big letters (same field maths as ilham v1).
    // ilham v2: the big copy takes a coarser field (its glyphs are ~2.6x the front ones)
    const fr = il2 ? { ...s.fractal, scale: s.fractal.scale * 0.7, opacity: s.fractal.opacity * 0.5 } : s.fractal;
    const bx0 = Math.max(0, Math.floor(zb.left - zbig * 0.1));
    const by0 = Math.max(0, Math.floor(zb.top - zbig * 0.1));
    const bw = Math.min(W, Math.ceil(zb.right + zbig * 0.1)) - bx0;
    const bh = Math.min(H, Math.ceil(zb.bottom + zbig * 0.1)) - by0;
    if (fr.enabled && fr.opacity > 0 && bw > 2 && bh > 2) {
      const noise = renderFractalRidges(bx0, by0, bw, bh, H, t, fr);
      const M = noise ? layer('fx-riri-ridges', bw, bh) : null;
      const m = M?.getContext('2d');
      if (noise && M && m) {
        m.setTransform(1, 0, 0, 1, 0, 0);
        m.globalCompositeOperation = 'copy';
        m.globalAlpha = 1;
        m.drawImage(noise, 0, 0, bw, bh);
        m.globalCompositeOperation = 'destination-in';
        m.drawImage(B, bx0, by0, bw, bh, 0, 0, bw, bh);
        m.globalCompositeOperation = 'source-over';
        b.save();
        b.globalCompositeOperation = ridgeComposite(fr.blend);
        b.globalAlpha = clamp01(fr.opacity / 100);
        b.drawImage(M, bx0, by0);
        if (fr.blend === 'add' || fr.blend === 'screen') {
          b.filter = `blur(${Math.max(1, zbig * 0.03).toFixed(2)}px)`;
          b.globalAlpha = clamp01(fr.opacity / 100) * 0.5;
          b.globalCompositeOperation = 'lighter';
          b.drawImage(M, bx0, by0);
          b.filter = 'none';
        }
        b.restore();
      }
    }
    // big copy onto the scene with depth blur (ilham v2: a soft horizontal smear like the reference)
    S.save();
    S.globalAlpha = 1;
    if (il2) {
      // depth: a little blur on black, a heavy one on the white flash (reference)
      S.filter = `blur(${(zbig * (0.005 + 0.007 * fm)).toFixed(2)}px)`;
      S.drawImage(B, 0, 0);
    } else {
      S.filter = `blur(${Math.max(0.5, zbig * 0.004).toFixed(2)}px)`;
      S.drawImage(B, 0, 0);
    }
    S.filter = 'none';
    S.restore();
    if (fm < 0.999) {
      G.save();
      G.globalAlpha = (il2 ? 0.1 : 0.14) * (1 - fm);
      G.drawImage(B, 0, 0);
      G.restore();
    }
  }
  return outBox;
}

/**
 * Draws `src` (a crop whose top-left sits at (ox, oy) relative to the pivot) through the ilham v2
 * bounce pose around the screen point (cx, cy): vertical strips, each an affine quad between its
 * projected corners (perspective turn, tilt and roll without WebGL), with a hair of overlap so no
 * seams show.
 */
function drawBounce(
  ctx: CanvasRenderingContext2D,
  src: HTMLCanvasElement,
  ox: number,
  oy: number,
  cx: number,
  cy: number,
  pose: V2BouncePose,
  focal: number
) {
  const w = src.width;
  const h = src.height;
  const strips = Math.max(8, Math.min(64, Math.round(w / 14)));
  const P = (x: number, y: number): [number, number] => {
    const [X, Y] = projectBounce(pose, ox + x, oy + y, focal);
    return [cx + X, cy + Y];
  };
  for (let i = 0; i < strips; i++) {
    const sx0 = (i / strips) * w;
    const sx1 = ((i + 1) / strips) * w;
    const sw = sx1 - sx0;
    const p00 = P(sx0, 0);
    const p10 = P(sx1, 0);
    const p01 = P(sx0, h);
    const p11 = P(sx1, h);
    const a = (p10[0] - p00[0] + p11[0] - p01[0]) / 2 / sw;
    const b = (p10[1] - p00[1] + p11[1] - p01[1]) / 2 / sw;
    const c = (p01[0] - p00[0] + p11[0] - p10[0]) / 2 / h;
    const d = (p01[1] - p00[1] + p11[1] - p10[1]) / 2 / h;
    // centre the affine strip on its true projected centre (no drift between neighbouring strips)
    const mx = (p00[0] + p10[0] + p01[0] + p11[0]) / 4;
    const my = (p00[1] + p10[1] + p01[1] + p11[1]) / 4;
    ctx.setTransform(a, b, c, d, mx - (a * sw + c * h) / 2, my - (b * sw + d * h) / 2);
    const ow = Math.min(w - sx0, sw + 0.7);
    ctx.drawImage(src, sx0, 0, ow, h, 0, 0, ow, h);
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

function ridgeComposite(blend: FractalRidgesSettings['blend']): GlobalCompositeOperation {
  return blend === 'add' ? 'lighter' : blend === 'normal' ? 'source-atop' : blend;
}

/**
 * ilham v2's whole-frame wave warp (references: the entire picture, HUD and lyrics alike, bends in
 * slow travelling waves). Two passes of 2 px strips, horizontal then vertical, each strip slightly
 * over-wide so the frame edges never show. Warp 0..100 (50 = reference, ~0.6 % of H).
 */
function wholeFrameWarp(ctx: CanvasRenderingContext2D, W: number, H: number, t: number, amount: number) {
  const k = clamp01(amount / 100) * 2;
  if (k <= 0.001) return;
  // the references barely bend: straight HUD rules stay within ~2-3 px; a soft organic shimmer
  const A = H * 0.0026 * k;
  const tmp = layer('fx-il2-warp', W, H);
  const tc = tmp?.getContext('2d');
  if (!tmp || !tc) return;
  const strip = Math.max(2, Math.round(H / 400));
  const pad = A * 2.2;
  const pass = (horizontal: boolean) => {
    tc.setTransform(1, 0, 0, 1, 0, 0);
    tc.globalCompositeOperation = 'copy';
    tc.drawImage(ctx.canvas, 0, 0, W, H);
    tc.globalCompositeOperation = 'source-over';
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = true;
    const n = horizontal ? H : W;
    for (let i = 0; i < n; i += strip) {
      const u = i / H;
      const d = horizontal
        ? A * (0.6 * Math.sin(2 * Math.PI * (u / 0.53 + t * 0.21)) + 0.35 * Math.sin(2 * Math.PI * (u / 0.31 - t * 0.37) + 1.3) + 0.25 * Math.sin(2 * Math.PI * (u / 0.17 + t * 0.53) + 4.1))
        : A * (0.55 * Math.sin(2 * Math.PI * (u / 0.61 - t * 0.19) + 0.7) + 0.3 * Math.sin(2 * Math.PI * (u / 0.29 + t * 0.41) + 2.1) + 0.2 * Math.sin(2 * Math.PI * (u / 0.19 - t * 0.47) + 5.2));
      if (horizontal) ctx.drawImage(tmp, 0, i, W, strip, d - pad, i, W + pad * 2, strip);
      else ctx.drawImage(tmp, i, 0, strip, H, i, d - pad, strip, H + pad * 2);
    }
    ctx.restore();
  };
  pass(true);
  pass(false);
}

function fontResolvesFamily(family: string): boolean {
  return isFontFamilyAvailable(family, typeof document !== 'undefined' && document.fonts ? document.fonts.size : 0);
}

function v1FontStack(style: LyricStyleConfig): string {
  const fam = style.fontFamily || 'Playfair Display';
  if (fam === 'Playfair Display' && !style.customFontFamily) return ILHAM_V1_FONT_STACK;
  return formatCanvasFontStack(fam, style.customFontFamily);
}

// ---- v2 --------------------------------------------------------------------------------------

interface CardLayout {
  canvas: HTMLCanvasElement;
  glow: HTMLCanvasElement;
  /** Card size and where its centre sits on the frame. */
  w: number;
  h: number;
  cx: number;
  cy: number;
}

let fontProbe: { key: string; ok: boolean } | null = null;
/** True when `family` really resolves (its own glyph widths differ from the fallback's). */
function fontResolves(family: string): boolean {
  if (typeof document === 'undefined') return false;
  const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
  const key = `${family}|${fonts ? fonts.size : 0}|${fonts ? fonts.status : ''}`;
  if (fontProbe && fontProbe.key === key) return fontProbe.ok;
  const c = layer('fx-font-probe', 4, 4)?.getContext('2d');
  let ok = false;
  if (c) {
    const sample = 'For you, risk it all Wg';
    c.font = '40px monospace';
    const a = c.measureText(sample).width;
    c.font = `40px "${family}", monospace`;
    const b = c.measureText(sample).width;
    ok = Math.abs(a - b) > 0.5;
  }
  fontProbe = { key, ok };
  return ok;
}

function v2FontStack(style: LyricStyleConfig): { stack: string; mickten: boolean } {
  const fam = style.fontFamily || 'Mickten';
  const stack = fam === 'Berkshire Swash' && !style.customFontFamily ? '"Berkshire Swash", "Lobster Two", Georgia, cursive' : formatCanvasFontStack(fam, style.customFontFamily);
  const first = /^\s*"([^"]+)"/.exec(stack)?.[1] ?? fam;
  const mickten = /mickten/i.test(first) && fontResolves(first);
  return { stack, mickten };
}

function renderV2Card(
  o: IlhamFxFrameOptions,
  s: IlhamFxSettings,
  line: LyricLine,
  lineIndex: number,
  phraseStart: number,
  timeLeft: number
): CardLayout | null {
  const { width: W, height: H, timeSec: t, style } = o;
  const toks = fxTokens(line);
  if (!toks.length) return null;
  const rawWords = toks.map((k) => displayWord(k, style, 'none'));
  const rawShown = toks.map((k) => displayWord(k, style, 'none', true));
  const sizeK = Math.max(0.4, Math.min(1.8, (style.normalTextSize ?? 70) / 70));
  const aspect = W / H;
  const { stack, mickten } = v2FontStack(style);
  const hscale = mickten ? V2_MICKTEN_HSCALE : V2_HSCALE;
  let px = H * (mickten ? V2_MICKTEN_FONT_H : V2_FONT_H) * sizeK;
  const colW = aspect >= 1.2 ? W * 0.42 : W * 0.5;
  const measureCtx = layer('fx-measure', 4, 4)?.getContext('2d');
  if (!measureCtx) return null;
  const fontOf = (p: number) => `400 ${p}px ${stack}`;
  setSpacing0(measureCtx);
  measureCtx.font = fontOf(px);
  const meas = (str: string) => measureCtx.measureText(str).width * hscale;
  // longest single word (capitalised, the widest it can be) must fit the column
  const longest = Math.max(...rawWords.map((w) => meas(capitalizeFirst(w))));
  if (longest > colW) {
    px *= colW / longest;
    measureCtx.font = fontOf(px);
  }
  const rows = balanceRows(rawWords.map(meas), meas(' '), px, colW);
  // Each displayed row starts with a capital ("For you, / I'll risk it all").
  const capitalise = style.textCase !== 'lower';
  const words = capitalise ? capitalizeRowStarts(rawWords, rows) : rawWords.slice();
  // a finisher's "per-" is drawn at the left of the finished word's slot
  const shownWords = capitalise ? capitalizeRowStarts(rawShown, rows) : rawShown.slice();
  const pitch = px * 1.04;
  const pad = px * 0.9;
  const rowW = rows.map((r) => meas(r.map((i) => words[i]).join(' ')));
  const cw = Math.ceil(Math.max(...rowW) + pad * 2);
  const ch = Math.ceil(rows.length * pitch + pad * 2);
  const C = layer('fx-card', cw, ch);
  const CG = layer('fx-card-glow', cw, ch);
  if (!C || !CG) return null;
  const c = C.getContext('2d');
  const g = CG.getContext('2d');
  if (!c || !g) return null;
  const textC = rgb(s.textColor);
  const grey = mixRgb(textC, { r: 128, g: 128, b: 132 }, 0.55);
  const exitAlpha = fxFadeOutAlpha(timeLeft, s.fadeOut);
  const exitT = 1 - exitAlpha;
  for (const k of [c, g]) {
    k.setTransform(1, 0, 0, 1, 0, 0);
    k.clearRect(0, 0, cw, ch);
    k.font = fontOf(px);
    k.textBaseline = 'middle';
    k.textAlign = 'left';
    setSpacing0(k);
  }
  const spaceW = measureCtx.measureText(' ').width;
  rows.forEach((row, ri) => {
    let x = 0;
    const y = pad + ri * pitch + pitch / 2;
    row.forEach((wi) => {
      const w = words[wi];
      const ww = measureCtx.measureText(w).width;
      const look = v2WordLook(t - toks[wi].start);
      if (look.alpha > 0.003) {
        const a = look.alpha * exitAlpha;
        const col = css(mixRgb(grey, textC, look.color));
        const blur = (look.blur + exitT) * px * 0.05;
        for (const [k, isGlow] of [[c, false], [g, true]] as const) {
          k.save();
          k.translate(pad, 0);
          k.scale(hscale, 1);
          k.fillStyle = isGlow ? css(textC) : col;
          const passes: Array<[number, number]> = blur > 0.4 ? [[-blur, 0.33], [0, 0.4], [blur, 0.33]] : [[0, 1]];
          for (const [off, pa] of passes) {
            k.globalAlpha = clamp01((isGlow ? a * look.glow * 0.8 : a) * pa * (passes.length > 1 ? 1.1 : 1));
            k.fillText(shownWords[wi], x + off, y);
          }
          k.restore();
        }
      }
      x += ww + spaceW;
    });
  });
  // occasional ridge seam through the card (lighter than v1)
  const ridges = fxRidgesAt(lineIndex, phraseStart, t, s.ridges * 0.7);
  for (const r of ridges) {
    applyRidge([C, CG], r, pad + r.u * (cw - pad * 2), pad * 0.3, ch - pad * 0.3, px * 0.2);
  }
  const vPos = (style.verticalPosition ?? 50) / 50;
  const leftX = aspect >= 1.2 ? W * 0.12 : W * 0.07;
  return {
    canvas: C,
    glow: CG,
    w: cw,
    h: ch,
    cx: leftX - pad + cw / 2,
    cy: H * 0.48 * vPos,
  };
}

/**
 * Draws `src` (centred at (cx, cy)) through the homography `h`, which works in frame-height units
 * around the card centre. The card is cut into a fine grid; each cell is drawn with the affine map
 * through its projected corners, which reproduces the reference's perspective turn, roll, shear
 * and squash without WebGL (sub-pixel error at this grid size).
 */
function drawCardHomography(ctx: CanvasRenderingContext2D, src: HTMLCanvasElement, cx: number, cy: number, h: number[], unit: number) {
  const w = src.width;
  const hh = src.height;
  const cols = Math.max(8, Math.min(48, Math.round(w / 16)));
  const rowsN = Math.max(2, Math.min(8, Math.round(hh / 40)));
  const proj = (x: number, y: number): [number, number] => {
    const [X, Y] = applyHomography(h, (x - w / 2) / unit, (y - hh / 2) / unit);
    return [cx + X * unit, cy + Y * unit];
  };
  // project the grid once
  const pts: Array<[number, number]> = [];
  for (let j = 0; j <= rowsN; j++) for (let i = 0; i <= cols; i++) pts.push(proj((i / cols) * w, (j / rowsN) * hh));
  const P = (i: number, j: number) => pts[j * (cols + 1) + i];
  for (let j = 0; j < rowsN; j++) {
    const sy0 = (j / rowsN) * hh;
    const sh = hh / rowsN;
    for (let i = 0; i < cols; i++) {
      const sx0 = (i / cols) * w;
      const sw = w / cols;
      const p00 = P(i, j);
      const p10 = P(i + 1, j);
      const p01 = P(i, j + 1);
      const p11 = P(i + 1, j + 1);
      const a = (p10[0] - p00[0] + p11[0] - p01[0]) / 2 / sw;
      const b = (p10[1] - p00[1] + p11[1] - p01[1]) / 2 / sw;
      const c = (p01[0] - p00[0] + p11[0] - p10[0]) / 2 / sh;
      const d = (p01[1] - p00[1] + p11[1] - p10[1]) / 2 / sh;
      // centre the affine cell on the true projected cell centre
      const mx = (p00[0] + p10[0] + p01[0] + p11[0]) / 4;
      const my = (p00[1] + p10[1] + p01[1] + p11[1]) / 4;
      ctx.setTransform(a, b, c, d, mx - (a * sw + c * sh) / 2, my - (b * sw + d * sh) / 2);
      // a hair of overlap hides the seams between cells
      const ow = Math.min(w - sx0, sw + 0.7);
      const oh = Math.min(hh - sy0, sh + 0.7);
      ctx.drawImage(src, sx0, sy0, ow, oh, 0, 0, ow, oh);
    }
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

// ---- entry -----------------------------------------------------------------------------------

export function renderIlhamFxFrame(o: IlhamFxFrameOptions): void {
  const { ctx, width: W, height: H, timeSec: t, lyrics, style } = o;
  // ilham v2 was rebuilt as a stacked style (the old Mickten v2 card renderer is no longer used).
  const v2 = false;
  const riri = style.animationStyle === 'riri-v2';
  const il2 = style.animationStyle === 'ilham-v2';
  const s = ilhamFxSettings(style);
  const phrase = findFxPhrase(lyrics, t);
  const line = phrase.visible && phrase.lineIndex >= 0 ? lyrics[phrase.lineIndex] : null;

  const S = layer('fx-scene', W, H);
  const T = layer('fx-text', W, H);
  const G = layer('fx-glow', W, H);
  const sctx = S?.getContext('2d');
  const tctx = T?.getContext('2d');
  const gctx = G?.getContext('2d');
  if (!S || !T || !G || !sctx || !tctx || !gctx) {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    return;
  }
  sctx.setTransform(1, 0, 0, 1, 0, 0);
  tctx.setTransform(1, 0, 0, 1, 0, 0);
  gctx.setTransform(1, 0, 0, 1, 0, 0);
  tctx.clearRect(0, 0, W, H);
  gctx.clearRect(0, 0, W, H);

  drawBackground(sctx, o, s, phrase.lineIndex, phrase.start, riri ? 'riri' : il2 ? 'ilham2' : 'v1', phrase.visible ? phrase.timeLeft : 0);

  let block: Box | null = null;
  if (riri || il2) {
    if (line) {
      try {
        block = renderStacked(riri ? 'riri' : 'ilham2', sctx, tctx, gctx, o, s, line, phrase.start, phrase.timeLeft, phrase.lineIndex);
        // ilham v2's name tag sits well clear of the text (reference: ~0.06 H under the last row)
        if (il2 && block) block = { ...block, bottom: Math.max(block.bottom + H * 0.02, H * 0.6) };
      } catch {
        block = null;
      }
    }
  } else if (!v2) {
    if (line) {
      try {
        block = renderV1Text(tctx, gctx, o, s, line, phrase.start, phrase.timeLeft, phrase.lineIndex);
      } catch {
        block = null;
      }
      if (block) {
        const ridges = fxRidgesAt(phrase.lineIndex, phrase.start, t, s.ridges);
        const px = H * V1_FONT_H;
        for (const r of ridges) {
          const seamX = block.left + r.u * (block.right - block.left);
          const top = block.top - px * 0.9;
          const bottom = block.bottom + px * 0.55;
          const wpx = px * 0.2;
          applyRidge([T, G], r, seamX, top, bottom, wpx);
          drawRidgeHairline(gctx, r, seamX, top, bottom, wpx, 'rgba(235,242,255,1)');
          drawRidgeHairline(tctx, r, seamX, top, bottom, wpx * 0.6, 'rgba(235,242,255,0.55)');
        }
        // Float / sway (measured on the reference): bob, sideways drift and tilt around the block centre.
        const pose = v1FloatPose(t, s.float);
        if (pose.dx || pose.dy || pose.rot) {
          const pcx = (block.left + block.right) / 2;
          const pcy = (block.top + block.bottom) / 2;
          for (const [src, c, name] of [[T, tctx, 'fx-float-t'], [G, gctx, 'fx-float-g']] as const) {
            const tmp = layer(name, W, H);
            const tc = tmp?.getContext('2d');
            if (!tmp || !tc) continue;
            tc.setTransform(1, 0, 0, 1, 0, 0);
            tc.globalCompositeOperation = 'copy';
            tc.drawImage(src, 0, 0);
            tc.globalCompositeOperation = 'source-over';
            c.save();
            c.setTransform(1, 0, 0, 1, 0, 0);
            c.clearRect(0, 0, W, H);
            c.imageSmoothingEnabled = true;
            c.translate(pcx + pose.dx * H, pcy + pose.dy * H);
            c.rotate(pose.rot);
            c.translate(-pcx, -pcy);
            c.drawImage(tmp, 0, 0);
            c.restore();
          }
          block = {
            left: block.left + pose.dx * H,
            right: block.right + pose.dx * H,
            top: block.top + pose.dy * H,
            bottom: block.bottom + pose.dy * H,
          };
        }
      }
    }
  } else {
    // (legacy card path, unused: ilham v2 renders through renderStacked)
    if (line) {
      const card = renderV2Card(o, s, line, phrase.lineIndex, phrase.start, phrase.timeLeft);
      if (card) {
        // The reference's own motion on the media clock (see V2_MOTION), in frame-height units.
        const hm = v2Homography(v2Pose(t));
        drawCardHomography(tctx, card.canvas, card.cx, card.cy, hm, H);
        drawCardHomography(gctx, card.glow, card.cx, card.cy, hm, H);
        const [ox, oy] = applyHomography(hm, 0, 0);
        const cx = card.cx + ox * H;
        const cy = card.cy + oy * H;
        block = { left: cx - card.w / 2, right: cx + card.w / 2, top: cy - card.h / 2, bottom: cy + card.h / 2 };
      }
    }
  }

  // text over the scene, then the glow in linear light
  sctx.drawImage(T, 0, 0);
  const fade = o.clipFades ? fxIntroFade(t) * (o.durationSec && o.durationSec > 1 ? clamp01((o.durationSec - t) / 0.5) : 1) : 1;
  const glow = textGlowSettings(s, v2, riri ? 'riri' : il2 ? 'ilham2' : 'v1');
  applyDeepGlowToCanvas(ctx, W, H, S, glow, { glowSource: G, blackFlashAlpha: 1 - fade });

  if ((style.watermarkText ?? '').trim()) {
    ctx.save();
    ctx.globalAlpha = fade;
    drawStyleWatermark({
      ctx,
      width: W,
      height: H,
      timeSec: t,
      style,
      color: '#FFFFFF',
      fontStack: '"Cadence Arial", Arial, sans-serif',
      fontWeight: 400,
      block: block
        ? { left: block.left, right: block.right, top: block.top, bottom: block.bottom, centerX: (block.left + block.right) / 2, centerY: (block.top + block.bottom) / 2 }
        : null,
      shadow: true,
      typingProfile: 'ilham',
    });
    ctx.restore();
  }
  if (il2) wholeFrameWarp(ctx, W, H, t, s.warp);
}
