/**
 * "ilham v1" lyric style renderer.
 *
 * Background (the user's photos, or the imported video) is cut to the reference's "zoom-bounce"
 * edit (zoomCuts.ts, measured with optical flow on the reference clips): short segments that start
 * on sung words, each one fast–slow–fast zoom in or out about the centre with a slight roll,
 * radial zoom blur on every boundary (the whole composite, lyrics included, as in the reference),
 * hard photo cuts hidden in that blur, a slow push-in on held notes. The picture ALWAYS covers the
 * frame: an exact cover constraint (coverFit.ts) runs after every motion term, so no edge of the
 * photo / video and no black ever shows, at any roll, zoom, wander, frame aspect or photo shape.
 * Small white regular Arial lyrics build word by word: each new word lands blurred and stretched
 * vertically and is sharp ~4 frames later, while the words already there smear sideways briefly.
 * No echoes or ghost copies.
 *
 * Performance (budget Android phones): words are pre-rendered once into small sprites (sharp /
 * soft / blurred) and cross-faded, photos are pre-scaled ImageBitmaps with a tiny pre-blurred
 * copy, the vignette is cached, and no ctx.filter runs per frame. The radial blur is 4 scaled
 * draws of one frame copy, only on boundary frames. Any draw error is caught per layer, so a bad
 * photo can never black out the preview.
 *
 * Every effect is a pure function of the media time, so preview and export match frame for frame.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import {
  buildIlhamTokens,
  computeIlhamGlitch,
  computeWordReveal,
  findIlhamPhrase,
  ilhamDisplayText,
  ilhamHash,
  layoutIlhamRows,
  type IlhamRowLayout,
  type IlhamToken,
} from './ilhamStyle';
import { smoothstep } from './cameraMotion';
import { computeZoomCam, computeZoomTimeline, findZoomSegment, type ZoomCam, type ZoomSegment } from './zoomCuts';
import { ARIAL_STACK, formatCanvasFontStack } from './fonts';
import { canvasFilterSupported, type PreparedPhoto } from './photoBackdrop';
import { constrainCover } from './coverFit';
import { drawStyleWatermark } from './watermark';
import { drawRidgesInGlyphs } from './fractalRidges';
import { ilhamFxSettings } from './ilhamFx';
import { maskCurseWord, shouldBlurLyricWord } from './profanity';
import type { WatermarkInkBounds } from './lyrics';
import { sharedWatermarkText } from './watermarkCreator';

/** Regular Arial (device Arial, else the bundled metric-identical Liberation Sans). */
export const ILHAM_FONT_STACK = ARIAL_STACK;

