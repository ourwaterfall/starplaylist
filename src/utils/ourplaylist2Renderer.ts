/**
 * ourplaylist v2 renderer: flat two-colour background swapping on every word / syllable (and on the
 * beat while a line holds), the text in the other colour, normal lines in a heavy condensed grotesk,
 * big lines one huge ultra-condensed word at a time, a small spinning 7-point star under the text,
 * an optional grunge print texture (off by default), a jumping "- handle -" watermark, corner
 * decorations and the big word filling in as it is sung.
 * Timing and geometry come from ourplaylist2Style.ts (pure).
 *
 * Cheap on phones: one fillRect for the background, a handful of fillText calls into a scratch layer
 * the size of the text, one pattern fill (destination-out) for the grunge, one path for the star.
 */
import { op2EnsureFont } from './op2Fonts';
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { applyTextCase } from './lyrics';
import { maskCurseWord, shouldBlurLyricWord } from './profanity';
import { ARIAL_STACK, canvasFontReady } from './fonts';
import { sharedFont } from './fontCatalogue';
import { drawGrain, newCanvas, scratchCanvas, type ScratchCanvas, type ScratchCtx } from './scratchCanvas';
import {
  OP2_BIG_CAP,
  OP2_LINE_CAP,
  OP2_LINE_MAX_W,
  OP2_MAX_W,
  OP2_STAR_DY,
  OP2_WM_EM,
  OP2_WM_DROP,
  OP2_WM_INSET,
  OP2_WM2,
  op2StretchAt,
  OP2_WM1_BIG_EM,
  OP2_WM2_NORMAL_CAP,
  op2StarPose,
  op2SymbolFlipTimes,
  op2Wm1BigSpots,
  op2Wm1NormalSpots,
  op2Wm2Spots,
  op2WmAnimProgress,
  op2WmChoose,
  op2WmInstances,
  type Op2WmAnim,
  type Op2WmInst,
  type Op2WmPos,
  op2FillProgress,
  buildOp2Plan,
  op2Colors,
  op2EndFade,
  op2Dip,
  op2StrobeSwapped,
  op2ScriptShows,
  op2FlipCount,
  op2ScriptColor,
  OP2_SCRIPT_STACK,
  OP2_STROBE_PREVIEW_FPS,
  op2DipColor,
  op2DipFactors,
  op2Hash,
  op2BlackAlpha,
  op2DecoIndex,
  op2ToneAt,
  op2ToneColors,
  op2LastLineAt,
  op2LineAt,
  op2StarIntro,
  op2StarRadius,
  op2WordGap,
  op2Unit,
  op2Visible,
  op2WmLabel,
  op2WmPlacement,
  type Op2Box,
  ourplaylist2Settings,
  type Op2Finisher,
  type Op2Line,
  type Op2Plan,
  type Ourplaylist2Settings,
  OP2_BIG_FONT_SAME,
} from './ourplaylist2Style';
import { withResolvedWatermark } from './watermarkCreator';
import { drawTikTokWatermark, noteTikTokAnchor } from './tiktokWatermark';
import { wordChunks } from './wordChunks';
import { syllableTimingKey } from './syllableTiming';
import { finisherText, wordFinisherSettings } from './wordFinisher';
import { opDecoCorners, opDecoNudge, opDecoPlaceFor, opDecoRadius, type OpRect } from './ourplaylistShared';
import { OP_DECO_R, drawCornerDecos, measuredCap, opBigFace, opLineFace } from './ourplaylistDecor';
import { LYRIC_LIB_WEIGHT, libFontById, libFontStack } from './lyricFontLibrary';
import { drawOpSymbol } from './opSymbols';
import { opApplyPose } from './opSymbolFlip';
import { ShadowSpriteCache, buildShadowSprite, drawShadowSprite, resolveTextShadow, type ResolvedTextShadow } from './textShadow';
import { op2FxAny } from './op2LiquidFx';
import { composeOp2Fx, type FxRun } from './op2LiquidFxRender';
import {
  op2BandAt,
  op2FxOrderLineSettings,
  op2ElegantFont,
  op2CaseText,
  op2FadeApplies,
  op2GhostApplies,
  op2IrisAt,
  op2SpacingApplies,
  op2ZoomAt,
  type BandRect,
  op2FadeAt,
  op2FontChoices,
  op2SpacedOffsets,
  op2FaceSizeOf,
  op2FaceWordText,
  op2SpacingEm,
  op2SpacingPeakEm,
  op2SweepAt,
  op2SweepBar,
  op2SweepColor,
  op2SweepProfile,
  op2SweepWindow,
  op2SweepX,
} from './op2TextFx';
import { livePreviewFor } from './livePreview';
import { drawOp2EdgeFx } from './op2EdgeFxRender';
import { drawMovingLine, mlVideoKey, mlVideoSeed } from './movingLineFx';
import { barsGapAt, barsLineAt, explodeHitsAt, explodeRoomFreezes, explodeTimingKey, lyricsThroughFreezes, wordFxHidesSymbols, type BarsBox, type BarsLine, type ExplodeLine } from './wordFx';
import { barsRects, clipOutRects, drawBars, drawWordExplosions, explodeHideRect, wordFxColor, type ExplodeWordItem } from './wordFxRender';
import { OP2_PREVIEW_SCOPE, op2PreviewApplies, op2PreviewSettings, type Op2PreviewSpec } from './op2Preview';
import { sizeAltFinalScale, sizeAltFitted, sizeAltKey, sizeAltMax, sizeAltOnLayer, sizeAltScale, sizeAltStepTimes, type SizeAltEvery } from './sizeAlternator';
import { beatInvertSettings, drawGapSymbol, instrGapAt, instrGapPlan, styleLyricFlipAt } from './beatInvert';

export interface Ourplaylist2FrameInput {
  ctx: CanvasRenderingContext2D;
  /** Draw the TikTok stamp before an Over-everything Moving line (the frame is not warped afterwards). */
  stampBeforeLine?: boolean;
  width: number;
  height: number;
  timeSec: number;
  lyrics: LyricLine[];
  style: LyricStyleConfig;
  durationSec?: number;
  exporting?: boolean;
  /** Beat times of the song (Smart auto invert); null = the fixed fallback grid. */
  beats?: number[] | null;
  /** Export frame rate: the strobe runs on its whole frames (undefined = the preview's 30 fps grid). */
  fps?: number;
  /**
   * The editor's live player: shows a running Style-panel "Preview" (livePreview.ts, op2Preview.ts)
   * for its few seconds. Never in an export.
   */
  livePreview?: boolean;
  /** Settings laid over the saved ones (the Style panel's effect thumbnails). */
  settingsPatch?: Partial<Ourplaylist2Settings>;
  /** The live player is falling behind (PreviewCanvas' fast sampling; never in an export): GPU edge effects drop to their low budget. */
  fastSample?: boolean;
  /** The video's key for the Moving line's per-video seed (title | artist); falls back to the first lyric lines. */
  videoKey?: string;
  /**
   * The frame is Fractal-warped afterwards (2026-12-29): the Closing bars are not drawn into it but
   * returned as an Op2BarsJob, so the caller lays them on the WARPED frame and their edges stay straight.
   */
  barsAfterWarp?: boolean;
}

/**
 * Closing bars to lay on the frame after its Fractal warp (renderOurplaylist2Frame with barsAfterWarp).
 * `paintSwapped` paints a whole frame in the bars' colours: the bar colour everywhere, the content in
 * the swapped colours and what goes over everything (moving line, grain, dim strobe, end fade); the
 * caller warps it like the frame and shows it inside `rects` only.
 */
export interface Op2BarsJob {
  rects: Array<[number, number, number, number]>;
  invert: boolean;
  bar: string;
  opacity: number;
  paintSwapped: (c: CanvasRenderingContext2D) => void;
}

/**
 * Bundled faces (SIL OFL): Archivo ExtraCondensed ExtraBold (the reference line face, "Condensed"),
 * Anton (the reference big words) and 11 more big-word faces (ourplaylistShared.ts). The default
 * line face is Coolvetica Rg when the device has it / the user uploaded it, else Onest.
 */
export const OP2_LINE_FAMILY = 'Op2 Lines';
export const OP2_BIG_FAMILY = 'Op2 Big';
const LINE_STACK = `"${OP2_LINE_FAMILY}", "Arial Narrow", "Liberation Sans Narrow", "Roboto Condensed", sans-serif`;
const LINE_WEIGHT = 800;
/** Cap height / em of the condensed line face (from its OS/2 table) and its reference squeeze. */
const LINE_CAP_EM = 0.686;
const CONDENSED_SQUEEZE = 0.87;

interface LineFont {
  stack: string;
  weight: number;
  cap: number;
  squeeze: number;
}

