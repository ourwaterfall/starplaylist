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
  findFxPhrase,
  flowerPose,
  fxIntroFade,
  fxRidgesAt,
  fxTokens,
  ilhamFxSettings,
  ridgeDisplacement,
  ridgeMeander,
  ridgedFbm,
  splitV1Rows,
  v1BottomWordLook,
  v1Bob,
  v1TopWordLook,
  v1Tracking,
  v2CardPose,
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

export const ILHAM_V1_FONT_STACK = '"Playfair Display", "Bodoni Moda", "Didot", Georgia, serif';
export const ILHAM_V2_FONT_STACK = '"Berkshire Swash", "Lobster Two", Georgia, cursive';

/** Font size as a share of the frame height at text size 70 (measured: cap height 0.067 H). */
const V1_FONT_H = 0.094;
const V2_FONT_H = 0.112;
/** Horizontal squeeze (the reference faces are narrower than the free fonts). */
const V1_HSCALE = 0.84;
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
  try {
    if (photos.length) {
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
  // Grade: pull the colour out, cool it a touch, darken.
  if (s.bgDesat > 0) {
    ctx.globalCompositeOperation = 'saturation';
    ctx.globalAlpha = clamp01(s.bgDesat / 100);
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, W, H);
  }
  ctx.globalCompositeOperation = 'multiply';
  ctx.globalAlpha = 1;
  const cool = v2 && s.flower === 'lotus' ? rgb('#D8DADF') : mixRgb(rgb('#B9C4D8'), rgb(s.accentColor), 0.12);
  ctx.fillStyle = css(cool);
  ctx.fillRect(0, 0, W, H);
  ctx.globalCompositeOperation = 'source-over';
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
    radius: 90 + (s.glowSize / 100) * (v2 ? 520 : 1100),
    exposure: (s.glow / 100) * (v2 ? 1.7 : 3.4),
    threshold: 0,
    thresholdSmooth: 0,
    repeatEdgePixels: true,
    colorMode: 'original' as const,
    glowColor: '#FFFFFF',
    falloff: v2 ? 45 : 58,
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

function renderV1Text(
  T: CanvasRenderingContext2D,
  G: CanvasRenderingContext2D,
  o: IlhamFxFrameOptions,
  s: IlhamFxSettings,
  line: LyricLine,
  phraseStart: number,
  exitT: number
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
  // Fit: the widest row at its widest tracking must stay inside 90 % of the frame.
  const fitFont = `700 ${px}px ${ILHAM_V1_FONT_STACK}`;
  T.font = fitFont;
  setSpacing0(T);
  const maxLs = v1Tracking(6, s.expand, 1) * px;
  let widest = 0;
  for (const r of rows) {
    const txt = r.map((i) => words[i]).join(' ');
    widest = Math.max(widest, trackedWidth(rowAdvances(kernedAdvances(T, fitFont, txt), txt, maxLs, px), maxLs) * V1_HSCALE);
  }
  if (widest > W * 0.9) px *= (W * 0.9) / widest;
  const font = `700 ${px}px ${ILHAM_V1_FONT_STACK}`;
  for (const c of [T, G]) {
    c.font = font;
    c.textAlign = 'left';
    c.textBaseline = 'alphabetic';
    setSpacing0(c);
  }
  const ls = v1Tracking(age, s.expand, exitT) * px;
  const bob = v1Bob(t, s.motion, s.speed, o.bpm) * H;
  const vPos = (style.verticalPosition ?? 50) / 50;
  const topCenter = H * 0.44 * vPos + bob;
  const pitch = px * 1.02;
  const capH = px * 0.71;
  const accent = rgb(s.accentColor);
  const textC = rgb(s.textColor);
  const exitAlpha = 1 - clamp01(exitT);
  const box: Box = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };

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
    // Walk the words (offsets within the row text).
    let charIdx = 0;
    row.forEach((wi, k) => {
      const w = words[wi];
      const n = Array.from(w).length;
      const wordAdv = adv.slice(charIdx, charIdx + n);
      let xOff = 0;
      for (let i = 0; i < charIdx; i++) xOff += adv[i] + ls;
      const look = bottomRow ? v1BottomWordLook(t - toks[wi].start) : v1TopWordLook(t - toks[wi].start);
      if (look.alpha > 0.003) {
        let col: Rgb;
        if (bottomRow) col = mixRgb(mixRgb(accent, BLACK, 0.62), accent, look.color);
        else col = mixRgb(mixRgb(accent, WHITE, 0.3), textC, look.color);
        const a = look.alpha * exitAlpha;
        const blurPx = (look.blur + exitT * 0.8) * px * 0.06;
        for (const [c, glowLayer] of [[T, false], [G, true]] as const) {
          c.save();
          c.translate(rowLeft, baseY);
          c.scale(V1_HSCALE, 1);
          if (glowLayer) {
            const gcol = bottomRow ? mixRgb(accent, WHITE, 0.08) : textC;
            const ga = a * (bottomRow ? 0.6 + 0.4 * look.glow : 0.3 * look.glow);
            drawTracked(c, w, wordAdv, xOff, 0, ls, css(gcol), ga, blurPx);
          } else {
            drawTracked(c, w, wordAdv, xOff, 0, ls, css(col), a, blurPx);
          }
          c.restore();
        }
      }
      charIdx += n + (k < row.length - 1 ? 1 : 0);
    });
  });
  return box;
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