export interface IlhamFrameOptions {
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
  /** Fade in from black at the start and fade out at the end (export only; never a shrink). */
  clipFades?: boolean;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const easeOutCubic = (v: number) => 1 - Math.pow(1 - clamp01(v), 3);
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

function videoReady(v?: HTMLVideoElement | null): v is HTMLVideoElement {
  return Boolean(v && v.readyState >= 2 && v.videoWidth > 0 && v.videoHeight > 0);
}

function setSpacing(ctx: CanvasRenderingContext2D, value: string) {
  if ('letterSpacing' in ctx) {
    (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = value;
  }
}

function makeCanvas(w: number, h: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  return c;
}

// ---- Word sprites --------------------------------------------------------------------------

interface WordSprite {
  sharp: HTMLCanvasElement;
  soft: HTMLCanvasElement;
  blur: HTMLCanvasElement;
  /** Text origin (left, vertical middle) inside the sprite. */
  ox: number;
  oy: number;
  w: number;
  h: number;
}

const SPRITES = new Map<string, WordSprite>();
const SPRITE_LIMIT = 360;

function blurredCopy(src: HTMLCanvasElement, radius: number): HTMLCanvasElement {
  const out = makeCanvas(src.width, src.height)!;
  const octx = out.getContext('2d')!;
  if (canvasFilterSupported()) {
    octx.filter = `blur(${radius.toFixed(2)}px)`;
    octx.drawImage(src, 0, 0);
    octx.filter = 'none';
  } else {
    // Down/up-sample fallback (older Safari): close enough to a gaussian at these radii.
    const f = Math.max(1.4, radius / 1.1);
    const small = makeCanvas(src.width / f, src.height / f)!;
    const sctx = small.getContext('2d')!;
    sctx.imageSmoothingQuality = 'high';
    sctx.drawImage(src, 0, 0, small.width, small.height);
    octx.imageSmoothingQuality = 'high';
    octx.drawImage(small, 0, 0, src.width, src.height);
  }
  return out;
}

function getSprite(
  ctx: CanvasRenderingContext2D,
  text: string,
  font: string,
  fontPx: number,
  color: string
): WordSprite | null {
  const key = `${font}\u0000${color}\u0000${text}`;
  const hit = SPRITES.get(key);
  if (hit) {
    // LRU touch
    SPRITES.delete(key);
    SPRITES.set(key, hit);
    return hit;
  }
  const textW = ctx.measureText(text).width;
  const pad = Math.ceil(fontPx * 0.45);
  const w = Math.ceil(textW + pad * 2);
  const h = Math.ceil(fontPx * 1.65 + pad * 2);
  const raw = makeCanvas(w, h);
  if (!raw) return null;
  const sctx = raw.getContext('2d')!;
  sctx.font = font;
  setSpacing(sctx, '0px');
  sctx.textAlign = 'left';
  sctx.textBaseline = 'middle';
  sctx.fillStyle = color;
  sctx.shadowColor = 'rgba(0,0,0,0.6)';
  sctx.shadowBlur = fontPx * 0.2;
  sctx.shadowOffsetY = fontPx * 0.03;
  sctx.fillText(text, pad, h / 2);
  const sprite: WordSprite = {
    sharp: raw,
    soft: blurredCopy(raw, Math.max(0.8, fontPx * 0.045)),
    blur: blurredCopy(raw, Math.max(1.6, fontPx * 0.13)),
    ox: pad,
    oy: h / 2,
    w,
    h,
  };
  if (SPRITES.size >= SPRITE_LIMIT) {
    const first = SPRITES.keys().next().value;
    if (first !== undefined) SPRITES.delete(first);
  }
  SPRITES.set(key, sprite);
  return sprite;
}

let scratch: HTMLCanvasElement | null = null;

/**
 * Draws a word at a given blur level (0 sharp … 1 blurred) by cross-fading its pre-rendered
 * sharp / soft / blurred sprites in a scratch canvas ('lighter' = exact premultiplied mix), then
 * compositing once. `sx` / `sy` scale the sprite about its text origin (text width setting, landing
 * stretch). One drawImage when the word is at rest.
 */
function drawWord(
  ctx: CanvasRenderingContext2D,
  sp: WordSprite,
  x: number,
  y: number,
  alpha: number,
  blur: number,
  sx = 1,
  sy = 1
) {
  if (alpha <= 0.004) return;
  const b = clamp01(blur);
  const dw = sp.w * sx;
  const dh = sp.h * sy;
  const dx = Math.round(x - sp.ox * sx);
  const dy = Math.round(y - sp.oy * sy);
  ctx.globalAlpha = Math.min(1, alpha);
  if (b < 0.02 || b > 0.98) {
    const src = b < 0.02 ? sp.sharp : sp.blur;
    if (sx === 1 && sy === 1) ctx.drawImage(src, dx, dy);
    else ctx.drawImage(src, dx, dy, dw, dh);
    return;
  }
  const [a, c, u] = b < 0.5 ? [sp.sharp, sp.soft, b / 0.5] : [sp.soft, sp.blur, (b - 0.5) / 0.5];
  if (!scratch) scratch = makeCanvas(sp.w, sp.h);
  if (!scratch) return;
  if (scratch.width < sp.w || scratch.height < sp.h) {
    scratch.width = Math.max(scratch.width, sp.w);
    scratch.height = Math.max(scratch.height, sp.h);
  }
  const s = scratch.getContext('2d')!;
  s.globalCompositeOperation = 'source-over';
  s.globalAlpha = 1;
  s.clearRect(0, 0, sp.w, sp.h);
  s.globalAlpha = 1 - u;
  s.drawImage(a, 0, 0);
  s.globalCompositeOperation = 'lighter';
  s.globalAlpha = u;
  s.drawImage(c, 0, 0);
  s.globalCompositeOperation = 'source-over';
  s.globalAlpha = 1;
  ctx.drawImage(scratch, 0, 0, sp.w, sp.h, dx, dy, dw, dh);
}

/**
 * Sideways smear of an older word while a newer one lands (reference frames 12–14 of "you're my"):
 * the blurred sprite stretched a little horizontally under a fading sharp copy. A soft smear, not
 * offset copies, so it never reads as an echo.
 */
function drawSmearedWord(ctx: CanvasRenderingContext2D, sp: WordSprite, x: number, y: number, smear: number, sx: number, alpha = 1) {
  const k = clamp01(smear);
  const stretch = 1 + 0.16 * k;
  const a = clamp01(alpha);
  ctx.globalAlpha = (1 - 0.6 * k) * a;
  const dw = sp.w * sx;
  ctx.drawImage(sp.sharp, Math.round(x - sp.ox * sx), Math.round(y - sp.oy), dw, sp.h);
  ctx.globalAlpha = Math.min(1, 1.1 * k) * a;
  const bw = sp.w * sx * stretch;
  const cx = x - sp.ox * sx + dw / 2;
  ctx.drawImage(sp.blur, Math.round(cx - bw / 2), Math.round(y - sp.oy), bw, sp.h);
}

// ---- Layout cache ---------------------------------------------------------------------------

interface LineLayout {
  font: string;
  tokens: IlhamToken[];
  rows: IlhamRowLayout[];
}
const LAYOUTS = new WeakMap<LyricLine, LineLayout>();
const MEASURES = new Map<string, number>();

function measureWith(ctx: CanvasRenderingContext2D, font: string) {
  return (text: string) => {
    const key = `${font}\u0000${text}`;
    const hit = MEASURES.get(key);
    if (hit !== undefined) return hit;
    const prevFont = ctx.font;
    ctx.font = font;
    const w = ctx.measureText(text).width;
    ctx.font = prevFont;
    if (MEASURES.size > 3000) MEASURES.clear();
    MEASURES.set(key, w);
    return w;
  };
}

function layoutFor(ctx: CanvasRenderingContext2D, line: LyricLine, font: string, fontPx: number): LineLayout {
  const hit = LAYOUTS.get(line);
  if (hit && hit.font === font) return hit;
  const tokens = buildIlhamTokens(line);
  const rows = tokens.length ? layoutIlhamRows(tokens, measureWith(ctx, font), fontPx) : [];
  const out = { font, tokens, rows };
  LAYOUTS.set(line, out);
  return out;
}

// ---- Background ---------------------------------------------------------------------------

let vignetteCache: { w: number; h: number; c: HTMLCanvasElement } | null = null;

function getVignette(width: number, height: number): HTMLCanvasElement | null {
  if (vignetteCache && vignetteCache.w === width && vignetteCache.h === height) return vignetteCache.c;
  const c = makeCanvas(width, height);
  if (!c) return null;
  const v = c.getContext('2d')!;
  const base = Math.min(width, height);
  const g = v.createRadialGradient(width / 2, height / 2, base * 0.45, width / 2, height / 2, Math.hypot(width, height) * 0.62);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, 'rgba(0,0,0,0.3)');
  v.fillStyle = g;
  v.fillRect(0, 0, width, height);
  vignetteCache = { w: width, h: height, c };
  return c;
}

const TIMELINES = new WeakMap<LyricLine[], { key: string; segs: ZoomSegment[] }>();

/** Cut timeline, cached per lyrics array + photo count + duration + text layout (font). */
function zoomTimeline(lyrics: LyricLine[], count: number, duration: number, layoutKey: string, rowStarts: () => number[]): ZoomSegment[] {
  const key = `${count}|${duration.toFixed(2)}|${layoutKey}`;
  const hit = TIMELINES.get(lyrics);
  if (hit && hit.key === key) return hit.segs;
  const segs = computeZoomTimeline(lyrics, count, duration, rowStarts());
  TIMELINES.set(lyrics, { key, segs });
  return segs;
}

/**
 * Draws `src` covering the frame (scaled by cam.zoom about the centre, rolled, nudged). The cover
 * constraint is applied last: scale never below the cover scale of the ROLLED frame, offset clamped
 * so all four frame corners stay inside the picture.
 */
function drawThroughCamera(
  ctx: CanvasRenderingContext2D,
  src: CanvasImageSource,
  srcW: number,
  srcH: number,
  width: number,
  height: number,
  cam: Pick<ZoomCam, 'zoom' | 'dx' | 'dy' | 'rot'>
) {
  if (!(srcW > 0) || !(srcH > 0)) return;
  const base = Math.min(width, height);
  const rot = Number.isFinite(cam.rot) ? cam.rot : 0;
  const fit = constrainCover({
    frameW: width,
    frameH: height,
    srcW,
    srcH,
    scale: Math.max(width / srcW, height / srcH) * cam.zoom,
    rot,
    offsetX: cam.dx * base,
    offsetY: cam.dy * base,
  });
  const w = srcW * fit.scale;
  const h = srcH * fit.scale;
  ctx.save();
  ctx.translate(width / 2 + fit.offsetX, height / 2 + fit.offsetY);
  if (Math.abs(rot) > 1e-5) ctx.rotate(rot);
  ctx.drawImage(src, -w / 2, -h / 2, w, h);
  ctx.restore();
}

interface BackgroundResult {
  /** Radial blur strength for the post pass (0 = none). */
  blur: number;
  /** +1 zooming in, -1 zooming out (direction of the streaks). */
  dir: number;
}

function drawBackground(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  t: number,
  opts: IlhamFrameOptions,
  layoutKey: string,
  rowStarts: () => number[]
): BackgroundResult {
  const { style, lyrics } = opts;
  const aspect = width / height;
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, width, height);