function lineFont(ctx: CanvasRenderingContext2D, style: LyricStyleConfig, s: Ourplaylist2Settings): LineFont {
  const custom = (style.customFontFamily || '').replace(/"/g, '').trim();
  // 2026-12-31 any face of the one shared list (fontCatalogue.ts) — Coolvetica Rg stays the style's
  // own default face below, so its Onest fallback / heavy weight draw exactly as before
  const shared = sharedFont(s.lineFont);
  if (shared && shared.id !== 'coolvetica') {
    const stack = custom ? `"${custom}", ${shared.stack}` : shared.stack;
    return { stack, weight: shared.weight, cap: measuredCap(ctx, `${shared.weight} 100px ${stack}`, shared.capEm), squeeze: 1 };
  }
  // 2026-12-29 Normal words font from the lyric font library (single-weight caps faces, drawn at 400)
  const lib = libFontById(s.lineFont);
  if (lib) {
    const stack = custom ? `"${custom}", ${libFontStack(lib)}` : libFontStack(lib);
    return { stack, weight: LYRIC_LIB_WEIGHT, cap: measuredCap(ctx, `${LYRIC_LIB_WEIGHT} 100px ${stack}`, lib.capEm), squeeze: 1 };
  }
  if (s.lineFont === 'condensed') {
    return { stack: custom ? `"${custom}", ${LINE_STACK}` : LINE_STACK, weight: LINE_WEIGHT, cap: LINE_CAP_EM, squeeze: CONDENSED_SQUEEZE };
  }
  const face = opLineFace(ctx, custom);
  return { stack: face.stack, weight: face.heavy, cap: face.cap, squeeze: 1 };
}

// ---- caches ----------------------------------------------------------------------------------------

// a few plans (the live player's and the Style panel thumbnails' sample) so they never evict each other
const planCache: Array<{ key: string; plan: Op2Plan }> = [];
const PLAN_CACHE_MAX = 6;

function beatsSig(b: number[] | null): string {
  if (!b || !b.length) return 'grid';
  return `${b.length}:${b[0]}:${b[b.length >> 1]}:${b[b.length - 1]}`;
}

function linesSig(lines: LyricLine[]): string {
  let sig = `${lines.length}`;
  for (const l of lines) {
    sig += `|${l?.start}:${l?.end}:${l?.text}`;
    for (const w of l?.words ?? []) sig += `,${w?.start}:${w?.sungEnd ?? w?.end}`;
  }
  return sig;
}

export function ourplaylist2Plan(lines: LyricLine[], s: Ourplaylist2Settings, durationSec: number, fin?: Op2Finisher, beats: number[] | null = null, beatOn = true): Op2Plan {
  const f = fin ?? { mode: 'none', sym: '', keepMark: false };
  const key = [linesSig(lines), s.bigRule, s.bigEvery, s.bigMaxWords, s.blackWhere, s.reveal, s.flipOnWords, s.idleFlipSec, s.invertMode, s.beatOffsetMs, s.beatsPerInvert, s.invertMode === 'smart' ? beatsSig(beats) : '', s.holdSec, s.wmEvery, s.normalMaxWords, s.invertOff, Math.round(durationSec * 10), f.mode, f.sym, f.keepMark, syllableTimingKey(), beatOn ? 1 : 0].join('/');
  const i = planCache.findIndex((c) => c.key === key);
  if (i >= 0) {
    const hit = planCache[i];
    if (i > 0) {
      planCache.splice(i, 1);
      planCache.unshift(hit);
    }
    return hit.plan;
  }
  const plan = buildOp2Plan(lines, s, durationSec, f, beats, beatOn);
  planCache.unshift({ key, plan });
  if (planCache.length > PLAN_CACHE_MAX) planCache.pop();
  return plan;
}

function shown(text: string, mode: Parameters<typeof applyTextCase>[1], style: LyricStyleConfig): string {
  const cased = applyTextCase(text, mode);
  return shouldBlurLyricWord(cased, style.blurProfanity !== false) ? maskCurseWord(cased) : cased;
}

/**
 * v22 letter case: a normal line's word as drawn (its own Op2LineCase, 'asis' = the shared Letter
 * case), then the censor mask. Old saves keep their exact look.
 */
function op2LineShown(text: string, s: Ourplaylist2Settings, style: LyricStyleConfig): string {
  const cased = s.lineCase === 'asis' ? applyTextCase(text, style.textCase ?? 'none') : op2CaseText(text, s.lineCase);
  return shown(cased, 'none', style);
}

/** v22 letter case: a big word as drawn (its own Op2BigCase, 'lines' = same as the normal lines). */
function op2BigShown(text: string, s: Ourplaylist2Settings, style: LyricStyleConfig): string {
  if (s.bigCase === 'lines') return op2LineShown(text, s, style);
  const cased = s.bigCase === 'asis' ? applyTextCase(text, style.textCase ?? 'none') : op2CaseText(text, s.bigCase);
  return shown(cased, 'none', style);
}

function hexRgb(h: string): [number, number, number] {
  const v = parseInt(h.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}
/**
 * v23 Band backdrop (reference clip 1000043261): the band's outline - a full-width strip with gently
 * wavy top and bottom edges (so it reads hand-cut), from op2BandAt.
 */
function op2BandPath(ctx: CanvasRenderingContext2D, W: number, H: number, b: BandRect): void {
  const n = 64;
  const wl = Math.max(120, W / 3.2);
  const top = (x: number) => b.y0 + b.wave * Math.sin((x / wl) * Math.PI * 2 + 0.7);
  const bot = (x: number) => b.y1 + b.wave * Math.sin((x / wl) * Math.PI * 2 + 1.9);
  ctx.beginPath();
  for (let i = 0; i <= n; i++) {
    const x = b.x0 + ((b.x1 - b.x0) * i) / n;
    if (i === 0) ctx.moveTo(x, top(x));
    else ctx.lineTo(x, top(x));
  }
  for (let i = n; i >= 0; i--) {
    const x = b.x0 + ((b.x1 - b.x0) * i) / n;
    ctx.lineTo(x, bot(x));
  }
  ctx.closePath();
}
function op2BandFill(ctx: CanvasRenderingContext2D, W: number, H: number, b: BandRect): void {
  op2BandPath(ctx, W, H, b);
  ctx.fill();
}

// ---- grunge texture ----------------------------------------------------------------------------------

const GRUNGE_TILE = 256;
let grunge: { key: string; canvas: ScratchCanvas; pattern: CanvasPattern | null } | null = null;

/**
 * A tile of print damage (specks, chips and thin near-vertical scratches) at the reference's scale
 * (k = unit / 720). Opaque marks on transparent: used with destination-out to eat into the letters.
 */
function grungePattern(ctx: CanvasRenderingContext2D | ScratchCtx, k: number, amount: number, seed: number): CanvasPattern | null {
  const kq = Math.max(0.25, Math.round(k * 8) / 8);
  const key = `${kq}|${Math.round(amount)}|${seed}`;
  if (grunge && grunge.key === key) {
    if (!grunge.pattern) grunge.pattern = ctx.createPattern(grunge.canvas as CanvasImageSource, 'repeat');
    return grunge.pattern;
  }
  const size = Math.max(32, Math.round(GRUNGE_TILE * kq));
  const cv = newCanvas(size, size);
  const c = cv ? (cv.getContext('2d') as ScratchCtx | null) : null;
  if (!cv || !c) return null;
  c.clearRect(0, 0, size, size);
  c.fillStyle = '#000';
  c.strokeStyle = '#000';
  const a = amount / 100;
  const specks = Math.round(16 * a);
  const scratches = Math.round(5 * a);
  const chips = Math.round(4 * a);
  let n = 0;
  for (let i = 0; i < specks; i++) {
    const x = op2Hash(seed, 11, n++) * size;
    const y = op2Hash(seed, 12, n++) * size;
    const r = (0.5 + op2Hash(seed, 13, n++) * 1.6) * kq;
    c.beginPath();
    c.ellipse(x, y, r, r * (0.6 + op2Hash(seed, 14, n++) * 0.8), op2Hash(seed, 15, n++) * Math.PI, 0, Math.PI * 2);
    c.fill();
  }
  for (let i = 0; i < chips; i++) {
    // small crescent-like chips (the "moon" holes seen in the reference letters)
    const x = op2Hash(seed, 21, n++) * size;
    const y = op2Hash(seed, 22, n++) * size;
    const r = (1.6 + op2Hash(seed, 23, n++) * 1.8) * kq;
    c.beginPath();
    c.arc(x, y, r, 0.3, Math.PI * 1.5);
    c.lineWidth = Math.max(0.8, 0.9 * kq);
    c.stroke();
  }
  c.lineCap = 'round';
  for (let i = 0; i < scratches; i++) {
    const x = op2Hash(seed, 31, n++) * size;
    const y = op2Hash(seed, 32, n++) * size;
    const len = (8 + op2Hash(seed, 33, n++) * 34) * kq;
    const lean = (op2Hash(seed, 34, n++) - 0.5) * 0.35;
    c.lineWidth = Math.max(0.6, (0.7 + op2Hash(seed, 35, n++) * 0.9) * kq);
    c.beginPath();
    c.moveTo(x, y);
    c.quadraticCurveTo(x + lean * len * 0.6 + 0.8 * kq, y + len * 0.5, x + lean * len, y + len);
    c.stroke();
  }
  grunge = { key, canvas: cv, pattern: ctx.createPattern(cv as CanvasImageSource, 'repeat') };
  return grunge.pattern;
}

// ---- text layer ----------------------------------------------------------------------------------

interface Run {
  text: string;
  x: number;
  /** v20 Text spacing: each glyph's offset from x (frame px); none = one fillText (the font's own spacing). */
  glyphs?: Array<{ ch: string; dx: number }>;
  /** Drawn width (frame px), when known. */
  w?: number;
  /** v20 Fade in text: opacity (1 when absent) and vertical offset, px. */
  alpha?: number;
  dy?: number;
}

/** Fills (or strokes) a run's text at its place: one call, or glyph by glyph when it is spaced. */
function drawRunText(target: Target, r: Run, squeeze: number, y: number, ox: number, oy: number, stroke = false): void {
  if (r.glyphs) {
    for (const g of r.glyphs) {
      target.setTransform(squeeze, 0, 0, 1, r.x + g.dx + ox, y + oy);
      if (stroke) target.strokeText(g.ch, 0, 0);
      else target.fillText(g.ch, 0, 0);
    }
    return;
  }
  target.setTransform(squeeze, 0, 0, 1, r.x + ox, y + oy);
  if (stroke) target.strokeText(r.text, 0, 0);
  else target.fillText(r.text, 0, 0);
}

type Target = CanvasRenderingContext2D | ScratchCtx;

/** Plain runs in one colour (each run squeezed horizontally about its own start). */
function paintRuns(runs: Run[], font: string, squeeze: number, baseline: number, color: string) {
  return (target: Target, ox: number, oy: number) => {
    target.font = font;
    target.fillStyle = color;
    target.textAlign = 'left';
    target.textBaseline = 'alphabetic';
    const a0 = target.globalAlpha;
    for (const r of runs) {
      if (r.alpha !== undefined) {
        if (r.alpha <= 0.002) continue;
        target.globalAlpha = a0 * r.alpha;
      }
      drawRunText(target, r, squeeze, baseline + (r.dy ?? 0), ox, oy);
      target.globalAlpha = a0;
    }
  };
}

/** Runs stretched by `st` about each run's centre and the line's cap middle `cy` (v13 first-word stretch). */
function paintStretched(runs: Run[], font: string, squeeze: number, baseline: number, color: string, cy: number, st: { sx: number; sy: number }) {
  return (target: Target, ox: number, oy: number) => {
    target.font = font;
    target.fillStyle = color;
    target.textAlign = 'left';
    target.textBaseline = 'alphabetic';
    const a0 = target.globalAlpha;
    for (const r of runs) {
      if (r.alpha !== undefined) {
        if (r.alpha <= 0.002) continue;
        target.globalAlpha = a0 * r.alpha;
      }
      const w = r.w ?? target.measureText(r.text).width * squeeze;
      const cx = r.x + w / 2;
      const y = baseline + (r.dy ?? 0);
      if (r.glyphs) {
        for (const g of r.glyphs) {
          const gx = r.x + g.dx;
          target.setTransform(squeeze * st.sx, 0, 0, st.sy, cx + (gx - cx) * st.sx + ox, cy + (y - cy) * st.sy + oy);
          target.fillText(g.ch, 0, 0);
        }
      } else {
        target.setTransform(squeeze * st.sx, 0, 0, st.sy, cx + (r.x - cx) * st.sx + ox, cy + (y - cy) * st.sy + oy);
        target.fillText(r.text, 0, 0);
      }
      target.globalAlpha = a0;
    }
  };
}

/** A box stretched by `st` about (cx, cy). */
function stretchBox(b: { x0: number; x1: number; top: number; bottom: number }, cx: number, cy: number, st: { sx: number; sy: number }) {
  return { x0: cx + (b.x0 - cx) * st.sx, x1: cx + (b.x1 - cx) * st.sx, top: cy + (b.top - cy) * st.sy, bottom: cy + (b.bottom - cy) * st.sy };
}

/**
 * Draws a text layer (painted by `paint`, in frame px offset by ox / oy) into a scratch layer with
 * the grunge texture when it is on, then onto ctx; straight onto ctx when it is off (the default).
 */
function drawTextLayer(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  box: { x0: number; x1: number; top: number; bottom: number },
  grungeAmt: number,
  k: number,
  seed: number,
  lineIdx: number,
  paint: (target: Target, ox: number, oy: number) => void,
  shadow?: { r: ResolvedTextShadow; key: string } | null
): void {
  if (shadow) {
    // Text shadow: one cached sprite per text state, under the text (never under the glyphs)
    const sk = [W, H, Math.round(box.x0), Math.round(box.top), Math.round(box.x1), Math.round(box.bottom), shadow.key, shadow.r.key].join('|');
    const sp = op2ShadowCache.get(sk, () =>
      buildShadowSprite({ left: box.x0, top: box.top, right: box.x1, bottom: box.bottom }, shadow.r, (c, ox, oy) => paint(c as Target, ox, oy), { absolute: true })
    );
    if (sp) drawShadowSprite(ctx, sp, shadow.r.alpha * ctx.globalAlpha);
  }
  const pad = 4;
  const bx = Math.max(0, Math.floor(box.x0 - pad));
  const by = Math.max(0, Math.floor(box.top - pad));
  const bw = Math.min(W, Math.ceil(box.x1 + pad)) - bx;
  const bh = Math.min(H, Math.ceil(box.bottom + pad)) - by;
  if (bw <= 0 || bh <= 0) return;
  const layer = grungeAmt > 0 ? scratchCanvas('op2-text', bw, bh) : null;
  const target: Target = layer ? layer.ctx : ctx;
  const ox = layer ? -bx : 0;
  const oy = layer ? -by : 0;
  target.save();
  if (layer) {
    target.setTransform(1, 0, 0, 1, 0, 0);
    target.globalCompositeOperation = 'source-over';
    target.clearRect(0, 0, bw, bh);
  }
  paint(target, ox, oy);
  if (layer) {
    const pat = grungePattern(target, k, grungeAmt, seed);
    if (pat) {
      // the texture stays put on screen (frame coordinates), shifted per line
      const sx = Math.round(op2Hash(seed, 41, lineIdx) * GRUNGE_TILE * k);
      const sy = Math.round(op2Hash(seed, 42, lineIdx) * GRUNGE_TILE * k);
      target.setTransform(1, 0, 0, 1, ox + sx, oy + sy);
      target.globalCompositeOperation = 'destination-out';
      target.fillStyle = pat;
      target.fillRect(bx - sx, by - sy, bw, bh);
    }
  }
  target.restore();
  if (layer) ctx.drawImage(layer.canvas as CanvasImageSource, 0, 0, bw, bh, bx, by, bw, bh);
}

const op2ShadowCache = new ShadowSpriteCache(8);
const op2WmShadowCache = new ShadowSpriteCache(6);

// ---- frame -----------------------------------------------------------------------------------------

const measureCache = new Map<string, number>();
function measure(ctx: CanvasRenderingContext2D, font: string, text: string): number {
  const key = `${font}|${text}`;
  const hit = measureCache.get(key);
  if (hit !== undefined) return hit;
  if (measureCache.size > 2000) measureCache.clear();
  ctx.font = font;
  const w = ctx.measureText(text).width;
  // only cache once the face is really loaded: widths measured on a fallback would stick otherwise
  if (canvasFontReady(font)) measureCache.set(key, w);
  return w;
}

export function renderOurplaylist2Frame(input: Ourplaylist2FrameInput): Op2BarsJob | null {
  const { ctx, width: W, height: H, timeSec: t, style } = input;
  let s = withResolvedWatermark(ourplaylist2Settings(style), style);
  // a Style-panel "Preview" (live player only, never the export) or a thumbnail's own settings
  if (op2PreviewApplies(input)) s = op2PreviewSettings(s, livePreviewFor<Op2PreviewSpec>(OP2_PREVIEW_SCOPE)?.data);
  if (input.settingsPatch) s = { ...s, ...input.settingsPatch };
  // 2026-12-28 'Hide symbols while these effects are on' (Word explode / Vertical bars, default on):
  // the star and the side / corner symbols are hidden for now, their settings kept
  if (wordFxHidesSymbols(s.wordFx)) s = { ...s, symbol: false, decoOn: false };
  const col = op2Colors(s);
  const dur = input.durationSec ?? 0;
  // 2026-12-30 Instrumental beat invert (beatInvert.ts): separate Instrumental symbol / Auto beat
  // invert / Flip on lyrics settings on the style
  const biS = beatInvertSettings(style);
  const fs = wordFinisherSettings(style);
  const fin: Op2Finisher = { mode: fs.mode, sym: finisherText(fs), keepMark: fs.keepMark === true };
  // Word explode 'Make room for explosion': the screen after an exploding line waits a moment when the
  // explosion would not fit (op2RoomLyrics; display only)
  const plan = ourplaylist2Plan(op2RoomLyrics(input.lyrics, s, dur, fin, input.beats ?? null), s, dur, fin, input.beats ?? null, biS.beatOn);
  framePlan = plan;
  // Effects pattern (op2FxOrder.ts): each line's step drives which text effect applies there
  frameFonts = op2FontChoices(plan, s, s.seed, (l) => op2FxOrderLineSettings(s, plan, l));
  const u = op2Unit(W, H);
  const k = u / 720;
  // v10: exactly two colours that invert - light text on the dark screens, dark text on the light
  // ones. A swap-mode strobe flash inverts them; the flicker (off by default) only dims them.
  const strobeFps = input.fps ?? OP2_STROBE_PREVIEW_FPS;
  const swapped = s.blackOn && op2StrobeSwapped(plan, t, s, strobeFps);
  const tone = op2ToneAt(plan, t, s.startDark, swapped);
  const dipF = op2DipFactors(op2Dip(t, s.flicker));
  const toned = op2ToneColors(col, tone);

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = 'none';
  const bg = op2DipColor(toned.bg, dipF);
  const ink = op2DipColor(toned.ink, dipF);
  frameBg = bg;
  frameInk = ink;
  const line = op2LineAt(plan, t);
  // Effects pattern: the settings for the line on screen (the active step's effect on, the other stepped effects off)
  const lineS = line ? op2FxOrderLineSettings(s, plan, line) : s;
  // v23 Circle iris (reference clip 1000043260): a circle of the current colours grows over the
  // inverted ones across the line. Band backdrop (1000043261): a full-width band of the text colour
  // across the frame. Both change the screen the line sits on: the inverted colours (the other colour
  // of the pair) are laid first, then the circle / band in the current colours, and the line is
  // painted once per region, clipped to it, so the text swaps exactly where the screen does.
  const other = op2ToneColors(col, tone === 'light' ? 'dark' : 'light');
  const otherBg = op2DipColor(other.bg, dipF);
  const otherInk = op2DipColor(other.ink, dipF);
  const iris = line && lineS.irisOn ? op2IrisAt(plan, line, t, lineS, W, H) : null;
  const irisCut = iris && !iris.cover ? iris : null;
  const band = line && lineS.bandOn ? op2BandAt(plan, line, t, lineS, W, H) : null;
  const cutBg = Boolean(irisCut || band);
  ctx.fillStyle = cutBg ? otherBg : bg;
  ctx.fillRect(0, 0, W, H);
  if (irisCut) {
    // the circle in the current colours (a feathered edge when irisSoft > 0)
    ctx.save();
    ctx.beginPath();
    ctx.arc(irisCut.cx, irisCut.cy, Math.max(0, irisCut.r), 0, Math.PI * 2);
    ctx.closePath();
    if (irisCut.soft > 0.5) {
      const [br, bgc, bb] = hexRgb(bg);
      const g = ctx.createRadialGradient(irisCut.cx, irisCut.cy, Math.max(0, irisCut.r - irisCut.soft), irisCut.cx, irisCut.cy, Math.max(0.01, irisCut.r));
      g.addColorStop(0, `rgba(${br},${bgc},${bb},1)`);
      g.addColorStop(1, `rgba(${br},${bgc},${bb},0)`);
      ctx.fillStyle = g;
    } else ctx.fillStyle = bg;
    ctx.fill();
    ctx.restore();
  }
  if (band) {
    // the band is the current screen colour laid over the inverted one (the circle iris's twin)
    ctx.save();
    ctx.fillStyle = bg;
    op2BandFill(ctx, W, H, band);
    ctx.restore();
  }
  // the colour of text / symbols at a point on the frame (the circle / band swap it inside)
  const regionInk = (x: number, y: number): string => {
    if (!cutBg) return ink;
    if (band && x >= band.x0 && x <= band.x1 && y >= band.y0 - band.wave && y <= band.y1 + band.wave) return ink;
    if (irisCut && Math.hypot(x - irisCut.cx, y - irisCut.cy) <= irisCut.r) return ink;
    return otherInk;
  };
  // inverted = an odd number of colour swaps so far (strobe flash included): the same flag the script
  // overlay's 'Follow invert' and the edge effects' "Custom, inverted with screen" colours use
  let inverted = (op2FlipCount(plan.flips, t) % 2 === 1) !== swapped;
  // Flip on lyrics (every line / every word): the colours follow the lyric flips while a line is on
  if (line && !s.invertOff && biS.lyricMode !== 'off') {
    const lf = styleLyricFlipAt(style, input.lyrics, t);
    if (lf) inverted = lf.parity !== swapped;
  }
  // 2026-12-28 Moving line (movingLineFx.ts): one line crossing the video, over everything (default: after the lyrics,
  // watermarks, every symbol and the edge effects) or behind the lyrics
  const mlSeed = s.movingLine.on ? mlVideoSeed(input.videoKey || mlVideoKey(undefined, undefined, input.lyrics), s.movingLine.seed) : 0;
  const movingLine = () =>
    drawMovingLine({ ctx, W, H, t, plan, s: s.movingLine, seed: mlSeed, screen: { ink, bg, inverted }, exporting: input.exporting, lowBudget: Boolean(input.fastSample) && !input.exporting });
  if (s.movingLine.on && s.movingLine.layer === 'behind') movingLine();
  // what goes over everything at the very end: grain, the dim-mode strobe, the end fade (also over the
  // Closing bars when they are laid on after a warp)
  const paintTail = (c: CanvasRenderingContext2D) => {
    c.save();
    c.setTransform(1, 0, 0, 1, 0, 0);
    if (s.grain > 0) drawGrain(c, W, H, u, t, s.grain, s.seed);
    // dim-mode strobe (bursts on new lines / big words, or continuous): flashing dark over everything
    // (swap mode inverted the two colours above instead)
    const black = s.blackMode === 'dim' ? op2BlackAlpha(plan, t, s, strobeFps) : 0;
    if (black > 0.003) {
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.globalAlpha = black;
      c.fillStyle = '#000';
      c.fillRect(0, 0, W, H);
      c.globalAlpha = 1;
    }
    // v10: the end fades into the pair's dark colour (no black: only the two colours)
    const fade = op2EndFade(t, dur, s.endFade);
    if (fade < 1) {
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.globalAlpha = 1 - fade;
      c.fillStyle = col.bgDark;
      c.fillRect(0, 0, W, H);
    }
    c.restore();
  };
  // Word explode (wordFx.ts): the letters of the picked normal lines' normal words burst out (v3 default,
  // or fly to random spots / a word ring) at the END of the line, gone exactly when the next screen
  // appears (explodeWindow); while the line is still on, its exploding words are not drawn (explodeHide)
  const explodeHide: Array<[number, number, number, number]> = [];
  // v23 fix (the user: "fix the liquid drops it keeps going when words are exploded"): the words of
  // the line on screen that are being exploded: Liquid text v2 / word pop / word extend skip them
  const explodeWords: number[] = [];
  const explodeItems: ExplodeWordItem[] = [];
  // the effects' colour modes (Match / Custom / Custom inverted with screen), as the edge effects
  const fxScreen = { ink, inverted };
  const swappedScreen = { ink: bg, inverted: !inverted };
  const explodeColor = (scr: { ink: string; inverted: boolean }) => wordFxColor(s.wordFx.explode.colors, op2DipColor(s.wordFx.explode.color, dipF), scr);
  if (s.wordFx.explode.on) {
    const ex = s.wordFx.explode;
    const normal = op2NormalLines(plan);
    const hits = explodeHitsAt(normal.lines, t, ex, dur > 0 ? dur : undefined);
    if (hits.length) {
      const items: ExplodeWordItem[] = [];
      for (const li of new Set(hits.map((h) => h.line))) {
        const hs = hits.filter((h) => h.line === li);
        const its = op2NormalWordItems(ctx, W, H, u, normal.src[li], s, style, hs.map((h) => h.word), hs[0].age, hs.map((h) => h.seed), hs[0].dur);
        if (hs[0].lineOn && line && line.index === normal.src[li].index) {
          for (const it of its) explodeHide.push(explodeHideRect(it));
          for (const h of hs) if (h.word >= 0 && !explodeWords.includes(h.word)) explodeWords.push(h.word);
        }
        items.push(...its);
      }
      explodeItems.push(...items);
      drawWordExplosions(ctx, W, H, items, ex, explodeColor(fxScreen));
    }
  }
  const { avoid, decoIdx } = decoState(ctx, W, H, u, plan, s, style, t);
  if (line) {
    // v16 Script overlay colour: the text colour, or the own colour (inverting only with 'Follow invert')
    const paintLine = (c: CanvasRenderingContext2D, col: string, inv: boolean) => {
      if (explodeHide.length) {
        c.save();
        clipOutRects(c, W, H, explodeHide);
      }
      drawLine(c, W, H, u, k, t, line, lineS, style, col, op2ScriptColor(s, col, inv), explodeWords);
      if (explodeHide.length) c.restore();
    };
    if (cutBg) {
      // inverted colours outside, current ones inside the circle / band: the line is painted for each
      // region clipped to it
      paintLine(ctx, otherInk, !inverted);
      if (irisCut) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(irisCut.cx, irisCut.cy, Math.max(0, irisCut.r - irisCut.soft * 0.5), 0, Math.PI * 2);
        ctx.closePath();
        ctx.clip();
        paintLine(ctx, ink, inverted);
        ctx.restore();
      }
      if (band) {
        ctx.save();
        ctx.beginPath();
        op2BandPath(ctx, W, H, band);
        ctx.clip();
        paintLine(ctx, ink, inverted);
        ctx.restore();
      }
    } else paintLine(ctx, ink, inverted);
    drawWatermarks(ctx, W, H, u, t, plan, line, s, style, ink, bg);
    if (op2Visible(line, t).text) {
      // TikTok watermark: under the line (big screens: under the big word), on its left edge
      const tb = lineTextBox(ctx, W, H, u, line, s, style, t);
      noteTikTokAnchor(null, { ...boxAnchor, screen: line.index, start: line.start, end: line.end, box: tb });
    }
  }
  // 2026-12-30 Instrumental beat invert (beatInvert.ts): in a Smart gap (no lyric on screen) the
  // colours flip on the song's beats and a centred symbol (music notes, "..." or one of 18) enters
  // with the picked animation, in the text colour
  if (biS.symOn && !s.invertOff && line === null) {
    const gs = instrGapAt(instrGapPlan(input.lyrics, dur, biS, input.beats ?? null, { every: s.beatsPerInvert, offsetMs: s.beatOffsetMs, allFlips: plan.flips, beatOn: biS.beatOn }), t, plan.flips);
    if (gs) {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      ctx.filter = 'none';
      // the centred screen's own centre (W/2, H/2) at the big-word text scale (bigSize %)
      drawGapSymbol(ctx, W / 2, H / 2, u * (s.bigSize / 100), gs, t, biS, ink);
      ctx.restore();
    }
  }
  // the star in the text colour, solid (light on the dark screens, dark on the light ones)
  // v16 'Mirror symbols on each step': the star AND the corner symbols mirror once on every reveal
  // step (and on every Smart beat invert), visibly (opSymbolFlip.ts)
  const flipTimes = op2SymbolFlipTimes(plan, s.mirrorOnSteps);
  const symInk = cutBg ? regionInk(starGeom(W, H, u, s, 1).cx, starGeom(W, H, u, s, 1).cy) : ink;
  if (s.symbol) drawStar(ctx, W, H, u, t, s, s.symbolColorMode === 'custom' ? op2DipColor(s.symbolColor, dipF) : symInk, flipTimes);
  if (s.decoOn) drawCornerDecos(ctx, W, H, u, t, s, s.decoColorMode === 'custom' ? op2DipColor(s.decoColor, dipF) : ink, decoIdx, 1, bg, avoid, flipTimes);
  // Closing bars (wordFx.ts): one bar at the top + one at the bottom (or left + right) closing in on the
  // text: one lyric line in every N, smoothly closing / opening on a seeded track (v3). Both bars are solid in the bar colour (colour mode; Match =
  // the text colour); 'Invert colours' draws the content again inside them in the swapped colours
  // (2026-12-29: exact, no blend passes). Warped frames get them after the warp (barsJob).
  let barsJob: Op2BarsJob | null = null;
  if (s.wordFx.bars.on) {
    const segs = op2BarsLines(plan);
    if (barsLineAt(segs, t) >= 0) {
      const bs = s.wordFx.bars;
      // v3: one continuous seeded track over the whole video (one line in every N), wordFx.ts
      const gap = barsGapAt(segs, (i) => op2BarsBoxes(ctx, W, H, u, plan, segs[i].src, s, style), t, bs, W, H);
      const bar = wordFxColor(bs.colors, op2DipColor(bs.color, dipF), fxScreen);
      // the content again, swapped: the text in the background colour on the bar
      const paintContent = (c: CanvasRenderingContext2D) => {
        if (s.movingLine.on && s.movingLine.layer === 'behind')
          drawMovingLine({ ctx: c, W, H, t, plan, s: s.movingLine, seed: mlSeed, screen: { ink: bg, bg: bar, inverted: !inverted }, exporting: input.exporting, lowBudget: Boolean(input.fastSample) && !input.exporting });
        if (explodeItems.length) drawWordExplosions(c, W, H, explodeItems, s.wordFx.explode, explodeColor(swappedScreen));
        if (line) {
          if (explodeHide.length) {
            c.save();
            clipOutRects(c, W, H, explodeHide);
          }
          drawLine(c, W, H, u, k, t, line, lineS, style, bg, op2ScriptColor(s, bg, !inverted), explodeWords);
          if (explodeHide.length) c.restore();
          drawWatermarks(c, W, H, u, t, plan, line, s, style, bg, bar);
        }
        if (s.symbol) drawStar(c, W, H, u, t, s, s.symbolColorMode === 'custom' ? op2DipColor(s.symbolColor, dipF) : bg, flipTimes);
        if (s.decoOn) drawCornerDecos(c, W, H, u, t, s, s.decoColorMode === 'custom' ? op2DipColor(s.decoColor, dipF) : bg, decoIdx, 1, bar, avoid, flipTimes);
      };
      if (input.barsAfterWarp && gap) {
        const rects = barsRects(gap, bs.dir, W, H);
        if (rects.length)
          barsJob = {
            rects,
            invert: bs.invert,
            bar,
            opacity: bs.opacity,
            paintSwapped: (c) => {
              c.save();
              c.setTransform(1, 0, 0, 1, 0, 0);
              c.globalAlpha = 1;
              c.globalCompositeOperation = 'source-over';
              c.fillStyle = bar;
              c.fillRect(0, 0, W, H);
              paintContent(c);
              c.restore();
              // what goes over everything on the frame goes over the bars too
              if (s.movingLine.on && s.movingLine.layer === 'over')
                drawMovingLine({ ctx: c, W, H, t, plan, s: s.movingLine, seed: mlSeed, screen: { ink, bg, inverted }, exporting: input.exporting, lowBudget: Boolean(input.fastSample) && !input.exporting });
              paintTail(c);
            },
          };
      } else drawBars(ctx, W, H, gap, bs, { bar }, paintContent);
    }
  }

  // 2026-12-27 Star border / Electric / Fire / Electric border / Fluid glass / Lightning / Metallic paint round the picked elements (op2EdgeFxRender.ts): each element is
  // painted again, white, into a mask by the same code as above (no shadow / sweep / liquid / grunge)
  if (s.starBorder.on || s.electric.on || s.fire.on || s.electricBorder.on || s.fluidGlass.on || s.lightning.on || s.metallic.on) {
    const m: Ourplaylist2Settings = { ...lineS, textShadow: { ...lineS.textShadow, lyrics: false, watermark: false }, sweepOn: false, liq2On: false, grunge: 0, symbolOpacity: 100, symbolGlow: 0, decoOpacity: 100, decoGlow: 0 };
    const shows = line !== null && op2Visible(line, t).text;
    drawOp2EdgeFx({
      ctx,
      W,
      H,
      t,
      plan,
      sb: s.starBorder,
      el: s.electric,
      fire: s.fire,
      electricBorder: s.electricBorder,
      fluidGlass: s.fluidGlass,
      lightning: s.lightning,
      metallic: s.metallic,
      lowBudget: Boolean(input.fastSample) && !input.exporting,
      ink,
      bg,
      inverted,
      exporting: input.exporting,
      stateless: Boolean(input.settingsPatch),
      painters: {
        text: shows ? (c) => drawLine(c, W, H, u, k, t, line, m, style, '#ffffff', '#ffffff') : undefined,
        watermark: line && s.wmShow ? (c) => drawWatermarks(c, W, H, u, t, plan, line, m, style, '#ffffff', 'rgba(0,0,0,0)') : undefined,
        symbol: s.symbol ? (c) => drawStar(c, W, H, u, t, m, '#ffffff', flipTimes) : undefined,
        corners: s.decoOn ? (c) => drawCornerDecos(c, W, H, u, t, m, '#ffffff', decoIdx, 1, undefined, avoid, flipTimes) : undefined,
        textBox: shows ? () => lineTextBox(ctx, W, H, u, line, s, style, t) : undefined,
      },
    });
  }
  if (s.movingLine.on && s.movingLine.layer === 'over') {
    // the TikTok stamp (watermark v3) is normally drawn by canvasRenderer after this frame: draw it now
    // so the line goes over it too (it draws once per frame, so the later call does nothing)
    if (input.stampBeforeLine) {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      drawTikTokWatermark(ctx, W, H, input.timeSec, style);
      ctx.restore();
    }
    movingLine();
  }
  paintTail(ctx);
  ctx.restore();
  return barsJob;
}

// ---- 2026-12-28 Word explode / Vertical bars (wordFx.ts) --------------------------------------------

const NORMAL_CACHE = new WeakMap<Op2Plan, { lines: ExplodeLine[]; src: Op2Line[] }>();
type Op2BarsLine = BarsLine & { src: Op2Line };
const BARS_CACHE = new WeakMap<Op2Plan, Op2BarsLine[]>();
const BOX_CACHE = new WeakMap<Op2Plan, Map<string, BarsBox[]>>();

/** The text's box on a line once each word is typed (big screens: that word; normal lines: the whole line). */
function op2BarsBoxes(ctx: CanvasRenderingContext2D, W: number, H: number, u: number, plan: Op2Plan, line: Op2Line, s: Ourplaylist2Settings, style: LyricStyleConfig): BarsBox[] {
  let m = BOX_CACHE.get(plan);
  if (!m) {
    m = new Map();
    BOX_CACHE.set(plan, m);
  }
  const key = `${line.index}|${W}x${H}|${sizeAltKey(s.sizeAlt)}`;
  const hit = m.get(key);
  if (hit) return hit;
  const keep = boxAnchor;
  let out: BarsBox[];
  // Text size alternator: the bars close in on the biggest size, so they never cover the letters
  altForceMax = true;
  try {
    out = op2BarsBoxesRaw(ctx, W, H, u, line, s, style);
  } finally {
    altForceMax = false;
  }
  boxAnchor = keep;
  m.set(key, out);
  return out;
}

function op2BarsBoxesRaw(ctx: CanvasRenderingContext2D, W: number, H: number, u: number, line: Op2Line, s: Ourplaylist2Settings, style: LyricStyleConfig): BarsBox[] {
  let out: BarsBox[];
  if (line.big) out = line.wordTimes.map((w) => lineTextBox(ctx, W, H, u, line, s, style, Math.min(line.end, w.start + 1e-3)));
  else {
    const b = lineTextBox(ctx, W, H, u, line, s, style);
    // the line box hangs room for the watermark under it: the bars hug the letters (baseline / cap)
    const { y: base, cap } = boxAnchor;
    out = [{ x0: b.x0, x1: b.x1, y0: base - cap * 1.12, y1: base + cap * 0.3 }];
  }
  return out;
}

/** The normal (not big-word) lines in order, with the time each leaves the screen and its words. */
function op2NormalLines(plan: Op2Plan): { lines: ExplodeLine[]; src: Op2Line[] } {
  let hit = NORMAL_CACHE.get(plan);
  if (!hit) {
    const src = plan.lines.filter((l) => !l.big).sort((a, b) => a.end - b.end);
    // v3: when each line's last word appears and the next screen comes (the explosion is gone by then)
    const starts = plan.lines.map((l) => l.start);
    const nextOf = (l: Op2Line) => {
      let n = Infinity;
      for (const st of starts) if (st > l.start + 1e-6 && st < n) n = st;
      return n;
    };
    const lastWord = (l: Op2Line) => {
      const ws = [...l.wordTimes.map((w) => w.start), ...l.steps.map((x) => x.t)].filter((x) => Number.isFinite(x));
      return ws.length ? Math.max(l.start, Math.max(...ws)) : l.start;
    };
    hit = { src, lines: src.map((l) => ({ start: l.start, end: l.end, lastWordStart: Math.min(l.end, lastWord(l)), nextStart: nextOf(l), words: op2FinalWords(l) })) };
    NORMAL_CACHE.set(plan, hit);
  }
  return hit;
}

const ROOM_CACHE = new WeakMap<LyricLine[], { key: string; out: LyricLine[] }>();

/**
 * 'Make room for explosion' (v4, 2026-12-28): the lyrics with the screen after each exploding normal
 * line delayed just enough for its explosion (wordFx explodeRoomFreezes on this style's own screens);
 * the same array when nothing waits.
 */
export function op2RoomLyrics(lyrics: LyricLine[], s: Ourplaylist2Settings, durationSec: number, fin: Op2Finisher, beats: number[] | null): LyricLine[] {
  const ex = s.wordFx.explode;
  if (!ex.on || !(ex.room > 0) || !Array.isArray(lyrics) || !lyrics.length) return lyrics;
  const key = [explodeTimingKey(ex), s.bigRule, s.bigEvery, s.bigMaxWords, s.reveal, s.holdSec, s.normalMaxWords, Math.round(durationSec * 10), fin.mode, fin.sym, fin.keepMark].join('/');
  const hit = ROOM_CACHE.get(lyrics);
  if (hit && hit.key === key) return hit.out;
  const fr = explodeRoomFreezes(op2NormalLines(ourplaylist2Plan(lyrics, s, durationSec, fin, beats)).lines, ex);
  const out = lyricsThroughFreezes(lyrics, fr);
  ROOM_CACHE.set(lyrics, { key, out });
  return out;
}

/** Every line for the bars: on screen from its start, a typed word at each word's start. */
function op2BarsLines(plan: Op2Plan): Op2BarsLine[] {
  let hit = BARS_CACHE.get(plan);
  if (!hit) {
    hit = plan.lines.map((l) => ({ src: l, start: l.start, end: l.end, wordStarts: l.wordTimes.map((w) => w.start) })).sort((a, b) => a.start - b.start);
    BARS_CACHE.set(plan, hit);
  }
  return hit;
}

/** The words of a line as they stand once complete (the last reveal step's part for its word). */
function op2FinalWords(line: Op2Line): string[] {
  const words = [...line.words];
  const last = line.steps[line.steps.length - 1];
  if (last) words[last.w] = last.part;
  return words;
}

/** A complete normal line's words as drawNormalLine draws them (font, squeeze, each word's left edge / width). */
function op2NormalWordItems(ctx: CanvasRenderingContext2D, W: number, H: number, u: number, line: Op2Line, s: Ourplaylist2Settings, style: LyricStyleConfig, which: readonly number[], age: number, seeds: readonly number[], dur?: number): ExplodeWordItem[] {
  const lf = lineFont(ctx, style, s);
  const words = op2FinalWords(line).map((w) => op2LineShown(w, s, style));
  let cap = OP2_LINE_CAP * u * (s.lineSize / 100);
  let px = cap / lf.cap;
  const sq = lf.squeeze * (s.lineSqueeze / 100);
  let font = `${lf.weight} ${px.toFixed(2)}px ${lf.stack}`;
  const spaceOf = (f: string, p: number) => op2WordGap(measure(ctx, f, ' '), p, s.wordSpace);
  const widthOf = (f: string, p: number) => {
    let w = 0;
    words.forEach((x, i) => (w += measure(ctx, f, x) + (i ? spaceOf(f, p) : 0)));
    return w * sq;
  };
  const fullW = widthOf(font, px);
  if (fullW > W * OP2_LINE_MAX_W) {
    const f = (W * OP2_LINE_MAX_W) / fullW;
    px *= f;
    cap *= f;
    font = `${lf.weight} ${px.toFixed(2)}px ${lf.stack}`;
  }
  // Text size alternator: the letters burst from the size the line ends at
  const am = op2AltMul('normal', line, s, 'final', Math.min(fullW, W * OP2_LINE_MAX_W), W * OP2_MAX_W, cap * 1.4, H * 0.9);
  if (am !== 1) {
    px *= am;
    cap *= am;
    font = `${lf.weight} ${px.toFixed(2)}px ${lf.stack}`;
  }
  const visW = widthOf(font, px);
  const baseline = H / 2 + cap / 2;
  const sp = spaceOf(font, px) * sq;
  const xs: number[] = [];
  let x = W / 2 - visW / 2;
  words.forEach((w, i) => {
    if (i) x += sp;
    xs.push(x);
    x += measure(ctx, font, w) * sq;
  });
  const out: ExplodeWordItem[] = [];
  which.forEach((wi, q) => {
    if (wi < 0 || wi >= words.length) return;
    out.push({ text: words[wi], font, fontPx: px, ls: 0, sq, x: xs[wi], baseline, w: measure(ctx, font, words[wi]) * sq, age, dur, seed: seeds[q] ?? wi });
  });
  return out;
}

/**
 * The box the whole line takes on screen once complete (big lines: the widest / tallest of its
 * words), same sizing as drawLine. The side / corner symbols keep clear of it.
 */
/** The line's left edge / baseline / cap height from the last lineTextBox call (TikTok watermark). */
let boxAnchor = { x: 0, y: 0, cap: 0 };

function lineTextBox(ctx: CanvasRenderingContext2D, W: number, H: number, u: number, line: Op2Line, s: Ourplaylist2Settings, style: LyricStyleConfig, t?: number): OpRect {
  if (line.big) {
    // a big screen shows one word at a time: the box of the word on screen NOW (so Watermark v3 sits
    // next to that word and moves with it), else the widest one (spacing at its widest)
    const now = t !== undefined ? op2Visible(line, t).word : -1;
    let best: { x0: number; x1: number; top: number; bottom: number; baseline: number; cap: number } | null = null;
    for (let w = 0; w < line.words.length; w++) {
      if (now >= 0 && w !== now) continue;
      const L = bigLayout(ctx, W, H, u, line, w, s, style, t !== undefined ? t : 'peak');
      const ww = spacedWidth(ctx, L, L.full);
      const b = { x0: W / 2 - ww / 2 - L.padX * 0.6, x1: W / 2 + ww / 2 + L.padX * 0.6, top: L.top, bottom: L.bottom, baseline: L.baseline, cap: L.cap };
      if (!best || b.x1 - b.x0 > best.x1 - best.x0 || b.bottom - b.top > best.bottom - best.top) best = best ? { x0: Math.min(best.x0, b.x0), x1: Math.max(best.x1, b.x1), top: Math.min(best.top, b.top), bottom: Math.max(best.bottom, b.bottom), baseline: b.baseline, cap: Math.max(best.cap, b.cap) } : b;
    }
    if (!best) best = { x0: W / 2, x1: W / 2, top: H / 2, bottom: H / 2, baseline: H / 2, cap: 0 };
    boxAnchor = { x: best.x0, y: best.baseline, cap: best.cap };
    return { x0: best.x0, x1: best.x1, y0: best.top, y1: best.bottom };
  }
  const lf = lineFont(ctx, style, s);
  const words = line.words.map((w) => op2LineShown(w, s, style));
  let cap = OP2_LINE_CAP * u * (s.lineSize / 100);
  let px = cap / lf.cap;
  const sq = lf.squeeze * (s.lineSqueeze / 100);
  const font = `${lf.weight} ${px.toFixed(2)}px ${lf.stack}`;
  const sp = op2WordGap(measure(ctx, font, ' '), px, s.wordSpace);
  let w = 0;
  words.forEach((x, i) => (w += measure(ctx, font, x) + (i ? sp : 0)));
  w *= sq;
  const lineMaxW = W * OP2_LINE_MAX_W;
  if (w > lineMaxW) {
    const f = lineMaxW / w;
    px *= f;
    cap *= f;
    w = lineMaxW;
  }
  // Text size alternator: the size at t, else the biggest (what sits round the line keeps clear of it)
  const am = op2AltMul('normal', line, s, t ?? 'max', w, W * OP2_MAX_W, cap * 1.4, H * 0.9);
  if (am !== 1) {
    px *= am;
    cap *= am;
    w *= am;
  }
  const baseline = H / 2 + cap / 2;
  boxAnchor = { x: W / 2 - w / 2, y: baseline, cap };
  // the watermark hangs under the line
  const below = line.wm ? OP2_WM_DROP * (cap / OP2_LINE_CAP) + OP2_WM_EM * u * (s.wmSize / 100) * 0.3 : px * 0.3;
  return { x0: W / 2 - w / 2 - px * 0.1, x1: W / 2 + w / 2 + px * 0.1, y0: baseline - px * 0.95, y1: baseline + Math.max(px * 0.3, below) };
}

function drawLine(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  u: number,
  k: number,
  t: number,
  line: Op2Line,
  s: Ourplaylist2Settings,
  style: LyricStyleConfig,
  ink: string,
  scriptCol: string = ink,
  hideWords?: readonly number[]
): void {
  const vis = op2Visible(line, t);
  if (!vis.text) return;
  if (op2FxAny(s)) {
    drawLineFx(ctx, W, H, u, k, t, line, s, style, ink, scriptCol, vis, hideWords);
    return;
  }
  drawLineText(ctx, W, H, u, k, t, line, s, style, ink, scriptCol, vis);
}

/**
 * v19+: word extend / word pop / Liquid text v2 on. The line's text is painted into a full-frame
 * layer by the same code as without them (same fonts, layout, colours), the runs it drew are noted,
 * and op2LiquidFxRender builds the frame's text from that layer.
 */
let fxCapture: FxRun[] | null = null;

function drawLineFx(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  u: number,
  k: number,
  t: number,
  line: Op2Line,
  s: Ourplaylist2Settings,
  style: LyricStyleConfig,
  ink: string,
  scriptCol: string,
  vis: Op2Vis,
  hideWords?: readonly number[]
): void {
  const layer = scratchCanvas('op2-fx-layer', W, H);
  if (!layer) {
    drawLineText(ctx, W, H, u, k, t, line, s, style, ink, scriptCol, vis);
    return;
  }
  const lc = layer.ctx as CanvasRenderingContext2D;
  lc.save();
  lc.setTransform(1, 0, 0, 1, 0, 0);
  lc.globalAlpha = 1;
  lc.globalCompositeOperation = 'source-over';
  lc.clearRect(0, 0, W, H);
  const color = ink;
  let runs: FxRun[];
  fxCapture = [];
  try {
    drawLineText(lc, W, H, u, k, t, line, s, style, color, scriptCol, vis);
    runs = fxCapture;
  } finally {
    fxCapture = null;
  }
  lc.restore();
  composeOp2Fx({ ctx, W, H, t, line, s, layer: layer.canvas, runs, ink: color, word: vis.word, hideWords });
}

function drawLineText(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  u: number,
  k: number,
  t: number,
  line: Op2Line,
  s: Ourplaylist2Settings,
  style: LyricStyleConfig,
  ink: string,
  scriptCol: string,
  vis: Op2Vis
): void {
  const shR = s.textShadow.lyrics ? resolveTextShadow(s.textShadow, u) : null;
  const shadowFor = (key: string) => (shR ? { r: shR, key } : null);
  // v13: the first word of a normal line (and of a big screen with "Also on big words") comes in
  // stretched for a couple of frames, scaled about its centre and the line's cap middle
  const st = line.big && !s.stretchBig ? { sx: 1, sy: 1 } : op2StretchAt(s, line.start, t);
  const stretching = st.sx !== 1 || st.sy !== 1;
  if (line.big) {
    // v16 Script overlay: the block word drops to 'Background word opacity', the script goes on top
    const script = op2ScriptShows(s, line.bigLine ?? -1, vis.word, line.words.length);
    if (!script) {
      drawBigWord(ctx, W, H, u, k, t, line, s, style, ink, vis, st, stretching, shadowFor);
      return;
    }
    ctx.save();
    ctx.globalAlpha *= s.scriptBgOpacity / 100;
    const g = drawBigWord(ctx, W, H, u, k, t, line, s, style, ink, vis, st, stretching, shadowFor);
    ctx.restore();
    if (g) drawScript(ctx, W, g, s, style, vis.part, scriptCol, stretching && vis.word === 0 ? st : null);
    return;
  }
  drawNormalLine(ctx, W, H, u, k, t, line, s, style, ink, vis, st, stretching, shadowFor);
}

type Op2Vis = ReturnType<typeof op2Visible>;
type ShadowFor = (key: string) => { r: ResolvedTextShadow; key: string } | null;

/** v16 Script overlay: the word (as far as it is sung) in Italianno, centred over the block word. */
function drawScript(
  ctx: CanvasRenderingContext2D,
  W: number,
  g: { baseline: number; cap: number },
  s: Ourplaylist2Settings,
  style: LyricStyleConfig,
  part: string,
  color: string,
  st: { sx: number; sy: number } | null
): void {
  const text = shown(part, 'none', style);
  if (!text) return;
  const geo = op2ScriptGeom(ctx, W, g, s, text);
  ctx.save();
  const cy = g.baseline - g.cap / 2;
  if (st) {
    // the first-word stretch (big words with "Also on big words"): the same scale, same centre
    ctx.translate(W / 2, cy);
    ctx.scale(st.sx, st.sy);
    ctx.translate(-W / 2, -cy);
  }
  ctx.translate(geo.cx, geo.cy);
  if (s.scriptRotate) ctx.rotate((s.scriptRotate * Math.PI) / 180);
  ctx.font = geo.font;
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(text, 0, geo.baselineDy);
  ctx.restore();
}

/** Script size and place: centred on the block word's cap middle (+ the nudge), never wider than the frame. */
export function op2ScriptGeom(ctx: CanvasRenderingContext2D, W: number, g: { baseline: number; cap: number }, s: Ourplaylist2Settings, text: string) {
  // Italianno's x-height is ~0.24 em and its capitals ~0.5 em: 1.25 caps of the block word keeps the
  // script as tall as the block word's middle, like a signature across it
  let px = g.cap * 1.25 * (s.scriptSize / 100);
  const fontAt = (p: number) => `400 ${p.toFixed(2)}px ${OP2_SCRIPT_STACK}`;
  const w = measure(ctx, fontAt(px), text);
  const maxW = W * 0.94;
  if (w > maxW) px *= maxW / w;
  return {
    font: fontAt(px),
    px,
    cx: W / 2 + (s.scriptOffsetX / 100) * g.cap,
    cy: g.baseline - g.cap / 2 + (s.scriptOffsetY / 100) * g.cap,
    // the script's visual middle (between x-height and baseline, ~0.15 em up) on the centre point
    baselineDy: px * 0.15,
  };
}

// ---- v20: big word layout (block face or a Random font face; Text spacing) ---------------------------

/** The frame being drawn: its plan and its Random font picks (set once per frame). */
let framePlan: Op2Plan | null = null;

// ---- 2026-12-29 Text size alternator (sizeAlternator.ts, like ilham v5) ---------------------------------

const ALT_LINE_TIMES = new WeakMap<Op2Line, { every: SizeAltEvery; times: number[] }>();
const ALT_SONG_TIMES = new WeakMap<Op2Plan, { every: SizeAltEvery; big: boolean | 'both'; times: number[] }>();
/** While set (the closing bars' boxes), every size is the biggest one. */
let altForceMax = false;

function op2AltLineTimes(line: Op2Line, every: SizeAltEvery): number[] {
  const hit = ALT_LINE_TIMES.get(line);
  if (hit && hit.every === every) return hit.times;
  const times = sizeAltStepTimes(line.steps, every);
  ALT_LINE_TIMES.set(line, { every, times });
  return times;
}

/** Every switch time of the video on one layer (big screens / normal lines), sorted (pattern carrying on). */
function op2AltSongTimes(plan: Op2Plan | null, every: SizeAltEvery, big: boolean | 'both'): number[] | null {
  if (!plan) return null;
  const hit = ALT_SONG_TIMES.get(plan);
  if (hit && hit.every === every && hit.big === big) return hit.times;
  const all: number[] = [];
  for (const l of plan.lines) if (big === 'both' || l.big === big) all.push(...op2AltLineTimes(l, every));
  all.sort((a, b) => a - b);
  ALT_SONG_TIMES.set(plan, { every, big, times: all });
  return all;
}

/**
 * The text size alternator's size multiplier for a line / big screen: `at` = a time (the size then),
 * 'max' = the biggest size (what is placed round the text keeps clear of it), 'final' = the size
 * after its last step (the Word explode letters start from there). natW x natH is the text at its own
 * fitted size (the whole line / word); v2: the normal steps stay exactly 1, only the big steps grow,
 * capped to maxW x maxH (sizeAltFitted).
 */
function op2AltMul(layer: 'normal' | 'big', line: Op2Line, s: Ourplaylist2Settings, at: number | 'max' | 'final', natW: number, maxW: number, natH: number, maxH: number): number {
  const a = s.sizeAlt;
  // Apply to: only the chosen layer (normal lines or big words); the other keeps its own size exactly
  if (!sizeAltOnLayer(a, layer === 'big')) return 1;
  const fit = (raw: number) => sizeAltFitted(a, raw, natW, maxW, natH, maxH);
  if (at === 'max' || altForceMax || (typeof at === 'number' && !Number.isFinite(at))) return fit(sizeAltMax(a));
  const lt = op2AltLineTimes(line, a.every);
  const song = a.restart === 'never' ? op2AltSongTimes(framePlan, a.every, a.target === 'both' ? 'both' : layer === 'big') : null;
  return fit(at === 'final' ? sizeAltFinalScale(a, lt, song) : sizeAltScale(a, lt, song, at));
}

/** A big layout scaled about the frame's middle (font, sizes, ink box, spacing). */
function scaleBigLayout(L: BigLayout, m: number, H: number): BigLayout {
  const y = (v: number) => H / 2 + (v - H / 2) * m;
  const px = L.px * m;
  return { ...L, font: L.font.replace(/(\d+(?:\.\d+)?)px/, `${px.toFixed(2)}px`), px, cap: L.cap * m, baseline: y(L.baseline), top: y(L.top), bottom: y(L.bottom), padX: L.padX * m, ls: L.ls * m };
}
/** The frame's background and text colours (Line sweep 'auto' colours). */
let frameBg = '#000000';
let frameInk = '#FFFFFF';
let frameFonts: Map<string, string> = new Map();

const fontPx = (font: string) => parseFloat(font.split(' ')[1]);
interface InkEm {
  asc: number;
  desc: number;
}
const inkCache = new Map<string, InkEm>();
/** Ink extent of `text` above / below the baseline, per px of font size (cached once the face is loaded). */
function inkEm(ctx: CanvasRenderingContext2D, font: string, text: string): InkEm {
  const key = `${font}|${text}`;
  const hit = inkCache.get(key);
  if (hit) return hit;
  if (inkCache.size > 600) inkCache.clear();
  ctx.save();
  ctx.font = font;
  const m = ctx.measureText(text) as TextMetrics;
  ctx.restore();
  const px = fontPx(font) || 100;
  const asc = Number.isFinite(m.actualBoundingBoxAscent) && m.actualBoundingBoxAscent > 0 ? m.actualBoundingBoxAscent / px : 0.7;
  const desc = Number.isFinite(m.actualBoundingBoxDescent) ? Math.max(0, m.actualBoundingBoxDescent) / px : 0.2;
  const v = { asc, desc };
  if (canvasFontReady(font)) inkCache.set(key, v);
  return v;
}

const kickedFonts = new Map<string, number>();
const FONT_RETRY_COOLDOWN_MS = 10_000;
/**
 * Starts loading an elegant face the first time a word needs it (v21: registered on demand, so only
 * the selected faces that are really drawn are fetched); the preview repaints when it arrives.
 */
function kickFont(id: string, load: string): void {
  if (typeof document === 'undefined' || canvasFontReady(load)) return;
  const now = Date.now();
  const nextAllowed = kickedFonts.get(id);
  if (nextAllowed !== undefined && now < nextAllowed) return;
  // Mark as in-flight with a far-future timestamp until resolved
  kickedFonts.set(id, Number.POSITIVE_INFINITY);
  void op2EnsureFont(id).then((ok) => {
    if (!ok) {
      kickedFonts.set(id, Date.now() + FONT_RETRY_COOLDOWN_MS);
      return;
    }
    inkCache.clear();
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('cadence-art-ready'));
  });
}

