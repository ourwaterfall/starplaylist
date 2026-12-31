import { styleWithFxPreview } from './styleFx/preview';
import type { AspectRatio, LyricLine, LyricStyleConfig } from '../types/studio';
import {
  applyTextCase,
  clamp,
  computeBoxedNarrowLayout,
  shutteredFlashAlpha,
  computeGlobalWordIndex,
  computeMotionBlurTrail,
  computeUniformBigWordPx,
  findActiveLyric,
  splitKineticMatch,
  shouldShowWatermark,
} from './lyrics';
import { bottomSymbolFlipShape, drawBottomSymbol } from './canvasSymbols';
import { classicBottomSymbolShown, classicIntroFrame, classicOutroFrame, riri4OutroHoldEnd } from './lyricIntroClassic';
import { drawLyricIntro } from './lyricIntroRender';
import { flipCountAt, flipPoseWith } from './opSymbolFlip';
import { fitSingleRowFontPx, primoV2VisibleRow } from './primoV2Layout';
import { barsGapAt, explodeHitsAt, wordFxHidesSymbols, wordFxSettings } from './wordFx';
import { applyCapFirst, editorialLineFont, editorialLineInverted, fadeInAlpha, glintProgress, isEditorialEngine, lineCapMode, lineFadeOut, mixHex, READ_GLINT_SLOPE, readGlintPlan, readGlintU, repeatGlintProgress, styleEditorialFx, symbolTurnScaleX, textFloat, wordInAt } from './editorialFx';
import { drawRiriPlanet } from './ririPlanet';
import { barsRects, clipOutRects, drawBars, drawImageInRects, drawWordExplosions, explodeHideRect, tintedLayer, wordFxColor } from './wordFxRender';
import { drawMovingLine, mlVideoKey, mlVideoSeed, sanitizeMovingLine, type MovingLineSettings } from './movingLineFx';
import type { EdgeFxScreen } from './op2EdgeFx';
import { PRIMO_V2_ALT_ROW_MAX_W, primoV2MlPlan, primoV2AltSongTimes, primoV2AltTimes, primoV2BarsBoxes, primoV2BarsLines, primoV2RoomLyrics, primoV2VerseSegments, primoV2VerseWordItems } from './primoV2WordFx';
import { sizeAltBigCap, sizeAltFitted, sizeAltMax, sizeAltScaleCapped, sizeAltOnLayer, sizeAltScale, sizeAltSettings } from './sizeAlternator';
import {
  isWebGLWarpAvailable,
  renderWarpedFullFrame as renderWarpedFullFrameV1,
  type FractalWarpFieldContext,
  type FractalWarpParams,
  type RenderQuality,
} from './fractalWarp';
import {
  fractalWarpV2Settings,
  isWebGLWarpV2Available,
  renderWarpedFullFrameV2,
  type FractalWarpV2FieldContext,
  type FractalWarpV2Params,
} from './fractalWarpV2';

/** The active fractal warp: v1 (classic) or v2 (Alight Motion–grade). */
type ActiveWarpParams = { v: 1; params: FractalWarpParams } | { v: 2; params: FractalWarpV2Params };

/** One warp entry point for both versions (v2 is used whenever it is switched on). */
function renderWarpedFullFrame(
  targetCtx: CanvasRenderingContext2D,
  width: number,
  height: number,
  sourceCanvas: HTMLCanvasElement,
  field: FractalWarpFieldContext | FractalWarpV2FieldContext,
  warp: ActiveWarpParams,
  options?: { fastSample?: boolean; blackFlashAlpha?: number; quality?: RenderQuality }
): void {
  if (warp.v === 2) {
    renderWarpedFullFrameV2(targetCtx, width, height, sourceCanvas, field as FractalWarpV2FieldContext, warp.params, options);
  } else {
    renderWarpedFullFrameV1(targetCtx, width, height, sourceCanvas, field as FractalWarpFieldContext, warp.params, options);
  }
}
import { sampleWaveformEnergy } from './playbackClock';
import { renderIlhamFrame } from './ilhamRenderer';
import { renderRiriFrame } from './ririRenderer';
import { applyWordFinisher, finisherSlotGlyphs, finisherStepTimes, invertBeatIndex, lineEndFinisherLyrics, lineLayoutText } from './wordFinisher';
import { renderIlhamFxFrame } from './ilhamFxRenderer';
import { canvasFontReady, classicFontWeight, fontEpoch, formatCanvasFontStack } from './fonts';
import { libFontByName } from './lyricFontLibrary';
import { primoBigFace } from './primoFonts';
import { drawStyleWatermark } from './watermark';
import { raindropSettings } from './raindrops';
import { beginTikTokFrame, drawTikTokWatermark, extendTikTokBox, hasTikTokWatermark, noteTikTokAnchor, tiktokHidesOldMarks, tiktokWarpsWithFrame } from './tiktokWatermark';
import { applyRain } from './rain/applyRain';
import { applyGalaxy, drawGalaxyBehind, galaxyLineStarts, galaxySettings } from './galaxy';
import { beginTextFrame, watchText } from './rain/textIsolation';
import { maskCurseWord, maskProfanityInText, shouldBlurLyricWord } from './profanity';
import { applyDeepGlowToCanvas, getDeepGlowFromStyle, isDeepGlowActive } from './deepGlow';
import type { PreparedPhoto } from './photoBackdrop';
import { drawDarkFlash } from './darkFlash';
import { displayChunkMeta, splitDisplayLyrics } from './displayLines';
import { translatedDisplayLyrics, translateSettingsOf } from './lyricTranslate';
import { heldDisplayLyrics } from './displayHold';
import { activeBeatsFor } from './beatStore';
import { beatInvertSettings, classicGapSymbolPlace, drawGapSymbol, styleGapStateAt, styleHasBeatInvert, styleLyricFlipAt } from './beatInvert';
import { noteVocalLyrics } from './vocalOnsetStore';
import { wordFadeIn } from './wordFade';
import { renderOurplaylistFrame } from './ourplaylistRenderer';
import { ourDisplayLines, ourplaylistSettings } from './ourplaylistStyle';
import { primoSettings } from './primoStyle';
import { registry as ourClipRegistry } from './ourplaylistMedia';
import type { Drawable } from './ourplaylistMedia';
import { renderKennFrame } from './kennRenderer';
import { renderPrimoFrame } from './primoRenderer';
import { renderNatlusFrame } from './natlusRenderer';
import { renderEvxFrame } from './evxRenderer';
import { renderEvx2Frame } from './evx2Renderer';

import { renderOurplaylist2Frame } from './ourplaylist2Renderer';
import { renderThunder2Frame } from './thunder2Renderer';
import { renderRiri3Frame } from './riri3Renderer';
import { renderVibeyV1Frame } from './vibeyV1Renderer';
import { renderRincvzV1Frame } from './rincvzV1Renderer';
import { renderEzretV1Frame } from './ezretV1Renderer';
import { renderSirErokV1Frame } from './sirErokV1Renderer';
import { renderSirErokV2Frame } from './sirErokV2Renderer';
import { erok2LightAt } from './sirErokV2Style';
import { renderRainLyricsV1Frame } from './rainLyricsV1Renderer';
import { rainLyricsV1Settings } from './rainLyricsV1Style';
import { renderIlhamV3Frame } from './ilhamV3Renderer';
import { renderIlhamV5Frame } from './ilhamV5Renderer';
import { renderOurplaylist3Frame } from './ourplaylist3Renderer';
import { renderOurplaylist4Frame } from './ourplaylist4Renderer';
import { renderTypographyEditV1Frame } from './typographyEditV1Renderer';
import { renderTypographyEditV2Frame } from './typographyEditV2Renderer';
import { renderTypographyEditV3Frame } from './typographyEditV3Renderer';
import { renderTypographyEditV4Frame } from './typographyEditV4Renderer';
import { renderTypographyEditV5Frame } from './typographyEditV5Renderer';
import { ilhamV5Settings } from './ilhamV5Style';
import { ilhamV3Settings } from './ilhamV3Style';
import { ourplaylist4Settings } from './ourplaylist4Style';
import { renderThunder1Lazy } from './thunder1Lazy';
import { sharedWatermarkText } from './watermarkCreator';
import { hasMotionBlurCachedFrame, isMotionBlurGpuAvailable, renderMotionBlurOpticalFlow } from './motionBlurGl';
import { accumulateFrame, motionBlurActive, motionBlurGpuWanted, motionBlurSettings, motionBlurTimes, motionBlurTrailKeep, motionBlurWeights, resolveFrame, v2BlendMix, v2CutRange, v2CutScore, v2StackWeights, v2SubFrameTimes, v2ThumbFromPixels, type MotionBlurSettings } from './motionBlur';
import { newCanvas, scratchCanvas, type ScratchCanvas } from './scratchCanvas';

export interface RenderFrameOptions {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  currentTimeSec: number;
  durationSec: number;
  title: string;
  artist: string;
  bpm?: number;
  lyrics: LyricLine[];
  style: LyricStyleConfig;
  timingOffsetMs: number;
  backdropImage?: HTMLImageElement | HTMLCanvasElement | null;
  backdropImagePreblurred?: boolean;
  backdropVideo?: HTMLVideoElement | null;
  /** Prepared background photos (ilham v1 moving photo background). */
  backdropPhotos?: PreparedPhoto[] | null;
  frequencyData?: Uint8Array | null;
  waveformPeaks?: number[];
  /** Beat times of the song (Smart auto invert); undefined = the editor's song (beatStore), null = none. */
  beats?: number[] | null;
  /** Export frame rate (styles that snap effects to whole frames); undefined = live preview. */
  fps?: number;
  previewScale?: number;
  fastSample?: boolean;
  renderQuality?: RenderQuality;
  /** The live preview is playing (styles may show their intro while playing, never on a paused frame). */
  isPlaying?: boolean;
  /**
   * ourplaylist v1 export: the decoded frame of the background video clip on screen at this time
   * (undefined in the preview, which draws its clips itself).
   */
  ourClipFrame?: Drawable | null;
  /** Live preview only: styles without a built-in background show an "Upload your background" hint. */
  bgHint?: boolean;
  /** The editor's live player: shows a running Style-panel "Preview" (livePreview.ts); never in exports. */
  livePreview?: boolean;
}

interface TextInkBox {
  centerX: number;
  centerY: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

interface CachedBigWordLayout {
  placed: Array<{ ch: string; x: number }>;
  minLeft: number;
  maxRight: number;
  inkW: number;
  inkH: number;
  maxAscent: number;
  maxDescent: number;
}

const BIG_WORD_LAYOUT_CACHE = new Map<string, CachedBigWordLayout>();
const PRIMO_V2_ROW_PX_CACHE = new Map<string, number>();
/** Text size alternator v2: the big-size cap at each step of a verse row (frame width over the words shown then). */
const PRIMO_V2_ALT_CAPS = new Map<string, number[]>();
const VERSE_MEASURE_CACHE = new Map<
  string,
  { drawSpecs: Array<{ wl: string; drawX: number; drawY: number }>; minX: number; maxX: number; minY: number; maxY: number }
>();

function setBoundedCache<K, V>(cache: Map<K, V>, key: K, val: V, max = 160) {
  if (cache.size >= max) {
    const first = cache.keys().next().value;
    if (first !== undefined) cache.delete(first);
  }
  cache.set(key, val);
}

let cachedSceneCanvas: HTMLCanvasElement | null = null;
let cachedPostWarpCanvas: HTMLCanvasElement | null = null;
let cachedTextLayerCanvas: HTMLCanvasElement | null = null;

function getSceneCanvas(width: number, height: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  if (!cachedSceneCanvas) cachedSceneCanvas = document.createElement('canvas');
  if (cachedSceneCanvas.width !== width || cachedSceneCanvas.height !== height) {
    cachedSceneCanvas.width = width;
    cachedSceneCanvas.height = height;
  }
  return cachedSceneCanvas;
}

function getPostWarpCanvas(width: number, height: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  if (!cachedPostWarpCanvas) cachedPostWarpCanvas = document.createElement('canvas');
  if (cachedPostWarpCanvas.width !== width || cachedPostWarpCanvas.height !== height) {
    cachedPostWarpCanvas.width = width;
    cachedPostWarpCanvas.height = height;
  }
  return cachedPostWarpCanvas;
}

function getTextLayerCanvas(width: number, height: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  if (!cachedTextLayerCanvas) cachedTextLayerCanvas = document.createElement('canvas');
  if (cachedTextLayerCanvas.width !== width || cachedTextLayerCanvas.height !== height) {
    cachedTextLayerCanvas.width = width;
    cachedTextLayerCanvas.height = height;
  }
  return cachedTextLayerCanvas;
}

/**
 * Closing bars on an already Fractal-warped frame (2026-12-29: they used to be drawn into the frame
 * before the warp, so their edges wobbled with it). Solid bars: filled straight onto the frame. Invert:
 * a frame-sized copy in the bars' colours (`paintSwapped`, srcW x srcH like the scene) is warped by the
 * same field and shown inside the bars only, so what is inside them lines up with the frame around them.
 */
function layBarsAfterWarp(
  target: CanvasRenderingContext2D,
  width: number,
  height: number,
  job: { rects: Array<[number, number, number, number]>; invert: boolean; bar: string; opacity: number },
  srcW: number,
  srcH: number,
  paintSwapped: (c: CanvasRenderingContext2D) => void,
  warp: (dst: CanvasRenderingContext2D, src: HTMLCanvasElement) => void
): void {
  if (!job.rects.length) return;
  if (!job.invert) {
    target.save();
    target.setTransform(1, 0, 0, 1, 0, 0);
    target.globalCompositeOperation = 'source-over';
    target.filter = 'none';
    target.globalAlpha = job.opacity / 100;
    target.fillStyle = job.bar;
    for (const [x, y, w, h] of job.rects) target.fillRect(Math.round(x), Math.round(y), Math.round(x + w) - Math.round(x), Math.round(y + h) - Math.round(y));
    target.restore();
    return;
  }
  const sw = scratchCanvas('closing-bars-swapped', srcW, srcH);
  const ww = scratchCanvas('closing-bars-warped', width, height);
  if (!sw || !ww) return;
  const sc = sw.ctx as CanvasRenderingContext2D;
  sc.save();
  sc.setTransform(1, 0, 0, 1, 0, 0);
  sc.clearRect(0, 0, srcW, srcH);
  if (srcW !== width || srcH !== height) sc.scale(srcW / width, srcH / height);
  paintSwapped(sc);
  sc.restore();
  const wc = ww.ctx as CanvasRenderingContext2D;
  wc.save();
  wc.setTransform(1, 0, 0, 1, 0, 0);
  wc.clearRect(0, 0, width, height);
  warp(wc, sw.canvas as HTMLCanvasElement);
  wc.restore();
  target.save();
  target.setTransform(1, 0, 0, 1, 0, 0);
  drawImageInRects(target, ww.canvas as HTMLCanvasElement, width, height, job.rects.map(([x, y, w, h]) => {
    const x0 = Math.round(x);
    const y0 = Math.round(y);
    return [x0, y0, Math.round(x + w) - x0, Math.round(y + h) - y0] as [number, number, number, number];
  }));
  target.restore();
}

function isLightHexColor(hex: string): boolean {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return false;
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.52;
}

export function getExportDimensions(aspectRatio: AspectRatio, resolution: '720p' | '1080p'): { width: number; height: number } {
  const isHd = resolution === '1080p';
  switch (aspectRatio) {
    case '4:3':
      return isHd ? { width: 1440, height: 1080 } : { width: 960, height: 720 };
    case '9:16':
      return isHd ? { width: 1080, height: 1920 } : { width: 720, height: 1280 };
    case '1:1':
      return isHd ? { width: 1080, height: 1080 } : { width: 720, height: 720 };
    default:
      return isHd ? { width: 1920, height: 1080 } : { width: 1280, height: 720 };
  }
}

function easeOutCubic(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - c, 3);
}

