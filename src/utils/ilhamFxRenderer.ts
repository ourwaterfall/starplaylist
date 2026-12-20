/**
 * Renderer for "ilham v1 glow" and "ilham v2 flower" (logic and measurements in ilhamFx.ts).
 *
 * Frame pipeline (identical in the live preview and the export; everything is a pure function of
 * the media time):
 *  1. Background: the imported video or the user's photos (cover-fit, slow push-in, photos change
 *     per phrase with a short cross-fade), desaturated, darkened and cooled, plus a vignette.
 *  2. Lyrics into a transparent text layer, and a second "glow source" layer that says how much
 *     each word glows (v1: the coloured bottom row glows hardest, as in the reference).
 *  3. v1: procedural fractal ridges sliced through both layers (CPU, only inside the thin seam).
 *     v2: the text card is projected in 3D (perspective strips) so it bends and turns; the flower
 *     is warped (two-pass wave warp) and also feeds the glow.
 *  4. The Deep Glow engine adds the lyric / flower bloom in linear light (WebGL2; Canvas 2D
 *     fallback), then the watermark and the clip fades.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import type { PreparedPhoto } from './photoBackdrop';
import {
  applyHomography,
  capitalizeFirst,
  capitalizeRowStarts,
  findFxPhrase,
  flowerPose,
  fxIntroFade,
  fxFadeOutAlpha,
  fxRidgesAt,
  fxTokens,
  ilhamFxSettings,
  ridgeDisplacement,
  ridgeMeander,
  ridgedFbm,
  splitV1Rows,
  v1BottomWordLook,
  v1ExitAlpha,
  v1Particles,
  v1TopWordLook,
  v1Tracking,
  v2Homography,
  v2Pose,
  v2WordLook,
  balanceRows,
  type FxRidge,
  type FxToken,
  type IlhamFxSettings,
} from './ilhamFx';
import { getFlowerSprite } from './ilhamFlower';
import { applyDeepGlowToCanvas } from './deepGlow';
import { drawStyleWatermark } from './watermark';
import { maskCurseWord, shouldBlurLyricWord } from './profanity';
import { applyTextCase } from './lyrics';
import { formatCanvasFontStack } from './fonts';
import { gifFrameAt, gifFramesFor, previewVideoFor } from './movingBackdrop';
import { renderFractalRidges } from './fractalRidges';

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
  v2: boolean
) {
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
      const cur = photos[idx % photos.length];
      const prev = photos[(idx - 1 + photos.length) % photos.length];
      const k = phraseIndex > 0 && photos.length > 1 ? clamp01((t - phraseStart) / 0.3) : 1;
      const kb = 1.05 + 0.04 * clamp01((t - phraseStart) / 6);
      if (k < 1) drawCover(ctx, prev.sharp, prev.width, prev.height, W, H, kb + 0.04);
      drawCover(ctx, cur.sharp, cur.width, cur.height, W, H, kb, k);
      drew = true;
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
  if (!drew) {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#141922');
    g.addColorStop(1, '#040507');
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
  text: string,
  adv: number[],
  x: number,
  y: number,
  ls: number,
  color: string,
  alpha: number,
  blurPx: number
) {
  const chars = Array.from(text);
  const passes: Array<[number, number]> = blurPx > 0.4 ? [[-blurPx, 0.3], [0, 0.4], [blurPx, 0.3]] : [[0, 1]];
  ctx.fillStyle = color;
  for (const [off, a] of passes) {
    ctx.globalAlpha = clamp01(alpha * a * (passes.length > 1 ? 1.15 : 1));
    let cx = x + off;
    for (let i = 0; i < chars.length; i++) {
      ctx.fillText(chars[i], cx, y);
      cx += adv[i] + ls;
    }
  }
  ctx.globalAlpha = 1;
}

function displayWord(tok: FxToken, style: LyricStyleConfig, mode: 'upper' | 'none'): string {
  let w = tok.text;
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

function textGlowSettings(s: IlhamFxSettings, v2: boolean) {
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
  const exitAlpha = v1ExitAlpha(timeLeft, s.fadeOut, Math.max(0, age) + Math.max(0, timeLeft));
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
        const col = bottomRow ? mixRgb(deep, accent, look.color * (s.fractal.enabled ? 0.6 : 1)) : mixRgb(accent, textC, look.color);
        const a = look.alpha * exitAlpha;
        const blurPx = look.blur * px * 0.05;
        // text
        const tc = bottomRow && r2 ? r2 : T;
        tc.save();
        tc.translate(rowLeft, baseY);
        tc.scale(V1_HSCALE, 1);
        drawTracked(tc, w, wordAdv, xOff, 0, ls, css(col), a, blurPx);
        tc.restore();
        if (bottomRow) row2Drawn = true;
        // glow source: the colour row glows hardest; a landing top word glows in the accent first
        G.save();
        G.translate(rowLeft, baseY);
        G.scale(V1_HSCALE, 1);
        const gcol = bottomRow ? accent : mixRgb(accent, textC, look.color);
        const ga = a * (bottomRow ? 0.25 + 0.75 * look.glow : 0.32 * look.glow);
        drawTracked(G, w, wordAdv, xOff, 0, ls, css(gcol), ga, blurPx);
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
        r2.restore();
      }
    }
    T.drawImage(R2, 0, 0);
  }
  return box;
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
  exitT: number,
  timeLeft: number
): CardLayout | null {
  const { width: W, height: H, timeSec: t, style } = o;
  const toks = fxTokens(line);
  if (!toks.length) return null;
  const rawWords = toks.map((k) => displayWord(k, style, 'none'));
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
  const exitAlpha = fxFadeOutAlpha(timeLeft, s.fadeOut, Math.max(0, t - phraseStart) + Math.max(0, timeLeft));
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
        const blur = (look.blur + (1 - exitAlpha)) * px * 0.05;
        for (const [k, isGlow] of [[c, false], [g, true]] as const) {
          k.save();
          k.translate(pad, 0);
          k.scale(hscale, 1);
          k.fillStyle = isGlow ? css(textC) : col;
          const passes: Array<[number, number]> = blur > 0.4 ? [[-blur, 0.33], [0, 0.4], [blur, 0.33]] : [[0, 1]];
          for (const [off, pa] of passes) {
            k.globalAlpha = clamp01((isGlow ? a * look.glow * 0.8 : a) * pa * (passes.length > 1 ? 1.1 : 1));
            k.fillText(w, x + off, y);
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

/** Two-pass wave warp of the flower sprite (horizontal then vertical slices). */
function warpFlower(src: HTMLCanvasElement, time: number, amount: number, key: string): HTMLCanvasElement {
  if (amount <= 0.01) return src;
  const w = src.width;
  const h = src.height;
  const A = layer(`fx-fw-a-${key}`, w, h);
  const B = layer(`fx-fw-b-${key}`, w, h);
  if (!A || !B) return src;
  const a = A.getContext('2d');
  const b = B.getContext('2d');
  if (!a || !b) return src;
  const amp = w * 0.022 * amount;
  const bands = 48;
  a.setTransform(1, 0, 0, 1, 0, 0);
  a.clearRect(0, 0, w, h);
  for (let i = 0; i < bands; i++) {
    const y0 = (i / bands) * h;
    const bh = h / bands + 0.6;
    const yn = (i + 0.5) / bands;
    const r = Math.abs(yn - 0.5) * 2; // stronger towards the petal tips
    const dx = amp * (0.35 + r) * (Math.sin(yn * 7.1 + time * 2.3) * 0.65 + Math.sin(yn * 15.3 - time * 3.1) * 0.35);
    a.drawImage(src, 0, y0, w, bh, dx, y0, w, bh);
  }
  b.setTransform(1, 0, 0, 1, 0, 0);
  b.clearRect(0, 0, w, h);
  for (let i = 0; i < bands; i++) {
    const x0 = (i / bands) * w;
    const bw = w / bands + 0.6;
    const xn = (i + 0.5) / bands;
    const r = Math.abs(xn - 0.5) * 2;
    const dy = amp * (0.35 + r) * (Math.sin(xn * 6.3 - time * 2.0 + 1.1) * 0.65 + Math.sin(xn * 13.7 + time * 2.7) * 0.35);
    b.drawImage(A, x0, 0, bw, h, x0, dy, bw, h);
  }
  return B;
}