interface BigLayout {
  font: string;
  sq: number;
  px: number;
  /** Cap height (block face) / the word's ink ascent (elegant face), px. */
  cap: number;
  baseline: number;
  /** Ink box top / bottom, px. */
  top: number;
  bottom: number;
  /** Side padding of the text box, px. */
  padX: number;
  /** The whole word and the part shown so far, as drawn (case, censor). */
  full: string;
  part: string;
  /** Any raw text in this word's case. */
  caseOf: (raw: string) => string;
  /** Letter spacing now, px (0 = the font's own). */
  ls: number;
  elegant: boolean;
}

/**
 * Big word `w` of `line`: its face (the big-word face, or the Random font face picked for it), size,
 * place and letter spacing at `t` ('peak' = the widest it gets). The size is fixed for the whole word
 * (it fits the frame at its widest spacing), so the letters open / close without the word resizing.
 */
function bigLayout(ctx: CanvasRenderingContext2D, W: number, H: number, u: number, line: Op2Line, w: number, s: Ourplaylist2Settings, style: LyricStyleConfig, t: number | 'peak', partRaw?: string): BigLayout {
  const L = bigLayoutBase(ctx, W, H, u, line, w, s, style, t, partRaw);
  if (!sizeAltOnLayer(s.sizeAlt, true)) return L;
  // Text size alternator: the big word small / big on each typed step, its big size fitted in the frame
  const m = op2AltMul('big', line, s, t === 'peak' ? 'max' : t, spacedWidth(ctx, L, L.full) + L.padX * 1.2, W * 0.96, L.bottom - L.top, H * 0.9);
  return m === 1 ? L : scaleBigLayout(L, m, H);
}

