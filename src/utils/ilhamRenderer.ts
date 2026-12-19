/**
 * "ilham v1" lyric style renderer.
 *
 * Cinematic moving background (the user's photos, cycled per lyric phrase with blurred
 * cross-fades, or the imported video) filmed by a virtual handheld camera: slow drift, gentle roll,
 * push-in / pull-out, occasional pans and soft beat zoom pulses (see cameraMotion.ts).
 * Small white condensed lyrics build word by word: each word fades in from a slight blur to sharp
 * while the words already there soften briefly, then sharpen. No echoes or ghost copies.
 *
 * Performance (budget Android phones): words are pre-rendered once into small sprites (sharp /
 * soft / blurred) and cross-faded, photos are pre-scaled canvases with a tiny pre-blurred copy,
 * and the vignette is cached. No ctx.filter runs per frame.
 *
 * Every effect is a pure function of the media time, so preview and export match frame for frame.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import {
  buildIlhamTokens,
  computeIlhamBeat,
  computeIlhamGlitch,
  computeWordReveal,
  findIlhamPhrase,
  ilhamDisplayText,
  ilhamHash,
  layoutIlhamRows,
  type IlhamRowLayout,
  type IlhamToken,
} from './ilhamStyle';
import {
  cameraMoveForSegment,
  computeCamera,
  computePhotoTimeline,
  findPhotoFrame,
  shotProgress,
  smoothstep,
  type CameraState,
  type PhotoSegment,
} from './cameraMotion';
import { ARIAL_NARROW_STACK, formatCanvasFontStack } from './fonts';
import { canvasFilterSupported, type PreparedPhoto } from './photoBackdrop';
import { drawStyleWatermark } from './watermark';
import type { WatermarkInkBounds } from './lyrics';

/** Kept for callers that imported it: Arial Narrow first, bundled Liberation Sans Narrow fallback. */
export const ILHAM_FONT_STACK = ARIAL_NARROW_STACK;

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