  const photos = (opts.backdropPhotos ?? []).filter(Boolean);
  const vid = !photos.length && videoReady(opts.backdropVideo) ? opts.backdropVideo : null;
  const img = !photos.length && !vid ? opts.backdropImage ?? null : null;
  const duration = Math.max(opts.durationSec ?? 0, lyrics[lyrics.length - 1]?.end ?? 0, 3);
  let result: BackgroundResult = { blur: 0, dir: 1 };

  const source: { src: CanvasImageSource; w: number; h: number } | null = (() => {
    if (photos.length) return null;
    if (vid) return { src: vid, w: vid.videoWidth, h: vid.videoHeight };
    if (img) {
      const iw = 'naturalWidth' in img ? img.naturalWidth : img.width;
      const ih = 'naturalHeight' in img ? img.naturalHeight : img.height;
      return iw > 0 && ih > 0 ? { src: img, w: iw, h: ih } : null;
    }
    return null;
  })();

  if (photos.length || source) {
    const segs = zoomTimeline(lyrics, Math.max(1, photos.length), duration, layoutKey, rowStarts);
    const idx = findZoomSegment(segs, t);
    const seg = segs[Math.max(0, idx)];
    // "Background motion intensity" (0-100, 50 = default) lives with the other style settings in ilhamFx
    const bm = Number(style.ilhamFx?.bgMotion);
    const motion = Number.isFinite(bm) ? Math.max(0, Math.min(100, bm)) / 50 : 1;
    const cam = computeZoomCam(seg, t, duration, aspect, opts.clipFades ?? false, motion);
    try {
      ctx.globalAlpha = cam.fade;
      if (photos.length) {
        const p = photos[seg.photo % photos.length];
        drawThroughCamera(ctx, p.sharp, p.width, p.height, width, height, cam);
      } else if (source) {
        drawThroughCamera(ctx, source.src, source.w, source.h, width, height, cam);
      }
    } catch {
      // A released / undecodable photo: keep the black frame, never throw out of the render loop.
    }
    ctx.globalAlpha = 1;
    result = { blur: cam.blur, dir: cam.speed >= 0 ? 1 : -1 };
  } else {
    const g = ctx.createLinearGradient(0, 0, 0, height);
    g.addColorStop(0, style.gradientFrom || '#1c1d21');
    g.addColorStop(1, style.gradientTo || '#060607');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, width, height);
  }

  // Night grade: gentle darken, (video only) pull saturation down a touch, cached vignette.
  const dim = Math.max(0, Math.min(0.9, (style.backdropDim ?? 0) / 100));
  if (dim > 0.004) {
    ctx.fillStyle = `rgba(0,0,0,${dim.toFixed(3)})`;
    ctx.fillRect(0, 0, width, height);
  }
  if (vid) {
    ctx.globalCompositeOperation = 'saturation';
    ctx.globalAlpha = 0.14;
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, width, height);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }
  const vg = getVignette(width, height);
  if (vg) ctx.drawImage(vg, 0, 0);
  ctx.restore();
  return result;
}