function bigLayoutBase(ctx: CanvasRenderingContext2D, W: number, H: number, u: number, line: Op2Line, w: number, s: Ourplaylist2Settings, style: LyricStyleConfig, t: number | 'peak', partRaw?: string): BigLayout {
  const maxW = W * OP2_MAX_W;
  const raw = line.words[w] ?? partRaw ?? '';
  const fid = frameFonts.get(`${line.index}:${w}`);
  const ef = fid ? op2ElegantFont(fid) : undefined;
  // v22: the big words' own letter case; a changed word's face uses its own case ('same' = as the big
  // word). Two faces (v22b): each face has its own case (Face A / Face B), else the shared one.
  const caseOf = (x: string) => (ef && fid ? shown(op2FaceWordText(x, fid, s, op2BigShown(x, s, style)), 'none', style) : op2BigShown(x, s, style));
  const full = caseOf(raw);
  const part = partRaw === undefined ? full : caseOf(partRaw);
  const spaced = !ef?.connected;
  const emPeak = spaced ? op2SpacingPeakEm(s) : 0;
  const emNow = !spaced ? 0 : t === 'peak' ? emPeak : op2SpacingEm(line, w, t, s);
  const gaps = Math.max(0, Array.from(full).length - 1);
  if (ef) {
    kickFont(ef.id, ef.load);
    const fontAt = (p: number) => `${ef.weight} ${p.toFixed(2)}px ${ef.stack}`;
    const f100 = fontAt(100);
    // x-height of the face (per px) sets the size: lower-case script letters as tall as 62 % of a block
    // big word's capitals (x the face's size: Two faces give Face A / Face B their own, else Font size),
    // then the word fits the width and height of the frame
    const xh = Math.max(0.15, inkEm(ctx, f100, 'x').asc);
    const ink = inkEm(ctx, f100, full);
    const capBlock = OP2_BIG_CAP * u * (s.bigSize / 100);
    const wEm = measure(ctx, f100, full) / 100 + emPeak * gaps;
    const hEm = Math.max(0.2, ink.asc + ink.desc);
    const px = Math.min((capBlock * 0.62 * (op2FaceSizeOf(fid, s) / 100)) / xh, (maxW * 0.96) / Math.max(1e-3, wEm), (H * 0.8) / hEm);
    const baseline = H / 2 + ((ink.asc - ink.desc) / 2) * px;
    return { font: fontAt(px), sq: 1, px, cap: ink.asc * px, baseline, top: baseline - ink.asc * px - px * 0.06, bottom: baseline + ink.desc * px + px * 0.06, padX: px * 0.22, full, part, caseOf, ls: emNow * px, elegant: true };
  }
  // 2026-12-29 Big words font 'Same as normal words': the big words in the Normal words font's face
  const face = s.bigFont === OP2_BIG_FONT_SAME ? lineFont(ctx, style, s) : opBigFace(ctx, s.bigFont);
  let cap = OP2_BIG_CAP * u * (s.bigSize / 100);
  let px = cap / face.cap;
  const sq = face.squeeze * (s.bigSqueeze / 100);
  const fontAt = (p: number) => `${face.weight} ${p.toFixed(2)}px ${face.stack}`;
  const fw = measure(ctx, fontAt(px), full) * sq + emPeak * px * gaps;
  if (fw > maxW) {
    const f = maxW / fw;
    px *= f;
    cap *= f;
  }
  const baseline = H / 2 + cap / 2;
  return { font: fontAt(px), sq, px, cap, baseline, top: baseline - cap * 1.12, bottom: baseline + px * 0.08, padX: px * 0.1, full, part, caseOf, ls: emNow * px, elegant: false };
}