function renderV2Card(
  o: IlhamFxFrameOptions,
  s: IlhamFxSettings,
  line: LyricLine,
  lineIndex: number,
  phraseStart: number,
  exitT: number
): CardLayout | null {
  const { width: W, height: H, timeSec: t, style } = o;
  const toks = fxTokens(line);
  if (!toks.length) return null;
  const words = toks.map((k) => displayWord(k, style, 'none'));
  const sizeK = Math.max(0.4, Math.min(1.8, (style.normalTextSize ?? 70) / 70));
  const aspect = W / H;
  let px = H * V2_FONT_H * sizeK;
  const colW = aspect >= 1.2 ? W * 0.42 : W * 0.5;
  const measureCtx = layer('fx-measure', 4, 4)?.getContext('2d');
  if (!measureCtx) return null;
  const fontOf = (p: number) => `400 ${p}px ${ILHAM_V2_FONT_STACK}`;
  setSpacing0(measureCtx);
  measureCtx.font = fontOf(px);
  const meas = (str: string) => measureCtx.measureText(str).width * V2_HSCALE;
  // longest single word must fit the column
  const longest = Math.max(...words.map(meas));
  if (longest > colW) {
    px *= colW / longest;
    measureCtx.font = fontOf(px);
  }
  const rows = balanceRows(words.map(meas), meas(' '), px, colW);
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
  const exitAlpha = 1 - clamp01(exitT);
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
          k.scale(V2_HSCALE, 1);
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
  const leftX = aspect >= 1.2 ? W * 0.125 : W * 0.07;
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
 * Draws `src` (card centred at its own middle) projected in 3D onto `ctx` around (cx, cy):
 * vertical strips, each an affine quad between its projected corners, which reproduces the
 * reference's perspective turn, roll and bow without WebGL.
 */
function drawCard3D(
  ctx: CanvasRenderingContext2D,
  src: HTMLCanvasElement,
  cx: number,
  cy: number,
  pose: ReturnType<typeof v2CardPose>,
  focal: number
) {
  const w = src.width;
  const h = src.height;
  const strips = Math.max(8, Math.min(56, Math.round(w / 14)));
  const cY = Math.cos(pose.rotY), sY = Math.sin(pose.rotY);
  const cX = Math.cos(pose.rotX), sX = Math.sin(pose.rotX);
  const cZ = Math.cos(pose.rotZ), sZ = Math.sin(pose.rotZ);
  const bendDepth = pose.bend * w * 0.08;
  const proj = (x: number, y: number): [number, number] => {
    const u = x / (w / 2);
    let X = x * pose.scale;
    let Y = y * pose.scale;
    let Z = bendDepth * (u * u - 0.33);
    // roll (Z), then pitch (X), then yaw (Y)
    let x1 = X * cZ - Y * sZ;
    let y1 = X * sZ + Y * cZ;
    X = x1;
    Y = y1;
    y1 = Y * cX - Z * sX;
    let z1 = Y * sX + Z * cX;
    Y = y1;
    Z = z1;
    x1 = X * cY + Z * sY;
    z1 = -X * sY + Z * cY;
    X = x1;
    Z = z1;
    const k = focal / (focal + Z);
    return [cx + X * k, cy + Y * k];
  };
  for (let i = 0; i < strips; i++) {
    const sx0 = (i / strips) * w;
    const sx1 = ((i + 1) / strips) * w;
    const lx0 = sx0 - w / 2;
    const lx1 = sx1 - w / 2;
    const p00 = proj(lx0, -h / 2);
    const p10 = proj(lx1, -h / 2);
    const p01 = proj(lx0, h / 2);
    const p11 = proj(lx1, h / 2);
    // average the bottom edge in so the strip keeps its true height on both sides
    const sw = sx1 - sx0;
    const a = (p10[0] - p00[0] + p11[0] - p01[0]) / 2 / sw;
    const b = (p10[1] - p00[1] + p11[1] - p01[1]) / 2 / sw;
    const c = (p01[0] - p00[0] + p11[0] - p10[0]) / 2 / h;
    const d = (p01[1] - p00[1] + p11[1] - p10[1]) / 2 / h;
    ctx.setTransform(a, b, c, d, p00[0], p00[1]);
    // 0.6 px overlap hides seams between strips
    ctx.drawImage(src, sx0, 0, Math.min(w - sx0, sw + 0.6), h, 0, 0, Math.min(w - sx0, sw + 0.6), h);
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
        block = renderV1Text(tctx, gctx, o, s, line, phrase.start, phrase.exitT);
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
      const card = renderV2Card(o, s, line, phrase.lineIndex, phrase.start, phrase.exitT);
      if (card) {
        const pose = v2CardPose(t, s.motion, s.speed);
        const cx = card.cx + pose.tx * W;
        const cy = card.cy + pose.ty * H;
        const focal = Math.max(W, H) * 1.25;
        drawCard3D(tctx, card.canvas, cx, cy, pose, focal);
        drawCard3D(gctx, card.glow, cx, cy, pose, focal);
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