let blurLayer: HTMLCanvasElement | null = null;

/**
 * Radial zoom blur over the whole composite (picture + lyrics), as on the reference's segment
 * boundaries: a running average of 4 copies scaled about the centre. Only runs on boundary frames.
 * Every copy is scaled UP (≥ 1x) so each layer covers the whole frame (a shrunken copy would show
 * its own edges inside the picture); the streak direction is the same either way.
 */
function radialZoomBlur(ctx: CanvasRenderingContext2D, width: number, height: number, k: number, dir: number) {
  if (k < 0.04) return;
  if (!blurLayer) blurLayer = makeCanvas(width, height);
  if (!blurLayer) return;
  if (blurLayer.width !== width || blurLayer.height !== height) {
    blurLayer.width = width;
    blurLayer.height = height;
  }
  const l = blurLayer.getContext('2d');
  if (!l) return;
  l.globalAlpha = 1;
  l.drawImage(ctx.canvas, 0, 0, width, height);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const n = 4;
  void dir;
  const step = 0.03 * k;
  for (let i = 1; i <= n; i++) {
    const sc = 1 + step * i;
    const w = width * sc;
    const h = height * sc;
    // Running average: copy i gets weight 1/(i+1).
    ctx.globalAlpha = 1 / (i + 1);
    ctx.drawImage(blurLayer, (width - w) / 2, (height - h) / 2, w, h);
  }
  ctx.restore();
}