/** Width of `text` (already cased) in a big layout, spacing included. */
function spacedWidth(ctx: CanvasRenderingContext2D, L: BigLayout, text: string): number {
  const n = Array.from(text).length;
  return measure(ctx, L.font, text) * L.sq + L.ls * Math.max(0, n - 1);
}

/** Glyph offsets of `text` in a big layout when it is spaced (none at the font's own spacing). */
function glyphsOf(ctx: CanvasRenderingContext2D, L: BigLayout, text: string): Run['glyphs'] {
  if (Math.abs(L.ls) < 0.005) return undefined;
  const chars = Array.from(text);
  const offs = op2SpacedOffsets(chars, (p) => (p ? measure(ctx, L.font, p) : 0), L.sq, L.ls);
  return chars.map((ch, i) => ({ ch, dx: offs[i] }));
}

/** The big word (block letters, or a Random font face), with its fill-in, spacing and sweep. Returns its baseline and cap height. */
function drawBigWord(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  u: number,
  k: number,
  t: number,
  line: Op2Line,
  s: Ourplaylist2Settings,
  style: LyricStyleConfig,
  ink: string,
  vis: Op2Vis,
  st: { sx: number; sy: number },
  stretching: boolean,
  shadowFor: ShadowFor
): { baseline: number; cap: number } | null {
  let L = bigLayout(ctx, W, H, u, line, vis.word, s, style, t, vis.part);
  // v23 Big-word zoom burst (reference clip 1000043261): the word comes in huge and settles to its size
  const zm = op2ZoomAt(line, vis.word, t, s);
  if (zm !== 1) L = scaleBigLayout(L, zm, H);
  const { font, sq, px, cap, baseline, full, part } = L;
  const lsKey = L.ls ? `|ls${L.ls.toFixed(2)}` : '';
  const sweep = op2SweepAt(t, framePlan ? op2SweepWindow(framePlan, line, vis.word, s) : null);
  if (s.fillOn) {
    // fill-in: the whole word is up (outlined / dim) and fills in as it is sung ("SHA" filled, then "DOW")
    const fullW = spacedWidth(ctx, L, full);
    const x = W / 2 - fullW / 2;
    const run: Run = { text: full, x, glyphs: glyphsOf(ctx, L, full), w: fullW };
    // v13 (2026-12-23 fix): the fill follows the word's own reveal steps (op2FillProgress): plain
    // words are full at once, the filled part only grows, and a finished word stays full
    const fp = op2FillProgress(line, vis.word, t, s.fillMode);
    const widthOf = (p: string) => {
      if (!p) return 0;
      const c = L.caseOf(p);
      return Math.min(fullW, measure(ctx, font, c) * sq + L.ls * Array.from(c).length);
    };
    const fromW = 0;
    const toW = fp.prefix === null ? fullW : widthOf(fp.prefix) + (fp.next !== null ? (widthOf(fp.next) - widthOf(fp.prefix)) * fp.p : 0);
    const fillsAll = fromW <= 0.5 && toW >= fullW - 0.5;
    const fillCol = s.fillColorMode === 'custom' ? s.fillColor : ink;
    const box = { x0: x - L.padX, x1: x + fullW + L.padX, top: L.top, bottom: L.bottom };
    const paint = (target: Target, ox: number, oy: number) => {
      target.font = font;
      target.textAlign = 'left';
      target.textBaseline = 'alphabetic';
      if (!fillsAll) {
        target.save();
        if (s.fillUnfilled === 'dim') {
          target.globalAlpha *= 0.3;
          target.fillStyle = ink;
          drawRunText(target, run, sq, baseline, ox, oy);
        } else {
          target.strokeStyle = ink;
          target.lineJoin = 'round';
          // the squeeze thins vertical strokes; widen the pen to keep the outline even-ish
          target.lineWidth = Math.max(1, cap * 0.022) / Math.sqrt(sq);
          drawRunText(target, run, sq, baseline, ox, oy, true);
        }
        target.restore();
      }
      if (toW - fromW > 0.5) {
        // the filled span (open to the word's edge at either end so the glyph overhang is kept)
        const left = fromW <= 0.5 ? box.x0 - 2 : x + fromW;
        const right = toW >= fullW - 0.5 ? box.x1 + 2 : x + toW;
        target.save();
        target.setTransform(1, 0, 0, 1, ox, oy);
        target.beginPath();
        target.rect(left, box.top - 2, right - left, box.bottom - box.top + 4);
        target.clip();
        target.fillStyle = fillCol;
        drawRunText(target, run, sq, baseline, ox, oy);
        target.restore();
      }
    };
    drawTextLayer(ctx, W, H, box, s.grunge, k, s.seed, line.index, paint, shadowFor(['fill', full, font, x.toFixed(1), baseline.toFixed(1), toW.toFixed(1), s.fillUnfilled].join('|') + lsKey));
    if (sweep) drawSweep(ctx, W, H, box, paint, cap, sweep, s, true);
    fxCapture?.push({ text: full, x, w: fullW, baseline, cap, font, sq, ls: L.ls, word: vis.word });
    return { baseline, cap };
  }
  const pw = spacedWidth(ctx, L, part);
  const x = W / 2 - pw / 2;
  const run: Run = { text: part, x, glyphs: glyphsOf(ctx, L, part), w: pw };
  const bigBox = { x0: x - L.padX, x1: x + pw + L.padX, top: L.top, bottom: L.bottom };
  const stretched = stretching && vis.word === 0;
  const paint = stretched ? paintStretched([run], font, sq, baseline, ink, baseline - cap / 2, st) : paintRuns([run], font, sq, baseline, ink);
  drawTextLayer(
    ctx, W, H,
    stretched ? stretchBox(bigBox, W / 2, baseline - cap / 2, st) : bigBox,
    s.grunge, k, s.seed, line.index,
    paint,
    shadowFor(['big', part, font, x.toFixed(1), baseline.toFixed(1), vis.word === 0 ? `${st.sx.toFixed(3)},${st.sy.toFixed(3)}` : ''].join('|') + lsKey)
  );
  if (sweep && !stretched) drawSweep(ctx, W, H, bigBox, paint, cap, sweep, s, true);
  fxCapture?.push({ text: part, x, w: pw, baseline, cap, font, sq, ls: L.ls, word: vis.word, ...(stretched ? { st: { sx: st.sx, sy: st.sy, cx: x + pw / 2, cy: baseline - cap / 2 } } : {}) });
  return { baseline, cap };
}