function getSprite(ctx: CanvasRenderingContext2D, text: string, font: string, fontPx: number, color: string): WordSprite | null {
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
  const h = Math.ceil(fontPx * 1.5 + pad * 2);
  const sharp = makeCanvas(w, h);
  if (!sharp) return null;
  const sctx = sharp.getContext('2d')!;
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
    sharp,
    soft: blurredCopy(sharp, Math.max(0.8, fontPx * 0.045)),
    blur: blurredCopy(sharp, Math.max(1.6, fontPx * 0.13)),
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
 * compositing once. One sharp drawImage when the word is at rest.
 */
function drawWord(
  ctx: CanvasRenderingContext2D,
  sp: WordSprite,
  x: number,
  y: number,
  alpha: number,
  blur: number,
  scale = 1
) {
  if (alpha <= 0.004) return;
  const b = clamp01(blur);
  const dw = sp.w * scale;
  const dh = sp.h * scale;
  const dx = Math.round(x - sp.ox * scale);
  const dy = Math.round(y - sp.oy * scale);
  ctx.globalAlpha = Math.min(1, alpha);
  if (b < 0.02 || b > 0.98) {
    const src = b < 0.02 ? sp.sharp : sp.blur;
    if (scale === 1) ctx.drawImage(src, dx, dy);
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
  const g = v.createRadialGradient(width / 2, height / 2, base * 0.42, width / 2, height / 2, Math.hypot(width, height) * 0.62);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, 'rgba(0,0,0,0.45)');
  v.fillStyle = g;
  v.fillRect(0, 0, width, height);
  vignetteCache = { w: width, h: height, c };
  return c;
}

const TIMELINES = new WeakMap<LyricLine[], { key: string; segs: PhotoSegment[] }>();

function photoTimeline(lyrics: LyricLine[], count: number, duration: number): PhotoSegment[] {
  const key = `${count}|${duration.toFixed(2)}`;
  const hit = TIMELINES.get(lyrics);
  if (hit && hit.key === key) return hit.segs;
  const segs = computePhotoTimeline(lyrics, count, duration);
  TIMELINES.set(lyrics, { key, segs });
  return segs;
}

/** Draws `src` covering the frame through the camera transform. */
function drawThroughCamera(
  ctx: CanvasRenderingContext2D,
  src: CanvasImageSource,
  srcW: number,
  srcH: number,
  width: number,
  height: number,
  cam: CameraState,
  extraZoom = 1
) {
  const base = Math.min(width, height);
  const cover = Math.max(width / srcW, height / srcH) * cam.zoom * extraZoom;
  const w = srcW * cover;
  const h = srcH * cover;
  ctx.save();
  ctx.translate(width / 2 + cam.dx * base, height / 2 + cam.dy * base);
  if (Math.abs(cam.rot) > 1e-5) ctx.rotate(cam.rot);
  ctx.drawImage(src, -w / 2, -h / 2, w, h);
  ctx.restore();
}

/** One photo shot at a blur level (0 sharp … 1 soft), drawn opaque over what is below. */
function drawPhotoShot(
  ctx: CanvasRenderingContext2D,
  photo: PreparedPhoto,
  width: number,
  height: number,
  cam: CameraState,
  alpha: number,
  blur: number,
  extraZoom = 1
) {
  if (alpha <= 0.004) return;
  const b = clamp01(blur);
  if (b > 0.01) {
    ctx.globalAlpha = alpha;
    drawThroughCamera(ctx, photo.soft, photo.soft.width, photo.soft.height, width, height, cam, extraZoom);
  }
  if (b < 0.99) {
    ctx.globalAlpha = alpha * (1 - b);
    drawThroughCamera(ctx, photo.sharp, photo.width, photo.height, width, height, cam, extraZoom);
  }
  ctx.globalAlpha = 1;
}

function shotCamera(seg: PhotoSegment, t: number, beat: number, aspect: number, pull: number): CameraState {
  return computeCamera(t, {
    seed: seg.shot * 7919 + 13,
    beat,
    shotProgress: shotProgress(seg, t),
    move: cameraMoveForSegment(seg.shot),
    aspect,
    pullBack: pull,
  });
}

function drawBackground(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  t: number,
  opts: IlhamFrameOptions,
  beat: number,
  pull: number
) {
  const { style, lyrics } = opts;
  const aspect = width / height;
  ctx.save();
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, width, height);

  const photos = (opts.backdropPhotos ?? []).filter(Boolean);
  const vid = !photos.length && videoReady(opts.backdropVideo) ? opts.backdropVideo : null;
  const img = !photos.length && !vid ? opts.backdropImage ?? null : null;

  if (photos.length === 1) {
    const cam = computeCamera(t, { seed: 11, beat, aspect, pullBack: pull });
    drawPhotoShot(ctx, photos[0], width, height, cam, 1, 0);
  } else if (photos.length > 1) {
    const segs = photoTimeline(lyrics, photos.length, Math.max(opts.durationSec ?? 0, lyrics[lyrics.length - 1]?.end ?? 0, 10));
    const frame = findPhotoFrame(segs, t);
    if (frame) {
      const cur = photos[frame.current.photo % photos.length];
      if (frame.previous) {
        // Blur / motion cross-fade: the outgoing shot pushes in and melts to blur, the incoming
        // shot arrives blurred and slightly zoomed, then resolves sharp.
        const m = frame.mix;
        const prev = photos[frame.previous.photo % photos.length];
        drawPhotoShot(
          ctx,
          prev,
          width,
          height,
          shotCamera(frame.previous, t, beat, aspect, pull),
          1,
          smoothstep(0, 0.55, m),
          1 + 0.07 * m
        );
        const inBlur = 1 - smoothstep(0.35, 1, m);
        const curCam = shotCamera(frame.current, t, beat, aspect, pull);
        drawPhotoShot(ctx, cur, width, height, curCam, smoothstep(0, 0.6, m), inBlur, 1 + 0.06 * (1 - m));
        // Radial streak at the middle of the cut (one faint, larger copy of the blurred shot).
        const streak = Math.sin(Math.PI * m);
        if (streak > 0.05) {
          ctx.globalAlpha = 0.22 * streak;
          drawThroughCamera(ctx, cur.soft, cur.soft.width, cur.soft.height, width, height, curCam, 1.14);
          ctx.globalAlpha = 1;
        }
      } else {
        drawPhotoShot(ctx, cur, width, height, shotCamera(frame.current, t, beat, aspect, pull), 1, 0);
      }
    }
  } else if (vid) {
    const cam = computeCamera(t, { seed: 29, beat, aspect, intensity: 0.85, pullBack: pull });
    drawThroughCamera(ctx, vid, vid.videoWidth, vid.videoHeight, width, height, cam);
  } else if (img) {
    const iw = 'naturalWidth' in img ? img.naturalWidth : img.width;
    const ih = 'naturalHeight' in img ? img.naturalHeight : img.height;
    if (iw > 0 && ih > 0) drawThroughCamera(ctx, img, iw, ih, width, height, computeCamera(t, { seed: 11, beat, aspect }));
  } else {
    const g = ctx.createLinearGradient(0, 0, 0, height);
    g.addColorStop(0, style.gradientFrom || '#1c1d21');
    g.addColorStop(1, style.gradientTo || '#060607');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, width, height);
  }

  // Cinematic grade: darken, (video only) pull saturation down, cached vignette.
  const dim = Math.max(0, Math.min(0.9, (style.backdropDim ?? 18) / 100));
  ctx.globalAlpha = 1;
  if (dim > 0.004) {
    ctx.fillStyle = `rgba(0,0,0,${dim.toFixed(3)})`;
    ctx.fillRect(0, 0, width, height);
  }
  if (vid) {
    ctx.globalCompositeOperation = 'saturation';
    ctx.globalAlpha = 0.22;
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, width, height);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }
  const vg = getVignette(width, height);
  if (vg) ctx.drawImage(vg, 0, 0);
  ctx.restore();
}