// ---- Frame ---------------------------------------------------------------------------------

let glitchLayer: HTMLCanvasElement | null = null;

export function renderIlhamFrame(opts: IlhamFrameOptions) {
  const { ctx, width, height, timeSec: t, lyrics, style } = opts;
  const base = Math.min(width, height);
  const fontPx = Math.max(10, ((style.normalTextSize ?? 66) / 1080) * base);
  const fontWeight = style.fontWeight || 400;
  const textColor = style.activeColor && style.activeColor.startsWith('#') ? style.activeColor : '#F4F4F2';
  const fontStack = formatCanvasFontStack(style.fontFamily || 'Arial', style.customFontFamily);
  // Horizontal glyph width (100 % = the font as designed; the renderer adds no squeeze of its own).
  const sx = Math.max(0.5, Math.min(1, (style.textWidthPct ?? 100) / 100));
  const font = `${fontWeight} ${Math.round(fontPx * 10) / 10}px ${fontStack}`;
  const pitch = fontPx * Math.max(1.05, Math.min(1.8, style.lineSpacing || 1.16));
  const centerY = height * (Math.max(20, Math.min(80, style.verticalPosition ?? 50)) / 100);

  // ---- Phrase + timing state -------------------------------------------------------------
  const phrase = findIlhamPhrase(lyrics, t);
  const line = phrase.lineIndex >= 0 ? lyrics[phrase.lineIndex] : null;
  ctx.save();
  ctx.font = font;
  setSpacing(ctx, '0px');
  const measureRaw = measureWith(ctx, font);
  const measure = (text: string) => measureRaw(text) * sx;
  const layout = line && phrase.visible ? layoutFor(ctx, line, font, fontPx) : null;
  const tokens = layout?.tokens ?? [];
  const rows = layout?.rows ?? [];
  ctx.restore();

  const glitch = line && tokens.length ? computeIlhamGlitch(tokens, phrase.lineIndex, t) : 0;

  let bg: BackgroundResult = { blur: 0, dir: 1 };
  try {
    // Cuts land on each phrase and each new lyric row (as in the reference), so the cut timeline
    // needs the text layout: row start times of every line (computed once, then cached).
    const rowStarts = () => {
      const out: number[] = [];
      ctx.save();
      ctx.font = font;
      setSpacing(ctx, '0px');
      for (const ln of lyrics) {
        const lay = layoutFor(ctx, ln, font, fontPx);
        lay.rows.forEach((r, i) => {
          if (i > 0 && !r.bracket && r.tokenIdx.length) out.push(lay.tokens[r.tokenIdx[0]].start);
        });
      }
      ctx.restore();
      return out;
    };
    bg = drawBackground(ctx, width, height, t, opts, font, rowStarts);
  } catch (err) {
    ctx.restore();
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, width, height);
    if (typeof console !== 'undefined') console.warn('ilham background draw failed', err);
  }

  // ---- Lyrics ------------------------------------------------------------------------------
  let blockBox: WatermarkInkBounds | null = null;
  let followPoint: { x: number; y: number } | null = null;
  const spaceW = measure(' ') || fontPx * 0.22;

  if (line && tokens.length && rows.length) {
    const visRows = rows.filter((r) => r.tokenIdx.some((i) => tokens[i].start <= t));
    const nVis = Math.max(1, visRows.length);
    const newestRow = visRows[visRows.length - 1];
    const newestRowStart = newestRow ? Math.min(...newestRow.tokenIdx.map((i) => tokens[i].start)) : t - 1;
    const rowShiftK = visRows.length > 1 ? easeOutCubic((t - newestRowStart) / 0.24) : 1;
    const topNow = centerY - ((nVis - 1) * pitch) / 2;
    const topPrev = centerY - ((Math.max(1, nVis - 1) - 1) * pitch) / 2;
    const top = lerp(topPrev, topNow, rowShiftK);

    let newestStart = -Infinity;
    let priorStart = -Infinity;
    for (const tok of tokens) if (tok.start <= t && tok.start > newestStart) newestStart = tok.start;
    for (const tok of tokens) if (tok.start < newestStart && tok.start > priorStart) priorStart = tok.start;
    let newestPt: { x: number; y: number } | null = null;
    let priorPt: { x: number; y: number } | null = null;

    const exitE = phrase.exitT > 0 ? smoothstep(0, 1, phrase.exitT) : 0;
    const blockScale = 1 + 0.025 * exitE;

    // Draw into the text layer while a shouted word tears or the Fractal Ridges are on (they are
    // drawn inside the letters there); otherwise straight to the frame.
    const tearing = glitch > 0.04 && exitE === 0;
    const ridges = ilhamFxSettings(style).fractal;
    const ridgesOn = ridges.enabled && ridges.opacity > 0;
    const useLayer = tearing || ridgesOn;
    let target = ctx;
    if (useLayer) {
      if (!glitchLayer) glitchLayer = makeCanvas(width, height);
      if (glitchLayer && (glitchLayer.width !== width || glitchLayer.height !== height)) {
        glitchLayer.width = width;
        glitchLayer.height = height;
      }
      const lctx = glitchLayer?.getContext('2d');
      if (lctx) {
        lctx.setTransform(1, 0, 0, 1, 0, 0);
        lctx.clearRect(0, 0, width, height);
        target = lctx;
      }
    }

    target.save();
    target.font = font;
    setSpacing(target, '0px');
    target.translate(width / 2, centerY);
    target.scale(blockScale, blockScale);
    target.translate(-width / 2, -centerY);

    let mainTop = height;
    let mainBottom = 0;
    let inkLeft = width;
    let inkRight = 0;
    let inkTop = height;
    let inkBottom = 0;
    visRows.forEach((row, rIdx) => {
      const visIdx = row.tokenIdx.filter((i) => tokens[i].start <= t);
      if (visIdx.length === 0) return;
      const blurProfanity = style.blurProfanity !== false;
      const tokenDisplay = (i: number) => {
        const raw = ilhamDisplayText(tokens[i], t);
        if (blurProfanity && (shouldBlurLyricWord(tokens[i].text, true) || shouldBlurLyricWord(raw, true))) {
          return maskCurseWord(raw);
        }
        return raw;
      };
      // A word a finisher shows in part ("per-") keeps the slot of the finished word, so the row
      // never re-centres or jumps while it finishes; the part is drawn at the slot's left edge.
      const slotText = (i: number) => {
        const lay = tokens[i].layout;
        if (!lay) return tokenDisplay(i);
        return blurProfanity && shouldBlurLyricWord(lay, true) ? maskCurseWord(lay) : lay;
      };
      const widthOf = (ids: number[]) =>
        ids.reduce((acc, i) => acc + measure(slotText(i)), 0) + Math.max(0, ids.length - 1) * spaceW;
      const lastAge = t - tokens[visIdx[visIdx.length - 1]].start;
      const wNow = widthOf(visIdx);
      const wPrev = visIdx.length > 1 ? widthOf(visIdx.slice(0, -1)) : wNow;
      const rowW = lerp(wPrev, wNow, easeOutCubic(lastAge / 0.12));
      let x = width / 2 - rowW / 2;
      const y = top + rIdx * pitch;
      inkLeft = Math.min(inkLeft, x);
      inkRight = Math.max(inkRight, x + rowW);
      inkTop = Math.min(inkTop, y - pitch / 2);
      inkBottom = Math.max(inkBottom, y + pitch / 2);
      if (!row.bracket) {
        mainTop = Math.min(mainTop, y - pitch / 2);
        mainBottom = Math.max(mainBottom, y + pitch / 2);
      }
      for (const i of visIdx) {
        const tok = tokens[i];
        const text = tokenDisplay(i);
        const w = measure(slotText(i));
        const rev = computeWordReveal(tok.start, newestStart, t);
        const alpha = rev.alpha * (1 - exitE);
        const blur = Math.max(rev.blur, exitE);
        const sp = getSprite(target, text, font, fontPx, textColor);
        if (sp) {
          if (rev.smear && rev.smear > 0.02 && exitE === 0) {
            drawSmearedWord(target, sp, x, y, rev.smear, sx, alpha);
          } else {
            // The landing word arrives stretched vertically (about its own middle) and blurred.
            drawWord(target, sp, x, y, alpha, blur, sx, 1 + (rev.stretch ?? 0));
          }
        }
        if (tok.start === newestStart) newestPt = { x: x + w / 2, y };
        if (tok.start === priorStart) priorPt = { x: x + w / 2, y };
        x += w + spaceW;
      }
    });
    target.restore();
    target.globalAlpha = 1;
    if (newestPt) {
      const np = newestPt as { x: number; y: number };
      const pp = priorPt as { x: number; y: number } | null;
      const k = easeOutCubic((t - newestStart) / 0.22);
      followPoint = pp ? { x: lerp(pp.x, np.x, k), y: lerp(pp.y, np.y, k) } : np;
    }

    if (useLayer && glitchLayer && target !== ctx && ridgesOn && inkRight > inkLeft) {
      // Fractal Ridges inside the letters: the same field, settings and controls as ilham v2.
      const cx = width / 2;
      const cy = centerY;
      const l = cx + (inkLeft - cx) * blockScale;
      const r = cx + (inkRight - cx) * blockScale;
      const tp = cy + (inkTop - cy) * blockScale;
      const bt = cy + (inkBottom - cy) * blockScale;
      const pad = fontPx * 0.6;
      try {
        drawRidgesInGlyphs(target, l - pad, tp - pad * 0.5, r - l + pad * 2, bt - tp + pad, height, t, ridges, 1, fontPx * 0.045);
      } catch {
        // ridges must never cost the frame
      }
    }

    if (useLayer && glitchLayer && target !== ctx && !tearing) {
      ctx.drawImage(glitchLayer, 0, 0);
    } else if (useLayer && glitchLayer && target !== ctx) {
      // Toned-down shouted-word glitch: a few thin bands slide sideways and settle back.
      const bandTop = Math.max(0, Math.floor(mainBottom > mainTop ? mainTop : top - pitch / 2));
      const bandBottom = Math.min(height, Math.ceil(mainBottom > mainTop ? mainBottom : top + nVis * pitch));
      ctx.save();
      if (bandTop > 0) ctx.drawImage(glitchLayer, 0, 0, width, bandTop, 0, 0, width, bandTop);
      if (bandBottom < height) {
        ctx.drawImage(glitchLayer, 0, bandBottom, width, height - bandBottom, 0, bandBottom, width, height - bandBottom);
      }
      const bucket = Math.floor(t / 0.06);
      let y = bandTop;
      let k = 0;
      while (y < bandBottom) {
        const h = Math.max(2, Math.round(fontPx * (0.14 + ilhamHash(bucket, k, 1) * 0.22)));
        const sh = Math.min(h, bandBottom - y);
        const shifted = ilhamHash(bucket, k, 2) < 0.4;
        const dx = shifted ? Math.round((ilhamHash(bucket, k, 3) - 0.5) * 2 * fontPx * 0.16 * glitch) : 0;
        ctx.drawImage(glitchLayer, 0, y, width, sh, dx, y, width, sh);
        y += h;
        k++;
      }
      ctx.restore();
    }
  }

  // Segment-boundary radial zoom blur over picture + lyrics (the watermark stays crisp on top).
  try {
    radialZoomBlur(ctx, width, height, bg.blur, bg.dir);
  } catch {
    // ignore: a blur pass must never cost the frame
  }

  // Watermark anchor: the full (final) layout box of the current / last phrase, eased between
  // phrases, so "just below / above the lyrics" never jumps.
  if (sharedWatermarkText(style)) {
    const boxFor = (idx: number): WatermarkInkBounds | null => {
      const ln = lyrics[idx];
      if (!ln) return null;
      ctx.save();
      ctx.font = font;
      setSpacing(ctx, '0px');
      const lay = layoutFor(ctx, ln, font, fontPx);
      ctx.restore();
      if (!lay.rows.length) return null;
      let maxW = 0;
      for (const r of lay.rows) {
        const w = r.tokenIdx.reduce((acc, i) => acc + measure(lay.tokens[i].layout ?? lay.tokens[i].text), 0) + Math.max(0, r.tokenIdx.length - 1) * spaceW;
        maxW = Math.max(maxW, w);
      }
      const half = ((lay.rows.length - 1) * pitch) / 2 + fontPx * 0.6;
      return {
        centerX: width / 2,
        centerY,
        left: width / 2 - maxW / 2,
        right: width / 2 + maxW / 2,
        top: centerY - half,
        bottom: centerY + half,
      };
    };
    const curIdx = Math.max(0, phrase.lineIndex);
    const cur = lyrics.length ? boxFor(curIdx) : null;
    const prev = phrase.lineIndex > 0 ? boxFor(phrase.lineIndex - 1) : null;
    if (cur && prev && line) {
      const k = easeOutCubic((t - line.start) / 0.35);
      blockBox = {
        centerX: lerp(prev.centerX, cur.centerX, k),
        centerY: lerp(prev.centerY, cur.centerY, k),
        left: lerp(prev.left, cur.left, k),
        right: lerp(prev.right, cur.right, k),
        top: lerp(prev.top, cur.top, k),
        bottom: lerp(prev.bottom, cur.bottom, k),
      };
    } else {
      blockBox = cur;
    }
    drawStyleWatermark({
      ctx,
      width,
      height,
      timeSec: t,
      style,
      color: textColor,
      fontStack,
      fontWeight: 400,
      block: blockBox,
      followPoint,
      shadow: true,
      typingProfile: 'ilham',
    });
  }
}