// ---- v20 / v21: Line sweep (inside the letters only) ---------------------------------------------------

/** Stops across each half of the band's gradient (the core's edges get their own stops). */
const SWEEP_STOPS = 40;
const sweepGradients = new Map<string, CanvasGradient>();
/**
 * The band (bright core + deep soft glow) as one linear gradient across it (-half .. +half), built once
 * per look, size and colour and reused every frame: it is laid on a rectangle turned to the tilt, so
 * it is anti-aliased at any angle and sub-pixel positioned, and nothing is blurred at draw time.
 */
function sweepGradient(c: Target, half: number, coreFrac: number, glow01: number, color: string): CanvasGradient | null {
  const key = `${half.toFixed(2)}|${coreFrac.toFixed(4)}|${glow01.toFixed(2)}|${color}`;
  const hit = sweepGradients.get(key);
  if (hit) return hit;
  if (typeof c.createLinearGradient !== 'function') return null;
  const g = c.createLinearGradient(-half, 0, half, 0);
  if (!g || typeof g.addColorStop !== 'function') return null;
  const [r, gg, b] = hexRgb(color);
  const edge = Math.min(0.5, 1 / Math.max(2, half));
  const us = new Set<number>([0, coreFrac, Math.min(1, coreFrac + edge), 1]);
  // denser near the core (the bloom), sparser in the tail
  for (let i = 0; i <= SWEEP_STOPS; i++) us.add(coreFrac + (1 - coreFrac) * Math.pow(i / SWEEP_STOPS, 1.6));
  const list = [...us].filter((u) => u >= 0 && u <= 1).sort((x, y) => x - y);
  const alphaAt = (u: number) => (u <= coreFrac ? 1 : Math.max(op2SweepProfile(u, coreFrac, glow01, 1e9), u < coreFrac + edge ? 1 - (u - coreFrac) / edge : 0));
  for (const u of list) {
    const a = alphaAt(u).toFixed(4);
    g.addColorStop(0.5 + u / 2, `rgba(${r},${gg},${b},${a})`);
    g.addColorStop(0.5 - u / 2, `rgba(${r},${gg},${b},${a})`);
  }
  if (sweepGradients.size > 24) sweepGradients.delete(sweepGradients.keys().next().value as string);
  sweepGradients.set(key, g);
  return g;
}

/**
 * The sweep over a text box, INSIDE the letters only: the text is repainted into a small layer the
 * size of the band's reach, the band is laid on it with source-in (so it exists only where the glyphs
 * are), and the layer is composited over the frame. Nothing is drawn outside the letters.
 */
function drawSweep(ctx: CanvasRenderingContext2D, W: number, H: number, box: { x0: number; x1: number; top: number; bottom: number }, paint: (target: Target, ox: number, oy: number) => void, cap: number, at: { p: number; a: number }, s: Ourplaylist2Settings, big = false): void {
  const alpha = at.a * (s.sweepOpacity / 100) * ctx.globalAlpha;
  if (alpha <= 0.004) return;
  const bar = op2SweepBar(cap, s, big);
  const h = Math.max(1, box.bottom - box.top);
  const ang = (s.sweepAngle * Math.PI) / 180;
  const cos = Math.cos(ang);
  const sin = Math.sin(ang);
  const halfX = bar.half / Math.max(0.3, cos);
  const xc = op2SweepX(at.p, box.x0, box.x1, h, halfX, s.sweepAngle, s.sweepReverse);
  const cy = (box.top + box.bottom) / 2;
  const len = h / Math.max(0.3, cos) + 2 * bar.half * Math.abs(sin) + 4;
  const glow01 = s.sweepGlow / 100;
  const color = op2SweepColor(s, frameInk, frameBg);
  const coreFrac = bar.core / 2 / bar.half;
  const reach = halfX + Math.abs(Math.tan(ang)) * (h / 2) + 2;
  // the layer: the band's reach, inside the text box (and the frame)
  const rx0 = Math.max(0, Math.floor(Math.max(box.x0 - 2, xc - reach)));
  const rx1 = Math.min(W, Math.ceil(Math.min(box.x1 + 2, xc + reach)));
  const ry0 = Math.max(0, Math.floor(box.top - 2));
  const ry1 = Math.min(H, Math.ceil(box.bottom + 2));
  if (rx1 <= rx0 || ry1 <= ry0) return;
  const rw = rx1 - rx0;
  const rh = ry1 - ry0;
  // the band layer's size in 64 px steps: the band's box moves by a pixel every frame, and resizing a
  // canvas every frame reallocates it (slow on phones); only the rw x rh corner is used
  const layer = scratchCanvas('op2-sweep', Math.ceil(rw / 64) * 64, Math.ceil(rh / 64) * 64);
  if (!layer) return;
  const lc = layer.ctx;
  const g = sweepGradient(lc, bar.half, coreFrac, glow01, color);
  if (!g) return;
  lc.save();
  lc.setTransform(1, 0, 0, 1, 0, 0);
  lc.globalAlpha = 1;
  lc.globalCompositeOperation = 'source-over';
  lc.clearRect(0, 0, rw + 1, rh + 1);
  // the glyphs (the mask)
  paint(lc, -rx0, -ry0);
  // the band, kept only where the glyphs are
  lc.globalCompositeOperation = 'source-in';
  lc.globalAlpha = 1;
  lc.setTransform(cos, sin, -sin, cos, xc - rx0, cy - ry0);
  lc.fillStyle = g;
  lc.fillRect(-bar.half, -len / 2, bar.half * 2, len);
  lc.restore();
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = alpha;
  ctx.globalCompositeOperation = 'source-over';
  ctx.drawImage(layer.canvas as CanvasImageSource, 0, 0, rw, rh, rx0, ry0, rw, rh);
  ctx.restore();
}