function drawFlowers(
  ctxs: Array<{ ctx: CanvasRenderingContext2D; alpha: number }>,
  o: IlhamFxFrameOptions,
  s: IlhamFxSettings
) {
  const { width: W, height: H, timeSec: t } = o;
  const aspect = W / H;
  const introT = clamp01((t - 0.1) / 0.45);
  // back flowers first, main flower last
  for (let i = s.flowerCount - 1; i >= 0; i--) {
    const pose = flowerPose(i, t, s, aspect, introT);
    if (pose.alpha <= 0.003) continue;
    const sizePx = pose.size * H;
    const sprite = getFlowerSprite(s.flower, s.accentColor, sizePx, i);
    if (!sprite) continue;
    const warped = warpFlower(sprite, pose.time, (s.flowerWarp / 100) * (i === 0 ? 1 : 0.6), String(i));
    const drawSide = sizePx / 0.86;
    for (const { ctx, alpha } of ctxs) {
      ctx.save();
      ctx.translate(pose.cx * W, pose.cy * H);
      ctx.rotate(pose.rot);
      ctx.globalAlpha = clamp01(pose.alpha * alpha * (i === 0 ? 1 : 0.8));
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(warped, -drawSide / 2, -drawSide / 2, drawSide, drawSide);
      ctx.restore();
    }
  }
}

// ---- entry -----------------------------------------------------------------------------------

export function renderIlhamFxFrame(o: IlhamFxFrameOptions): void {
  const { ctx, width: W, height: H, timeSec: t, lyrics, style } = o;
  const v2 = style.animationStyle === 'ilham-v2';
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

  drawBackground(sctx, o, s, phrase.lineIndex, phrase.start, v2);

  let block: Box | null = null;
  if (!v2) {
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
      }
    }
  } else {
    // flower: into the scene (sharp) and the glow source
    drawFlowers(
      [
        { ctx: sctx, alpha: 1 },
        { ctx: gctx, alpha: s.flower === 'lotus' ? 0.2 : 0.38 },
      ],
      o,
      s
    );
    if (line) {
      const card = renderV2Card(o, s, line, phrase.lineIndex, phrase.start, phrase.exitT, phrase.timeLeft);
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
  const glow = textGlowSettings(s, v2);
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
}