/** Held-note pull-back: the camera eases out a little while a stretched note rings. */
function computePullBack(tokens: IlhamToken[], t: number): number {
  let pull = 0;
  for (const tok of tokens) {
    if (!tok.held || t < tok.start) continue;
    const attack = smoothstep(0, 0.35, t - tok.start);
    const release = 1 - smoothstep(0, 0.3, t - tok.end);
    pull = Math.max(pull, Math.min(attack, release));
  }
  return clamp01(pull);
}

// ---- Frame ---------------------------------------------------------------------------------

let glitchLayer: HTMLCanvasElement | null = null;

export function renderIlhamFrame(opts: IlhamFrameOptions) {
  const { ctx, width, height, timeSec: t, lyrics, style } = opts;
  const base = Math.min(width, height);
  const fontPx = Math.max(10, ((style.normalTextSize ?? 66) / 1080) * base);
  const fontWeight = style.fontWeight || 400;
  const textColor = style.activeColor && style.activeColor.startsWith('#') ? style.activeColor : '#F4F4F2';
  const fontStack = formatCanvasFontStack(style.fontFamily || 'Arial Narrow', style.customFontFamily);
  const font = `${fontWeight} ${Math.round(fontPx * 10) / 10}px ${fontStack}`;
  const pitch = fontPx * Math.max(1.05, Math.min(1.8, style.lineSpacing || 1.25));
  const centerY = height * (Math.max(20, Math.min(80, style.verticalPosition ?? 50)) / 100);

  // ---- Phrase + timing state -------------------------------------------------------------
  const phrase = findIlhamPhrase(lyrics, t);
  const line = phrase.lineIndex >= 0 ? lyrics[phrase.lineIndex] : null;
  ctx.save();
  ctx.font = font;
  setSpacing(ctx, '0px');
  const measure = measureWith(ctx, font);
  const layout = line && phrase.visible ? layoutFor(ctx, line, font, fontPx) : null;
  const tokens = layout?.tokens ?? [];
  const rows = layout?.rows ?? [];
  ctx.restore();

  const beat = line && tokens.length ? computeIlhamBeat(tokens, rows, line.start, t) : 0;
  const glitch = line && tokens.length ? computeIlhamGlitch(tokens, phrase.lineIndex, t) : 0;
  const pull = computePullBack(tokens, t);

  drawBackground(ctx, width, height, t, opts, beat, pull);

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
    const blockScale = (1 + 0.014 * beat) * (1 + 0.025 * exitE);

    // Draw into the glitch layer only while a shouted word tears; otherwise straight to the frame.
    const useLayer = glitch > 0.04 && exitE === 0;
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
    visRows.forEach((row, rIdx) => {
      const visIdx = row.tokenIdx.filter((i) => tokens[i].start <= t);
      if (visIdx.length === 0) return;
      const widthOf = (ids: number[]) =>
        ids.reduce((acc, i) => acc + measure(ilhamDisplayText(tokens[i], t)), 0) + Math.max(0, ids.length - 1) * spaceW;
      const lastAge = t - tokens[visIdx[visIdx.length - 1]].start;
      const wNow = widthOf(visIdx);
      const wPrev = visIdx.length > 1 ? widthOf(visIdx.slice(0, -1)) : wNow;
      const rowW = lerp(wPrev, wNow, easeOutCubic(lastAge / 0.2));
      let x = width / 2 - rowW / 2;
      const y = top + rIdx * pitch;
      if (!row.bracket) {
        mainTop = Math.min(mainTop, y - pitch / 2);
        mainBottom = Math.max(mainBottom, y + pitch / 2);
      }
      for (const i of visIdx) {
        const tok = tokens[i];
        const text = ilhamDisplayText(tok, t);
        const w = measure(text);
        const rev = computeWordReveal(tok.start, newestStart, t);
        const alpha = rev.alpha * (1 - exitE);
        const blur = Math.max(rev.blur, exitE);
        const sp = getSprite(target, text, font, fontPx, textColor);
        if (sp) {
          // The landing word settles from 3% larger, centred on itself.
          const sc = 1 + 0.03 * (1 - rev.alpha);
          drawWord(target, sp, x + (w - w * sc) / 2, y, alpha, blur, sc);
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

    if (useLayer && glitchLayer && target !== ctx) {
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

  // Watermark anchor: the full (final) layout box of the current / last phrase, eased between
  // phrases, so "just below / above the lyrics" never jumps.
  if ((style.watermarkText ?? '').trim()) {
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
        const w = r.tokenIdx.reduce((acc, i) => acc + measure(lay.tokens[i].text), 0) + Math.max(0, r.tokenIdx.length - 1) * spaceW;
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
    });
  }
}