function setLetterSpacing(ctx: CanvasRenderingContext2D, value: string) {
  if ('letterSpacing' in ctx) {
    (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = value;
  }
}

interface PositionedWordToken {
  text: string;
  x: number;
  y: number;
  width: number;
  start: number;
  end: number;
}

function buildBalancedWordRows(
  ctx: CanvasRenderingContext2D,
  tokens: Array<{ text: string; start: number; end: number }>,
  maxRowWidth: number,
  fontPx: number
): Array<Array<{ text: string; start: number; end: number; width: number }>> {
  if (tokens.length === 0) return [];
  const spaceW = Math.max(fontPx * 0.22, ctx.measureText(' ').width);
  const measured = tokens.map((tok) => ({
    ...tok,
    width: ctx.measureText(tok.text).width,
  }));

  const rows: Array<Array<{ text: string; start: number; end: number; width: number }>> = [];
  let row: typeof measured = [];
  let rowW = 0;

  for (const item of measured) {
    const addW = row.length === 0 ? item.width : spaceW + item.width;
    if (row.length > 0 && rowW + addW > maxRowWidth) {
      rows.push(row);
      row = [item];
      rowW = item.width;
    } else {
      row.push(item);
      rowW += addW;
    }
  }
  if (row.length > 0) rows.push(row);
  return rows;
}

function safeLineWords(
  line: LyricLine,
  parts: string[]
): Array<{ text: string; start: number; end: number }> {
  const safeStart = Number.isFinite(line.start) ? line.start : 0;
  const safeEnd = Number.isFinite(line.end) && line.end > safeStart ? line.end : safeStart + 0.5;
  const evenWords = () => {
    const span = Math.max(0.05, safeEnd - safeStart) / Math.max(1, parts.length);
    return parts.map((w, idx) => ({
      text: w,
      start: safeStart + idx * span,
      end: safeStart + (idx + 1) * span,
    }));
  };
  if (!Array.isArray(line.words) || line.words.length === 0) return evenWords();
  const minOk = safeStart - 1.5;
  const maxOk = safeEnd + 1.5;
  const allValid = line.words.every(
    (w) =>
      w &&
      Number.isFinite(w.start) &&
      Number.isFinite(w.end) &&
      w.start >= minOk &&
      w.start <= maxOk
  );
  if (!allValid) return evenWords();
  return parts.map((p, idx) => {
    const rw = line.words[idx];
    if (!rw || !Number.isFinite(rw.start) || !Number.isFinite(rw.end)) {
      const span = Math.max(0.05, safeEnd - safeStart) / Math.max(1, parts.length);
      return {
        text: p,
        start: safeStart + idx * span,
        end: safeStart + (idx + 1) * span,
      };
    }
    return {
      text: p,
      start: rw.start,
      end: Math.max(rw.start, rw.end),
    };
  });
}

/**
 * Draws one frame of the active style at `currentTimeSec`, then the shared post effects that sit
 * over the finished frame of every style (Galaxy particles, Raindrops v1 / v2 / v3). A pure function of time.
 */
export function renderLyricFrame(opts: RenderFrameOptions) {
  // Motion blur (every style, off by default): one cheap check when off
  const mb = motionBlurSettings(opts.style);
  if (mb.enabled) {
    if (mb.version === 'v2') {
      // v2 (optical flow): multi-frame ghosting, the same in the live preview and the export
      if ((opts.renderQuality === 'export' || (mb.preview && !opts.fastSample)) && motionBlurGpuWanted(mb) && renderMotionBlurV2(opts, mb)) return;
    } else if (opts.renderQuality === 'export') {
      if (motionBlurActive(mb, opts.fps) && renderMotionBlurred(opts, mb)) return;
    } else if (mb.preview && opts.isPlaying && !opts.fastSample) {
      renderComposedFrame(opts);
      previewTrail(opts, mb);
      return;
    }
  }
  renderComposedFrame(opts);
}

/** Export motion blur: `samples` sub-frames over the shutter, summed exactly (see motionBlur.ts). */
function renderMotionBlurred(opts: RenderFrameOptions, mb: MotionBlurSettings): boolean {
  const W = Math.max(1, Math.round(opts.width));
  const H = Math.max(1, Math.round(opts.height));
  const sub = scratchCanvas('motion-blur-sub', W, H);
  const outC = scratchCanvas('motion-blur-out', W, H);
  if (!sub || !outC) return false;
  const times = motionBlurTimes(opts.currentTimeSec, opts.fps as number, mb);
  const weights = motionBlurWeights(times.length, mb.weighting);
  let acc = mbAcc;
  if (!acc || acc.length !== W * H * 4) acc = mbAcc = new Float32Array(W * H * 4);
  else acc.fill(0);
  const sctx = sub.ctx as CanvasRenderingContext2D;
  for (let i = 0; i < times.length; i++) {
    sctx.setTransform(1, 0, 0, 1, 0, 0);
    sctx.globalAlpha = 1;
    sctx.globalCompositeOperation = 'source-over';
    // an opaque black start, like the export's own (alpha: false) canvas: styles that lay a
    // see-through background over the frame must come out the same as without motion blur
    sctx.fillStyle = '#000';
    sctx.fillRect(0, 0, W, H);
    renderComposedFrame({ ...opts, ctx: sctx, width: W, height: H, currentTimeSec: times[i] });
    motionBlurStats.subFrames++;
    accumulateFrame(acc, sctx.getImageData(0, 0, W, H).data, weights[i]);
  }
  const img = (outC.ctx as CanvasRenderingContext2D).createImageData(W, H);
  resolveFrame(acc, img.data);
  motionBlurStats.frames++;
  (outC.ctx as CanvasRenderingContext2D).putImageData(img, 0, 0);
  const c = opts.ctx;
  c.save();
  c.globalAlpha = 1;
  c.globalCompositeOperation = 'copy';
  c.drawImage(outC.canvas as CanvasImageSource, 0, 0, W, H, 0, 0, opts.width, opts.height);
  c.restore();
  return true;
}
let mbAcc: Float32Array | null = null;

/**
 * Motion blur v2 (motionBlurGl.ts): optical-flow frame blending / multi-frame ghosting. The real
 * sub-frames along the motion path (Direction, Times, Intensity) are rendered first; the GPU then
 * estimates the optical flow between each consecutive pair, synthesises ghost sub-frames along it,
 * stacks everything with shutter weights, gates the blur to moving pixels (static background stays
 * sharp) and mixes the sharp frame back by Blend. Without WebGL2 float render targets the same real
 * sub-frames are averaged on the CPU instead. False when nothing was drawn (caller draws plain frame).
 */
function renderMotionBlurV2(opts: RenderFrameOptions, mb: MotionBlurSettings): boolean {
  const cv = opts.ctx.canvas as HTMLCanvasElement | OffscreenCanvas | undefined;
  const W = Math.max(1, Math.round(opts.width));
  const H = Math.max(1, Math.round(opts.height));
  if (!cv || cv.width !== W || cv.height !== H) return false;
  const t = opts.currentTimeSec;
  const times = v2SubFrameTimes(t, mb);
  const R = times.length;
  if (R < 2) return false;
  const key = mbKey(opts);
  const sharpIndex = times.reduce((bi, x, i) => (Math.abs(x - t) < Math.abs(times[bi] - t) ? i : bi), 0);
  const drawSub = (ctx: CanvasRenderingContext2D, tSub: number) => {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    renderComposedFrame({ ...opts, ctx, width: W, height: H, currentTimeSec: tSub });
    motionBlurStats.subFrames++;
  };
  if (isMotionBlurGpuAvailable()) {
    // sub-frames already on the GPU (same composition, size and time) are reused as-is
    const frames: Array<ScratchCanvas | null> = [];
    for (let i = 0; i < R; i++) {
      if (hasMotionBlurCachedFrame(times[i], W, H, key)) {
        frames.push(null);
        continue;
      }
      const sub = scratchCanvas(`motion-blur-v2-sub-${i}`, W, H);
      if (!sub) return false;
      drawSub(sub.ctx as CanvasRenderingContext2D, times[i]);
      frames.push(sub.canvas);
    }
    const out = renderMotionBlurOpticalFlow({ frames, times, sharpIndex, w: W, h: H, t, key, s: mb });
    if (out) {
      const c = opts.ctx;
      c.save();
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.globalAlpha = 1;
      c.globalCompositeOperation = 'copy';
      c.drawImage(out as CanvasImageSource, 0, 0, W, H);
      c.restore();
      return true;
    }
  }
  return renderMotionBlurV2Cpu(opts, mb, times, sharpIndex);
}

/**
 * Motion blur v2 without WebGL2: the same real sub-frames are stacked with the shutter weights
 * (v2StackWeights with no ghosts) and the sharp frame is mixed back by Blend (v2BlendMix). Real
 * multi-frame motion blur; only the flow-warped ghosts and the motion gate are skipped.
 */
function renderMotionBlurV2Cpu(opts: RenderFrameOptions, mb: MotionBlurSettings, times: number[], sharpIndex: number): boolean {
  const W = Math.max(1, Math.round(opts.width));
  const H = Math.max(1, Math.round(opts.height));
  const sub = scratchCanvas('motion-blur-sub', W, H);
  const outC = scratchCanvas('motion-blur-out', W, H);
  if (!sub || !outC) return false;
  const sctx = sub.ctx as CanvasRenderingContext2D;
  // draw every real sub-frame, then keep the run of the shutter on the sharp frame's side of a cut
  const drawn: Array<{ data: Uint8ClampedArray; thumb: Float32Array }> = [];
  for (let i = 0; i < times.length; i++) {
    sctx.setTransform(1, 0, 0, 1, 0, 0);
    sctx.globalAlpha = 1;
    sctx.globalCompositeOperation = 'source-over';
    sctx.fillStyle = '#000';
    sctx.fillRect(0, 0, W, H);
    renderComposedFrame({ ...opts, ctx: sctx, width: W, height: H, currentTimeSec: times[i] });
    motionBlurStats.subFrames++;
    const data = sctx.getImageData(0, 0, W, H).data;
    drawn.push({ data, thumb: v2ThumbFromPixels(data, W, H) });
  }
  const diffs: number[] = [];
  for (let i = 0; i < drawn.length - 1; i++) diffs.push(v2CutScore(drawn[i].thumb, drawn[i + 1].thumb));
  const [lo, hi] = v2CutRange(diffs, sharpIndex);
  const kept = drawn.slice(lo, hi + 1);
  const weights = kept.length > 1 ? v2StackWeights(kept.length, 0) : [1];
  let acc = mbAcc;
  if (!acc || acc.length !== W * H * 4) acc = mbAcc = new Float32Array(W * H * 4);
  else acc.fill(0);
  for (let i = 0; i < kept.length; i++) accumulateFrame(acc, kept[i].data, weights[i]);
  const img = (outC.ctx as CanvasRenderingContext2D).createImageData(W, H);
  resolveFrame(acc, img.data);
  const sharp = drawn[Math.max(0, Math.min(drawn.length - 1, sharpIndex))].data;
  const blend = mb.v2Blend;
  for (let p = 0; p < img.data.length; p += 4) {
    img.data[p] = v2BlendMix(img.data[p], sharp[p], blend);
    img.data[p + 1] = v2BlendMix(img.data[p + 1], sharp[p + 1], blend);
    img.data[p + 2] = v2BlendMix(img.data[p + 2], sharp[p + 2], blend);
    img.data[p + 3] = v2BlendMix(img.data[p + 3], sharp[p + 3], blend);
  }
  motionBlurStats.frames++;
  (outC.ctx as CanvasRenderingContext2D).putImageData(img, 0, 0);
  const c = opts.ctx;
  c.save();
  c.globalAlpha = 1;
  c.globalCompositeOperation = 'copy';
  c.drawImage(outC.canvas as CanvasImageSource, 0, 0, W, H, 0, 0, opts.width, opts.height);
  c.restore();
  return true;
}
/** Cached frames are only compared within one composition: the same style, lyrics and media. */
const mbKeys = new WeakMap<object, WeakMap<object, object>>();
function mbKey(opts: RenderFrameOptions): object {
  const a = opts.style as object;
  const b = (Array.isArray(opts.lyrics) ? opts.lyrics : mbKeys) as object;
  let m = mbKeys.get(a);
  if (!m) mbKeys.set(a, (m = new WeakMap()));
  let k = m.get(b);
  if (!k) m.set(b, (k = {}));
  return k;
}
/** Sub-frames drawn by the export motion blur (for tests / cost checks). */
export const motionBlurStats = { subFrames: 0, frames: 0 };

/** Live preview approximation while playing: the new frame over a short fading trail of the last ones. */
const trails = new WeakMap<object, { t: number; canvas: ScratchCanvas }>();
function previewTrail(opts: RenderFrameOptions, mb: MotionBlurSettings) {
  const c = opts.ctx;
  const cv = c.canvas as HTMLCanvasElement | OffscreenCanvas | undefined;
  if (!cv) return;
  const prev = trails.get(c);
  const keep = prev ? motionBlurTrailKeep(mb, opts.currentTimeSec - prev.t) : 0;
  let tc = prev?.canvas;
  if (!tc || tc.width !== cv.width || tc.height !== cv.height) {
    const made = newCanvas(cv.width, cv.height);
    if (!made) return;
    tc = made;
  }
  const tctx = tc.getContext('2d') as CanvasRenderingContext2D | null;
  if (!tctx) return;
  if (keep > 0.01 && prev && prev.canvas === tc) {
    // out = keep x trail + (1 - keep) x new frame, drawn back onto the frame
    c.save();
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalCompositeOperation = 'source-over';
    c.globalAlpha = keep;
    c.drawImage(tc as CanvasImageSource, 0, 0);
    c.restore();
  }
  tctx.setTransform(1, 0, 0, 1, 0, 0);
  tctx.globalAlpha = 1;
  tctx.globalCompositeOperation = 'copy';
  tctx.drawImage(cv as CanvasImageSource, 0, 0);
  trails.set(c, { t: opts.currentTimeSec, canvas: tc });
}

function renderComposedFrame(opts: RenderFrameOptions) {
  // know which canvases hold text (cached word sprites too) before anything is drawn, so
  // "keep lyrics sharp" can leave every bit of text out of the rain
  watchText(opts.ctx);
  beginTextFrame();
  beginTikTokFrame(opts.ctx);
  renderStyleFrame(opts);
  // TikTok watermark (the styles in TIKTOK_WM_STYLES): drawn over the style's frame at the first
  // lyric line the style reported, before the rain so the drops refract it too.
  drawTikTokWatermark(opts.ctx, opts.width, opts.height, Math.max(0, opts.currentTimeSec - (opts.timingOffsetMs || 0) / 1000), opts.style);
  // Galaxy particles (every style, off by default): the React Bits "Galaxy" starfield, behind the
  // lyrics (frame drawn again without text, stars over it, lyrics put back) or over everything. A pure
  // function of the media time, before the rain so the drops bend the stars too.
  const galaxy = galaxySettings(opts.style);
  const lineStarts = galaxy.enabled && galaxy.warp === 'lines' ? galaxyLineStarts(opts.lyrics, opts.timingOffsetMs) : null;
  // the live player falling behind (fast sampling, never an export) renders the stars at the low budget
  const galaxyLight = Boolean(opts.fastSample) && opts.renderQuality !== 'export';
  if (galaxy.enabled) applyGalaxy(opts.ctx, opts.width, opts.height, opts.currentTimeSec, galaxy, (ctx) => renderStyleFrame({ ...opts, ctx: ctx as CanvasRenderingContext2D }), lineStarts, galaxyLight);
  // Raindrops (every style, off by default): v1 over the whole composed frame like rain on a
  // window in front of the video; v2 / v3 (and v1 with "keep lyrics sharp") rain over the frame
  // drawn without its lyrics and put the lyrics back on top. Their time base is the media time,
  // so the preview and the export match frame for frame.
  const rain = raindropSettings(opts.style);
  if (rain.enabled)
    applyRain(opts.ctx, opts.width, opts.height, opts.currentTimeSec, rain, (ctx) => {
      renderStyleFrame({ ...opts, ctx: ctx as CanvasRenderingContext2D });
      // the rain's lyric-free frame keeps the galaxy that sits behind the lyrics
      if (galaxy.enabled) drawGalaxyBehind(ctx, opts.width, opts.height, opts.currentTimeSec, galaxy, lineStarts, galaxyLight);
    });
}

function renderStyleFrame(opts: RenderFrameOptions) {
  // effect "Preview in the player" (styleFx/preview.ts): live player only, never an export
  if (opts.livePreview && opts.renderQuality !== 'export') opts = { ...opts, style: styleWithFxPreview(opts.style, opts) };
  const {
    ctx,
    width,
    height,
    currentTimeSec,
    durationSec,
    bpm = 0,
    style,
    timingOffsetMs,
    frequencyData,
    waveformPeaks,
  } = opts;
  // Hold (every style): a line and its last word stay on screen until the next line / word starts
  // (capped for long instrumentals, through the end of the clip after the last line), and words
  // shorter than a frame still get on screen. Display only; the lyric data is untouched.
  // "Translate lyrics" (display only): the translated words on the original timing, or both
  const rawLyrics = Array.isArray(opts.lyrics) ? opts.lyrics : [];
  // riri v4 outro (2026-12-29): the last line's hold ends where the outro starts, so the line fades out
  // on the plain background and the symbol outro plays after it, ending on the background
  const outroStart = riri4OutroHoldEnd(style, style.animationStyle || 'kinetic-flip', {
    lyrics: rawLyrics,
    timingOffsetMs,
    title: opts.title,
    artist: opts.artist,
    durationSec,
  });
  const heldLyrics = heldDisplayLyrics(translatedDisplayLyrics(rawLyrics, translateSettingsOf(style)), outroStart ?? durationSec);
  // 'Follow vocals' syllable timing calibrates the song's vocal onsets against these words (cached)
  noteVocalLyrics(opts.lyrics);
  // Every style shows at most 6 words per on-screen line: long lines are cut into balanced chunks
  // that follow the words' own timing (display only; the lyric data is untouched).
  // Word finisher (every style): "per-" while a word types, or a mark after each line's last word.
  // Word explode 'Make room for explosion' (Primo v2): the screen after an exploding verse row waits a
  // moment when the row's explosion would not fit (primoV2RoomLyrics; display only)
  const splitLyrics = splitDisplayLyrics(heldLyrics);
  const lyrics = applyWordFinisher(
    style.animationStyle === 'kinetic-flip' && style.wordFx ? primoV2RoomLyrics(splitLyrics, wordFxSettings(style.wordFx).explode) : splitLyrics,
    Math.max(0, currentTimeSec - (timingOffsetMs || 0) / 1000),
    style
  );

  ctx.save();
  ctx.clearRect(0, 0, width, height);

  const deepGlowSettings = getDeepGlowFromStyle(style);
  const deepGlowActive = isDeepGlowActive(deepGlowSettings);
  const computeFrameFlash = () =>
    style.blackFlashEnabled
      ? shutteredFlashAlpha(
          currentTimeSec,
          true,
          style.blackFlashIntensity ?? 72,
          style.blackFlashSpeed ?? 65,
          'strobe',
          bpm
        )
      : 0;

  const warpV1Params: FractalWarpParams = {
    enabled: Boolean(style.fractalWarpEnabled),
    posXEnabled: Boolean(style.fractalWarpPosXEnabled),
    posYEnabled: Boolean(style.fractalWarpPosYEnabled),
    parallaxXEnabled: Boolean(style.fractalWarpParallaxXEnabled),
    parallaxYEnabled: style.fractalWarpParallaxYEnabled !== false,
    posX: style.fractalWarpPosX ?? 0,
    posY: style.fractalWarpPosY ?? 0,
    posXSpeed: style.fractalWarpPosXSpeed ?? 0,
    posYSpeed: style.fractalWarpPosYSpeed ?? 0,
    parallaxX: style.fractalWarpParallaxX ?? 0,
    parallaxY: style.fractalWarpParallaxY ?? 22,
    parallaxXSpeed: style.fractalWarpParallaxXSpeed ?? 100,
    parallaxYSpeed: style.fractalWarpParallaxYSpeed ?? 100,
    magnitude: style.fractalWarpMagnitude ?? 24,
    detail: style.fractalWarpDetail ?? 100,
    lacunarity: style.fractalWarpLacunarity ?? 200,
    octaves: style.fractalWarpOctaves ?? 3,
    screenSpace: Boolean(style.fractalWarpScreenSpace),
  };
  const warpV2 = fractalWarpV2Settings(style);
  const warpV2Active = warpV2.enabled && Math.abs(warpV2.magnitude) > 0.001;
  const warpParams: ActiveWarpParams = warpV2Active ? { v: 2, params: warpV2 } : { v: 1, params: warpV1Params };
  const shouldWarp = warpV2Active || (warpV1Params.enabled && warpV1Params.magnitude > 0);

  if (style.animationStyle !== 'ourplaylist-v1' && style.animationStyle !== 'thunderclouds-v2') ourClipRegistry.pauseAll();

  // Self-contained styles draw their whole frame themselves; Deep glow (Effects) is laid over that
  // frame the same way as on every other style. Off (the default) draws straight to ctx, unchanged.
  // `skipGlow` draws the frame straight to ctx even when Deep glow is on (a style's own white / inverted
  // pages, where an additive bloom would wash the frame out; the style applies its own page-appropriate glow).
  const drawWithDeepGlow = (draw: (target: CanvasRenderingContext2D) => void, skipGlow = false) => {
    const glowSource = deepGlowActive && !skipGlow ? getPostWarpCanvas(width, height) : null;
    const glowCtx = glowSource ? glowSource.getContext('2d') : null;
    if (!glowSource || !glowCtx) {
      draw(ctx);
      return;
    }
    glowCtx.save();
    glowCtx.setTransform(1, 0, 0, 1, 0, 0);
    glowCtx.clearRect(0, 0, width, height);
    draw(glowCtx);
    glowCtx.restore();
    applyDeepGlowToCanvas(ctx, width, height, glowSource, deepGlowSettings, { blackFlashAlpha: 0 });
  };
  // ourplaylist v4 / ilham v3: Deep glow comes from the LYRICS only (their reference clips have a
  // text halo, the video never blooms). The background + handle are drawn on a scene canvas, the
  // lyrics on a transparent layer of their own; the layer is Fractal-warped alone when warp is on,
  // composited over the scene, and Deep glow is computed from that (post-warp) lyrics layer.
  const drawWithTextDeepGlow = (
    timeSec: number,
    render: (sceneCtx: CanvasRenderingContext2D, textCtx: CanvasRenderingContext2D | null) => void
  ) => {
    const field = { width, height, layerCenterX: width / 2, layerCenterY: height / 2, layerScale: 1, currentTimeSec: timeSec };
    const warpOpts = { fastSample: opts.fastSample, blackFlashAlpha: 0, quality: opts.renderQuality ?? 'preview' } as const;
    const resetCtx = (c: CanvasRenderingContext2D) => {
      c.save();
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.globalAlpha = 1;
      c.globalCompositeOperation = 'source-over';
      c.clearRect(0, 0, width, height);
      c.restore();
    };
    const textLayer = getTextLayerCanvas(width, height);
    const tlc = textLayer ? textLayer.getContext('2d') : null;
    if (!textLayer || !tlc) {
      render(ctx, null);
      return;
    }
    if (!deepGlowActive) {
      // Deep glow off: the frame is drawn straight to the canvas, only the lyrics layer is warped.
      resetCtx(tlc);
      render(ctx, tlc);
      if (shouldWarp) renderWarpedFullFrame(ctx, width, height, textLayer, field, warpParams, warpOpts);
      else {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = 1;
        ctx.drawImage(textLayer, 0, 0, width, height);
        ctx.restore();
      }
      return;
    }
    const sceneCanvas = getSceneCanvas(width, height);
    const frameCanvas = getPostWarpCanvas(width, height);
    const sc = sceneCanvas ? sceneCanvas.getContext('2d') : null;
    const fc = frameCanvas ? frameCanvas.getContext('2d') : null;
    if (!sceneCanvas || !sc || !frameCanvas || !fc) {
      render(ctx, null);
      return;
    }
    resetCtx(tlc);
    resetCtx(fc);
    // background + handle onto the frame, the lyrics onto their transparent layer
    render(fc, tlc);
    if (shouldWarp) {
      resetCtx(sc);
      renderWarpedFullFrame(sc, width, height, textLayer, field, warpParams, warpOpts);
    }
    const glowLayer = shouldWarp ? sceneCanvas : textLayer;
    fc.save();
    fc.setTransform(1, 0, 0, 1, 0, 0);
    fc.globalAlpha = 1;
    fc.globalCompositeOperation = 'source-over';
    fc.drawImage(glowLayer, 0, 0, width, height);
    fc.restore();
    applyDeepGlowToCanvas(ctx, width, height, frameCanvas, deepGlowSettings, { blackFlashAlpha: 0, glowSource: glowLayer });
  };

  if (style.animationStyle === 'ourplaylist-v2') {
    // ourplaylist v2: self-contained flat two-colour style (own background, type, star, watermark).
    // It takes the app's Fractal warp like kenn v1: the frame is drawn offscreen, then warped.
    const op2Input = {
      width,
      height,
      timeSec: Math.max(0, currentTimeSec - (timingOffsetMs || 0) / 1000),
      // v13: ourplaylist v2 splits each lyric line itself (at most `normalMaxWords` words on the
      // normal screen, the rest of the line on a big screen), so it takes the whole lines
      lyrics: heldLyrics,
      style,
      durationSec,
      exporting: opts.renderQuality === 'export',
      beats: opts.beats !== undefined ? opts.beats : activeBeatsFor(style),
      fps: opts.fps,
      // a Style-panel "Preview" (5 s, not saved) shows only in the live player, never in an export
      livePreview: Boolean(opts.livePreview) && opts.renderQuality !== 'export',
      // the live player is falling behind: the GPU edge effects render at their low budget
      fastSample: Boolean(opts.fastSample) && opts.renderQuality !== 'export',
      // the Moving line's per-video seed: the same song draws the same passes in the preview and the export
      videoKey: `${(opts.title ?? '').trim()}|${(opts.artist ?? '').trim()}` === '|' ? undefined : `${(opts.title ?? '').trim()}|${(opts.artist ?? '').trim()}`,
      // an Over-everything Moving line also goes over the TikTok stamp: the frame draws the stamp first
      // (unless the frame is warped afterwards and the stamp is not, which keeps the stamp unbent on top)
      stampBeforeLine: !shouldWarp || tiktokWarpsWithFrame(style),
    };
    drawWithDeepGlow((target) => {
      const offscreen = shouldWarp ? getSceneCanvas(width, height) : null;
      const sceneCtx = offscreen ? offscreen.getContext('2d') : null;
      if (!offscreen || !sceneCtx) renderOurplaylist2Frame({ ...op2Input, ctx: target });
      else {
        sceneCtx.save();
        sceneCtx.setTransform(1, 0, 0, 1, 0, 0);
        sceneCtx.clearRect(0, 0, width, height);
        // 2026-12-29: the Closing bars go on AFTER the warp (straight edges, not wobbling with the frame)
        const barsJob = renderOurplaylist2Frame({ ...op2Input, ctx: sceneCtx, barsAfterWarp: true });
        // Watermark v3 (the TikTok stamp) bends with the frame ("Warp the watermark too"); renderLyricFrame then skips it
        if (tiktokWarpsWithFrame(style)) drawTikTokWatermark(sceneCtx, width, height, op2Input.timeSec, style);
        sceneCtx.restore();
        const op2Field = { width, height, layerCenterX: width / 2, layerCenterY: height / 2, layerScale: 1, currentTimeSec: op2Input.timeSec };
        const op2WarpOpts = { fastSample: opts.fastSample, blackFlashAlpha: 0, quality: opts.renderQuality ?? 'preview' } as const;
        renderWarpedFullFrame(target, width, height, offscreen, op2Field, warpParams, op2WarpOpts);
        if (barsJob)
          layBarsAfterWarp(target, width, height, barsJob, width, height, (c) => barsJob.paintSwapped(c), (dst, src) => renderWarpedFullFrame(dst, width, height, src, op2Field, warpParams, op2WarpOpts));
      }
    });
    ctx.restore();
    return;
  }

  if (style.animationStyle === 'thunderclouds-v2') {
    // thunderclouds v2: self-contained (light / black flips, dark night video, swaying script line)
    drawWithDeepGlow((target) =>
      renderThunder2Frame({
        ctx: target,
        width,
        height,
        timeSec: Math.max(0, currentTimeSec - (timingOffsetMs || 0) / 1000),
        lyrics: heldLyrics,
        style,
        durationSec,
        exporting: opts.renderQuality === 'export',
        isPlaying: Boolean(opts.isPlaying),
        clipFrame: opts.ourClipFrame,
        backdropVideo: opts.backdropVideo ?? null,
        backdropPhotos: opts.backdropPhotos ?? null,
        bgHint: Boolean(opts.bgHint) && opts.renderQuality !== 'export',
      })
    );
    ctx.restore();
    return;
  }

  if (style.animationStyle === 'ilham-v1') {
    const flashAlpha = computeFrameFlash();
    const offscreen = shouldWarp || deepGlowActive ? getSceneCanvas(width, height) : null;
    const targetCtx = offscreen ? offscreen.getContext('2d') || ctx : ctx;
    if (offscreen && targetCtx !== ctx) {
      targetCtx.save();
      targetCtx.clearRect(0, 0, width, height);
    }
    const adjustedIlhamTime = Math.max(0, currentTimeSec - timingOffsetMs / 1000);
    // ilham v1 is a self-contained cinematic style (video backdrop, per-word smears, glitch, typewriter watermark)
    renderIlhamFrame({
      ctx: targetCtx,
      width,
      height,
      timeSec: adjustedIlhamTime,
      lyrics,
      style,
      backdropVideo: opts.backdropVideo ?? null,
      backdropImage: opts.backdropImage ?? null,
      backdropPhotos: opts.backdropPhotos ?? null,
      durationSec,
      // Open-from-black / close-to-black only in the exported video: a paused editor preview
      // must never sit on a black frame.
      clipFades: opts.renderQuality === 'export',
    });
    if (offscreen && targetCtx !== ctx) {
      targetCtx.restore();
      const ilhamWarpCtx: FractalWarpFieldContext = {
        width,
        height,
        layerCenterX: width / 2,
        layerCenterY: height / 2,
        layerScale: 1,
        currentTimeSec: adjustedIlhamTime,
      };
      if (shouldWarp && deepGlowActive) {
        const postWarpCanvas = getPostWarpCanvas(width, height);
        const pwCtx = postWarpCanvas?.getContext('2d');
        if (postWarpCanvas && pwCtx) {
          pwCtx.clearRect(0, 0, width, height);
          renderWarpedFullFrame(pwCtx, width, height, offscreen, ilhamWarpCtx, warpParams, {
            fastSample: opts.fastSample,
            blackFlashAlpha: 0,
            quality: opts.renderQuality ?? 'preview',
          });
          applyDeepGlowToCanvas(ctx, width, height, postWarpCanvas, deepGlowSettings, { blackFlashAlpha: flashAlpha });
        } else {
          applyDeepGlowToCanvas(ctx, width, height, offscreen, deepGlowSettings, { blackFlashAlpha: flashAlpha });
        }
      } else if (shouldWarp) {
        renderWarpedFullFrame(ctx, width, height, offscreen, ilhamWarpCtx, warpParams, {
          fastSample: opts.fastSample,
          blackFlashAlpha: flashAlpha,
          quality: opts.renderQuality ?? 'preview',
        });
      } else {
        applyDeepGlowToCanvas(ctx, width, height, offscreen, deepGlowSettings, { blackFlashAlpha: flashAlpha });
      }
    } else if (flashAlpha > 0.004) {
      drawDarkFlash(ctx, width, height, flashAlpha);
    }
    ctx.restore();
    return;
  }

  if (style.animationStyle === 'ilham-v1-glow' || style.animationStyle === 'ilham-v2' || style.animationStyle === 'riri-v2') {
    const flashAlpha = computeFrameFlash();
    const offscreen = deepGlowActive ? getSceneCanvas(width, height) : null;
    const targetCtx = offscreen ? offscreen.getContext('2d') || ctx : ctx;
    if (offscreen && targetCtx !== ctx) {
      targetCtx.save();
      targetCtx.clearRect(0, 0, width, height);
    }
    // ilham v1 glow / ilham v2: self-contained (background grade, lyric glow, ridges / flower)
    renderIlhamFxFrame({
      ctx: targetCtx,
      width,
      height,
      timeSec: Math.max(0, currentTimeSec - timingOffsetMs / 1000),
      lyrics,
      style,
      backdropVideo: opts.backdropVideo ?? null,
      backdropImage: opts.backdropImage ?? null,
      backdropPhotos: opts.backdropPhotos ?? null,
      durationSec,
      bpm: bpm || undefined,
      // Open-from-black / close-to-black only in the export (a paused preview never sits on black).
      clipFades: opts.renderQuality === 'export',
      mediaTimeSec: currentTimeSec,
      isPlaying: Boolean(opts.isPlaying),
      exporting: opts.renderQuality === 'export',
    });
    if (offscreen && targetCtx !== ctx) {
      targetCtx.restore();
      applyDeepGlowToCanvas(ctx, width, height, offscreen, deepGlowSettings, { blackFlashAlpha: flashAlpha });
    } else if (flashAlpha > 0.004) {
      drawDarkFlash(ctx, width, height, flashAlpha);
    }
    ctx.restore();
    return;
  }

  if (style.animationStyle === 'thunderclouds-v1') {
    // thunderclouds v1: self-contained and loaded on demand (graded night video, CD case with the
    // first background photo on the disc, glowing lyrics). Intro / outro in the export and while playing.
    drawWithDeepGlow((target) =>
      renderThunder1Lazy({
        ctx: target,
        width,
        height,
        timeSec: Math.max(0, currentTimeSec - (timingOffsetMs || 0) / 1000),
        lyrics: splitDisplayLyrics(heldLyrics),
        style,
        backdropPhotos: opts.backdropPhotos ?? null,
        backdropVideo: opts.backdropVideo ?? null,
        durationSec,
        introOutro: opts.renderQuality === 'export' || Boolean(opts.isPlaying),
        quality: opts.renderQuality === 'export' ? 'export' : 'preview',
        isPlaying: Boolean(opts.isPlaying),
        clipFrame: opts.ourClipFrame,
        bgHint: Boolean(opts.bgHint) && opts.renderQuality !== 'export',
      })
    );
    ctx.restore();
    return;
  }

  if (style.animationStyle === 'ourplaylist-v4') {
    // ourplaylist v4: self-contained (white squeezed Inter words fading in word by word on a dark
    // black & white night video, hard line cuts, a handle that types itself on). Deep glow is laid
    // over the frame like on every other style. It takes the app's Fractal warp (Effects) on the
    // lyrics only, like the reference clip: the words wobble, the video and the handle stay still.
    const op4T = Math.max(0, currentTimeSec - (timingOffsetMs || 0) / 1000);
    const op4Input = {
      width,
      height,
      timeSec: op4T,
      // at most `maxWords` words per screen line: a long lyric line is cut into short chunks
      lyrics: splitDisplayLyrics(heldLyrics, ourplaylist4Settings(style).maxWords),
      style,
      durationSec,
      exporting: opts.renderQuality === 'export',
      backdropVideo: opts.backdropVideo ?? null,
      backdropImage: opts.backdropImage ?? null,
    };
    drawWithTextDeepGlow(op4T, (sceneCtx, textCtx) => {
      // background and handle go straight onto the frame, the lyrics onto their own layer (warped
      // alone when Fractal warp is on, and the only source of Deep glow)
      renderOurplaylist4Frame({ ...op4Input, ctx: sceneCtx, textCtx });
    });
    ctx.restore();
    return;
  }

  if (style.animationStyle === 'ilham-v3') {
    // ilham v3: self-contained (night-drive video graded dark blue-grey, centred Arial Narrow words
    // typing in light cyan then settling to white, per-line float, soft glow, small grey handle).
    // It takes the app's Fractal warp (Effects) on the lyrics only, like the reference clip: the
    // words bend and wobble, the video and the handle stay still.
    const v3T = Math.max(0, currentTimeSec - (timingOffsetMs || 0) / 1000);
    const v3Input = {
      width,
      height,
      timeSec: v3T,
      // at most `maxWords` words per screen line: a long lyric line is cut into short chunks
      lyrics: splitDisplayLyrics(heldLyrics, ilhamV3Settings(style).maxWords),
      style,
      durationSec,
      exporting: opts.renderQuality === 'export',
      backdropVideo: opts.backdropVideo ?? null,
      backdropImage: opts.backdropImage ?? null,
    };
    drawWithTextDeepGlow(v3T, (sceneCtx, textCtx) => {
      // background and handle go straight onto the frame, the lyrics onto their own layer (warped
      // alone when Fractal warp is on, and the only source of Deep glow)
      renderIlhamV3Frame({ ...v3Input, ctx: sceneCtx, textCtx });
    });
    ctx.restore();
    return;
  }
  if (style.animationStyle === 'ilham-v5') {
    // ilham v5: self-contained (centred Arial Narrow lines typing in with a smear, small / big on every
    // step, first-word stretch, over the graded imported video). It takes the app's Fractal warp
    // (Effects) on the lyrics only (default) or on the whole video.
    const v5T = Math.max(0, currentTimeSec - (timingOffsetMs || 0) / 1000);
    const v5Input = {
      width,
      height,
      timeSec: v5T,
      lyrics: heldLyrics,
      style,
      durationSec,
      exporting: opts.renderQuality === 'export',
      backdropVideo: opts.backdropVideo ?? null,
      backdropImage: opts.backdropImage ?? null,
      beats: opts.beats !== undefined ? opts.beats : activeBeatsFor(style),
    };
    drawWithDeepGlow((target) => {
      const layer = shouldWarp ? getSceneCanvas(width, height) : null;
      const lc = layer ? layer.getContext('2d') : null;
      if (!layer || !lc) {
        renderIlhamV5Frame({ ...v5Input, ctx: target });
        return;
      }
      lc.save();
      lc.setTransform(1, 0, 0, 1, 0, 0);
      lc.clearRect(0, 0, width, height);
      if (ilhamV5Settings(style).warpTarget === 'video') renderIlhamV5Frame({ ...v5Input, ctx: lc });
      else renderIlhamV5Frame({ ...v5Input, ctx: target, textCtx: lc });
      lc.restore();
      renderWarpedFullFrame(
        target,
        width,
        height,
        layer,
        { width, height, layerCenterX: width / 2, layerCenterY: height / 2, layerScale: 1, currentTimeSec: v5T },
        warpParams,
        { fastSample: opts.fastSample, blackFlashAlpha: 0, quality: opts.renderQuality ?? 'preview' }
      );
    });
    ctx.restore();
    return;
  }

  if (style.animationStyle === 'ourplaylist-v3') {
    // ourplaylist v3: self-contained black minimal music-player screen (see ourplaylist3Style.ts /
    // ourplaylist3Renderer.ts). Pure function of the lyric clock; Deep glow (Effects) lays over it.
    const op3Input = {
      width,
      height,
      timeSec: Math.max(0, currentTimeSec - (timingOffsetMs || 0) / 1000),
      lyrics: heldLyrics,
      style,
      durationSec,
      title: opts.title,
      artist: opts.artist,
      backdropImage: opts.backdropImage ?? null,
      backdropVideo: opts.backdropVideo ?? null,
      backdropPhotos: opts.backdropPhotos ?? null,
      isPlaying: opts.isPlaying,
      livePreview: opts.livePreview,
      exporting: opts.renderQuality === 'export',
    };
    drawWithDeepGlow((target) => renderOurplaylist3Frame({ ...op3Input, ctx: target }));
    ctx.restore();
    return;
  }
  if (style.animationStyle === 'typography-edit-v1') {
    // typography edit v1: self-contained, a pure function of the lyric clock (see typographyEditV1Style.ts).
    drawWithDeepGlow((target) =>
      renderTypographyEditV1Frame({
        ctx: target,
        width,
        height,
        timeSec: Math.max(0, currentTimeSec - (timingOffsetMs || 0) / 1000),
        lyrics: heldLyrics,
        style,
        durationSec,
        exporting: opts.renderQuality === 'export',
      })
    );
    ctx.restore();
    return;
  }

  if (style.animationStyle === 'typography-edit-v2') {
    // typography edit v2: self-contained, a pure function of the lyric clock (see typographyEditV2Style.ts).
    drawWithDeepGlow((target) =>
      renderTypographyEditV2Frame({
        ctx: target,
        width,
        height,
        timeSec: Math.max(0, currentTimeSec - (timingOffsetMs || 0) / 1000),
        lyrics: heldLyrics,
        style,
        durationSec,
        exporting: opts.renderQuality === 'export',
      })
    );
    ctx.restore();
    return;
  }

  if (style.animationStyle === 'typography-edit-v3') {
    // typography edit v3: self-contained, a pure function of the lyric clock (see typographyEditV3Style.ts).
    drawWithDeepGlow((target) =>
      renderTypographyEditV3Frame({
        ctx: target,
        width,
        height,
        timeSec: Math.max(0, currentTimeSec - (timingOffsetMs || 0) / 1000),
        lyrics: heldLyrics,
        style,
        durationSec,
        exporting: opts.renderQuality === 'export',
      })
    );
    ctx.restore();
    return;
  }

  if (style.animationStyle === 'typography-edit-v4') {
    // typography edit v4: self-contained, a pure function of the lyric clock (see typographyEditV4Style.ts).
    drawWithDeepGlow((target) =>
      renderTypographyEditV4Frame({
        ctx: target,
        width,
        height,
        timeSec: Math.max(0, currentTimeSec - (timingOffsetMs || 0) / 1000),
        lyrics: heldLyrics,
        style,
        durationSec,
        exporting: opts.renderQuality === 'export',
      })
    );
    ctx.restore();
    return;
  }

  if (style.animationStyle === 'typography-edit-v5') {
    // typography edit v5: self-contained, a pure function of the lyric clock (see typographyEditV5Style.ts).
    drawWithDeepGlow((target) =>
      renderTypographyEditV5Frame({
        ctx: target,
        width,
        height,
        timeSec: Math.max(0, currentTimeSec - (timingOffsetMs || 0) / 1000),
        lyrics: heldLyrics,
        style,
        durationSec,
        exporting: opts.renderQuality === 'export',
      })
    );
    ctx.restore();
    return;
  }

  if (style.animationStyle === 'sir-erok-v1') {
    // sir.erok v1: self-contained (word type that always fits its box, the line faint and giant behind,
    // red stretching words, red / stretching / tilted lines, cracks, slices); a pure function of the clock.
    drawWithDeepGlow((target) =>
      renderSirErokV1Frame({
        ctx: target,
        width,
        height,
        timeSec: Math.max(0, currentTimeSec - (timingOffsetMs || 0) / 1000),
        lyrics: heldLyrics,
        style,
        durationSec,
        exporting: opts.renderQuality === 'export',
      })
    );
    ctx.restore();
    return;
  }
  if (style.animationStyle === 'sir-erok-v2') {
    // sir.erok v2: self-contained (the CD image spinning in a 3D jewel case, handle, audio bars, text
    // building word / syllable by syllable, red lines over white, a camera loop and the ring / iris
    // intro); a pure function of the clock.
    const erokT = Math.max(0, currentTimeSec - (timingOffsetMs || 0) / 1000);
    const erokBeats = opts.beats !== undefined ? opts.beats : activeBeatsFor(style);
    // Deep glow is an additive bloom: on the style's white (inverted) pages (bgFlip) it clips the white
    // and washes the ink, the disc and the jewel case to near nothing (the user's washed-out invert
    // screenshot). On a light page the frame is drawn straight to the canvas instead, with its own
    // multiply camera glow; the dark pages keep Deep glow exactly as before.
    const erokLight = deepGlowActive && erok2LightAt(style, heldLyrics, durationSec, erokT, erokBeats);
    drawWithDeepGlow((target) => renderSirErokV2Frame({
      ctx: target,
      width,
      height,
      timeSec: erokT,
      lyrics: heldLyrics,
      style,
      durationSec,
      exporting: opts.renderQuality === 'export',
      waveformPeaks,
      beats: erokBeats,
      fps: opts.fps,
      backdropPhotos: opts.backdropPhotos ?? null,
    }), erokLight);
    ctx.restore();
    return;
  }

  if (style.animationStyle === 'rain-lyrics-v1') {
    // rain lyrics v1: self-contained (random word clusters, giant words with pop / scale-down entries,
    // a growing inverting circle, invert bars, cloud / black flips); a pure function of the clock.
    // It takes the app's Fractal warp (Effects) on the lyrics only (default) or on the whole video;
    // the watermark (v1 / v2 / v3) is warped with it unless "Warp the watermark" is off.
    const rainT = Math.max(0, currentTimeSec - (timingOffsetMs || 0) / 1000);
    const rainInput = {
      width,
      height,
      timeSec: rainT,
      lyrics: heldLyrics,
      style,
      durationSec,
      exporting: opts.renderQuality === 'export',
      livePreview: Boolean(opts.livePreview) && opts.renderQuality !== 'export',
      // the live player is falling behind: the GPU edge effects render at their low budget
      fastSample: Boolean(opts.fastSample) && opts.renderQuality !== 'export',
    };
    drawWithDeepGlow((target) => {
      const layer = shouldWarp ? getSceneCanvas(width, height) : null;
      const lc = layer ? layer.getContext('2d') : null;
      if (!layer || !lc) {
        renderRainLyricsV1Frame({ ...rainInput, ctx: target });
        return;
      }
      const rs = rainLyricsV1Settings(style);
      lc.save();
      lc.setTransform(1, 0, 0, 1, 0, 0);
      lc.clearRect(0, 0, width, height);
      const out =
        rs.fxTarget === 'video'
          ? renderRainLyricsV1Frame({ ...rainInput, ctx: lc, deferWm: !rs.fxWarpWm })
          : renderRainLyricsV1Frame({ ...rainInput, ctx: target, textCtx: lc, deferWm: !rs.fxWarpWm });
      // Watermark v3 (the TikTok stamp) goes into the warped layer too; renderLyricFrame then skips it
      if (rs.fxWarpWm) drawTikTokWatermark(lc, width, height, rainT, style);
      lc.restore();
      renderWarpedFullFrame(
        target,
        width,
        height,
        layer,
        { width, height, layerCenterX: width / 2, layerCenterY: height / 2, layerScale: 1, currentTimeSec: rainT },
        warpParams,
        { fastSample: opts.fastSample, blackFlashAlpha: 0, quality: opts.renderQuality ?? 'preview' }
      );
      if (!rs.fxWarpWm) out.wm(target);
    });
    ctx.restore();
    return;
  }

  if (style.animationStyle === 'rincvz-v1') {
    // rincvz v1: self-contained (two colours cutting on every reveal, typed lines with a giant ghost,
    // giant words, outlined giant words filling in, distress, scratches). It cuts long lines itself and
    // keeps cutting on the beat while a line holds.
    drawWithDeepGlow((target) =>
      renderRincvzV1Frame({
        ctx: target,
        width,
        height,
        timeSec: Math.max(0, currentTimeSec - (timingOffsetMs || 0) / 1000),
        lyrics: heldLyrics,
        style,
        durationSec,
        exporting: opts.renderQuality === 'export',
        beats: opts.beats !== undefined ? opts.beats : activeBeatsFor(style),
      })
    );
    ctx.restore();
    return;
  }

  if (style.animationStyle === 'ezret-v1') {
    // ezret v1: self-contained (two colours cutting on every syllable with a 2-frame cross-dissolve,
    // an italic serif line typing in, giant squeezed words slammed / built up / outlined and filled
    // in, a white halo, background flicker, a slow weave and the @handle under a finished line).
    drawWithDeepGlow((target) =>
      renderEzretV1Frame({
        ctx: target,
        width,
        height,
        timeSec: Math.max(0, currentTimeSec - (timingOffsetMs || 0) / 1000),
        lyrics: heldLyrics,
        style,
        durationSec,
        exporting: opts.renderQuality === 'export',
        beats: opts.beats !== undefined ? opts.beats : activeBeatsFor(style),
      })
    );
    ctx.restore();
    return;
  }
  if (style.animationStyle === 'vibey-v1') {
    // vibey v1: self-contained (two colours cutting on every word, star intro, big / script / typed /
    // stacked / single / italic / fading lyric moves). It cuts long lines itself, so it reads the
    // held lines as they are.
    // It takes the app's Fractal warp like ourplaylist v2: the whole frame (intro symbols and lyrics
    // included) is drawn offscreen, then warped. Off (the default) draws straight to the target.
    const vibeyInput = {
      width,
      height,
      timeSec: Math.max(0, currentTimeSec - (timingOffsetMs || 0) / 1000),
      lyrics: heldLyrics,
      style,
      durationSec,
      exporting: opts.renderQuality === 'export',
      // the effect director and the letter stutter follow the song's beats when they are known
      beats: opts.beats !== undefined ? opts.beats : activeBeatsFor(style),
    };
    drawWithDeepGlow((target) => {
      const offscreen = shouldWarp ? getSceneCanvas(width, height) : null;
      const sceneCtx = offscreen ? offscreen.getContext('2d') : null;
      if (offscreen && sceneCtx) {
        sceneCtx.save();
        sceneCtx.setTransform(1, 0, 0, 1, 0, 0);
        sceneCtx.clearRect(0, 0, width, height);
        renderVibeyV1Frame({ ...vibeyInput, ctx: sceneCtx });
        sceneCtx.restore();
        renderWarpedFullFrame(
          target,
          width,
          height,
          offscreen,
          { width, height, layerCenterX: width / 2, layerCenterY: height / 2, layerScale: 1, currentTimeSec: vibeyInput.timeSec },
          warpParams,
          { fastSample: opts.fastSample, blackFlashAlpha: 0, quality: opts.renderQuality ?? 'preview' }
        );
      } else renderVibeyV1Frame({ ...vibeyInput, ctx: target });
    });
    ctx.restore();
    return;
  }

  if (style.animationStyle === 'riri-v3') {
    // riri v3: self-contained (colour flips / background video, word pop, stretch glitch, planet symbol)
    drawWithDeepGlow((target) =>
      renderRiri3Frame({
        ctx: target,
        width,
        height,
        timeSec: Math.max(0, currentTimeSec - (timingOffsetMs || 0) / 1000),
        mediaTimeSec: currentTimeSec,
        // word finisher: "line-end" marks come in the lyrics, "typing" is drawn by the renderer
        lyrics: lineEndFinisherLyrics(heldLyrics, style),
        style,
        durationSec,
        exporting: opts.renderQuality === 'export',
        isPlaying: Boolean(opts.isPlaying),
        backdropVideo: opts.backdropVideo ?? null,
        backdropImage: opts.backdropImage ?? null,
        backdropPhotos: opts.backdropPhotos ?? null,
      })
    );
    ctx.restore();
    return;
  }

  if (style.animationStyle === 'kenn-v1' || style.animationStyle === 'natlusmd-v1' || style.animationStyle === 'evxlyrics-v1' || style.animationStyle === 'evxlyrics-v2') {
    // kenn v1 / natlusmd v1 / evxlyrics v1: self-contained two-colour styles (own background, type,
    // overlays). They lay out whole phrases ahead of time, so they read the display lines as they are.
    // Word finisher (kenn, evx): the static "line-end" mark comes in the lyrics; "typing" is drawn by
    // the renderer itself from each word's timing, over the finished word's laid-out slot, so the
    // planned layouts never shift. natlusmd v1 fades its words in (and has its own syllable reveal),
    // so it takes no finisher.
    const displayLines = splitDisplayLyrics(heldLyrics);
    const input = {
      ctx,
      width,
      height,
      timeSec: Math.max(0, currentTimeSec - (timingOffsetMs || 0) / 1000),
      lyrics: style.animationStyle === 'natlusmd-v1' || style.animationStyle === 'evxlyrics-v2' ? displayLines : lineEndFinisherLyrics(displayLines, style),
      style,
      durationSec,
      exporting: opts.renderQuality === 'export',
      beats: opts.beats !== undefined ? opts.beats : activeBeatsFor(style),
    };
    drawWithDeepGlow((target) => {
      if (style.animationStyle === 'kenn-v1') {
        // kenn v1 takes the app's Fractal Warp (its watery look): draw the frame offscreen, then warp it
        const offscreen = shouldWarp ? getSceneCanvas(width, height) : null;
        const sceneCtx = offscreen ? offscreen.getContext('2d') : null;
        if (offscreen && sceneCtx) {
          sceneCtx.save();
          sceneCtx.setTransform(1, 0, 0, 1, 0, 0);
          sceneCtx.clearRect(0, 0, width, height);
          renderKennFrame({ ...input, ctx: sceneCtx });
          // Watermark v3 (the TikTok stamp) bends with the frame ("Warp the watermark too"); renderLyricFrame then skips it
          if (tiktokWarpsWithFrame(style)) drawTikTokWatermark(sceneCtx, width, height, input.timeSec, style);
          sceneCtx.restore();
          renderWarpedFullFrame(
            target,
            width,
            height,
            offscreen,
            { width, height, layerCenterX: width / 2, layerCenterY: height / 2, layerScale: 1, currentTimeSec: input.timeSec },
            warpParams,
            { fastSample: opts.fastSample, blackFlashAlpha: 0, quality: opts.renderQuality ?? 'preview' }
          );
        } else renderKennFrame({ ...input, ctx: target });
      } else if (style.animationStyle === 'evxlyrics-v1') renderEvxFrame({ ...input, ctx: target });
      else if (style.animationStyle === 'evxlyrics-v2') renderEvx2Frame({ ...input, ctx: target });
      else renderNatlusFrame({ ...input, ctx: target });
    });
    ctx.restore();
    return;
  }

  if (style.animationStyle === 'ourplaylist-v1') {
    const offscreen = deepGlowActive ? getSceneCanvas(width, height) : null;
    const targetCtx = offscreen ? offscreen.getContext('2d') || ctx : ctx;
    if (offscreen && targetCtx !== ctx) {
      targetCtx.save();
      targetCtx.clearRect(0, 0, width, height);
    }
    // ourplaylist v1: switching black & white clips, white first-word flash, word pop, glow.
    // Its own words-per-line limit (reference lines are 7 words), so it splits the raw lyrics itself.
    renderOurplaylistFrame({
      ctx: targetCtx,
      width,
      height,
      timeSec: Math.max(0, currentTimeSec - timingOffsetMs / 1000),
      lyrics: applyWordFinisher(
        ourDisplayLines(heldLyrics, ourplaylistSettings(style)),
        Math.max(0, currentTimeSec - (timingOffsetMs || 0) / 1000),
        style
      ),
      style,
      durationSec,
      bpm: bpm || undefined,
      isPlaying: Boolean(opts.isPlaying),
      exporting: opts.renderQuality === 'export',
      clipFrame: opts.ourClipFrame,
      fallbackVideo: opts.backdropVideo ?? null,
      fallbackImage: opts.backdropImage ?? null,
    });
    if (offscreen && targetCtx !== ctx) {
      targetCtx.restore();
      applyDeepGlowToCanvas(ctx, width, height, offscreen, deepGlowSettings, { blackFlashAlpha: 0 });
    }
    ctx.restore();
    return;
  }

  if (style.animationStyle === 'primo-v1') {
    // primo v1 (CD case): self-contained (black frame, CD case with the first background photo on the
    // disc, Arial Narrow lyrics, measured camera loop). Intro / outro in the export and while playing.
    drawWithDeepGlow((target) =>
      renderPrimoFrame({
        ctx: target,
        width,
        height,
        timeSec: Math.max(0, currentTimeSec - (timingOffsetMs || 0) / 1000),
        // word finisher: "line-end" marks come in the lyrics (not with the 'fade' reveal: words that
        // fade in take no finisher), "typing" is drawn by the renderer over the finished word's slot
        lyrics:
          primoSettings(style).reveal === 'fade'
            ? splitDisplayLyrics(heldLyrics)
            : lineEndFinisherLyrics(splitDisplayLyrics(heldLyrics), style),
        style,
        backdropPhotos: opts.backdropPhotos ?? null,
        durationSec,
        introOutro: opts.renderQuality === 'export' || Boolean(opts.isPlaying),
        quality: opts.renderQuality === 'export' ? 'export' : 'preview',
      })
    );
    ctx.restore();
    return;
  }

  if (style.animationStyle === 'riri-v1') {
    const flashAlpha = computeFrameFlash();
    const offscreen = deepGlowActive ? getSceneCanvas(width, height) : null;
    const targetCtx = offscreen ? offscreen.getContext('2d') || ctx : ctx;
    if (offscreen && targetCtx !== ctx) {
      targetCtx.save();
      targetCtx.clearRect(0, 0, width, height);
    }
    // riri v1: clear CD player with the user's photo on a spinning disc (first background photo)
    renderRiriFrame({
      ctx: targetCtx,
      width,
      height,
      timeSec: Math.max(0, currentTimeSec - timingOffsetMs / 1000),
      lyrics,
      style,
      backdropPhotos: opts.backdropPhotos ?? null,
      durationSec,
      // Ring / flash intro and its reverse at the end: in the export, and in the preview only while it
      // plays (a paused editor preview must never sit on a white or black frame).
      introOutro: opts.renderQuality === 'export' || Boolean(opts.isPlaying),
      quality: opts.renderQuality === 'export' ? 'export' : 'preview',
    });
    if (offscreen && targetCtx !== ctx) {
      targetCtx.restore();
      applyDeepGlowToCanvas(ctx, width, height, offscreen, deepGlowSettings, { blackFlashAlpha: flashAlpha });
    } else if (flashAlpha > 0.004) {
      drawDarkFlash(ctx, width, height, flashAlpha);
    }
    ctx.restore();
    return;
  }

  let active = findActiveLyric(lyrics, currentTimeSec, timingOffsetMs);
  const adjustedTime = Math.max(0, currentTimeSec - timingOffsetMs / 1000);
  // kinetic flip: a line too long for one row is cut in half, small first half then big words
  const kineticSplit =
    (style.animationStyle || 'kinetic-flip') === 'kinetic-flip' ? splitKineticMatch(active, adjustedTime) : null;
  if (kineticSplit) active = kineticSplit.match;
  const blurProfanity = style.blurProfanity !== false;

  const colorA = style.solidColor && style.solidColor.startsWith('#') ? style.solidColor : '#330704';
  const colorB = style.activeColor && style.activeColor.startsWith('#') ? style.activeColor : '#F8DB9B';

  const autoInvertOn = style.autoInvertEnabled !== false;
  const invertMode = style.invertMode ?? 'word';
  const animStyle = style.animationStyle || 'kinetic-flip';
  const lineIdx = active.lineIndex >= 0 ? active.lineIndex : 0;
  const isKinetic = animStyle === 'kinetic-flip';
  // Big-word lines alternate with verse lines by source line; a line cut into display chunks shows
  // its chunks small, big, small, ... (the old kinetic half split, generalised).
  const chunkMeta = displayChunkMeta(active.line);
  const bigByIndex = chunkMeta
    ? chunkMeta.chunks > 1
      ? chunkMeta.chunk % 2 === 1
      : chunkMeta.sourceIndex % 2 === 1
    : lineIdx % 2 === 1;
  const isBigWordLine = isKinetic && Boolean(active.line) && (kineticSplit ? kineticSplit.big : bigByIndex);

  // 2026-12-30 Instrumental beat invert (beatInvert.ts): in an instrumental gap (no lyric on screen)
  // the colours flip on the song's beats (Auto beat invert) and a centred symbol (music notes, "..."
  // or one of 18) shows (Instrumental symbol), each switch independent of the other.
  const beatBi = beatInvertSettings(style);
  const beatStyle = styleHasBeatInvert(style);
  // Separate Auto-Invert: flips Color A <-> Color B on each word or line when enabled
  let isInverted = false;
  if (autoInvertOn && active.line) {
    const safeWordIdx = Math.max(0, active.wordIndex >= 0 ? active.wordIndex : 0);
    if (invertMode === 'word') {
      // every word is a beat, and so is every syllable step of a word typed in by syllables
      const beat = invertBeatIndex(lyrics, active.lineIndex, safeWordIdx, adjustedTime, style);
      isInverted = beat % 2 === 1;
    } else {
      isInverted = active.lineIndex % 2 === 1;
    }
  }
  // Flip on lyrics (beatInvert lyricMode): every line or every word, in every style with an invert
  if (beatStyle && beatBi.lyricMode !== 'off' && active.line) {
    const lf = styleLyricFlipAt(style, lyrics, adjustedTime);
    if (lf) isInverted = lf.parity;
  }
  const beatGap =
    beatStyle && (beatBi.beatOn || beatBi.symOn) && !active.line
      ? styleGapStateAt(style, lyrics, durationSec, adjustedTime, opts.beats !== undefined ? opts.beats : activeBeatsFor(style), { every: beatBi.every, offsetMs: beatBi.offsetMs, minGap: beatBi.minGap })
      : null;
  if (beatGap) isInverted = beatGap.parity;
  // 2026-12-29 (the user: "when it inverts it moves the text and uncapitalizes the text ... make sure the
  // text doesn't change and works normally without being moved around"): the editorial engine's font face
  // and letter case follow the LINE's invert parity (line index) only. With per-word invert the colours
  // still flip on every word beat, but the line keeps one face, one case, one wrap and one position.
  const lineInverted = autoInvertOn && Boolean(active.line) && editorialLineInverted(active.lineIndex);

  const bgColor = isInverted ? colorB : colorA;
  const fgColor = isInverted ? colorA : colorB;
  // 2026-12-29 Primo v1 / riri v4 effects (editorialFx.ts): symbol height, outline, 3D turn
  const symFx = isEditorialEngine(animStyle) ? styleEditorialFx(style) : null;
  const symbolOutlined = (animStyle === 'editorial' && isLightHexColor(bgColor)) || Boolean(symFx?.symbolOutline);
  // 2026-12-28 Word explode / Vertical bars (Primo v2 only, wordFx.ts)
  const wfx = animStyle === 'kinetic-flip' ? wordFxSettings(style.wordFx) : null;
  // 2026-12-29 Text size alternator (Primo v2 only, sizeAlternator.ts): small / big on every typed word
  const altS = animStyle === 'kinetic-flip' ? sizeAltSettings(style.sizeAlt) : null;
  const altOn = Boolean(altS?.on);
  // Apply to: only the verse rows ('normal'), only the big-word screens ('big'), or both; the other keeps its size
  const altNormalOn = Boolean(altS && altOn && altS.target !== 'big');
  const altBigOn = Boolean(altS && altOn && altS.target !== 'normal');
  const altSong = altS && altOn && altS.restart === 'never' ? primoV2AltSongTimes(lyrics, altS.every, altS.target === 'both' ? 'both' : altS.target === 'big') : null;
  /**
   * The size alternator's multiplier on this screen at this moment (1 = off / not this layer). v2: the
   * normal steps are exactly 1 (the style's own lyric size); only the big steps grow, capped so the text
   * (natW x natH at its own size) stays within maxW x maxH.
   */
  const altMulFor = (big: boolean, screenLine: LyricLine | null | undefined, natW: number, maxW: number, natH = 0, maxH = Infinity): number =>
    altS && sizeAltOnLayer(altS, big) ? sizeAltFitted(altS, sizeAltScale(altS, primoV2AltTimes(screenLine, altS.every), altSong, adjustedTime), natW, maxW, natH, maxH) : 1;

  const previewScale =
    shouldWarp && !deepGlowActive && !(warpParams.v === 2 ? isWebGLWarpV2Available() : isWebGLWarpAvailable())
      ? clamp(opts.previewScale ?? 1, 0.82, 1)
      : 1;
  const sceneW = previewScale < 0.99 ? Math.max(160, Math.round(width * previewScale)) : width;
  const sceneH = previewScale < 0.99 ? Math.max(160, Math.round(height * previewScale)) : height;
  const sceneRatioX = sceneW / Math.max(1, width);
  const sceneRatioY = sceneH / Math.max(1, height);

  // When Fractal Warp or Deep Glow is active, render background + lyrics + watermark + symbol
  // into a single unified scene buffer so the ENTIRE video processes together in 100% sync.
  const sceneCanvas = shouldWarp || deepGlowActive ? getSceneCanvas(sceneW, sceneH) : null;
  // `let`: while Primo v2's Closing bars invert, the content goes into its own layer (below)
  let drawCtx = sceneCanvas ? sceneCanvas.getContext('2d') || ctx : ctx;
  const isCompositingOffscreen = drawCtx !== ctx;

  if (isCompositingOffscreen) {
    drawCtx.save();
    drawCtx.clearRect(0, 0, sceneW, sceneH);
    if (sceneW !== width || sceneH !== height) {
      drawCtx.scale(sceneRatioX, sceneRatioY);
    }
  }

  drawCtx.fillStyle = bgColor;
  drawCtx.fillRect(0, 0, width, height);

  // 2026-12-29 Closing bars 'Invert colours' (Primo v2): everything drawn on the background from here
  // (explosions, lyrics, watermark, symbol - all in the text colour) goes into a transparent layer, laid
  // on the frame afterwards; inside the bars the same layer is drawn again in the background colour on
  // the solid bar. Exact, plain source-over (the old blend-mode passes came out wrong on phones).
  const frameCtx = drawCtx;
  let barsContent: ScratchCanvas | null = null;
  let barsContentCtx: CanvasRenderingContext2D | null = null;
  if (wfx?.bars.on && wfx.bars.invert) {
    const fc = frameCtx.canvas as HTMLCanvasElement;
    const lay = scratchCanvas('primo-bars-content', fc.width, fc.height);
    if (lay) {
      const lc = lay.ctx as CanvasRenderingContext2D;
      lc.save();
      lc.setTransform(1, 0, 0, 1, 0, 0);
      lc.clearRect(0, 0, lay.canvas.width, lay.canvas.height);
      lc.setTransform(frameCtx.getTransform());
      barsContent = lay.canvas;
      barsContentCtx = lc;
      drawCtx = lc;
    }
  }
  let primoBarsGap: ReturnType<typeof barsGapAt> = null;

  // 2026-12-29 Moving line (Primo v2; the same effect and drawing code as ourplaylist v2's,
  // movingLineFx.ts): one ribbon crossing the video, per-video seed, a pure function of the lyric clock
  // (preview = export). 'Show line on' = Normal words / Big words / Both: a pass starts only on that kind
  // of screen (primoV2MlPlan). 'Behind lyrics' goes in here (inside the Closing bars' layer, so it swaps
  // colour inside the bars like the lyrics); 'Over everything' after the bars (below).
  const mlS: MovingLineSettings | null = animStyle === 'kinetic-flip' && style.movingLine ? sanitizeMovingLine(style.movingLine) : null;
  const mlOn = Boolean(mlS && mlS.on && mlS.opacity > 0);
  const mlPlan = mlOn ? primoV2MlPlan(lyrics) : null;
  const mlSeed = mlOn && mlS ? mlVideoSeed(mlVideoKey(opts.title, opts.artist, lyrics), mlS.seed) : 0;
  const drawPrimoMovingLine = (c: CanvasRenderingContext2D, screen: EdgeFxScreen) => {
    if (!mlS) return;
    // the GPU path composites in device px: on a scaled scene buffer (warp / glow) use the 2D path
    const tr = c.getTransform();
    const identity = tr.a === 1 && tr.b === 0 && tr.c === 0 && tr.d === 1 && tr.e === 0 && tr.f === 0;
    const exporting = opts.renderQuality === 'export';
    drawMovingLine({ ctx: c, W: width, H: height, t: adjustedTime, plan: mlPlan, s: mlS, seed: mlSeed, screen, exporting, lowBudget: Boolean(opts.fastSample) && !exporting, noGl: !identity });
  };
  if (mlOn && mlS?.layer === 'behind') drawPrimoMovingLine(drawCtx, { ink: fgColor, bg: bgColor, inverted: isInverted });

  // Word explode (Primo v2): the letters of the picked verse rows' normal words burst out (v3 default,
  // or fly to random spots / a word ring) at the END of the row, gone exactly when the next screen
  // appears (explodeWindow); while the row is still on, its exploding words are not drawn (explodeHide)
  const explodeHide: Array<[number, number, number, number]> = [];
  if (wfx?.explode.on) {
    const segs = primoV2VerseSegments(lyrics);
    const hits = explodeHitsAt(segs, adjustedTime, wfx.explode, durationSec);
    if (hits.length) {
      const items = [];
      for (const seg of new Set(hits.map((h) => h.line))) {
        const hs = hits.filter((h) => h.line === seg);
        const its = primoV2VerseWordItems(drawCtx, style, width, height, segs[seg], hs.map((h) => h.word), hs[0].age, hs.map((h) => h.seed), hs[0].dur, altS && sizeAltOnLayer(altS, false) ? { s: altS, song: altSong } : undefined);
        if (hs[0].lineOn && active.line && active.line.id === segs[seg].line.id) for (const it of its) explodeHide.push(explodeHideRect(it));
        items.push(...its);
      }
      drawWordExplosions(drawCtx, width, height, items, wfx.explode, wordFxColor(wfx.explode.colors, wfx.explode.color, { ink: fgColor, inverted: isInverted }));
    }
  }

  const symbolId = style.bottomSymbol ?? 'star';
  // Primo v1 / v2 with Watermark v3 (the TikTok stamp) on: the stamp replaces the old TEXT handle only.
  // The bottom symbol follows its own Bottom symbol switch (2026-12-28 fix: "Hide the old handle and
  // symbol", on by default, also hid the symbol, so Primo v2's Bottom symbol showed on in Effects and
  // never drew).
  const hidesOldMarks = tiktokHidesOldMarks(style);
  // 2026-12-28 Word explode / Vertical bars (wfx, above): 'Hide symbols while these effects are on'
  // (default on) hides the bottom symbol; its settings are kept
  const hasSymbol = classicBottomSymbolShown(style) && !wordFxHidesSymbols(wfx);

  // Lyric intro (Primo v1 / v2): from the start of the video until the first lyric line
  const showIntroOutro = opts.renderQuality === 'export' || Boolean(opts.isPlaying) || Boolean(opts.livePreview);
  const intro = classicIntroFrame(style, animStyle, {
    lyrics,
    timingOffsetMs,
    timeSec: currentTimeSec,
    title: opts.title,
    artist: opts.artist,
    beats: opts.beats !== undefined ? opts.beats : activeBeatsFor(style),
    width,
    height,
    show: showIntroOutro,
    bg: colorA,
    fg: colorB,
  });
  // riri v4 outro: after the last lyric, on the style background, ending on the plain background
  const outro = intro
    ? null
    : classicOutroFrame(style, animStyle, {
        lyrics: rawLyrics,
        timingOffsetMs,
        timeSec: currentTimeSec,
        title: opts.title,
        artist: opts.artist,
        width,
        height,
        show: showIntroOutro,
        bg: colorA,
        fg: colorB,
        durationSec,
      });

  const renderSymbol = (symbolColor: string, entrance?: { scale: number; alpha: number } | null) => {
    if (!hasSymbol) return;
    if (entrance === null) return;
    const basePx = (style.symbolSize ?? 30) * (Math.min(width, height) / 720);
    const spin = style.symbolSpin !== false;
    const wobbles =
      symbolId === 'heart' || symbolId === 'crown' || symbolId === 'music-note' || symbolId === 'flame' || symbolId === 'butterfly';
    // angle at clock time `ct` (the symbol's own spin / wobble)
    const angleAt = (ct: number) => (spin ? (wobbles ? Math.sin(ct * 2.1) * 0.24 : ct * 1.15) : 0);
    let angle = angleAt(currentTimeSec);
    // 'Mirror symbols on each step' (default on, 2026-12-23): the symbol mirrors once on every step
    // the text takes - each word, and each word-finisher step ("per-" -> "perfect~" -> "perfection")
    // - on the very frame the step shows (finisherStepTimes: the clock the finisher draws by). A
    // left / right shape flips left-right; a symmetric one turns by half a point so the flip shows.
    let mirrored = false;
    if (style.symbolMirrorOnSteps !== false && lyrics.length) {
      const shape = bottomSymbolFlipShape(symbolId);
      const offset = currentTimeSec - adjustedTime;
      // the step count is the auto invert's own (invertBeatIndex: the steps on screen at t, of the line
      // on screen), so the symbol flips on the frame the text changes, never a frame ahead at a line
      // change, and always together with a by-word colour invert; between lines: every step so far
      const times = finisherStepTimes(lyrics, style, false);
      const count = active.line
        ? invertBeatIndex(lyrics, active.lineIndex, Math.max(0, active.wordIndex >= 0 ? active.wordIndex : 0), adjustedTime, style) + 1
        : flipCountAt(times, adjustedTime);
      const pose = flipPoseWith(times, adjustedTime, (x) => angleAt(x + offset), shape.directional, shape.period, count);
      angle = pose.phi;
      mirrored = pose.count % 2 === 1;
    }

    let bassBoost = 0;
    if (style.symbolBeatBounce !== false) {
      if (frequencyData && frequencyData.length > 4) {
        const avgBass =
          (frequencyData[0] + frequencyData[1] + frequencyData[2] + frequencyData[3]) / (4 * 255);
        bassBoost = avgBass * 0.24;
      } else {
        const peakEnergy = sampleWaveformEnergy(waveformPeaks, currentTimeSec, durationSec);
        let onsetPulse = 0;
        if (active.line) {
          const wStart =
            active.wordIndex >= 0 && active.line.words?.[active.wordIndex]
              ? active.line.words[active.wordIndex].start
              : active.line.start;
          const elapsed = Math.max(0, adjustedTime - wStart);
          onsetPulse = elapsed < 0.22 ? (1 - elapsed / 0.22) * 0.16 : 0;
        }
        bassBoost = peakEnergy * 0.16 + onsetPulse;
      }
    }

    const symY = height * ((symFx ? symFx.symbolY : 91) / 100);
    // riri v4: the symbol turns in 3D round its upright axis (x-scale = cos of the turn) with a small tilt
    const turn3d = Boolean(symFx?.symbol3d) && spin;
    if (animStyle === 'riri-v4' && symbolId === 'planet') {
      // the reference planet: ball + ring + orbiting moon, spinning flat (ririPlanet.ts), never flipping
      drawCtx.save();
      if (entrance) drawCtx.globalAlpha *= Math.max(0, Math.min(1, entrance.alpha));
      drawRiriPlanet(drawCtx, width / 2, symY, basePx * 0.55, symbolColor, bgColor, spin ? currentTimeSec : 0, (1 + bassBoost * 0.5) * (entrance ? entrance.scale : 1));
      drawCtx.restore();
      return;
    }
    drawCtx.save();
    if (entrance) drawCtx.globalAlpha *= Math.max(0, Math.min(1, entrance.alpha));
    if (turn3d) {
      const turnA = currentTimeSec * 2.2;
      drawCtx.translate(width / 2, symY);
      drawCtx.scale(symbolTurnScaleX(turnA), 1);
      drawCtx.translate(-width / 2, -symY);
    }
    drawBottomSymbol(
      drawCtx,
      symbolId,
      width / 2,
      symY,
      basePx,
      symbolColor,
      turn3d ? Math.sin(currentTimeSec * 1.3) * 0.35 : angle,
      (1 + bassBoost) * (entrance ? entrance.scale : 1),
      symbolOutlined,
      turn3d ? false : mirrored
    );
    drawCtx.restore();
  };

  let warpFieldCtx: FractalWarpFieldContext = {
    width,
    height,
    layerCenterX: width / 2,
    layerCenterY: height / 2,
    layerScale: 1,
    currentTimeSec: adjustedTime,
  };

  if (intro) {
    // the intro owns the frame until the first lyric: it ends on the style background (colour A), the
    // bottom symbol scaling in on it the way the references do
    drawLyricIntro(drawCtx, intro.frame, intro.palette, width, height, {
      stack: formatCanvasFontStack(style.fontFamily || 'Coolvetica', style.customFontFamily),
      weight: (style.fontFamily || 'Coolvetica') === 'Coolvetica' || libFontByName(style.fontFamily) ? 400 : Math.max(500, style.fontWeight || 600),
    });
    renderSymbol(colorB, intro.frame.bottomSymbol);
  } else if (outro) {
    // the riri v4 outro: it starts on the plain background (the bottom symbol fading out where it sits
    // after the lyrics) and ends on it, the bottom symbol scaling back in
    drawLyricIntro(drawCtx, outro.frame, outro.palette, width, height, {
      stack: formatCanvasFontStack(style.fontFamily || 'Coolvetica', style.customFontFamily),
      weight: (style.fontFamily || 'Coolvetica') === 'Coolvetica' || libFontByName(style.fontFamily) ? 400 : Math.max(500, style.fontWeight || 600),
    });
    renderSymbol(colorB, outro.frame.bottomSymbol);
  } else if (lyrics.length === 0) {
    renderSymbol(colorB);
  } else {
    if (active.line) {
      const line = active.line;
      const fontFamily = style.fontFamily || 'Coolvetica';
      const fontWeight = classicFontWeight(fontFamily, style.fontWeight);
      const fontStack = formatCanvasFontStack(fontFamily, style.customFontFamily);
      // 2026-12-29 Primo v2 Big words font (primoFonts.ts): the big-word screens' own face ('same' = the
      // Normal words font above, the default and every old save)
      const bigFace = isKinetic ? primoBigFace(style) : { fontFamily, fontWeight, fontStack };
      const safeVertPos = Number.isFinite(style.verticalPosition) ? style.verticalPosition : 50;
      const centerFrameY = height * (Math.max(22, Math.min(78, safeVertPos)) / 100);
      let inkBox: TextInkBox = {
        centerX: width / 2,
        centerY: centerFrameY,
        left: width * 0.25,
        right: width * 0.75,
        top: centerFrameY - height * 0.08,
        bottom: centerFrameY + height * 0.08,
      };
      let activeSpawnWordIdx = 0;
      let spawnStartSec = line.start;
      let spawnEndSec = line.end;

      if (animStyle === 'boxed-narrow') {
        // Narrow Box: Arial Narrow centered square box with live auto-resizing & edge-justified organizing motion
        const safeTextCase = style.textCase === 'none' ? 'lower' : style.textCase;
        // laid out with the finished words (word finisher), drawn with what is shown now ("per-")
        const casedFull = applyTextCase(lineLayoutText(line), safeTextCase);
        const rawParts = casedFull.split(/\s+/).filter(Boolean);
        const parts = blurProfanity ? rawParts.map((p) => maskCurseWord(p)) : rawParts;
        const shownRaw = applyTextCase(line.text, safeTextCase).split(/\s+/).filter(Boolean);
        const shownParts = blurProfanity ? shownRaw.map((p) => maskCurseWord(p)) : shownRaw;
        const rawWords = safeLineWords(line, parts);

        const currIdx = Math.max(0, Math.min(parts.length - 1, active.wordIndex >= 0 ? active.wordIndex : 0));
        const visibleWords = parts.slice(0, currIdx + 1);
        const boxFactor = 0.34 + clamp(((style.normalTextSize ?? 110) - 24) / 86, 0, 1) * 0.22;
        const boxSize = Math.round(Math.min(width, height) * boxFactor);
        const boxLeft = Math.round(width / 2 - boxSize / 2);

        const measureCache = new Map<string, number>();
        const measureWidth = (text: string, px: number) => {
          const key = `${px}|${text}`;
          const hit = measureCache.get(key);
          if (hit !== undefined) return hit;
          drawCtx.font = `${fontWeight} ${px}px ${fontStack}`;
          setLetterSpacing(drawCtx, '-0.025em');
          const m = drawCtx.measureText(text).width;
          measureCache.set(key, m);
          return m;
        };

        drawCtx.save();
        const currLayout = computeBoxedNarrowLayout({
          words: visibleWords,
          boxLeft,
          boxCenterY: centerFrameY,
          boxSize,
          lineSpacing: style.lineSpacing || 1.06,
          measureWidth,
        });

        const currWordTiming = rawWords[currIdx];
        const wordElapsed = Math.max(0, adjustedTime - (currWordTiming?.start ?? line.start));
        const morphT = easeOutCubic(clamp(wordElapsed / 0.13, 0, 1));

        const prevLayout =
          currIdx > 0 && morphT < 0.999
            ? computeBoxedNarrowLayout({
                words: visibleWords.slice(0, currIdx),
                boxLeft,
                boxCenterY: centerFrameY,
                boxSize,
                lineSpacing: style.lineSpacing || 1.06,
                measureWidth,
              })
            : null;

        inkBox = currLayout.inkBox;
        drawCtx.textAlign = 'left';
        drawCtx.textBaseline = 'middle';
        drawCtx.fillStyle = fgColor;

        for (let i = 0; i < currLayout.items.length; i++) {
          const target = currLayout.items[i];
          let drawFontPx = currLayout.fontPx;
          let drawX = target.x;
          let drawY = target.y;
          let alpha = 1;
          let motionFromX = target.x;
          let motionFromY = target.y;

          if (prevLayout && i < prevLayout.items.length) {
            const from = prevLayout.items[i];
            motionFromX = from.x;
            motionFromY = from.y;
            drawFontPx = prevLayout.fontPx + (currLayout.fontPx - prevLayout.fontPx) * morphT;
            drawX = from.x + (target.x - from.x) * morphT;
            drawY = from.y + (target.y - from.y) * morphT;
          } else if (i === currIdx) {
            // smooth eased fade-in with a small rise (wordFade.ts), never an instant pop
            const enter = wordFadeIn(wordElapsed);
            alpha = enter.alpha;
            drawY = target.y + enter.rise * (currLayout.fontPx * 0.1);
            motionFromY = target.y + currLayout.fontPx * 0.1;
          }

          drawCtx.save();
          const tokenFontPx = Math.round(drawFontPx * 10) / 10;
          const tokenFont = `${fontWeight} ${tokenFontPx}px ${fontStack}`;
          drawCtx.font = tokenFont;
          setLetterSpacing(drawCtx, '-0.025em');
          if (style.boxedNarrowMotionBlurEnabled && morphT < 0.999) {
            const trail = computeMotionBlurTrail({
              fromX: motionFromX,
              fromY: motionFromY,
              toX: target.x,
              toY: target.y,
              intensity: (style.boxedNarrowMotionBlur ?? 0) * (1 - morphT),
              blend: style.boxedNarrowMotionBlurBlend ?? 55,
              direction: style.boxedNarrowMotionBlurDirection ?? 'backward',
              samples: style.boxedNarrowMotionBlurSamples ?? 4,
            });
            for (const sample of trail) {
              drawCtx.globalAlpha = alpha * sample.alpha;
              drawCtx.fillText(shownParts.length === parts.length && shownParts[i] !== parts[i] ? shownParts[i] : target.text, drawX + sample.offsetX, drawY + sample.offsetY);
            }
          }
          drawCtx.globalAlpha = alpha;
          const shownText = shownParts.length === parts.length && shownParts[i] !== parts[i] ? shownParts[i] : target.text;
          drawCtx.fillText(shownText, drawX, drawY);
          drawCtx.restore();
        }
        drawCtx.restore();

        activeSpawnWordIdx = currIdx;
        spawnStartSec = line.start;
        spawnEndSec = line.end;
        warpFieldCtx = {
          width,
          height,
          layerCenterX: width / 2,
          layerCenterY: centerFrameY,
          layerScale: 1,
          currentTimeSec: adjustedTime,
        };
      } else if (!isKinetic) {
        // Unified multi-line / progressive word reveal engine for Primo v1 (editorial), riri v4 and legacy styles.
        // 2026-12-29 (editorialFx.ts, measured on the user's clips): Primo v1 words fade in as sung, the line
        // fades out, a white glint sweeps the words and the size matches the reference (row pitch 14.9 % of
        // the height); riri v4 shows the line as an outline and fills each word in as sung, embossed, with
        // font A / font B switching on every invert and a capital first word.
        const isEd = isEditorialEngine(animStyle);
        const edFx = isEd ? styleEditorialFx(style) : null;
        const normalSize = style.normalTextSize ?? style.fontSize ?? 110;
        const baseScaleRef = height > width ? width * 1.48 : Math.min(width * 0.85, height * 1.32);
        let lineFontPx = isEd
          ? Math.max(22, Math.round((normalSize / 66) * Math.min(height * 0.152, width * 0.114)))
          : Math.max(22, Math.round((normalSize / 1080) * baseScaleRef));
        // the line's face: riri v4 / Primo v1 font A, or font B on inverted lines (Font switch)
        const edFont = edFx ? editorialLineFont(edFx, lineInverted) : '';
        const lineFamily = edFont || fontFamily;
        const singleWeightFace = lineFamily === 'Berkshire Swash' || lineFamily === 'Mickten';
        const lineWeight = edFont ? (singleWeightFace ? 400 : classicFontWeight(lineFamily, style.fontWeight)) : singleWeightFace ? 400 : fontWeight;
        const lineStack = edFont
          ? formatCanvasFontStack(lineFamily, edFont === fontFamily ? style.customFontFamily : '')
          : animStyle === 'editorial' && fontFamily === 'Fraunces' && !style.customFontFamily
            ? // the reference face: Fraunces with its soft (rounded) axis, bold (bundled, "VibeyV1 Fade")
              '"VibeyV1 Fade", "Fraunces", Georgia, serif'
            : fontStack;
        const safeTextCase =
          isEd && style.textCase === 'none'
            ? animStyle === 'riri-v4'
              ? 'none'
              : 'lower'
            : style.textCase;
        const capMode = edFx ? lineCapMode(edFx, lineInverted) : 'off';
        const casedFull = applyTextCase(lineLayoutText(line), safeTextCase);
        const rawParts = applyCapFirst(casedFull.split(/\s+/).filter(Boolean), capMode);
        const parts = blurProfanity ? rawParts.map((p) => maskCurseWord(p)) : rawParts;
        const shownRaw = applyCapFirst(applyTextCase(line.text, safeTextCase).split(/\s+/).filter(Boolean), capMode);
        const shownParts = blurProfanity ? shownRaw.map((p) => maskCurseWord(p)) : shownRaw;
        const wordTokens = safeLineWords(line, parts);

        // rows wrap like the references: Primo v1 "i'm a fck / up wear / colors", riri v4 "I'm not these / other guys"
        let maxBlockW = isEd ? Math.min(width * (animStyle === 'riri-v4' ? 0.72 : 0.6), lineFontPx * (animStyle === 'riri-v4' ? 5.7 : 4.9)) : width * 0.78;
        const trackingCss = isEd ? '0em' : '-0.015em';
        const lineMult = isEd ? Math.max(0.85, Math.min(1.4, style.lineSpacing || 1.04)) : Math.max(1.05, Math.min(1.45, style.lineSpacing || 1.18));

        drawCtx.save();
        drawCtx.font = `${lineWeight} ${lineFontPx}px ${lineStack}`;
        setLetterSpacing(drawCtx, trackingCss);
        let rows = buildBalancedWordRows(drawCtx, wordTokens, maxBlockW, lineFontPx);
        // 2026-12-29 (the user: "the lines ... must either be 1-3 max lines"): a long line first takes
        // more of the width, then gets smaller, until it fits in Max rows (riri v4 / Primo v1: 3)
        if (edFx && rows.length > edFx.maxRows) {
          for (let k = 0; k < 14 && rows.length > edFx.maxRows; k++) {
            if (maxBlockW < width * 0.86) maxBlockW = Math.min(width * 0.86, maxBlockW * 1.12);
            else {
              lineFontPx = Math.max(14, Math.round(lineFontPx * 0.92));
              drawCtx.font = `${lineWeight} ${lineFontPx}px ${lineStack}`;
            }
            rows = buildBalancedWordRows(drawCtx, wordTokens, maxBlockW, lineFontPx);
          }
        }
        const spaceW = Math.max(lineFontPx * 0.22, drawCtx.measureText(' ').width);
        const lineStep = lineFontPx * lineMult;
        const totalRowsH = (rows.length - 1) * lineStep;
        let startY = centerFrameY - totalRowsH / 2;
        if (animStyle === 'riri-v4' && rows.length) {
          // centre the INK of the block (first row's ascent to last row's descent) on the text position:
          // Berkshire Swash sits high on its 'middle' baseline, so the block read 6 % high (1000039830: 51 %)
          drawCtx.textBaseline = 'middle';
          const mFirst = drawCtx.measureText(rows[0].map((w) => w.text).join(' '));
          const mLast = drawCtx.measureText(rows[rows.length - 1].map((w) => w.text).join(' '));
          const asc = typeof mFirst.actualBoundingBoxAscent === 'number' ? mFirst.actualBoundingBoxAscent : lineFontPx * 0.5;
          const desc = typeof mLast.actualBoundingBoxDescent === 'number' ? mLast.actualBoundingBoxDescent : lineFontPx * 0.3;
          const inkTop = startY - asc;
          const inkBot = startY + totalRowsH + desc;
          startY += centerFrameY - (inkTop + inkBot) / 2;
        }

        const positioned: PositionedWordToken[] = [];
        let minX = width;
        let maxX = 0;
        let minY = height;
        let maxY = 0;

        rows.forEach((rowItems, rIdx) => {
          const rowTextW =
            rowItems.reduce((acc, w) => acc + w.width, 0) +
            Math.max(0, rowItems.length - 1) * spaceW;
          let cursorX = width / 2 - rowTextW / 2;
          const cy = startY + rIdx * lineStep;
          if (rIdx === 0 && hasTikTokWatermark(animStyle)) {
            // TikTok watermark (Primo v1 / riri v4): under the first row, on its left edge ('middle' baseline -> cap baseline)
            const cap = lineFontPx * 0.68;
            noteTikTokAnchor(null, {
              x: cursorX,
              y: cy + cap / 2,
              cap,
              screen: active.lineIndex,
              start: line.start,
              end: line.end,
              ...(rows.length > 1 ? { nextTop: cy + lineStep - cap / 2 } : {}),
            });
          }
          minX = Math.min(minX, cursorX);
          maxX = Math.max(maxX, cursorX + rowTextW);
          minY = Math.min(minY, cy - lineFontPx * 0.55);
          maxY = Math.max(maxY, cy + lineFontPx * 0.55);

          for (const item of rowItems) {
            positioned.push({
              text: item.text,
              x: cursorX + item.width / 2,
              y: cy,
              width: item.width,
              start: item.start,
              end: item.end,
            });
            cursorX += item.width + spaceW;
          }
        });
        drawCtx.restore();

        if (maxX > minX && maxY > minY) {
          // TikTok watermark: keep clear of the whole block
          if (hasTikTokWatermark(animStyle)) extendTikTokBox(null, { x0: minX, y0: minY, x1: maxX, y1: maxY });
          inkBox = {
            centerX: (minX + maxX) / 2,
            centerY: (minY + maxY) / 2,
            left: minX,
            right: maxX,
            top: minY,
            bottom: maxY,
          };
        }

        const activeWordIdx = Math.max(0, active.wordIndex >= 0 ? active.wordIndex : 0);
        const lineDur = Math.max(0.25, line.end - line.start);
        const lineElapsed = Math.max(0, adjustedTime - line.start);
        const fadeOutTail = edFx
          ? lineFadeOut(edFx.fadeOutSec, adjustedTime, line.end, lineDur)
          : animStyle === 'fade'
            ? clamp((line.end - adjustedTime) / Math.min(0.14, lineDur * 0.2), 0, 1)
            : 1;
        const shownTextOf = (i: number, tok: PositionedWordToken) =>
          shownParts.length === parts.length && shownParts[i] !== undefined && shownParts[i] !== tok.text ? shownParts[i] : null;

        if (edFx) {
          // ---- Primo v1 / riri v4 (editorialFx) ------------------------------------------------------------
          // Text float (riri v4): the whole block drifts gently round its centre (measured ~0.4 % of the
          // height on 1000039830); the layer below takes this transform too
          const fl = textFloat(adjustedTime, edFx.float, height);
          drawCtx.save();
          if (fl.dx || fl.dy || fl.rot) {
            drawCtx.translate(inkBox.centerX + fl.dx, inkBox.centerY + fl.dy);
            drawCtx.rotate(fl.rot);
            drawCtx.translate(-inkBox.centerX, -inkBox.centerY);
          }
          // the letters go into their own transparent layer (same size and transform as the frame), so the
          // glints can be laid on the letters only (source-atop), then the layer goes onto the frame
          const fc = drawCtx.canvas as HTMLCanvasElement;
          const lay = scratchCanvas('editorial-text-layer', fc.width, fc.height);
          const lc = (lay ? lay.ctx : null) as CanvasRenderingContext2D | null;
          const tctx = lc || drawCtx;
          if (lc) {
            lc.save();
            lc.setTransform(1, 0, 0, 1, 0, 0);
            lc.clearRect(0, 0, fc.width, fc.height);
            lc.setTransform(drawCtx.getTransform());
          }
          const fontCss = `${lineWeight} ${lineFontPx}px ${lineStack}`;
          const embossK = edFx.emboss / 100;
          const lightBg = isLightHexColor(bgColor);
          const shadowCol = mixHex(bgColor, '#000000', lightBg ? 0.38 : 0.7);
          const sheenK = edFx.sheen / 100;
          const fillTop = sheenK > 0 ? mixHex(fgColor, '#FFFFFF', (lightBg ? 0.28 : 0.42) * sheenK) : fgColor;
          const fillBot = sheenK > 0 ? mixHex(fgColor, lightBg ? '#000000' : bgColor, 0.16 * sheenK) : fgColor;
          // a word's state now: how far it is in (0 = waiting, 1 = in) and its alpha
          const stateOf = (tok: PositionedWordToken) => {
            if (edFx.fill) return { fill: wordInAt(adjustedTime, tok.start, edFx.fillSec), alpha: 1 };
            const a = fadeInAlpha(edFx, adjustedTime, tok.start);
            return { fill: a > 0 ? 1 : 0, alpha: a };
          };
          // 1) the embossed drop shadow, straight onto the frame (under the letters, never glinted)
          if (embossK > 0.005 && fadeOutTail > 0.01) {
            drawCtx.save();
            drawCtx.font = fontCss;
            setLetterSpacing(drawCtx, trackingCss);
            drawCtx.textAlign = 'center';
            drawCtx.textBaseline = 'middle';
            drawCtx.fillStyle = shadowCol;
            const off = lineFontPx * 0.035 * (0.6 + 0.8 * embossK);
            drawCtx.shadowColor = shadowCol;
            drawCtx.shadowBlur = lineFontPx * 0.05 * embossK;
            for (let i = 0; i < positioned.length; i++) {
              const tok = positioned[i];
              const st = stateOf(tok);
              // waiting words (outline only) cast a fainter shadow, filled words the full one
              const w = edFx.fill ? (0.35 + 0.65 * st.fill) * (edFx.ghost / 100 > 0 || st.fill > 0 ? 1 : 0) : st.alpha;
              const a = clamp(w * fadeOutTail * (0.25 + 0.6 * embossK), 0, 1);
              if (a <= 0.01) continue;
              drawCtx.globalAlpha = a;
              const shown = shownTextOf(i, tok);
              if (shown) {
                drawCtx.textAlign = 'left';
                drawCtx.fillText(shown, tok.x - tok.width / 2 + off, tok.y + off);
                drawCtx.textAlign = 'center';
              } else drawCtx.fillText(tok.text, tok.x + off, tok.y + off);
            }
            drawCtx.restore();
          }
          // 2) the letters: outline while waiting, filled (light top-to-bottom sheen) once in
          tctx.save();
          tctx.font = fontCss;
          setLetterSpacing(tctx, trackingCss);
          tctx.textAlign = 'center';
          tctx.textBaseline = 'middle';
          const grad = tctx.createLinearGradient(0, inkBox.top, 0, inkBox.bottom);
          grad.addColorStop(0, fillTop);
          grad.addColorStop(0.55, fgColor);
          grad.addColorStop(1, fillBot);
          const outlineW = Math.max(1, lineFontPx * 0.026 * (edFx.ghostWidth / 100));
          for (let i = 0; i < positioned.length; i++) {
            const tok = positioned[i];
            const st = stateOf(tok);
            const shown = shownTextOf(i, tok);
            const txt = shown ?? tok.text;
            const tx = shown ? tok.x - tok.width / 2 : tok.x;
            tctx.textAlign = shown ? 'left' : 'center';
            if (edFx.fill) {
              const ghostA = (edFx.ghost / 100) * fadeOutTail * (edFx.fillMode === 'wipe' ? 1 : 1 - st.fill);
              if (ghostA > 0.01) {
                tctx.globalAlpha = ghostA;
                tctx.strokeStyle = fgColor;
                tctx.lineWidth = outlineW;
                tctx.lineJoin = 'round';
                tctx.strokeText(txt, tx, tok.y);
              }
              if (st.fill > 0.001) {
                tctx.save();
                if (edFx.fillMode === 'wipe' && st.fill < 1) {
                  // fills from the left with a soft edge
                  tctx.beginPath();
                  const x0 = tok.x - tok.width / 2 - lineFontPx * 0.1;
                  tctx.rect(x0, tok.y - lineFontPx, (tok.width + lineFontPx * 0.2) * st.fill, lineFontPx * 2);
                  tctx.clip();
                  tctx.globalAlpha = fadeOutTail;
                } else tctx.globalAlpha = st.fill * fadeOutTail;
                tctx.fillStyle = sheenK > 0 ? grad : fgColor;
                tctx.fillText(txt, tx, tok.y);
                tctx.restore();
              }
            } else {
              const a = clamp(st.alpha * fadeOutTail, 0, 1);
              if (a <= 0.01) continue;
              tctx.globalAlpha = a;
              tctx.fillStyle = sheenK > 0 ? grad : fgColor;
              tctx.fillText(txt, tx, tok.y);
            }
          }
          tctx.restore();
          // 3) the glints: a narrow diagonal white band over the letters only (needs the layer)
          if (lc && edFx.sweep !== 'off' && edFx.sweepStrength > 0) {
            const strength = (edFx.sweepStrength / 100) * (lightBg ? 0.62 : 0.8);
            const chromeSweep = animStyle === 'riri-v4';
            const band = (cx: number, cy: number, halfW: number, hgt: number, env: number) => {
              const peak = clamp(strength * env, 0, 1);
              if (peak <= 0.01) return;
              const g = lc.createLinearGradient(cx - halfW, cy - hgt * 0.5, cx + halfW, cy + hgt * 0.5);
              if (chromeSweep) {
                // riri v4 (1000039830): a chrome streak - a darker band either side of the white core, so the
                // sweep also shows on light (cream) letters, where a white glint alone is invisible
                const dk = (a: number) => mixHex(fgColor, bgColor, 0.62, a);
                g.addColorStop(0, dk(0));
                g.addColorStop(0.22, dk(peak * 0.75));
                g.addColorStop(0.42, `rgba(255,255,255,${(peak * 0.55).toFixed(3)})`);
                g.addColorStop(0.5, `rgba(255,255,255,${peak.toFixed(3)})`);
                g.addColorStop(0.58, `rgba(255,255,255,${(peak * 0.55).toFixed(3)})`);
                g.addColorStop(0.78, dk(peak * 0.75));
                g.addColorStop(1, dk(0));
              } else {
                g.addColorStop(0, 'rgba(255,255,255,0)');
                g.addColorStop(0.3, `rgba(255,255,255,${(peak * 0.25).toFixed(3)})`);
                g.addColorStop(0.5, `rgba(255,255,255,${peak.toFixed(3)})`);
                g.addColorStop(0.7, `rgba(255,255,255,${(peak * 0.25).toFixed(3)})`);
                g.addColorStop(1, 'rgba(255,255,255,0)');
              }
              lc.fillStyle = g;
              lc.fillRect(cx - halfW * 2, cy - hgt, halfW * 4, hgt * 2);
            };
            lc.save();
            lc.globalCompositeOperation = 'source-atop';
            const wk = edFx.sweepWidth / 100;
            if (edFx.sweep === 'word' || edFx.sweep === 'both') {
              // across each word as it lands / fills in
              for (const tok of positioned) {
                const p = glintProgress(adjustedTime, tok.start + (edFx.fill ? edFx.fillSec * 0.35 : 0), edFx.sweepSec);
                if (p === null) continue;
                const halfW = lineFontPx * 0.22 * wk;
                const x0 = tok.x - tok.width / 2 - halfW * 2;
                const x1 = tok.x + tok.width / 2 + halfW * 2;
                lc.save();
                lc.beginPath();
                lc.rect(tok.x - tok.width / 2 - lineFontPx * 0.15, tok.y - lineFontPx, tok.width + lineFontPx * 0.3, lineFontPx * 2);
                lc.clip();
                band(x0 + (x1 - x0) * p, tok.y, halfW, lineFontPx * 1.2, Math.sin(Math.PI * p) * fadeOutTail);
                lc.restore();
              }
            }
            if (edFx.sweep === 'read') {
              // riri v4 (2026-12-29 v3, re-measured on 1000039829 at 1440x1080): ONE straight white band
              // across the WHOLE block - the line x + 1.30 * y = u, leaning like "/" at 52.4 degrees from
              // upright - with a soft ~40 px profile and a pure white core (the old glint was near upright
              // at 78 degrees, dimmer, and drawn row by row). It crosses the block once at ~705 px/s
              // (0.49 frame widths a second), starting ~0.75 s into the line, and readGlintPlan always
              // finishes it before the line fades out / the next line arrives.
              const slope = READ_GLINT_SLOPE;
              const norm = Math.hypot(1, slope);
              // half the band's width across it: 0.32 of the font size (about 48 px across at 1440x1080;
              // measured on 1000039829: pure white core ~25 px wide, soft tail out to ~40 px)
              const halfW = lineFontPx * 0.32 * wk;
              const pad = halfW * norm; // the same width in u units (u = x + slope * y)
              // the block's u extent from the words themselves (the rows are not a full rectangle)
              const padY = lineFontPx * 0.6;
              let uMin = Infinity;
              let uMax = -Infinity;
              for (const tok of positioned) {
                uMin = Math.min(uMin, tok.x - tok.width / 2 + slope * (tok.y - padY));
                uMax = Math.max(uMax, tok.x + tok.width / 2 + slope * (tok.y + padY));
              }
              if (uMax > uMin) {
                const plan = readGlintPlan({
                  lineStart: line.start,
                  lineEnd: line.end,
                  lineDur,
                  fadeOutSec: edFx.fadeOutSec,
                  sweepSec: edFx.sweepSec,
                  width,
                  uMin: uMin - pad,
                  uMax: uMax + pad,
                });
                const u = plan ? readGlintU(adjustedTime, plan) : null;
                const peak = clamp((edFx.sweepStrength / 100) * fadeOutTail, 0, 1);
                if (u !== null && peak > 0.01) {
                  // the gradient runs across the band; it is constant along it, so one full-frame rect
                  // paints the whole band and 'source-atop' keeps it on the letters only
                  const nx = 1 / norm;
                  const ny = slope / norm;
                  const cy = height / 2;
                  const cx = u - slope * cy;
                  const gr = lc.createLinearGradient(cx - nx * halfW, cy - ny * halfW, cx + nx * halfW, cy + ny * halfW);
                  const a = (k: number) => `rgba(255,255,255,${(peak * k).toFixed(3)})`;
                  gr.addColorStop(0, a(0));
                  gr.addColorStop(0.1, a(0.05));
                  gr.addColorStop(0.22, a(0.22));
                  gr.addColorStop(0.34, a(0.55));
                  gr.addColorStop(0.45, a(0.86));
                  gr.addColorStop(0.5, a(1));
                  gr.addColorStop(0.55, a(0.86));
                  gr.addColorStop(0.66, a(0.55));
                  gr.addColorStop(0.78, a(0.15));
                  gr.addColorStop(0.9, a(0.03));
                  gr.addColorStop(1, a(0));
                  lc.fillStyle = gr;
                  lc.fillRect(-width, -height, width * 3, height * 3);
                }
              }
            }
            if (edFx.sweep === 'line' || edFx.sweep === 'both') {
              // once across the whole block, starting a little into the line
              // once across the whole block (Primo v1), or again and again every Sweep repeat s (riri v4)
              const sec = edFx.sweepEvery > 0 ? edFx.sweepSec : Math.max(edFx.sweepSec * 1.6, Math.min(2, lineDur * 0.5));
              const t0 = line.start + Math.min(0.35, lineDur * 0.15);
              const p = repeatGlintProgress(adjustedTime, t0, sec, edFx.sweepEvery);
              if (p !== null) {
                const blockW = Math.max(lineFontPx, inkBox.right - inkBox.left);
                const halfW = (chromeSweep ? Math.max(lineFontPx * 0.24, blockW * 0.075) : Math.max(lineFontPx * 0.3, blockW * 0.12)) * wk;
                const x0 = inkBox.left - halfW * 2;
                const x1 = inkBox.right + halfW * 2;
                band(x0 + (x1 - x0) * p, inkBox.centerY, halfW, inkBox.bottom - inkBox.top + lineFontPx, Math.sin(Math.PI * p) * fadeOutTail);
              }
            }
            lc.restore();
          }
          if (lc && lay) {
            lc.restore();
            drawCtx.save();
            drawCtx.setTransform(1, 0, 0, 1, 0, 0);
            drawCtx.drawImage(lay.canvas as HTMLCanvasElement, 0, 0);
            drawCtx.restore();
          }
          drawCtx.restore();
        } else {
          // ---- legacy word engines (karaoke, spotlight, fade) ----------------------------------------------
          const useSheen = Boolean(style.textSheen);
          const layerCanvas = useSheen ? getTextLayerCanvas(sceneW, sceneH) : null;
          const layerCtx = layerCanvas ? layerCanvas.getContext('2d') : null;
          const targetTextCtx = layerCtx || drawCtx;

          if (layerCtx && layerCanvas) {
            layerCtx.save();
            layerCtx.clearRect(0, 0, sceneW, sceneH);
            if (sceneW !== width || sceneH !== height) {
              layerCtx.scale(sceneRatioX, sceneRatioY);
            }
          }

          targetTextCtx.save();
          targetTextCtx.font = `${fontWeight} ${lineFontPx}px ${fontStack}`;
          setLetterSpacing(targetTextCtx, trackingCss);
          targetTextCtx.textAlign = 'center';
          targetTextCtx.textBaseline = 'middle';

          for (let i = 0; i < positioned.length; i++) {
            const tok = positioned[i];
            let wordAlpha = 1;
            let wScale = 1;
            if (animStyle === 'karaoke') {
              const isPastOrCurr = adjustedTime >= tok.start;
              const isCurr = i === activeWordIdx;
              wordAlpha = isPastOrCurr ? 1 : 0.34;
              if (isCurr) {
                const popT = easeOutCubic(clamp((adjustedTime - tok.start) / 0.12, 0, 1));
                wScale = 1 + 0.07 * (1 - Math.abs(popT - 0.5) * 1.4);
              }
            } else if (animStyle === 'spotlight') {
              const isCurr = i === activeWordIdx;
              const isPast = adjustedTime >= tok.start;
              wordAlpha = isCurr ? 1 : isPast ? 0.85 : 0.24;
              if (isCurr) {
                const popT = easeOutCubic(clamp((adjustedTime - tok.start) / 0.14, 0, 1));
                wScale = 1.05 - 0.05 * popT;
              }
            } else {
              // Minimal fade
              wordAlpha = easeOutCubic(clamp(lineElapsed / 0.22, 0, 1));
            }
            const finalAlpha = clamp(wordAlpha * fadeOutTail, 0, 1);
            if (finalAlpha <= 0.01) continue;
            targetTextCtx.save();
            targetTextCtx.globalAlpha = finalAlpha;
            targetTextCtx.fillStyle = fgColor;
            targetTextCtx.translate(tok.x, tok.y);
            if (wScale !== 1) targetTextCtx.scale(wScale, wScale);
            const shown = shownTextOf(i, tok);
            if (shown) {
              // word finisher: "per-" sits at the left of the finished word's slot
              targetTextCtx.textAlign = 'left';
              targetTextCtx.fillText(shown, -tok.width / 2, 0);
            } else {
              targetTextCtx.fillText(tok.text, 0, 0);
            }
            targetTextCtx.restore();
          }
          targetTextCtx.restore();
          if (layerCtx && layerCanvas) {
            layerCtx.restore();
            drawCtx.save();
            drawCtx.setTransform(1, 0, 0, 1, 0, 0);
            drawCtx.drawImage(layerCanvas, 0, 0, sceneW, sceneH);
            drawCtx.restore();
          }
        }

        activeSpawnWordIdx = activeWordIdx;
        spawnStartSec = line.start;
        spawnEndSec = line.end;
        warpFieldCtx = {
          width,
          height,
          layerCenterX: width / 2,
          layerCenterY: centerFrameY,
          layerScale: 1,
          currentTimeSec: adjustedTime,
        };
      } else if (!isBigWordLine) {
        // Kinetic-Flip Verse line: crisp Coolvetica Rg phrase building word-by-word
        const normalSize = style.normalTextSize ?? style.fontSize ?? 110;
        const lineFontPx = Math.max(
          22,
          Math.round((normalSize / 1080) * (height > width ? width * 1.48 : Math.min(width * 0.85, height * 1.32)))
        );

        // laid out (font fit, centring) with the finished words; drawn with what is shown ("per-")
        const rawFullText = applyTextCase(lineLayoutText(line), style.textCase === 'none' ? 'lower' : style.textCase);
        const fullText = blurProfanity ? maskProfanityInText(rawFullText, true) : rawFullText;
        const parts = fullText.split(/\s+/).filter(Boolean);
        const rawShownText = applyTextCase(line.text, style.textCase === 'none' ? 'lower' : style.textCase);
        const shownTextParts = (blurProfanity ? maskProfanityInText(rawShownText, true) : rawShownText).split(/\s+/).filter(Boolean);
        const words = safeLineWords(line, parts);

        // Primo v2 shows ONE row only: the current line's words revealed so far, never wrapped.
        const visibleText =
          words.length > 0
            ? primoV2VisibleRow(parts, parts.map((_, i) => words[i]?.start), adjustedTime)
            : fullText;
        const singleRowMaxW = width * 0.86;
        const fullKey = `${fontEpoch()}|${width}x${height}|${fontFamily}|${fontWeight}|${lineFontPx}|${fullText}`;
        let rowFontPx = PRIMO_V2_ROW_PX_CACHE.get(fullKey);
        if (rowFontPx === undefined) {
          drawCtx.save();
          setLetterSpacing(drawCtx, '-0.02em');
          rowFontPx = fitSingleRowFontPx(
            (t, px) => {
              drawCtx.font = `${fontWeight} ${px}px ${fontStack}`;
              return drawCtx.measureText(t).width;
            },
            fullText,
            lineFontPx,
            singleRowMaxW
          );
          drawCtx.restore();
          // never keep a size measured with the fallback face (the font file still loading)
          if (canvasFontReady(`${fontWeight} ${lineFontPx}px ${fontStack}`)) setBoundedCache(PRIMO_V2_ROW_PX_CACHE, fullKey, rowFontPx);
        }

        const enterT = Math.min(1, Math.max(0, adjustedTime - line.start) / 0.16);
        let enterScale = 0.96 + 0.04 * easeOutCubic(enterT);
        if (altNormalOn && altS) {
          // Text size alternator v2: the row big / normal on each typed word (about the row's middle, like
          // ilham v5's block). Normal = the row's own size exactly (never shrunk); a big step grows up to
          // Big size, held inside the frame from the words shown at that step (the first words of a long
          // line still grow fully; the cap only changes on a step, so no jitter)
          const stepTimes = primoV2AltTimes(line, altS.every);
          const capKey = `${fullKey}|${rowFontPx}|${altS.every}|${altS.big}|${stepTimes.join(',')}`;
          let caps = PRIMO_V2_ALT_CAPS.get(capKey);
          if (!caps) {
            drawCtx.save();
            drawCtx.font = `${fontWeight} ${rowFontPx}px ${fontStack}`;
            setLetterSpacing(drawCtx, '-0.02em');
            const starts = parts.map((_, i) => words[i]?.start);
            caps = stepTimes.map((st) => {
              const vis = words.length > 0 ? primoV2VisibleRow(parts, starts, st + 1e-6) : fullText;
              return sizeAltBigCap(altS, drawCtx.measureText(vis).width, width * PRIMO_V2_ALT_ROW_MAX_W);
            });
            drawCtx.restore();
            setBoundedCache(PRIMO_V2_ALT_CAPS, capKey, caps);
          }
          const cs = caps;
          if (sizeAltOnLayer(altS, false)) enterScale *= sizeAltScaleCapped(altS, stepTimes, altSong, adjustedTime, (j) => cs[Math.min(j, cs.length - 1)] ?? 1);
        }

        const verseCacheKey = `${fontEpoch()}|${width}x${height}|${fontFamily}|${fontWeight}|${rowFontPx}|${centerFrameY.toFixed(1)}|${visibleText}`;
        let cachedVerse = VERSE_MEASURE_CACHE.get(verseCacheKey);
        if (!cachedVerse) {
          drawCtx.save();
          drawCtx.font = `${fontWeight} ${rowFontPx}px ${fontStack}`;
          setLetterSpacing(drawCtx, '-0.02em');
          drawCtx.textAlign = 'center';
          drawCtx.textBaseline = 'alphabetic';

          // Exactly one row: never wrap a Primo v2 line onto 2 or 3 stacked rows.
          const wrapped = visibleText ? [visibleText] : [];
          const lineStep = rowFontPx * 1.14;
          const totalLinesH = (wrapped.length - 1) * lineStep;
          let cy = centerFrameY - totalLinesH / 2;

          const drawSpecs: Array<{ wl: string; drawX: number; drawY: number }> = [];
          let minX = width;
          let maxX = 0;
          let minY = height;
          let maxY = 0;

          for (const wl of wrapped) {
            const m = drawCtx.measureText(wl);
            const ascent = typeof m.actualBoundingBoxAscent === 'number' ? m.actualBoundingBoxAscent : rowFontPx * 0.72;
            const descent = typeof m.actualBoundingBoxDescent === 'number' ? m.actualBoundingBoxDescent : rowFontPx * 0.16;
            const leftBox = typeof m.actualBoundingBoxLeft === 'number' ? m.actualBoundingBoxLeft : m.width / 2;
            const rightBox = typeof m.actualBoundingBoxRight === 'number' ? m.actualBoundingBoxRight : m.width / 2;

            const optY = (ascent - descent) / 2;
            const optX = (leftBox - rightBox) / 2;
            const drawX = width / 2 + optX;
            const drawY = cy + optY;

            drawSpecs.push({ wl, drawX, drawY });
            minX = Math.min(minX, drawX - leftBox);
            maxX = Math.max(maxX, drawX + rightBox);
            minY = Math.min(minY, drawY - ascent);
            maxY = Math.max(maxY, drawY + descent);
            cy += lineStep;
          }
          drawCtx.restore();

          cachedVerse = { drawSpecs, minX, maxX, minY, maxY };
          if (canvasFontReady(`${fontWeight} ${rowFontPx}px ${fontStack}`)) setBoundedCache(VERSE_MEASURE_CACHE, verseCacheKey, cachedVerse);
        }

        if (cachedVerse.maxX > cachedVerse.minX && cachedVerse.maxY > cachedVerse.minY) {
          const scaledLeft = width / 2 + (cachedVerse.minX - width / 2) * enterScale;
          const scaledRight = width / 2 + (cachedVerse.maxX - width / 2) * enterScale;
          const scaledTop = centerFrameY + (cachedVerse.minY - centerFrameY) * enterScale;
          const scaledBottom = centerFrameY + (cachedVerse.maxY - centerFrameY) * enterScale;
          inkBox = {
            centerX: (scaledLeft + scaledRight) / 2,
            centerY: (scaledTop + scaledBottom) / 2,
            left: scaledLeft,
            right: scaledRight,
            top: scaledTop,
            bottom: scaledBottom,
          };
        }

        drawCtx.save();
        // Word explode v3: the words bursting out right now are not drawn on the row
        clipOutRects(drawCtx, width, height, explodeHide);
        drawCtx.textAlign = 'center';
        drawCtx.textBaseline = 'alphabetic';
        drawCtx.fillStyle = fgColor;
        const verseFont = `${fontWeight} ${rowFontPx}px ${fontStack}`;
        drawCtx.font = verseFont;
        setLetterSpacing(drawCtx, '-0.02em');
        drawCtx.translate(width / 2, centerFrameY);
        drawCtx.scale(enterScale, enterScale);
        drawCtx.translate(-width / 2, -centerFrameY);
        // The newest word fades in smoothly (wordFade.ts) instead of popping onto the row: the row
        // is drawn in two clipped parts, the words already sung at full ink and the newest word
        // eased in with a small rise.
        const shownCount = visibleText ? visibleText.split(' ').filter(Boolean).length : 0;
        const newestIdx = Math.max(0, shownCount - 1);
        const newestStart = Math.max(line.start, words[newestIdx]?.start ?? line.start);
        // Primo v2: no fade-in at all - the newest word appears at full ink instantly.
        void newestStart;
        const enter = { alpha: 1, rise: 0 };
        for (const s of cachedVerse.drawSpecs) {
          if (enter.alpha >= 0.999 || shownCount === 0) {
            const shownRow = shownTextParts.length === parts.length ? shownTextParts.slice(0, shownCount).join(' ') : s.wl;
            if (shownRow && shownRow !== s.wl) {
              // the row keeps the finished words' centring; the shown text starts at its left edge
              drawCtx.textAlign = 'left';
              drawCtx.fillText(shownRow, s.drawX - drawCtx.measureText(s.wl).width / 2, s.drawY);
              drawCtx.textAlign = 'center';
            } else {
              drawCtx.fillText(s.wl, s.drawX, s.drawY);
            }
            continue;
          }
          const fullW = drawCtx.measureText(s.wl).width;
          const prefix = newestIdx > 0 ? `${parts.slice(0, newestIdx).join(' ')} ` : '';
          const splitX = s.drawX - fullW / 2 + (prefix ? drawCtx.measureText(prefix).width : 0);
          const big = width * 4;
          if (prefix) {
            drawCtx.save();
            drawCtx.beginPath();
            drawCtx.rect(splitX - big, -big, big, big * 3);
            drawCtx.clip();
            drawCtx.fillText(s.wl, s.drawX, s.drawY);
            drawCtx.restore();
          }
          if (enter.alpha > 0.003) {
            drawCtx.save();
            drawCtx.beginPath();
            drawCtx.rect(splitX, -big, big, big * 3);
            drawCtx.clip();
            drawCtx.globalAlpha = enter.alpha;
            drawCtx.fillText(s.wl, s.drawX, s.drawY + enter.rise * rowFontPx * 0.08);
            drawCtx.restore();
          }
        }
        drawCtx.restore();

        warpFieldCtx = {
          width,
          height,
          layerCenterX: width / 2,
          layerCenterY: centerFrameY,
          layerScale: enterScale,
          currentTimeSec: adjustedTime,
        };
      } else {
        // Big punch word line: UPPERCASE Coolvetica Rg, natural proportions, mathematically dead-centered
        const layoutLine = lineLayoutText(line);
        const bigParts = String(layoutLine || '').trim().split(/\s+/).filter(Boolean);
        const shownBigParts = String(line.text || '').trim().split(/\s+/).filter(Boolean);
        const words = safeLineWords(line, bigParts.length > 0 ? bigParts : [layoutLine || '']);

        const wordIdx = Math.max(0, Math.min(words.length - 1, active.wordIndex >= 0 ? active.wordIndex : 0));
        const activeWord = words[wordIdx];
        const cleanBigWord = (w: { text?: string } | undefined): string => {
          const raw =
            (w?.text || line.text).replace(/[^a-zA-Z0-9'\u00C0-\u024F-]/g, '').toUpperCase() || w?.text?.toUpperCase() || '';
          const profane = shouldBlurLyricWord(w?.text || '', blurProfanity) || shouldBlurLyricWord(raw, blurProfanity);
          return profane ? maskCurseWord(raw) : raw;
        };
        const rawWord = cleanBigWord(activeWord);
        // word finisher: what each glyph slot of the finished big word draws now ("PER-" in "PERFECTION")
        const bigLay = bigParts[wordIdx];
        const bigShown = shownBigParts.length === bigParts.length ? shownBigParts[wordIdx] : undefined;
        let bigGlyphs: string[] | null = null;
        if (bigLay && bigShown !== undefined && bigShown !== bigLay) {
          let p = 0;
          while (p < bigLay.length && p < bigShown.length && bigLay[p] === bigShown[p]) p++;
          const head = p > 0 ? cleanBigWord({ text: bigShown.slice(0, p) }) : '';
          bigGlyphs = finisherSlotGlyphs(rawWord, head + bigShown.slice(p));
        }
        // Punchy scale settle on each word onset
        const wordSpan = Math.max(0.06, (activeWord?.end ?? line.end) - (activeWord?.start ?? line.start));
        const wordElapsed = Math.max(0, adjustedTime - (activeWord?.start ?? line.start));
        const popT = Math.min(1, wordElapsed / Math.min(0.14, wordSpan * 0.42));
        let popScale = 1.06 - 0.06 * easeOutCubic(popT);

        activeSpawnWordIdx = wordIdx;
        spawnStartSec = activeWord?.start ?? line.start;
        spawnEndSec = activeWord?.end ?? line.end;

        // Single uniform font size for ALL big words — never shrink long words or inflate short ones
        const drawFontPx = computeUniformBigWordPx(width, height, style.bigWordSize ?? 74, hasSymbol);
        const layoutBigWord = (wordText: string) => {
        const bigWordCacheKey = `${fontEpoch()}|${bigFace.fontFamily}|${bigFace.fontStack}|${bigFace.fontWeight}|${drawFontPx}|${wordText}`;
        let finalLayout = BIG_WORD_LAYOUT_CACHE.get(bigWordCacheKey);

        if (!finalLayout) {
          const chars = Array.from(wordText);
          const trackingEm = -0.01;

          drawCtx.save();
          drawCtx.font = `${bigFace.fontWeight} ${drawFontPx}px ${bigFace.fontStack}`;
          setLetterSpacing(drawCtx, '0px');
          drawCtx.textAlign = 'left';
          drawCtx.textBaseline = 'alphabetic';

          const trackingPx = drawFontPx * trackingEm;
          const placed: Array<{ ch: string; x: number }> = [];
          let cursorX = 0;
          let minLeft = Infinity;
          let maxRight = -Infinity;
          let maxAscent = 0;
          let maxDescent = 0;

          // 2026-12-29 (the user: "fix the big words spacing so it's normal and perfect"): each letter sits
          // where the font itself puts it - at the advance of the letters before it, measured together, so
          // the font's own kerning is kept (AV, TA, LT ...). Measuring each letter on its own dropped the
          // kerning and spaced the big words out unevenly.
          let prefix = '';
          for (let i = 0; i < chars.length; i++) {
            const ch = chars[i];
            const m = drawCtx.measureText(ch);
            if (i > 0) cursorX = drawCtx.measureText(prefix).width + trackingPx * i;
            prefix += ch;
            placed.push({ ch, x: cursorX });

            const left = typeof m.actualBoundingBoxLeft === 'number' ? cursorX - m.actualBoundingBoxLeft : cursorX;
            const right = typeof m.actualBoundingBoxRight === 'number' ? cursorX + m.actualBoundingBoxRight : cursorX + m.width;
            const asc = typeof m.actualBoundingBoxAscent === 'number' ? m.actualBoundingBoxAscent : drawFontPx * 0.74;
            const desc = typeof m.actualBoundingBoxDescent === 'number' ? m.actualBoundingBoxDescent : 0;

            if (left < minLeft) minLeft = left;
            if (right > maxRight) maxRight = right;
            if (asc > maxAscent) maxAscent = asc;
            if (desc > maxDescent) maxDescent = desc;

          }
          cursorX = drawCtx.measureText(prefix).width + trackingPx * Math.max(0, chars.length - 1);

          if (!Number.isFinite(minLeft) || !Number.isFinite(maxRight)) {
            minLeft = 0;
            maxRight = Math.max(1, cursorX);
          }
          drawCtx.restore();

          finalLayout = {
            placed,
            minLeft,
            maxRight,
            inkW: Math.max(1, maxRight - minLeft),
            inkH: Math.max(1, maxAscent + maxDescent),
            maxAscent,
            maxDescent,
          };
          // 2026-12-29 (the user's PROMISE screenshot: letters spread a word apart): the letter positions were
          // measured once with the FALLBACK face while the chosen big-word font was still loading, cached,
          // and then drawn with the real narrow font - wide gaps between every letter until a reload. A
          // layout is only kept once the font's real faces are in; until then it is measured every frame.
          if (canvasFontReady(`${bigFace.fontWeight} ${drawFontPx}px ${bigFace.fontStack}`)) setBoundedCache(BIG_WORD_LAYOUT_CACHE, bigWordCacheKey, finalLayout);
        }
        return finalLayout;
        };
        const finalLayout = layoutBigWord(rawWord);
        // a long big word is never cut off by the frame edges: it fits inside 94 % of the width (the uniform
        // size is kept for every word that fits)
        popScale *= Math.min(1, (width * 0.94) / Math.max(1, finalLayout.inkW * 1.06));
        // Text size alternator: each big word small / big in turn, its big size kept in the frame (never
        // wider than the frame's 92 % unless the word already was)
        if (altBigOn) popScale *= altMulFor(true, line, finalLayout.inkW, Math.max(width * 0.92, finalLayout.inkW), finalLayout.inkH, height * 0.8);

        const offsetX = -(finalLayout.minLeft + finalLayout.maxRight) / 2;
        const offsetY = (finalLayout.maxAscent - finalLayout.maxDescent) / 2;
        const bigWordY = !hasSymbol ? centerFrameY : Math.min(centerFrameY, height * 0.47);

        const scaledHalfW = (finalLayout.inkW / 2) * popScale;
        const scaledHalfH = (finalLayout.inkH / 2) * popScale;
        inkBox = {
          centerX: width / 2,
          centerY: bigWordY,
          left: width / 2 - scaledHalfW,
          right: width / 2 + scaledHalfW,
          top: bigWordY - scaledHalfH,
          bottom: bigWordY + scaledHalfH,
        };

        const bigFont = `${bigFace.fontWeight} ${drawFontPx}px ${bigFace.fontStack}`;

        drawCtx.save();
        drawCtx.font = bigFont;
        setLetterSpacing(drawCtx, '0px');
        drawCtx.textAlign = 'left';
        drawCtx.textBaseline = 'alphabetic';
        drawCtx.translate(width / 2, bigWordY);
        drawCtx.fillStyle = fgColor;
        // Smooth word changes (wordFade.ts): the new big word fades in while the one before it
        // dissolves out quickly, instead of an instant swap.
        // Primo v2: big words swap instantly, no fade or dissolve.
        const bigIn = 1;
        const prevBig = wordIdx > 0 && bigIn < 0.999 ? cleanBigWord(words[wordIdx - 1]) : '';
        const prevOut = prevBig ? 1 - Math.min(1, Math.max(0, wordElapsed / 0.07)) : 0;
        if (prevBig && prevOut > 0.003 && prevBig !== rawWord) {
          const pl = layoutBigWord(prevBig);
          const pox = -(pl.minLeft + pl.maxRight) / 2;
          const poy = (pl.maxAscent - pl.maxDescent) / 2;
          drawCtx.globalAlpha = prevOut * prevOut * (3 - 2 * prevOut);
          for (const g of pl.placed) drawCtx.fillText(g.ch, pox + g.x, poy);
        }
        drawCtx.globalAlpha = prevBig === rawWord ? 1 : bigIn;
        drawCtx.scale(popScale, popScale);
        finalLayout.placed.forEach((g, gi) => {
          const ch = bigGlyphs ? bigGlyphs[gi] : g.ch;
          if (ch) drawCtx.fillText(ch, offsetX + g.x, offsetY);
        });
        drawCtx.restore();

        warpFieldCtx = {
          width,
          height,
          layerCenterX: width / 2,
          layerCenterY: bigWordY,
          layerScale: popScale,
          currentTimeSec: adjustedTime,
        };
      }

      if (isKinetic) {
        // TikTok watermark (Primo v2): under the verse row / big word, on its left ink edge
        const hInk = Math.max(1, inkBox.bottom - inkBox.top);
        noteTikTokAnchor(null, {
          x: inkBox.left,
          y: isBigWordLine ? inkBox.bottom : inkBox.bottom - hInk * 0.16,
          cap: hInk * (isBigWordLine ? 1 : 0.8),
          screen: active.lineIndex,
          start: line.start,
          end: line.end,
          box: { x0: inkBox.left, y0: inkBox.top, x1: inkBox.right, y1: inkBox.bottom },
        });
      }
      // Watermark (shared with every style): off / always / big / normal / every N / random lines
      const wmMode = style.watermarkMode ?? 'always';
      if (
        !hidesOldMarks &&
        sharedWatermarkText(style) &&
        shouldShowWatermark(wmMode, isBigWordLine, active.lineIndex, style.watermarkEveryLines ?? 1)
      ) {
        drawStyleWatermark({
          ctx: drawCtx,
          width,
          height,
          timeSec: adjustedTime,
          style,
          color: fgColor,
          fontStack: formatCanvasFontStack(fontFamily, style.customFontFamily),
          fontWeight: fontFamily === 'Coolvetica' || fontFamily === 'Arial Narrow' || libFontByName(fontFamily) ? 400 : 500,
          block: inkBox,
          hasBottomSymbol: hasSymbol,
          legacy: {
            lineIndex: active.lineIndex,
            wordIndex: activeSpawnWordIdx,
            isBigWordLine,
            spawnElapsedSec: Math.max(0, adjustedTime - spawnStartSec),
            spawnDurationSec: Math.max(0.25, spawnEndSec - spawnStartSec),
          },
        });
      }
    } else if (beatGap && beatBi.symOn) {
      // instrumental beat invert: the picked symbol (music notes, "..." or one of 18) with its
      // entrance animation and beat pulse, in the text colour, on the style's own text line
      // (verticalPosition) and at its own text scale (beatInvert.ts: classicGapSymbolPlace), in frame
      // units whatever transform the content layer carries (warp preview scale / Closing bars layer)
      const place = classicGapSymbolPlace(animStyle, style, width, height, beatBi.size);
      drawCtx.save();
      drawCtx.setTransform(sceneRatioX, 0, 0, sceneRatioY, 0, 0);
      drawCtx.globalAlpha = 1;
      drawCtx.globalCompositeOperation = 'source-over';
      drawCtx.filter = 'none';
      drawGapSymbol(drawCtx, place.cx, place.cy, place.unit, beatGap, adjustedTime, beatBi, fgColor);
      drawCtx.restore();
    } else if (animStyle === 'boxed-narrow') {
      // Instrumental / pre-vocal pause indicator ("...") matching Narrow Box aesthetic
      const safeVertPos = Number.isFinite(style.verticalPosition) ? style.verticalPosition : 50;
      const centerFrameY = height * (Math.max(22, Math.min(78, safeVertPos)) / 100);
      const boxFactor = 0.34 + clamp(((style.normalTextSize ?? 110) - 24) / 86, 0, 1) * 0.22;
      const boxSize = Math.round(Math.min(width, height) * boxFactor);
      const dotPx = Math.max(26, Math.round(boxSize * 0.22));
      drawCtx.save();
      drawCtx.font = `${style.fontWeight || 400} ${dotPx}px ${formatCanvasFontStack(style.fontFamily || 'Arial Narrow', style.customFontFamily)}`;
      drawCtx.fillStyle = fgColor;
      drawCtx.textAlign = 'left';
      drawCtx.textBaseline = 'middle';
      drawCtx.fillText('...', Math.round(width / 2 - boxSize / 2), centerFrameY);
      drawCtx.restore();
    }

    renderSymbol(fgColor);

    // Closing bars (Primo v2, wordFx.ts v3): one bar at the top + one at the bottom (or left + right)
    // sliding in on one lyric line in every N, then smoothly closing / opening round the text on one
    // continuous seeded track (drawn below, over the lyrics and symbol)
    if (wfx?.bars.on) {
      const segs = primoV2BarsLines(lyrics);
      const boxesOf = (i: number) => primoV2BarsBoxes(drawCtx, style, width, height, segs[i], hasSymbol, altS && sizeAltOnLayer(altS, segs[i].big) ? sizeAltMax(altS) : 1);
      primoBarsGap = barsGapAt(segs, boxesOf, adjustedTime, wfx.bars, width, height);
    }
  }

  // the content layer back onto the frame, then the bars: both the same solid colour (colour mode;
  // Match = the text colour), the content again inside them in the background colour. A warped frame
  // gets them after the warp (straight edges): primoBarsJob.
  if (barsContent && barsContentCtx) {
    barsContentCtx.restore();
    drawCtx = frameCtx;
    frameCtx.save();
    frameCtx.setTransform(1, 0, 0, 1, 0, 0);
    frameCtx.globalAlpha = 1;
    frameCtx.globalCompositeOperation = 'source-over';
    frameCtx.filter = 'none';
    frameCtx.drawImage(barsContent as HTMLCanvasElement, 0, 0);
    frameCtx.restore();
  }
  let primoBarsJob: { rects: Array<[number, number, number, number]>; invert: boolean; bar: string; opacity: number; paint: (c: CanvasRenderingContext2D) => void } | null = null;
  if (wfx && primoBarsGap) {
    const bs = wfx.bars;
    const bar = wordFxColor(bs.colors, bs.color, { ink: fgColor, inverted: isInverted });
    const tint = barsContent ? tintedLayer('primo-bars-tint', barsContent as HTMLCanvasElement, bgColor) : null;
    const paintInside = tint
      ? (c: CanvasRenderingContext2D) => {
          c.save();
          c.setTransform(1, 0, 0, 1, 0, 0);
          c.drawImage(tint, 0, 0);
          c.restore();
        }
      : undefined;
    if (shouldWarp && isCompositingOffscreen) {
      const rects = barsRects(primoBarsGap, bs.dir, width, height);
      if (rects.length)
        primoBarsJob = {
          rects,
          invert: bs.invert,
          bar,
          opacity: bs.opacity,
          paint: (c) => {
            c.save();
            c.fillStyle = bar;
            c.fillRect(0, 0, width, height);
            c.restore();
            paintInside?.(c);
          },
        };
    } else drawBars(frameCtx, width, height, primoBarsGap, bs, { bar }, paintInside);
  }
  // Moving line 'Over everything' (default): over the lyrics, symbol and the Closing bars
  if (mlOn && mlS?.layer === 'over') drawPrimoMovingLine(frameCtx, { ink: fgColor, bg: bgColor, inverted: isInverted });

  // Continuous dark strobe Flash (cleanly named "Flash" in studio)
  const flashAlpha = computeFrameFlash();

  if (isCompositingOffscreen && sceneCanvas) {
    drawCtx.restore();
    // Watermark v3 (the TikTok stamp, Primo v1 / v2) goes into the scene before the Fractal warp so it
    // bends with the lyrics ("Warp the watermark too"); renderLyricFrame then skips it
    if (shouldWarp && hasTikTokWatermark(animStyle) && tiktokWarpsWithFrame(style)) {
      drawTikTokWatermark(drawCtx, width, height, adjustedTime, style, { scaleX: sceneRatioX, scaleY: sceneRatioY });
    }
    if (shouldWarp && deepGlowActive) {
      const postWarpCanvas = getPostWarpCanvas(width, height);
      const pwCtx = postWarpCanvas?.getContext('2d');
      if (postWarpCanvas && pwCtx) {
        const scaledFieldCtx: FractalWarpFieldContext = {
          width: sceneW,
          height: sceneH,
          layerCenterX: warpFieldCtx.layerCenterX * sceneRatioX,
          layerCenterY: warpFieldCtx.layerCenterY * sceneRatioY,
          layerScale: warpFieldCtx.layerScale,
          currentTimeSec: warpFieldCtx.currentTimeSec,
        };
        pwCtx.clearRect(0, 0, width, height);
        renderWarpedFullFrame(pwCtx, width, height, sceneCanvas, scaledFieldCtx, warpParams, {
          fastSample: opts.fastSample,
          blackFlashAlpha: 0,
          quality: opts.renderQuality ?? 'preview',
        });
        if (primoBarsJob) {
          const job = primoBarsJob;
          layBarsAfterWarp(pwCtx, width, height, job, sceneW, sceneH, job.paint, (dst, src) =>
            renderWarpedFullFrame(dst, width, height, src, scaledFieldCtx, warpParams, { fastSample: opts.fastSample, blackFlashAlpha: 0, quality: opts.renderQuality ?? 'preview' })
          );
        }
        applyDeepGlowToCanvas(ctx, width, height, postWarpCanvas, deepGlowSettings, {
          blackFlashAlpha: flashAlpha,
        });
      } else {
        applyDeepGlowToCanvas(ctx, width, height, sceneCanvas, deepGlowSettings, {
          blackFlashAlpha: flashAlpha,
        });
      }
    } else if (shouldWarp) {
      const scaledFieldCtx: FractalWarpFieldContext = {
        width: sceneW,
        height: sceneH,
        layerCenterX: warpFieldCtx.layerCenterX * sceneRatioX,
        layerCenterY: warpFieldCtx.layerCenterY * sceneRatioY,
        layerScale: warpFieldCtx.layerScale,
        currentTimeSec: warpFieldCtx.currentTimeSec,
      };
      renderWarpedFullFrame(ctx, width, height, sceneCanvas, scaledFieldCtx, warpParams, {
        fastSample: opts.fastSample,
        blackFlashAlpha: flashAlpha,
        quality: opts.renderQuality ?? 'preview',
      });
      if (primoBarsJob) {
        const job = primoBarsJob;
        layBarsAfterWarp(ctx, width, height, job, sceneW, sceneH, job.paint, (dst, src) =>
          renderWarpedFullFrame(dst, width, height, src, scaledFieldCtx, warpParams, { fastSample: opts.fastSample, blackFlashAlpha: flashAlpha, quality: opts.renderQuality ?? 'preview' })
        );
      }
    } else if (deepGlowActive) {
      applyDeepGlowToCanvas(ctx, width, height, sceneCanvas, deepGlowSettings, {
        blackFlashAlpha: flashAlpha,
      });
    }
  } else if (flashAlpha > 0.004) {
    drawDarkFlash(ctx, width, height, flashAlpha);
  }

  ctx.restore();
}