/**
 * v23 Ghost big word (reference clip 1000043260): the word being typed again in huge dim block
 * letters behind the line. Its cap height is ghostSize % of the frame height, its letter case
 * ghostCase, its opacity ghostOpacity % (multiplied by the line's own alpha), in the text colour.
 * Fitted to the frame's width when it is wider than the frame.
 */
function drawGhostWord(ctx: CanvasRenderingContext2D, W: number, H: number, s: Ourplaylist2Settings, style: LyricStyleConfig, line: Op2Line, w: number, ink: string): void {
  const raw = line.words[w] ?? '';
  if (!raw) return;
  const text = shown(op2CaseText(raw, s.ghostCase), 'none', style);
  if (!text) return;
  const face = s.bigFont === OP2_BIG_FONT_SAME ? lineFont(ctx, style, s) : opBigFace(ctx, s.bigFont);
  let cap = H * (s.ghostSize / 100);
  let px = cap / face.cap;
  const sq = face.squeeze * (s.bigSqueeze / 100);
  const fontAt = (p: number) => `${face.weight} ${p.toFixed(2)}px ${face.stack}`;
  const tw = measure(ctx, fontAt(px), text) * sq;
  const maxW = W * 0.94;
  if (tw > maxW) {
    const f = maxW / tw;
    px *= f;
    cap *= f;
  }
  ctx.save();
  ctx.globalAlpha *= s.ghostOpacity / 100;
  ctx.fillStyle = ink;
  ctx.font = fontAt(px);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.translate(W / 2, H / 2 + cap / 2);
  ctx.scale(sq, 1);
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

/** A normal line (words so far, centred). */
function drawNormalLine(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  u: number,
  k: number,
  t: number,
  line: Op2Line,
  s: Ourplaylist2Settings,
  style: LyricStyleConfig,
  ink: string,
  vis: Op2Vis,
  st: { sx: number; sy: number },
  stretching: boolean,
  shadowFor: ShadowFor
): void {
  const maxW = W * OP2_MAX_W;
  // v23 Ghost big word: the word being typed in huge dim letters behind the line
  if (s.ghostOn && op2GhostApplies(line, vis.word, s)) drawGhostWord(ctx, W, H, s, style, line, vis.word, ink);

  // normal line: words so far, centred (re-centred as it grows), size fixed by the whole line
  const lf = lineFont(ctx, style, s);
  // normal words: lower case by default, the first letter of the line too (no auto capital)
  const words = line.words.map((w) => op2LineShown(w, s, style));
  let cap = OP2_LINE_CAP * u * (s.lineSize / 100);
  let px = cap / lf.cap;
  const sq = lf.squeeze * (s.lineSqueeze / 100);
  let font = `${lf.weight} ${px.toFixed(2)}px ${lf.stack}`;
  const pxOf = (f: string) => parseFloat(f.replace(/^\d+\s+/, ''));
  const spaceOf = (f: string) => op2WordGap(measure(ctx, f, ' '), pxOf(f), s.wordSpace);
  // v23 pattern: Text spacing can open normal words too (kind Normal words / Both); each word's
  // letters spread by op2SpacingEm (the same easing and timing as big words), the line laid out for
  // the widest spacing so it never re-centres while the letters move
  const spPeak = op2SpacingPeakEm(s);
  const spApplies = (i: number) => spPeak > 0 && op2SpacingApplies(line, i, s);
  const spPeakPx = (f: string, i: number, ws: string[]) => (spApplies(i) ? spPeak * pxOf(f) * Math.max(0, Array.from(ws[i] ?? '').length - 1) : 0);
  const widthOf = (f: string, ws: string[]) => {
    let w = 0;
    ws.forEach((x, i) => {
      w += measure(ctx, f, x) + (i ? spaceOf(f) : 0) + spPeakPx(f, i, ws);
    });
    return w * sq;
  };
  const fullW = widthOf(font, words);
  const lineMaxW = W * OP2_LINE_MAX_W;
  if (fullW > lineMaxW) {
    const f = lineMaxW / fullW;
    px *= f;
    cap *= f;
    font = `${lf.weight} ${px.toFixed(2)}px ${lf.stack}`;
  }
  // Text size alternator: the whole line small / big on each typed step (about the frame's middle, like
  // ilham v5's block), its big size fitted in the frame
  const am = op2AltMul('normal', line, s, t, Math.min(fullW, lineMaxW), W * OP2_MAX_W, cap * 1.4, H * 0.9);
  if (am !== 1) {
    px *= am;
    cap *= am;
    font = `${lf.weight} ${px.toFixed(2)}px ${lf.stack}`;
  }
  const shownWords = words.slice(0, vis.word);
  shownWords.push(op2LineShown(vis.part, s, style));
  const visW = widthOf(font, shownWords);
  const x0 = W / 2 - visW / 2;
  const baseline = H / 2 + cap / 2;
  const runs: Run[] = [];
  let x = x0;
  const sp = spaceOf(font) * sq;
  // v20 Fade in text: on every Nth normal line each word fades (and rises a touch) in as it shows
  const fading = framePlan !== null && op2FadeApplies(framePlan, line, s);
  const runLs: number[] = [];
  shownWords.forEach((w, i) => {
    if (i) x += sp;
    const run: Run = { text: w, x };
    const lsNow = spApplies(i) ? op2SpacingEm(line, i, t, s) * px : 0;
    if (Math.abs(lsNow) >= 0.005) {
      const chars = Array.from(w);
      const offs = op2SpacedOffsets(chars, (q) => (q ? measure(ctx, font, q) : 0), sq, lsNow);
      run.glyphs = chars.map((ch, j) => ({ ch, dx: offs[j] }));
    }
    if (fading) {
      const f = op2FadeAt(line, i, t, s, cap);
      if (f.a < 1) {
        run.alpha = f.a;
        run.dy = -f.dy;
      }
    }
    runs.push(run);
    runLs.push(lsNow);
    x += measure(ctx, font, w) * sq + lsNow * Math.max(0, Array.from(w).length - 1);
  });
  const fadeKey = fading ? runs.map((r) => (r.alpha === undefined ? '' : `${r.alpha.toFixed(2)}/${(r.dy ?? 0).toFixed(1)}`)).join(',') : '';
  const lineBox = { x0: x0 - px * 0.1, x1: x0 + visW + px * 0.1, top: baseline - px * 0.95, bottom: baseline + px * 0.3 };
  const sweep = op2SweepAt(t, framePlan ? op2SweepWindow(framePlan, line, null, s) : null);
  if (fxCapture)
    runs.forEach((r, i) => {
      const lsI = runLs[i] ?? 0;
      const w = measure(ctx, font, r.text) * sq + lsI * Math.max(0, Array.from(r.text).length - 1);
      // the first word lands stretched (paintStretched: about its own centre and the line's mid-cap)
      const st0 = stretching && i === 0 ? { st: { sx: st.sx, sy: st.sy, cx: r.x + w / 2, cy: baseline - cap / 2 } } : {};
      fxCapture!.push({ text: r.text, x: r.x, w, baseline, cap, font, sq, ls: lsI, word: i, ...st0 });
    });
  if (stretching && runs.length) {
    // only the first word stretches; any word already in with it stays as it is
    const r0 = runs[0];
    const w0 = measure(ctx, font, r0.text) * sq + (runLs[0] ?? 0) * Math.max(0, Array.from(r0.text).length - 1);
    const cy = baseline - cap / 2;
    const box0 = stretchBox({ x0: r0.x - px * 0.1, x1: r0.x + w0 + px * 0.1, top: lineBox.top, bottom: lineBox.bottom }, r0.x + w0 / 2, cy, st);
    const box = { x0: Math.min(lineBox.x0, box0.x0), x1: Math.max(lineBox.x1, box0.x1), top: Math.min(lineBox.top, box0.top), bottom: Math.max(lineBox.bottom, box0.bottom) };
    const rest = paintRuns(runs.slice(1), font, sq, baseline, ink);
    const first = paintStretched([r0], font, sq, baseline, ink, cy, st);
    drawTextLayer(ctx, W, H, box, s.grunge, k, s.seed, line.index, (target, ox, oy) => {
      first(target, ox, oy);
      rest(target, ox, oy);
    }, shadowFor(['line', runs.map((r) => `${r.text}@${r.x.toFixed(1)}`).join(' '), font, baseline.toFixed(1), `${st.sx.toFixed(3)},${st.sy.toFixed(3)}`, fadeKey].join('|')));
  } else {
    const paint = paintRuns(runs, font, sq, baseline, ink);
    drawTextLayer(ctx, W, H, lineBox, s.grunge, k, s.seed, line.index, paint, shadowFor(['line', runs.map((r) => `${r.text}@${r.x.toFixed(1)}`).join(' '), font, baseline.toFixed(1), fadeKey].join('|')));
    // v20 Line sweep: once the line is complete, a light bar sweeps across it
    if (sweep) drawSweep(ctx, W, H, lineBox, paint, cap, sweep, s);
  }
}

// ---- v14: watermarks (Watermark v1 / v2 on normal lines and / or big words) ------------------------

/** The side / corner symbols' state at `t`: the text box they keep clear of and which corners show. */
function decoState(ctx: CanvasRenderingContext2D, W: number, H: number, u: number, plan: Op2Plan, s: Ourplaylist2Settings, style: LyricStyleConfig, t: number) {
  // the symbols keep clear of the whole line's text box (the line on screen, else the last / first
  // one): stable for a whole line, so they never pulse while its words come in
  const line = op2LineAt(plan, t);
  const boxLine = line ?? plan.lines[Math.max(0, op2LastLineAt(plan, t))] ?? null;
  const avoid = s.decoOn && boxLine ? lineTextBox(ctx, W, H, u, boxLine, s, style) : null;
  const decoIdx = op2DecoIndex(plan, t, s.decoSwitchOn);
  return { avoid, decoIdx };
}

/** What a watermark shown from `t` must stay off: the corner symbols then on screen and the spinning star (full size). */
function keepOffAt(ctx: CanvasRenderingContext2D, W: number, H: number, u: number, plan: Op2Plan, s: Ourplaylist2Settings, style: LyricStyleConfig, t: number): Op2Box[] {
  const out: Op2Box[] = [];
  if (s.decoOn) {
    const { avoid, decoIdx } = decoState(ctx, W, H, u, plan, s, style, t);
    const r = opDecoRadius(s, W, H, u, OP_DECO_R);
    for (const c of opDecoCorners(s.decoMode, s.decoPair, decoIdx)) {
      const at = opDecoPlaceFor(s, c, W, H, u, r, avoid);
      const [nx, ny] = opDecoNudge(c, s.decoOffsetX, s.decoOffsetY, W, H);
      const rr = at.r * 1.12;
      out.push({ x0: at.x + nx - rr, y0: at.y + ny - rr, x1: at.x + nx + rr, y1: at.y + ny + rr });
    }
  }
  if (s.symbol) {
    const st = starGeom(W, H, u, s, 1);
    const rr = st.r * 1.15;
    out.push({ x0: st.cx - rr, y0: st.cy - rr, x1: st.cx + rr, y1: st.cy + rr });
  }
  return out;
}

const fin = (v: number, d: number) => (Number.isFinite(v) && v > 0 ? v : d);

/** A finished big word as drawLine draws it: left / right, cap top, baseline, ink bottom, cap height. */
function bigWordGeom(ctx: CanvasRenderingContext2D, W: number, H: number, u: number, line: Op2Line, w: number, s: Ourplaylist2Settings, style: LyricStyleConfig) {
  let lastPart = line.words[w] ?? '';
  for (const st of line.steps) if (st.w === w) lastPart = st.part;
  // the word as it ends (v20: in its Random font face, at its final spacing)
  const L = bigLayout(ctx, W, H, u, line, w, s, style, Number.POSITIVE_INFINITY, lastPart);
  const text = s.fillOn ? L.full : L.part;
  const tw = spacedWidth(ctx, L, text);
  ctx.save();
  ctx.font = L.font;
  const tm = ctx.measureText(text) as TextMetrics;
  ctx.restore();
  const x0 = W / 2 - tw / 2;
  const bottom = L.elegant ? L.bottom : L.baseline + Math.max(0, Math.min(L.px * 0.3, fin(tm.actualBoundingBoxDescent, 0)));
  return { x0, x1: x0 + tw, top: L.baseline - L.cap, baseline: L.baseline, bottom, cap: L.cap, fonts: [L.font] };
}

/** A finished normal line as drawLine draws it, with its real ink box. */
function normalLineGeom(ctx: CanvasRenderingContext2D, W: number, H: number, u: number, line: Op2Line, s: Ourplaylist2Settings, style: LyricStyleConfig) {
  const lf = lineFont(ctx, style, s);
  const words = line.words.map((w) => op2LineShown(w, s, style));
  const last = line.steps[line.steps.length - 1];
  if (last) words[last.w] = op2LineShown(last.part, s, style);
  let cap = OP2_LINE_CAP * u * (s.lineSize / 100);
  let px = cap / lf.cap;
  const sq = lf.squeeze * (s.lineSqueeze / 100);
  let font = `${lf.weight} ${px.toFixed(2)}px ${lf.stack}`;
  const emPeakN = op2SpacingPeakEm(s);
  const widthOf = (f: string, p: number) => {
    const sp = op2WordGap(measure(ctx, f, ' '), p, s.wordSpace);
    let w = 0;
    words.forEach((x, i) => {
      w += measure(ctx, f, x) + (i ? sp : 0);
      // v23 Text spacing on normal words: the box covers the widest spacing
      if (emPeakN > 0 && op2SpacingApplies(line, i, s)) w += emPeakN * p * Math.max(0, Array.from(x).length - 1);
    });
    return w * sq;
  };
  const fullW = widthOf(font, px);
  if (fullW > W * OP2_LINE_MAX_W) {
    const f = (W * OP2_LINE_MAX_W) / fullW;
    px *= f;
    cap *= f;
    font = `${lf.weight} ${px.toFixed(2)}px ${lf.stack}`;
  }
  // Text size alternator: watermarks keep clear of the biggest size
  const am = op2AltMul('normal', line, s, 'max', Math.min(fullW, W * OP2_LINE_MAX_W), W * OP2_MAX_W, cap * 1.4, H * 0.9);
  if (am !== 1) {
    px *= am;
    cap *= am;
    font = `${lf.weight} ${px.toFixed(2)}px ${lf.stack}`;
  }
  const visW = widthOf(font, px);
  const x0 = W / 2 - visW / 2;
  const baseline = H / 2 + cap / 2;
  ctx.save();
  ctx.font = font;
  const tm = ctx.measureText(words.join(' ')) as TextMetrics;
  ctx.restore();
  const ink: Op2Box = {
    x0,
    x1: x0 + visW,
    y0: baseline - Math.max(cap, fin(tm.actualBoundingBoxAscent, px * 0.75)),
    y1: baseline + Math.max(px * 0.05, fin(tm.actualBoundingBoxDescent, px * 0.22)),
  };
  return { x0, x1: x0 + visW, top: baseline - cap, baseline, cap, px, ink, fonts: [font] };
}

interface WmResolved {
  spot: Op2WmPos;
  font: string;
  em: number;
  /** Text box of the handle (for the wipe / scale), px. */
  textBox: Op2Box;
}

let wmCache: { plan: Op2Plan; key: string; inst: Op2WmInst[]; done: Array<WmResolved | undefined>; prev: number[] } | null = null;

/** The watermark label of the style in use (blank = none). */
function wmLabel(s: Ourplaylist2Settings): string {
  return s.wmMode === 'v2' ? s.wmText.trim() : op2WmLabel(s.wmText, s.wmDashes);
}

/**
 * Where watermark `i` sits. A random spot depends on the spot the watermark before it (same kind)
 * took, so they are worked out in order from the start and kept: the same in the preview (seeking
 * anywhere) and the export. Kept only once the fonts are loaded (a fallback face measures otherwise).
 */
function resolveWm(ctx: CanvasRenderingContext2D, W: number, H: number, u: number, plan: Op2Plan, s: Ourplaylist2Settings, style: LyricStyleConfig, label: string, i: number): WmResolved | null {
  const c = wmCache!;
  if (c.done[i]) return c.done[i]!;
  // walk back to the last worked-out watermark of this kind
  const chain: number[] = [];
  let j = i;
  while (j >= 0 && !c.done[j]) {
    chain.push(j);
    j = c.prev[j];
  }
  let prevId: string | null = j >= 0 ? c.done[j]!.spot.id : null;
  let out: WmResolved | null = null;
  for (let q = chain.length - 1; q >= 0; q--) {
    const r = placeWm(ctx, W, H, u, plan, s, style, label, c.inst[chain[q]], prevId);
    if (!r) return null;
    if (r.ready) c.done[chain[q]] = r.res;
    prevId = r.res.spot.id;
    out = r.res;
  }
  return out;
}

function placeWm(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  u: number,
  plan: Op2Plan,
  s: Ourplaylist2Settings,
  style: LyricStyleConfig,
  label: string,
  inst: Op2WmInst,
  prevId: string | null
): { res: WmResolved; ready: boolean } | null {
  const line = plan.lines[inst.line];
  if (!line) return null;
  const margin = 0.03 * Math.min(W, H);
  const avoid = keepOffAt(ctx, W, H, u, plan, s, style, inst.t0);
  // the jump follows the screen's colour when the watermark comes in (it never hops while shown)
  const light = op2ToneAt(plan, inst.t0, s.startDark) === 'light';
  const big = inst.kind === 'big';
  const g = big ? bigWordGeom(ctx, W, H, u, line, inst.word, s, style) : normalLineGeom(ctx, W, H, u, line, s, style);
  let em: number;
  let font: string;
  let spot: Op2WmPos;
  if (s.wmMode === 'v2') {
    const hc = (big ? OP2_WM2.cap : OP2_WM2_NORMAL_CAP) * g.cap * (s.wm2Size / 100);
    em = hc / 0.716;
    font = `700 ${em.toFixed(2)}px ${ARIAL_STACK}`;
    const w = measure(ctx, font, label);
    const spots = op2Wm2Spots(g, w, hc, W, margin);
    spot = op2WmChoose({ spots, mode: s.wm2Place === 'reference' ? 'ref' : 'random', seed: s.wmSeed, slot: inst.slot, prevId, W, H, margin, avoid, salt: big ? 2 : 3 });
  } else {
    if (big) em = OP2_WM1_BIG_EM * g.cap * (s.wmSize / 100);
    else em = OP2_WM_EM * u * (s.wmSize / 100) * Math.min(1, g.cap / (OP2_LINE_CAP * u * (s.lineSize / 100)));
    font = `700 ${em.toFixed(2)}px ${ARIAL_STACK}`;
    const w = measure(ctx, font, label);
    ctx.save();
    ctx.font = font;
    const tm = ctx.measureText(label) as TextMetrics;
    ctx.restore();
    const ascent = fin(tm.actualBoundingBoxAscent, em * 0.72);
    const descent = fin(tm.actualBoundingBoxDescent, em * 0.2);
    const pad = Math.max(2, em * 0.35);
    if (big) {
      const gb = g as ReturnType<typeof bigWordGeom>;
      const text: Op2Box = { x0: gb.x0, x1: gb.x1, y0: gb.top, y1: gb.bottom };
      const spots = op2Wm1BigSpots(gb, w, ascent, descent, s.wmPlace, light);
      spot = op2WmChoose({ spots, mode: s.wmPlace === 'around' ? 'random' : 'under', seed: s.wmSeed, slot: inst.slot, prevId, W, H, margin, avoid, text, pad: pad * 0.9, salt: 1 });
    } else {
      const gn = g as ReturnType<typeof normalLineGeom>;
      const capRatio = gn.cap / OP2_LINE_CAP;
      const minBaseline = gn.baseline + OP2_WM_DROP * capRatio;
      if (s.wmPlace === 'around') {
        const spots = op2Wm1NormalSpots(gn.ink, w, ascent, descent, pad, minBaseline);
        spot = op2WmChoose({ spots, mode: 'random', seed: s.wmSeed, slot: inst.slot, prevId, W, H, margin, avoid, text: gn.ink, pad, salt: 0 });
      } else {
        // the classic places (Jumps / End / Centre / Start): the v13 placement, unchanged
        const at = op2WmPlacement({ place: s.wmPlace, light, lineIndex: line.index, seed: s.seed, W, H, text: gn.ink, w, ascent, descent, pad, minBaseline, inset: OP2_WM_INSET * capRatio, avoid });
        spot = { id: at.spot, x: at.x, y: at.y, box: { x0: at.x, x1: at.x + w, y0: at.y - ascent, y1: at.y + descent }, side: 1 };
      }
    }
  }
  const w = measure(ctx, font, label);
  const textBox: Op2Box = { x0: spot.x, x1: spot.x + w, y0: spot.y - em * 0.75, y1: spot.y + em * 0.22 };
  const ready = canvasFontReady(font) && g.fonts.every((f) => canvasFontReady(f));
  return { res: { spot, font, em, textBox }, ready };
}

/** Draws the watermarks of the line on screen (Watermark v1 or v2, with its entry / exit animation). */
function drawWatermarks(ctx: CanvasRenderingContext2D, W: number, H: number, u: number, t: number, plan: Op2Plan, line: Op2Line, s: Ourplaylist2Settings, style: LyricStyleConfig, ink: string, bg: string): void {
  if (s.wmMode === 'v3') return; // Watermark v3 = the shared TikTok stamp, drawn after the style
  const label = wmLabel(s);
  if (!label) return;
  const key = JSON.stringify([s, W, H, label, style.customFontFamily ?? '', style.textCase ?? '', style.blurProfanity]);
  if (!wmCache || wmCache.plan !== plan || wmCache.key !== key) {
    const inst = op2WmInstances(plan, s);
    const last: Record<string, number> = {};
    const prev = inst.map((x, i) => {
      const p = last[x.kind] ?? -1;
      last[x.kind] = i;
      return p;
    });
    wmCache = { plan, key, inst, done: [], prev };
  }
  const v2 = s.wmMode === 'v2';
  const anim: Op2WmAnim = v2 ? s.wm2Anim : s.wmAnim;
  const ms = v2 ? s.wm2AnimMs : s.wmAnimMs;
  const inst = wmCache.inst;
  for (let i = 0; i < inst.length; i++) {
    const x = inst[i];
    if (x.line !== line.index || t < x.t0 || t >= x.t1) continue;
    const p = op2WmAnimProgress(t, x.t0, x.t1, ms, anim);
    if (p <= 0) continue;
    const r = resolveWm(ctx, W, H, u, plan, s, style, label, i);
    if (r) paintWm(ctx, r, label, anim, p, ink, bg, s.textShadow.watermark ? resolveTextShadow(s.textShadow, u) : null);
  }
}

/** One watermark at animation progress `p` (1 = fully in). Positions stay sub-pixel (no snapping, no jitter). */
function paintWm(ctx: CanvasRenderingContext2D, r: WmResolved, label: string, anim: Op2WmAnim, p: number, ink: string, bg: string, shadow: ResolvedTextShadow | null = null): void {
  const { spot, font, em } = r;
  const cover = spot.band ?? r.textBox;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = anim === 'fade' || anim === 'slide-up' || anim === 'slide-side' || anim === 'scale' || anim === 'blur' ? p : 1;
  const q = 1 - p;
  if (anim === 'slide-up') ctx.translate(0, q * em * 0.9);
  else if (anim === 'slide-side') ctx.translate(q * em * 1.6 * (spot.side === 1 ? 1 : -1), 0);
  else if (anim === 'scale') {
    const cx = (cover.x0 + cover.x1) / 2;
    const cy = (cover.y0 + cover.y1) / 2;
    const k = 0.7 + 0.3 * p;
    ctx.translate(cx, cy);
    ctx.scale(k, k);
    ctx.translate(-cx, -cy);
  } else if (anim === 'blur' && q > 0.002) ctx.filter = `blur(${(q * em * 0.35).toFixed(2)}px)`;
  if (anim === 'wipe' && p < 1) {
    ctx.beginPath();
    ctx.rect(cover.x0 - 1, cover.y0 - 1, (cover.x1 - cover.x0 + 2) * p, cover.y1 - cover.y0 + 2);
    ctx.clip();
  }
  if (spot.band) {
    ctx.fillStyle = bg;
    ctx.fillRect(spot.band.x0, spot.band.y0, spot.band.x1 - spot.band.x0, spot.band.y1 - spot.band.y0);
  }
  const text = anim === 'type' && p < 1 ? Array.from(label).slice(0, Math.ceil(Array.from(label).length * p - 1e-6)).join('') : label;
  ctx.font = font;
  if (shadow && text) {
    // Text shadow (cached sprite in frame px, drawn through the animation's transform)
    const tw = ctx.measureText(text).width;
    const sp = op2WmShadowCache.get([text, font, spot.x.toFixed(1), spot.y.toFixed(1), shadow.key].join('|'), () =>
      buildShadowSprite({ left: spot.x, top: spot.y - em * 1.05, right: spot.x + tw, bottom: spot.y + em * 0.3 }, shadow, (c) => {
        c.font = font;
        c.textAlign = 'left';
        c.textBaseline = 'alphabetic';
        c.fillText(text, spot.x, spot.y);
      })
    );
    if (sp) drawShadowSprite(ctx, sp, shadow.alpha * ctx.globalAlpha);
  }
  ctx.fillStyle = ink;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  if (text) ctx.fillText(text, spot.x, spot.y);
  ctx.restore();
}

/** Centre and radius of the spinning symbol under the text (up to 800 %: stays inside the frame). */
function starGeom(W: number, H: number, u: number, s: Ourplaylist2Settings, grow: number): { cx: number; cy: number; r: number } {
  const r = op2StarRadius(W, H, s.symbolSize) * grow;
  const cy = Math.max(r * 1.15, Math.min(H - r * 1.15, H / 2 + OP2_STAR_DY * u * (s.symbolDistance / 100)));
  const cx = Math.max(r * 1.15, Math.min(W - r * 1.15, W / 2 + (s.symbolOffsetX / 100) * Math.min(W, H)));
  return { cx, cy, r };
}

/**
 * The spinning bottom symbol: one clean path in its colour (2026-12-22: no more fat outline drawn
 * around the fill, which made it look thick and blobby), with its own thickness, paint mode,
 * opacity, rotation and glow.
 */
function drawStar(ctx: CanvasRenderingContext2D, W: number, H: number, u: number, t: number, s: Ourplaylist2Settings, color: string, flipTimes: readonly number[] = []): void {
  const grow = op2StarIntro(t);
  if (grow <= 0) return;
  const { cx, cy, r } = starGeom(W, H, u, s, grow);
  ctx.save();
  ctx.globalAlpha = s.symbolOpacity / 100;
  // v16: one visible mirror per reveal step (a symmetric star turns half a point: points -> gaps);
  // the spin runs on underneath at the same speed and direction (opSymbolFlip.ts)
  const pose = op2StarPose(flipTimes, t, s);
  opApplyPose(ctx, cx, cy, pose.phi, pose.count % 2 === 1);
  drawOpSymbol(ctx, s.symbolShape, r, {
    color,
    weight: s.symbolWeight / 100,
    mode: s.symbolFill,
    fillOpacity: s.symbolFillOpacity / 100,
    glow: s.symbolGlow / 100,
    points: s.symbolPoints,
  });
  ctx.restore();
}
