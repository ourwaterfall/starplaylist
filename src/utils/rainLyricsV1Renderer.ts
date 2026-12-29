/**
 * rain lyrics v1 renderer: a swaying grey cloud (fractal warp) and black swapping on every word;
 * random-word clusters (Arial Narrow, big and small, sliding, zooming away), giant Bebas words that pop,
 * stretch or scale down and dissolve into the next scene, a circle that grows every frame and inverts on
 * every word, invert bars that ease to a new height on every word, a paw print and the handle in the
 * gaps. Rules, timings and measurements live in rainLyricsV1Style.ts / rainCloudWarp.ts (pure, tested).
 *
 * Everything is a function of the lyric clock, so the preview and the export draw the same frame for
 * the same time, and every motion is continuous in it (no stepped ticks, nothing that stops dead after a
 * fixed 0.2 s): the circle, the bands, the entries and the slide keep moving between words, like the
 * reference. No glitch (the torn slices / torn circle / smear of the first version were removed).
 * Words are cached sprites (textSpriteCache.ts); the cloud is a ~W/8 grid filled per frame and copied
 * with one bilinear drawImage. Per frame: drawImage / fillRect / one arc / one small putImageData, no
 * text layout, no filters, no getImageData; a dissolve adds one off-screen scene for ~0.3 s.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { maskCurseWord, shouldBlurLyricWord } from './profanity';
import { newCanvas, scratchCanvas, type ScratchCanvas, type ScratchCtx } from './scratchCanvas';
import { withResolvedWatermark } from './watermarkCreator';
import { capOf, measureAdvance, textSprite, type TextSprite } from './textSpriteCache';
import { syllableTimingKey } from './syllableTiming';
import { noteTikTokAnchor, noteTikTokAvoid, type TikTokWmSpotName } from './tiktokWatermark';
import { livePreviewFor } from './livePreview';
import { RAIN_PREVIEW_SCOPE, rainPreviewApplies, rainPreviewPlan, rainPreviewSettings, type RainPreviewSpec } from './rainPreview';
import { cloudGridSize, fillCloudGrid, rainCloudFields, rainWarpTable } from './rainCloudWarp';
import {
  basicAccentIndex,
  basicActive,
  basicBandHeight,
  basicExit,
  basicFadeIn,
  basicHighlight,
  basicOutlineSolid,
  basicPartAt,
  basicSyllableSpan,
  basicTallFit,
  basicFrameScale,
  basicWalkAlpha,
  basicWmGap,
  BASIC_MIN_CAP,
  isRainBasic,
  basicLineLayout,
  type BasicWrap,
  type RainBasicEffect,
} from './rainBasic';
import {
  planRain,
  rainBarHeight,
  rainBarTilt,
  rainBigEntry,
  rainBigFace,
  rainBigFit,
  rainCircleRadius,
  rainClusterFitted,
  rainClusterOrigin,
  rainBandColors,
  rainColors,
  rainDissolveAt,
  rainExitZoom,
  rainLightAt,
  rainLyricsV1Settings,
  rainRandomFace,
  rainSegAt,
  rainShownAt,
  rainSmallFace,
  rainBasicSansFace,
  rainWm2Spot,
  rainWmOnLine,
  rainWordParts,
  RAIN_ITALIC_FACE,
  RAIN_SCRIPT_FONTS,
  RAIN_SERIF_FONTS,
  rainWmSpot,
  rainCase,
  type RainBox,
  type RainCluster,
  type RainLyricsV1Settings,
  type RainPlan,
  type RainSeg,
} from './rainLyricsV1Style';

export interface RainLyricsV1FrameInput {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  timeSec: number;
  lyrics: LyricLine[];
  style: LyricStyleConfig;
  durationSec: number;
  exporting?: boolean;
  /** Use this plan instead of planning the lyrics (frame harnesses matching a reference's line effects). */
  planOverride?: RainPlan;
  /**
   * The app's Fractal warp on the text only: the lyrics (and the watermark, when it is warped too) are
   * drawn into this layer instead of ctx (backgrounds, circle, bars and the paw stay on ctx); the caller
   * warps the layer and lays it over ctx.
   */
  textCtx?: CanvasRenderingContext2D | null;
  /** Leave the watermark (v1 / v2) out; the caller draws it with the returned `wm` after the warp. */
  deferWm?: boolean;
  /**
   * The editor's live player: shows a running Style-panel "Preview" (livePreview.ts) for its few
   * seconds. Never set for exports or thumbnails (and ignored while exporting).
   */
  livePreview?: boolean;
}

export interface RainFrameOut {
  /** Draws this frame's Watermark v1 / v2 (no-op when off, v3 or not on this frame). */
  wm: (ctx: CanvasRenderingContext2D) => void;
}

/** What the foreground drew this frame: the text's box (frame px), its colours and visibility. */
interface FgInfo {
  box: RainBox;
  /** Text colour, the colour right behind the text (v2's band), and the colour of a handle at (x, y). */
  ink: string;
  under: string;
  inkAt: (x: number, y: number) => string;
  /** Cap height of the text (px) and its visibility (exit fade). */
  cap: number;
  alpha: number;
  /**
   * Typography effects: where the watermark keys off (a box that holds still for the whole line, so the
   * handle does not hop with every word), the text cap its spacing grows with, and (Band) a band the
   * handle sits inside instead.
   */
  anchor?: RainBox;
  anchorCap?: number;
  wmBand?: { y0: number; y1: number; ink: string; alpha: number };
  /**
   * Circle / bars: the shape the handle may straddle (its path, and the handle colour inside it). The
   * handle is drawn twice, clipped inside and outside the shape, so a handle half on the disc / band and
   * half on the background reads all the way along (it was one colour, picked at its centre).
   */
  split?: { path: (c: Ctx) => void; ink: string };
}

type Ctx = CanvasRenderingContext2D | ScratchCtx;

let settingsCache: { src: unknown; s: RainLyricsV1Settings } | null = null;
function settingsFor(style: LyricStyleConfig): RainLyricsV1Settings {
  if (settingsCache && settingsCache.src === style.rainLyricsV1 && style.rainLyricsV1) return settingsCache.s;
  const s = rainLyricsV1Settings(style);
  settingsCache = { src: style.rainLyricsV1, s };
  return s;
}

let planCache: { lyrics: LyricLine[]; key: string; plan: RainPlan } | null = null;
function planFor(lyrics: LyricLine[], s: RainLyricsV1Settings): RainPlan {
  const key = [s.only, s.wRandom, s.wBig, s.wCircle, s.wBars, s.wBuild, s.wHighlight, s.wFade, s.wScript, s.wOutline, s.wBackdrop, s.wOneWord, s.wWalk, s.wBand, s.maxWords, s.flipWords, s.swapMode, s.startLight, s.popOn, s.scaleDownOn, s.stretchOn, s.randomExit, s.seed, syllableTimingKey()].join('|');
  if (planCache && planCache.lyrics === lyrics && planCache.key === key) return planCache.plan;
  const plan = planRain(lyrics, s);
  planCache = { lyrics, key, plan };
  return plan;
}

/** The running Style-panel preview's settings and plan (one preview at a time). */
let previewCache: { token: number; lyrics: LyricLine[]; src: RainLyricsV1Settings; s: RainLyricsV1Settings; plan: RainPlan } | null = null;
function previewFor(lyrics: LyricLine[], s0: RainLyricsV1Settings): { s: RainLyricsV1Settings; plan: RainPlan } | null {
  const lp = livePreviewFor<RainPreviewSpec>(RAIN_PREVIEW_SCOPE);
  if (!lp) {
    previewCache = null;
    return null;
  }
  if (previewCache && previewCache.token === lp.token && previewCache.lyrics === lyrics && previewCache.src === s0) return previewCache;
  const s = rainPreviewSettings(s0, lp.data);
  previewCache = { token: lp.token, lyrics, src: s0, s, plan: rainPreviewPlan(lyrics, s0, lp.data) };
  return previewCache;
}

const clusterCache = new Map<string, { c: RainCluster; fit: number }>();

function clean(text: string, style: LyricStyleConfig): string {
  return style.blurProfanity !== false && shouldBlurLyricWord(text, true) ? maskCurseWord(text) : text;
}

/** A normal (small) word as drawn: censored, then lowercase unless "Normal words: as written" (the capital effects upper-case it again). */
function normWord(text: string, style: LyricStyleConfig, s: RainLyricsV1Settings): string {
  return rainCase(clean(text, style), s);
}

function rgb(hex: string): [number, number, number] {
  const p = parseInt(hex.slice(1), 16);
  return [(p >> 16) & 255, (p >> 8) & 255, p & 255];
}

// ---- cloud (fractal warp) ------------------------------------------------------------------------------

/**
 * The cloud: a small tileable fbm field, drawn every frame through the fractal warp into a ~W/8 grid
 * (rainCloudWarp.ts) and copied to the frame with one bilinear drawImage. Drift is a continuous offset
 * (the old tile was blitted at whole-pixel offsets: at 0.4 px a frame it moved in 1 px jumps every 2-3
 * frames, 30 % of the frames of a 60 fps export were exact repeats). The grid is cached per frame
 * time, so the dissolve pass reuses it.
 */
let fieldCache: { seed: number; f: Float32Array[]; tab: Float32Array } | null = null;
let gridCache: { key: string; cv: ScratchCanvas | null; img: ImageData | null } | null = null;
function cloudGrid(W: number, H: number, t: number, s: RainLyricsV1Settings, col: ReturnType<typeof rainColors>): ScratchCanvas | null {
  if (!fieldCache || fieldCache.seed !== s.seed) fieldCache = { seed: s.seed, f: rainCloudFields(s.seed), tab: rainWarpTable(s.seed) };
  const { gw, gh } = cloudGridSize(W, H);
  const key = [gw, gh, W, H, t.toFixed(5), col.cloudLo, col.cloudHi, s.cloudScale, s.cloudDrift, s.cloudContrast, s.warpOn, s.warpStrength, s.warpSpeed, s.warpScale, s.seed].join('|');
  if (gridCache && gridCache.key === key) return gridCache.cv;
  let cv = gridCache?.cv ?? null;
  let img = gridCache?.img ?? null;
  if (!cv || cv.width !== gw || cv.height !== gh) {
    cv = newCanvas(gw, gh);
    img = null;
  }
  const c = cv?.getContext('2d') as ScratchCtx | null | undefined;
  if (!cv || !c) {
    gridCache = { key, cv: null, img: null };
    return null;
  }
  if (!img || img.width !== gw || img.height !== gh) img = c.createImageData(gw, gh);
  fillCloudGrid(img.data, gw, gh, fieldCache.f, fieldCache.tab, {
    W,
    H,
    t,
    cloudScale: s.cloudScale,
    cloudDrift: s.cloudDrift,
    cloudContrast: s.cloudContrast,
    warpOn: s.warpOn,
    warpStrength: s.warpStrength,
    warpSpeed: s.warpSpeed,
    warpScale: s.warpScale,
    lo: rgb(col.cloudLo),
    hi: rgb(col.cloudHi),
  });
  c.putImageData(img, 0, 0);
  gridCache = { key, cv, img };
  return cv;
}

function drawLightBg(c: Ctx, W: number, H: number, t: number, s: RainLyricsV1Settings, col: ReturnType<typeof rainColors>) {
  const grid = s.cloudOn ? cloudGrid(W, H, t, s, col) : null;
  if (!grid) {
    c.fillStyle = mix(col.cloudLo, col.cloudHi, 0.55);
    c.fillRect(0, 0, W, H);
    return;
  }
  c.save();
  c.imageSmoothingEnabled = true;
  if ('imageSmoothingQuality' in c) (c as CanvasRenderingContext2D).imageSmoothingQuality = 'low';
  c.drawImage(grid as unknown as CanvasImageSource, 0, 0, W, H);
  c.restore();
}

function mix(a: string, b: string, t: number): string {
  const pa = rgb(a);
  const pb = rgb(b);
  return '#' + pa.map((v, i) => Math.round(v + (pb[i] - v) * t).toString(16).padStart(2, '0')).join('');
}

// ---- drawing helpers ----------------------------------------------------------------------------------------

/** Draws a sprite centred on (cx, cy) (advance middle, cap middle) at px, squeeze sx, scale k. */
function drawCentered(c: Ctx, sp: TextSprite, cx: number, cy: number, px: number, sx = 1, sy = 1) {
  const k = px / sp.px;
  const kx = k * sx;
  const ky = k * sy;
  c.drawImage(sp.canvas as unknown as CanvasImageSource, cx - (sp.adv * kx) / 2 - sp.ox * kx, cy + (sp.cap * ky) / 2 - sp.oy * ky, sp.w * kx, sp.h * ky);
}

/** The paw print (one pad, four toes), centred at (x, y), size = its height. */
function drawPaw(c: Ctx, x: number, y: number, size: number, color: string, outline: string | null) {
  c.save();
  if (outline) {
    // a thin dark rim so the light paw reads on the light cloud (reference)
    c.save();
    c.globalAlpha = 0.55;
    c.translate(x, y);
    c.scale(1.12, 1.12);
    c.translate(-x, -y);
    drawPawShape(c, x, y, size, outline);
    c.restore();
  }
  drawPawShape(c, x, y, size, color);
  c.restore();
}

function drawPawShape(c: Ctx, x: number, y: number, size: number, color: string) {
  c.save();
  c.fillStyle = color;
  c.beginPath();
  c.ellipse(x, y + size * 0.18, size * 0.27, size * 0.22, 0, 0, Math.PI * 2);
  c.fill();
  const toes: Array<[number, number, number]> = [
    [-0.3, -0.12, 0.1],
    [-0.11, -0.3, 0.11],
    [0.11, -0.3, 0.11],
    [0.3, -0.12, 0.1],
  ];
  for (const [dx, dy, r] of toes) {
    c.beginPath();
    c.ellipse(x + dx * size, y + dy * size, r * size, r * size * 1.2, 0, 0, Math.PI * 2);
    c.fill();
  }
  c.restore();
}

// ---- frame -------------------------------------------------------------------------------------------------

export function renderRainLyricsV1Frame(o: RainLyricsV1FrameInput): RainFrameOut {
  const c = o.ctx as Ctx;
  const tc = (o.textCtx ?? o.ctx) as Ctx;
  const W = o.width;
  const H = o.height;
  const t = o.timeSec;
  const style = o.style;
  const lyrics = Array.isArray(o.lyrics) ? o.lyrics : [];
  const saved = settingsFor(style);
  // a Style-panel "Preview" (live player only): drawn on a copy of the settings, nothing saved
  const pv = rainPreviewApplies(o) ? previewFor(lyrics, saved) : null;
  const s = pv ? pv.s : saved;
  const col = rainColors(s);
  const plan = o.planOverride ?? pv?.plan ?? planFor(lyrics, s);
  const dis = rainDissolveAt(plan, t, s);
  // during a dissolve the base is whatever comes after the outgoing line (the next line, still before
  // its first word = just its background, or the gap with the handle)
  const si = dis ? rainSegAt(plan, Math.max(t, dis.seg.until + 1e-6)) : rainSegAt(plan, t);
  const seg = si >= 0 ? plan.segs[si] : null;
  const light = seg ? rainLightAt(seg, s, t) : true;

  c.save();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalAlpha = 1;
  c.globalCompositeOperation = 'source-over';
  if (tc !== c) {
    tc.save();
    tc.setTransform(1, 0, 0, 1, 0, 0);
    tc.globalAlpha = 1;
    tc.globalCompositeOperation = 'source-over';
  }
  // the outgoing scene dissolves between the new scene's background and its words (reference: the
  // circle grows over the fading ME, the bars' first band covers the fading OUT, IN lands over the
  // fading bars)
  drawSceneBg(c, seg, t, W, H, s, col);
  if (dis) {
    const off = scratchCanvas('rain-lyrics-v1-dissolve', W, H);
    if (off) {
      const oc = off.ctx;
      oc.setTransform(1, 0, 0, 1, 0, 0);
      oc.globalAlpha = 1;
      oc.globalCompositeOperation = 'source-over';
      drawSceneBg(oc, dis.seg, dis.tScene, W, H, s, col);
      drawSceneFg(oc, oc, dis.seg, dis.tScene, W, H, s, style, col);
      c.save();
      c.globalAlpha = dis.alpha;
      const cy = (s.textY / 100) * H;
      const z = dis.zoom;
      c.drawImage(off.canvas as unknown as CanvasImageSource, 0, 0, W, H, W / 2 - (W / 2) * z, cy - cy * z, W * z, H * z);
      c.restore();
    }
  }
  const fg = drawSceneFg(c, tc, seg, t, W, H, s, style, col);
  prefetchBig(plan, si, t, W, H, s, style, col);
  if (s.pawShow) {
    const ps = 0.062 * H * (s.pawSize / 100);
    drawPaw(c, W / 2, H * 0.942, ps, col.inkDark, light ? col.inkLight : null);
    // the TikTok stamp (Watermark v3) never sits on the paw print
    noteTikTokAvoid(null, { x0: W / 2 - ps * 0.7, y0: H * 0.942 - ps * 0.65, x1: W / 2 + ps * 0.7, y1: H * 0.942 + ps * 0.6 });
  }
  const wmOn = s.wmShow && withResolvedWatermark(s, style).wmText.trim() !== '';
  // Watermark v3 (the shared TikTok stamp): report where the text is NOW (box + the spot Watermark v1
  // would take), so the stamp follows the words frame by frame like v1
  if (wmOn && s.wmMode === 'v3') reportStamp(plan, si, seg, fg, t, W, H, s, style);
  const wm = (ctx: CanvasRenderingContext2D) => {
    if (wmOn && s.wmMode !== 'v3') drawRainWatermark(ctx as Ctx, seg, fg, t, W, H, s, style, col, light);
  };
  if (!o.deferWm) wm(tc as CanvasRenderingContext2D);
  if (tc !== c) tc.restore();
  c.restore();
  return { wm };
}

// ---- watermarks ------------------------------------------------------------------------------------------

const WM_FADE_SEC = 0.15;

function wmSprite(txt: string, H: number, s: RainLyricsV1Settings, color: string, k: number) {
  const face = rainSmallFace('arial');
  const px = k * H * (s.wmSize / 100);
  const sp = textSprite({ text: txt, family: face.family, weight: 400, px, color, tracking: -0.01, tight: true });
  return sp ? { sp, px, w: sp.adv * (px / sp.px), h: sp.cap * (px / sp.px) } : null;
}

/**
 * Watermark v1's spot. The four original effects key off the text box of this frame (the handle follows
 * the words); the typography effects key off their still anchor with a gap that grows with the text, sit
 * inside the Band's band, and step out of the paw print's way.
 */
function basicWmSpot(fg: FgInfo, place: Exclude<RainLyricsV1Settings['wmPlace'], 'gaps'>, w: number, h: number, W: number, H: number, index: number, s: RainLyricsV1Settings): { x: number; y: number; ink?: string } {
  const a = fg.anchor;
  let p: { x: number; y: number; ink?: string };
  // (the four original effects key off the text box of this frame; they stepped over the paw print too:
  // a 9:16 random-words line put the handle right on it)
  if (!a) p = rainWmSpot(place, fg.box, w, h, W, H, index, s.seed);
  else if (fg.wmBand) {
    // inside the band, a little above its lower edge, at the spot's side of the line
    const q = rainWmSpot(place, a, w, h, W, H, index, s.seed);
    p = { x: q.x, y: fg.wmBand.y1 - 1.6 * h, ink: fg.wmBand.ink };
  } else p = rainWmSpot(place, a, w, h, W, H, index, s.seed, basicWmGap(h, fg.anchorCap ?? fg.cap));
  if (s.pawShow) {
    // the paw sits at the bottom centre: a handle over it moves up above it
    const ps = 0.062 * H * (s.pawSize / 100);
    const top = H * 0.942 - 0.48 * ps;
    if (Math.abs(p.x - W / 2) < w / 2 + 0.4 * ps && p.y + h / 2 > top - 0.3 * h) p = { ...p, y: top - 0.8 * h - h / 2 };
  }
  return p;
}

/** Watermark v1 (next to the text, or alone in the gaps) or v2 (on a band cut through the letters). */
function drawRainWatermark(c: Ctx, seg: RainSeg | null, fg: FgInfo | null, t: number, W: number, H: number, s: RainLyricsV1Settings, style: LyricStyleConfig, col: ReturnType<typeof rainColors>, light: boolean) {
  const txt = withResolvedWatermark(s, style).wmText.trim();
  if (!txt) return;
  if (s.wmMode === 'v1' && s.wmPlace === 'gaps') {
    if (seg) return;
    const ink = light ? col.inkLight : col.inkDark;
    const m = wmSprite(txt, H, s, ink, 0.042);
    if (!m) return;
    c.save();
    c.globalAlpha = 0.85;
    drawCentered(c, m.sp, W / 2, H / 2, m.px);
    c.restore();
    return;
  }
  if (!seg || !fg || !rainWmOnLine(seg.index, s.wmEvery)) return;
  const a = fg.alpha * Math.min(1, Math.max(0, (t - seg.start) / WM_FADE_SEC)) * (fg.wmBand ? fg.wmBand.alpha : 1);
  if (a <= 0.003) return;
  if (s.wmMode === 'v2') {
    const m = wmSprite(txt, H, s, fg.ink, 0.034);
    if (!m) return;
    const p = rainWm2Spot(s.wm2Place, fg.box, m.w + m.h * 1.4, W, seg.index, s.seed);
    c.save();
    c.globalAlpha = a;
    c.fillStyle = fg.under;
    c.fillRect(p.x - m.w / 2 - m.h * 0.7, p.y - m.h * 1.0, m.w + m.h * 1.4, m.h * 2.0);
    drawCentered(c, m.sp, p.x, p.y, m.px);
    c.restore();
    return;
  }
  // v1: measure once for the spot, then draw in the colour of what is under it
  const m0 = wmSprite(txt, H, s, fg.ink, 0.036);
  if (!m0) return;
  const place = s.wmPlace === 'gaps' ? 'jump' : s.wmPlace;
  const p = basicWmSpot(fg, place, m0.w, m0.h, W, H, seg.index, s);
  if (fg.split) {
    // circle / bars: the part of the handle on the shape in the shape's text colour, the rest in the
    // background's, so a handle straddling the edge reads all the way along
    const inner = fg.split.ink === fg.ink ? m0 : wmSprite(txt, H, s, fg.split.ink, 0.036);
    const outInk = fg.inkAt(-1e6, -1e6);
    const outer = outInk === fg.ink ? m0 : wmSprite(txt, H, s, outInk, 0.036);
    c.save();
    c.globalAlpha = a * 0.9;
    if (inner) {
      c.save();
      c.beginPath();
      fg.split.path(c);
      c.clip();
      drawCentered(c, inner.sp, p.x, p.y, inner.px);
      c.restore();
    }
    if (outer) {
      c.save();
      c.beginPath();
      c.rect(0, 0, W, H);
      fg.split.path(c);
      c.clip('evenodd');
      drawCentered(c, outer.sp, p.x, p.y, outer.px);
      c.restore();
    }
    c.restore();
    return;
  }
  const ink = p.ink ?? fg.inkAt(p.x, p.y);
  const m = ink === fg.ink ? m0 : wmSprite(txt, H, s, ink, 0.036);
  if (!m) return;
  c.save();
  c.globalAlpha = a * 0.9;
  drawCentered(c, m.sp, p.x, p.y, m.px);
  c.restore();
}

const V1_TO_STAMP: Record<string, TikTokWmSpotName> = {
  'below-end': 'below-right',
  'below-centre': 'below-centre',
  'below-start': 'below-left',
  'above-end': 'above-right',
  'above-centre': 'above-centre',
  'above-start': 'above-left',
};

/** Reports this frame's text to the TikTok stamp (Watermark v3), with the spot Watermark v1 takes. */
function reportStamp(plan: RainPlan, si: number, seg: RainSeg | null, fg: FgInfo | null, t: number, W: number, H: number, s: RainLyricsV1Settings, style: LyricStyleConfig) {
  if (s.wmPlace === 'gaps') {
    if (seg) return;
    // a gap: the stamp sits in the middle of the frame like the handle did
    const next = plan.segs.findIndex((x) => x.start > t);
    const prev = next < 0 ? plan.segs.length - 1 : next - 1;
    const cap = 0.04 * H;
    noteTikTokAnchor(null, {
      x: W / 2 - cap,
      y: H / 2,
      cap,
      screen: 100000 + Math.max(0, next < 0 ? plan.segs.length : next),
      line: Math.max(0, next < 0 ? plan.segs.length : next),
      start: prev >= 0 ? plan.segs[prev].until : 0,
      end: next >= 0 ? plan.segs[next].start : Number.POSITIVE_INFINITY,
      box: { x0: W / 2 - cap, y0: H / 2 - cap * 1.2, x1: W / 2 + cap, y1: H / 2 - cap * 1.1 },
      followSpot: 'below-centre',
    });
    return;
  }
  // every line reports: the stamp's own "Every N lines" (Shows) picks the lines it is on
  if (!seg || !fg || si < 0) return;
  const h = 0.036 * H * (s.wmSize / 100) * 0.72;
  const p = rainWmSpot(s.wmPlace, fg.anchor ?? fg.box, h * 7, h, W, H, seg.index, s.seed, fg.anchor ? basicWmGap(h, fg.anchorCap ?? fg.cap) : undefined);
  const ab = fg.anchor ?? fg.box;
  noteTikTokAnchor(null, {
    x: ab.x0,
    y: ab.y1,
    cap: Math.max(1, fg.anchor ? fg.anchorCap ?? fg.cap : fg.cap),
    screen: seg.index,
    start: seg.start,
    end: seg.until,
    box: ab,
    followSpot: V1_TO_STAMP[p.spot],
  });
  void style;
}

/** A scene's background at t (cloud or dark, swapping per word; the gap is light). */
function drawSceneBg(c: Ctx, seg: RainSeg | null, t: number, W: number, H: number, s: RainLyricsV1Settings, col: ReturnType<typeof rainColors>) {
  const light = seg ? rainLightAt(seg, s, t) : true;
  if (light) drawLightBg(c, W, H, t, s, col);
  else {
    c.fillStyle = col.dark;
    c.fillRect(0, 0, W, H);
  }
}

/** A scene's effect at t (shapes on c, words on tc); the watermark is drawn after it. */
function drawSceneFg(c: Ctx, tc: Ctx, seg: RainSeg | null, t: number, W: number, H: number, s: RainLyricsV1Settings, style: LyricStyleConfig, col: ReturnType<typeof rainColors>): FgInfo | null {
  if (!seg) return null;
  const light = rainLightAt(seg, s, t);
  const ink = light ? col.inkLight : col.inkDark;
  const bg = light ? mix(col.cloudLo, col.cloudHi, 0.55) : col.dark;
  let r: { box: RainBox; cap: number; alpha?: number } | null = null;
  if (seg.effect === 'random' || seg.effect === 'big') {
    r = seg.effect === 'random' ? drawRandom(tc, seg, t, W, H, s, style, ink) : drawBig(tc, seg, t, W, H, s, style, ink);
    return r ? { box: r.box, cap: r.cap, alpha: r.alpha ?? 1, ink, under: bg, inkAt: () => ink } : null;
  }
  if (isRainBasic(seg.effect)) return drawBasic(c, tc, seg, seg.effect, t, W, H, s, style, light, col);
  if (seg.effect === 'circle') {
    const d = drawCircle(c, tc, seg, t, W, H, s, style, light, col);
    if (!d) return null;
    const cx = W / 2;
    const cy = (s.textY / 100) * H;
    return {
      box: d.box,
      cap: d.cap,
      alpha: 1,
      ink: d.txt,
      under: d.shape,
      inkAt: (x, y) => (Math.hypot(x - cx, y - cy) < d.r ? d.txt : ink),
      split: { path: (pc) => pc.arc(cx, cy, d.r, 0, Math.PI * 2), ink: d.txt },
    };
  }
  const d = drawBars(c, tc, seg, t, W, H, s, style, light, col);
  if (!d) return null;
  const cy = (s.textY / 100) * H;
  const deg = rainBarTilt(seg, t, s);
  return {
    box: d.box,
    cap: d.cap,
    alpha: 1,
    ink: d.txt,
    under: d.shape,
    inkAt: (_x, y) => (Math.abs(y - cy) < d.r ? d.txt : ink),
    split: {
      path: (pc) => {
        const a = (deg * Math.PI) / 180;
        const bw = Math.hypot(W, H) * 1.1;
        const cs = Math.cos(a);
        const sn = Math.sin(a);
        const pts: Array<[number, number]> = [
          [-bw / 2, -d.r],
          [bw / 2, -d.r],
          [bw / 2, d.r],
          [-bw / 2, d.r],
        ];
        pts.forEach(([px, py], k) => {
          const X = W / 2 + px * cs - py * sn;
          const Y = cy + px * sn + py * cs;
          if (k === 0) pc.moveTo(X, Y);
          else pc.lineTo(X, Y);
        });
        pc.closePath();
      },
      ink: d.txt,
    },
  };
}

function drawRandom(c: Ctx, seg: RainSeg, t: number, W: number, H: number, s: RainLyricsV1Settings, style: LyricStyleConfig, ink: string): { box: RainBox; cap: number; alpha: number } | null {
  const { n, part } = rainShownAt(seg, t);
  if (n <= 0) return null;
  const face = rainRandomFace(s.randomFont);
  const texts = seg.words.map((w) => normWord(w.text, style, s));
  const key = `${seg.index}|${W}x${H}|${texts.join(' ')}|${s.randomFont}|${s.randomSize}|${s.randomSmall}|${s.randomSmallShare}|${s.randomJitter}|${s.randomRowWidth}|${s.randomTwoRows}|${s.seed}`;
  let cl = clusterCache.get(key);
  if (!cl) {
    const f = rainClusterFitted(texts, W, H, s, seg.index, (txt, px) => measureAdvance(txt, face.family, face.weight, px, -0.01));
    cl = { c: f.c, fit: f.scale };
    if (clusterCache.size > 64) clusterCache.clear();
    clusterCache.set(key, cl);
  }
  const org = rainClusterOrigin(seg, cl.c, t, W, H, s);
  // exit: zoom from the frame centre, accelerating; fades only when a gap follows
  const { zoom, alpha } = rainExitZoom(seg, t, s);
  c.save();
  if (zoom !== 1) {
    const fcx = W / 2;
    const fcy = (s.textY / 100) * H;
    c.translate(fcx, fcy);
    c.scale(zoom, zoom);
    c.translate(-fcx, -fcy);
  }
  c.globalAlpha = alpha;
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  let capMax = 0;
  for (let i = 0; i < n; i++) {
    const p = cl.c.words[i];
    // one sprite per word; the exit zoom scales it up (fast motion, no new sprites per frame)
    // the last word may still be a syllable ("ba" of "baby,"): drawn from the word's left edge
    const txt = i === n - 1 && part && part !== seg.words[i].text ? normWord(part, style, s) : texts[i];
    const sp = textSprite({ text: txt, family: face.family, weight: face.weight, px: p.px * 1.6, color: ink, tracking: -0.01, tight: true });
    if (!sp) continue;
    const k = p.px / sp.px;
    const cx = txt === texts[i] ? org.x + p.x : org.x + p.x - p.w / 2 + (sp.adv * k) / 2;
    const cy = org.y + p.y - sp.cap * k * 0.5;
    drawCentered(c, sp, cx, cy, p.px);
    b.x0 = Math.min(b.x0, cx - (sp.adv * k) / 2);
    b.x1 = Math.max(b.x1, cx + (sp.adv * k) / 2);
    b.y0 = Math.min(b.y0, cy - (sp.cap * k) / 2);
    b.y1 = Math.max(b.y1, cy + (sp.cap * k) / 2);
    capMax = Math.max(capMax, sp.cap * k);
  }
  c.restore();
  if (!(b.x1 > b.x0)) return null;
  // the exit zoom scales about the frame centre at the text height
  const fcx = W / 2;
  const fcy = (s.textY / 100) * H;
  const z = (v: number, o: number) => o + (v - o) * zoom;
  return { box: { x0: z(b.x0, fcx), y0: z(b.y0, fcy), x1: z(b.x1, fcx), y1: z(b.y1, fcy) }, cap: capMax * zoom, alpha };
}

function drawBig(c: Ctx, seg: RainSeg, t: number, W: number, H: number, s: RainLyricsV1Settings, style: LyricStyleConfig, ink: string): { box: RainBox; cap: number } | null {
  const { n, landed } = rainShownAt(seg, t);
  if (n <= 0) return null;
  const i = n - 1;
  const big = bigSprite(seg, i, W, H, s, style, ink);
  if (!big) return null;
  const { sp, fit } = big;
  const e = rainBigEntry(seg, i, t - landed, s);
  const cx = W / 2;
  const cy = (s.textY / 100) * H;
  drawCentered(c, sp, cx, cy, fit.px, fit.sx * e.sx, e.sy);
  const k = fit.px / sp.px;
  const hw = (sp.adv * k * fit.sx * e.sx) / 2;
  const hh = (sp.cap * k * e.sy) / 2;
  return { box: { x0: cx - hw, y0: cy - hh, x1: cx + hw, y1: cy + hh }, cap: hh * 2 };
}

/**
 * A big word's sprite and fit: one ink-tight sprite per word at its resting size, scaled every frame
 * (the 0.12 s scale-down entry draws it enlarged: a 1.7x sprite cost ~9 M px to raster and stalled the
 * frame the word landed).
 */
function bigSprite(seg: RainSeg, i: number, W: number, H: number, s: RainLyricsV1Settings, style: LyricStyleConfig, ink: string): { sp: TextSprite; fit: { px: number; sx: number } } | null {
  const face = rainBigFace(s.bigFont);
  const word = clean(seg.words[i].text, style).toUpperCase();
  const bold = (s.bigBold / 100) * 0.03;
  // the outline adds `bold` em on every side: fitted as part of the word
  const capEm = capOf(face.family, face.weight, 0.7) + 2 * bold;
  const adv1 = measureAdvance(word, face.family, face.weight, 1, 0) + 2 * bold;
  const fit = rainBigFit(adv1, capEm, W, H, s, face.squeeze);
  const sp = textSprite({ text: word, family: face.family, weight: face.weight, px: fit.px, color: ink, tight: true, bold });
  return sp ? { sp, fit } : null;
}

/**
 * Makes the next big word's sprite a few frames before it lands (at most one per frame), so the frame
 * the word pops in only copies pixels.
 */
function prefetchBig(plan: RainPlan, si: number, t: number, W: number, H: number, s: RainLyricsV1Settings, style: LyricStyleConfig, col: ReturnType<typeof rainColors>) {
  const cur = si >= 0 ? plan.segs[si] : null;
  let seg: RainSeg | null = null;
  let i = -1;
  if (cur) {
    const { n } = rainShownAt(cur, t);
    if (n < cur.words.length) {
      seg = cur;
      i = n;
    }
  }
  if (!seg) {
    // the first word of the next line
    let j = si >= 0 ? si + 1 : plan.segs.findIndex((x) => x.start > t);
    if (j < 0 || j >= plan.segs.length) return;
    if (plan.segs[j].start <= t && j + 1 < plan.segs.length) j++;
    seg = plan.segs[j];
    i = 0;
  }
  if (!seg || seg.effect !== 'big' || i < 0 || seg.words[i].start - t > 0.5) return;
  const light = rainLightAt(seg, s, seg.words[i].start + 1e-6);
  bigSprite(seg, i, W, H, s, style, light ? col.inkLight : col.inkDark);
}

interface ShapeOut {
  box: RainBox;
  cap: number;
  /** text colour, the shape's colour, and the shape's reach (circle radius / half band height), px */
  txt: string;
  shape: string;
  r: number;
}

function drawCircle(c: Ctx, tc: Ctx, seg: RainSeg, t: number, W: number, H: number, s: RainLyricsV1Settings, style: LyricStyleConfig, light: boolean, col: ReturnType<typeof rainColors>): ShapeOut | null {
  const { n } = rainShownAt(seg, t);
  if (n <= 0) return null;
  const disc = light ? col.inkLight : col.inkDark;
  const txtColor = light ? mix(col.cloudLo, col.cloudHi, 0.75) : col.dark;
  const cx = W / 2;
  const cy = (s.textY / 100) * H;
  // the words keep one size for the whole line (they were shrunk to the circle, so the text jumped smaller
  // on every word and a long line ended tiny); the circle instead always holds the words shown: never
  // smaller than the box they need, easing out to a new word's box over 0.12 s
  const L = smallLineLayout(seg, n, t, W, H, s, style, 0.8 * W);
  const need = (k: number) => {
    if (k <= 0) return 0;
    const Lk = smallLineLayout(seg, k, seg.words[k - 1].start + 1e-6, W, H, s, style, 0.8 * W);
    const b = smallBox(Lk.L);
    return Math.hypot(Math.max(cx - b.x0, b.x1 - cx), Math.max(cy - b.y0, b.y1 - cy)) * 1.06 + 0.35 * Lk.L.cap;
  };
  const landed = seg.words[n - 1].start;
  const fit = need(n - 1) + (need(n) - need(n - 1)) * smoothIn((t - landed) / 0.12);
  const r = Math.max(rainCircleRadius(seg, t, s, W, H), fit);
  c.save();
  c.fillStyle = disc;
  c.beginPath();
  c.arc(cx, cy, r, 0, Math.PI * 2);
  c.fill();
  c.restore();
  const b = drawSmallLayout(tc, L, txtColor);
  return b ? { ...b, txt: txtColor, shape: disc, r } : null;
}

function drawBars(c: Ctx, tc: Ctx, seg: RainSeg, t: number, W: number, H: number, s: RainLyricsV1Settings, style: LyricStyleConfig, light: boolean, col: ReturnType<typeof rainColors>): ShapeOut | null {
  const { n } = rainShownAt(seg, t);
  if (n <= 0) return null;
  const { band, text: txtColor } = rainBandColors(col, light);
  const h = rainBarHeight(seg, t, s);
  const deg = rainBarTilt(seg, t, s);
  const cx = W / 2;
  const cy = (s.textY / 100) * H;
  c.save();
  c.translate(cx, cy);
  c.rotate((deg * Math.PI) / 180);
  c.fillStyle = band;
  const bw = Math.hypot(W, H) * 1.1;
  c.fillRect(-bw / 2, (-h * H) / 2, bw, h * H);
  c.restore();
  const b = drawSmallLayout(tc, smallLineLayout(seg, n, t, W, H, s, style, 0.86 * W), txtColor);
  return b ? { ...b, txt: txtColor, shape: band, r: (h * H) / 2 } : null;
}

const smoothIn = (u: number) => {
  const x = Math.max(0, Math.min(1, u));
  return x * x * (3 - 2 * x);
};

interface SmallLine {
  L: BasicWrap;
  words: string[];
  face: { family: string; weight: number };
}

/**
 * The small Coolvetica line (circle / bars) as it builds: the size and the rows are decided on the whole
 * line (basicLineLayout, like the typography effects), so the words never change size while the line
 * builds; a line too long for one row wraps into balanced rows instead of shrinking to a sliver (a 9:16
 * frame drew "these days i think are so strange" at a few pixels). The size is a share of the frame
 * scale, equal to the old share of the height at 16:9.
 */
function smallLineLayout(seg: RainSeg, n: number, tNow: number, W: number, H: number, s: RainLyricsV1Settings, style: LyricStyleConfig, maxW: number): SmallLine {
  const face = rainSmallFace(s.smallFont);
  const { part } = rainShownAt(seg, tNow);
  const full = seg.words.map((w) => normWord(w.text, style, s));
  const words = full.slice(0, n).map((tx, i) => (i === n - 1 && part && part !== seg.words[i].text ? normWord(part, style, s) : tx));
  const adv1 = (tx: string) => measureAdvance(tx, face.family, face.weight, 100, -0.02) / 100;
  const capEm = capOf(face.family, face.weight, 0.7);
  const space = Math.max(0.18, adv1('n n') - 2 * adv1('n'));
  const cap0 = (s.smallSize / 1000) * 0.75 * basicFrameScale(W, H);
  const cy = (s.textY / 100) * H;
  const key = `small|${seg.index}|${W}x${H}|${face.family}|${s.smallSize}|${s.textY}|${maxW.toFixed(1)}|${full.join('\u0001')}|${words.join('\u0001')}`;
  const L = bCached(key, () => basicLineLayout(full.map(adv1), words.map(adv1), space, capEm, W, H, cap0, cy, maxW, 1.4));
  return { L, words, face };
}

function smallBox(L: BasicWrap): RainBox {
  const b = bEmpty();
  for (const p of L.words) bGrow(b, p.x - p.w / 2, p.y - L.cap / 2, p.x + p.w / 2, p.y + L.cap / 2);
  return b;
}

function drawSmallLayout(c: Ctx, sl: SmallLine, color: string): { box: RainBox; cap: number } | null {
  const box = bEmpty();
  const { L, words, face } = sl;
  for (let i = 0; i < words.length; i++) {
    const p = L.words[i];
    const sp = textSprite({ text: words[i], family: face.family, weight: face.weight, px: L.px, color, tracking: -0.02, tight: true });
    if (!sp) continue;
    drawCentered(c, sp, p.x, p.y, L.px);
    bGrow(box, p.x - p.w / 2, p.y - L.cap / 2, p.x + p.w / 2, p.y + L.cap / 2);
  }
  return box.x1 > box.x0 ? { box, cap: L.cap } : null;
}

// ---- basic typography (Word build, Word highlight, Stacked fade-in, Script over caps, Outline words, --------
// ---- Backdrop word, One word, Word walk, Band) ----------------------------------------------------------------
//
// Matched to the user's reference clips (rainBasic.ts, work/rain-refs/spec.md). Words are cached sprites,
// layouts are cached per line (and per build step); per frame only drawImage, one fillRect (band) and one
// clip rect (outline syllable): no filters, no shadows, no per-frame text layout.

interface BFace {
  family: string;
  weight: number;
  style?: string;
  tracking: number;
}

/** Is `family` really drawn (not a fallback)? Compared against two generic fallbacks. */
function bFamilyDrawn(c: Ctx, family: string): boolean {
  const probe = 'Hamburgefonstiv 0123';
  c.save();
  try {
    for (const generic of ['monospace', 'serif']) {
      c.font = `400 40px ${generic}`;
      const a = c.measureText(probe).width;
      c.font = `400 40px ${family}, ${generic}`;
      if (Math.abs(c.measureText(probe).width - a) > 0.5) return true;
    }
    return false;
  } finally {
    c.restore();
  }
}

let coolCache: { fam: string | null; at: number } | null = null;
/** Coolvetica's family name when this device has it or the user uploaded it (re-checked every 2 s until it shows up). */
function coolveticaFamily(c: Ctx): string | null {
  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if (coolCache && (coolCache.fam || now - coolCache.at < 2000)) return coolCache.fam;
  const fam = ['"Coolvetica Rg"', '"Coolvetica"'].find((f) => bFamilyDrawn(c, f)) ?? null;
  coolCache = { fam, at: now };
  return fam;
}

/**
 * The typography faces. Letters never touch: Coolvetica Rg (one weight only) is drawn at its own 400,
 * since asking it for 700 made the browser smear a fake bold over its already tight letters (the
 * user's phone: "should", "Video game lover," merging); no face is tracked tighter than its own spacing.
 */
function bxFaces(s: RainLyricsV1Settings, c: Ctx): { sans: BFace; serif: BFace; script: BFace; tall: BFace & { squeeze: number }; italic: BFace } {
  const cool = s.smallFont === 'coolvetica' ? coolveticaFamily(c) : null;
  const se = RAIN_SERIF_FONTS.find((f) => f.id === s.bxSerif) ?? RAIN_SERIF_FONTS[0];
  const sc = RAIN_SCRIPT_FONTS.find((f) => f.id === s.bxScript) ?? RAIN_SCRIPT_FONTS[1];
  const tl = rainBigFace(s.bxTallFont);
  return {
    sans: rainBasicSansFace(s.smallFont, cool),
    serif: { family: se.family, weight: se.weight, tracking: 0.005 },
    script: { family: sc.family, weight: sc.weight, tracking: 0 },
    tall: { family: tl.family, weight: tl.weight, tracking: 0.01, squeeze: tl.squeeze },
    italic: { family: RAIN_ITALIC_FACE.family, weight: RAIN_ITALIC_FACE.weight, style: RAIN_ITALIC_FACE.style, tracking: 0.01 },
  };
}

const bAdv1 = (text: string, f: BFace) => measureAdvance(text, f.family, f.weight, 100, f.tracking, f.style ?? '') / 100;
const bCapEm = (f: BFace) => capOf(f.family, f.weight, 0.7, f.style ?? '');
const bSpaceEm = (f: BFace) => Math.max(0.18, bAdv1('n n', f) - 2 * bAdv1('n', f));

function bSprite(text: string, f: BFace, px: number, color: string, extra?: { bold?: number; stroke?: number }): TextSprite | null {
  return textSprite({ text, family: f.family, weight: f.weight, px, color, tracking: f.tracking, tight: true, fontStyle: f.style, bold: extra?.bold, stroke: extra?.stroke });
}

const bLayouts = new Map<string, unknown>();
function bCached<T>(key: string, make: () => T): T {
  let v = bLayouts.get(key) as T | undefined;
  if (v === undefined) {
    v = make();
    if (bLayouts.size > 400) bLayouts.clear();
    bLayouts.set(key, v);
  }
  return v;
}

const bEmpty = (): RainBox => ({ x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
function bGrow(b: RainBox, x0: number, y0: number, x1: number, y1: number) {
  b.x0 = Math.min(b.x0, x0);
  b.y0 = Math.min(b.y0, y0);
  b.x1 = Math.max(b.x1, x1);
  b.y1 = Math.max(b.y1, y1);
}

interface BCtx {
  c: Ctx;
  tc: Ctx;
  seg: RainSeg;
  t: number;
  W: number;
  H: number;
  /** short side */
  S: number;
  /** frame scale sqrt(W x H): the small typography sizes are a share of it */
  F: number;
  cy: number;
  s: RainLyricsV1Settings;
  style: LyricStyleConfig;
  ink: string;
  bg: string;
  muted: string;
  light: boolean;
  col: ReturnType<typeof rainColors>;
  texts: string[];
  starts: number[];
  act: { i: number; dt: number };
  fx: ReturnType<typeof bxFaces>;
  key: string;
}
type BOut = Omit<FgInfo, 'alpha'>;

const bBoxOf = (L: BasicWrap): RainBox => {
  const b = bEmpty();
  for (const p of L.words) bGrow(b, p.x - p.w / 2, p.y - L.cap / 2, p.x + p.w / 2, p.y + L.cap / 2);
  return b;
};
const bUnion = (a: RainBox, b: RainBox): RainBox => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) });

function drawBasic(c: Ctx, tc: Ctx, seg: RainSeg, e: RainBasicEffect, t: number, W: number, H: number, s: RainLyricsV1Settings, style: LyricStyleConfig, light: boolean, col: ReturnType<typeof rainColors>): FgInfo | null {
  const starts = seg.words.map((w) => w.start);
  const act = basicActive(starts, t);
  if (act.i < 0) return null;
  const alpha = basicExit(t, seg.until, seg.joined);
  if (alpha <= 0.003) return null;
  const ink = light ? col.inkLight : col.inkDark;
  const bg = light ? mix(col.cloudLo, col.cloudHi, 0.55) : col.dark;
  const fx = bxFaces(s, tc);
  const texts = seg.words.map((w) => normWord(w.text, style, s));
  const x: BCtx = {
    c,
    tc,
    seg,
    t,
    W,
    H,
    S: Math.min(W, H),
    F: basicFrameScale(W, H),
    cy: (s.textY / 100) * H,
    s,
    style,
    ink,
    bg,
    muted: mix(bg, ink, s.bxMuted / 100),
    light,
    col,
    texts,
    starts,
    act,
    fx,
    key: `${e}|${seg.index}|${W}x${H}|${texts.join(' ')}|${s.textY}|${s.bxSize}|${s.bxTall}|${s.bxTallFont}|${s.bxSerif}|${s.bxBand}|${fx.sans.family}|${fx.sans.weight}`,
  };
  c.save();
  c.globalAlpha = alpha;
  if (tc !== c) {
    tc.save();
    tc.globalAlpha = alpha;
  }
  let r: BOut | null = null;
  try {
    r =
      e === 'build'
        ? bxBuild(x)
        : e === 'highlight'
          ? bxHighlight(x)
          : e === 'fade'
            ? bxFade(x)
            : e === 'script'
              ? bxScript(x)
              : e === 'outline'
                ? bxOutline(x)
                : e === 'backdrop'
                  ? bxBackdrop(x)
                  : e === 'oneword'
                    ? bxOneWord(x)
                    : e === 'walk'
                      ? bxWalk(x)
                      : bxBand(x);
  } finally {
    if (tc !== c) tc.restore();
    c.restore();
  }
  return r && r.box.x1 > r.box.x0 ? { ...r, alpha } : null;
}

/** The words shown so far (the last one possibly a syllable step), cleaned. */
function bShownTexts(x: BCtx, upTo = Infinity): string[] {
  const { n, part } = rainShownAt(x.seg, x.t);
  const m = Math.min(n, upTo);
  return x.texts.slice(0, m).map((tx, i) => (i === n - 1 && part && part !== x.seg.words[i].text ? normWord(part, x.style, x.s) : tx));
}

/**
 * Wrapped small line of `words` in face f (cached), centred on cy. Its size and row width are decided on
 * `full` (the whole line), so a building line keeps one size.
 */
function bLine(x: BCtx, words: string[], f: BFace, cap0: number, maxW: number, tag: string, pitchEm = 1.45, full: string[] = words): BasicWrap {
  return bCached(`${x.key}|${tag}|${f.family}|${f.weight}|${cap0.toFixed(2)}|${maxW.toFixed(1)}|${words.join('\u0001')}|${full.length}`, () => {
    const adv = (ws: string[]) => ws.map((w) => bAdv1(w, f));
    return basicLineLayout(adv(full), adv(words), bSpaceEm(f), bCapEm(f), x.W, x.H, cap0, x.cy, maxW, pitchEm);
  });
}

function bDrawWords(c: Ctx, L: BasicWrap, words: string[], f: BFace, color: string, box: RainBox) {
  for (let i = 0; i < words.length; i++) {
    const p = L.words[i];
    const sp = bSprite(words[i], f, L.px, color);
    if (!sp) continue;
    drawCentered(c, sp, p.x, p.y, L.px);
    bGrow(box, p.x - p.w / 2, p.y - L.cap / 2, p.x + p.w / 2, p.y + L.cap / 2);
  }
}

/** Cap height of the small typography lines (k = the effect's own multiple): a share of the frame scale. */
const bSmallCap = (x: BCtx, k = 1) => (x.s.bxSize / 100) * x.F * k;
const bOut = (x: BCtx, box: RainBox, cap: number, extra?: Partial<BOut>): BOut => ({ box, cap, ink: x.ink, under: x.bg, inkAt: () => x.ink, ...extra });

/** Word build: the line so far, small bold sans, re-centred on every step (reference: hard cuts, swaps). */
function bxBuild(x: BCtx): BOut {
  const words = bShownTexts(x);
  const L = bLine(x, words, x.fx.sans, bSmallCap(x), 0.86 * x.W, 'build', 1.45, x.texts);
  const whole = bLine(x, x.texts, x.fx.sans, bSmallCap(x), 0.86 * x.W, 'build', 1.45, x.texts);
  const box = bEmpty();
  bDrawWords(x.tc, L, words, x.fx.sans, x.ink, box);
  return bOut(x, box, L.cap, { anchor: bBoxOf(whole), anchorCap: whole.cap });
}

/** Word highlight: the whole line dim, the sung word bold and full colour (0.08 s cross-fade). */
function bxHighlight(x: BCtx): BOut {
  const f = x.fx.sans;
  const L = bLine(x, x.texts, f, bSmallCap(x), 0.86 * x.W, 'hl');
  const dim = x.s.bxDim / 100;
  const a0 = x.tc.globalAlpha;
  const box = bEmpty();
  for (let i = 0; i < x.texts.length; i++) {
    const p = L.words[i];
    const h = basicHighlight(i, x.starts, x.t, 0.08);
    if (h < 1) {
      const sp = bSprite(x.texts[i], f, L.px, x.ink);
      if (sp) {
        x.tc.globalAlpha = a0 * dim * (1 - h);
        drawCentered(x.tc, sp, p.x, p.y, L.px);
      }
    }
    if (h > 0) {
      // a touch heavier than the dim words, never enough to close the letter gaps
      const sp = bSprite(x.texts[i], f, L.px, x.ink, { bold: 0.012 });
      if (sp) {
        x.tc.globalAlpha = a0 * h;
        drawCentered(x.tc, sp, p.x, p.y, L.px);
      }
    }
    bGrow(box, p.x - p.w / 2, p.y - L.cap / 2, p.x + p.w / 2, p.y + L.cap / 2);
  }
  x.tc.globalAlpha = a0;
  return bOut(x, box, L.cap, { anchor: { ...box }, anchorCap: L.cap });
}

/** Stacked fade-in: serif rows of 1-3 words in their final place, each word fading in as it is sung. */
function bxFade(x: BCtx): BOut {
  const f = x.fx.serif;
  // lowercase by default like every normal word (texts follow "Normal words"; the reference is lowercase)
  const words = x.texts;
  // rows as wide as the longest word (reference: "scared / i'll die of / uncertainty", "you / love / me / again")
  // (a wide frame gets rows of a few words, not a tall stack of single words)
  const cap0 = bSmallCap(x, 1.3);
  const px0 = cap0 / Math.max(0.1, bCapEm(f));
  const longest = Math.max(...words.map((w) => bAdv1(w, f))) * px0;
  // (a 16:9 frame takes rows of two or three words: at 0.42 W "these days i think are so strange" stacked
  // five rows from the top of the frame into the paw print)
  const L = bLine(x, words, f, cap0, Math.min(0.86 * x.W, Math.max(longest * 1.04, 0.3 * x.S, (x.W > x.H ? 0.62 : 0.42) * x.W)), 'fade', 1.32);
  const acc = x.s.bxAccentOn ? basicAccentIndex(words) : -1;
  const a0 = x.tc.globalAlpha;
  const box = bEmpty();
  for (let i = 0; i <= x.act.i && i < words.length; i++) {
    const a = basicFadeIn(x.t - x.starts[i], x.s.bxFadeSec);
    if (a <= 0) continue;
    const p = L.words[i];
    const sp = bSprite(words[i], f, L.px, i === acc ? x.s.bxAccent : x.ink);
    if (!sp) continue;
    x.tc.globalAlpha = a0 * a;
    drawCentered(x.tc, sp, p.x, p.y, L.px);
    bGrow(box, p.x - p.w / 2, p.y - L.cap / 2, p.x + p.w / 2, p.y + L.cap / 2);
  }
  x.tc.globalAlpha = a0;
  return bOut(x, box, L.cap, { anchor: bBoxOf(L), anchorCap: L.cap });
}

/** A tall condensed capital word fitted to the frame (cached per word). */
function bTall(x: BCtx, word: string): { px: number; sx: number; cap: number; w: number } {
  const f = x.fx.tall;
  return bCached(`${x.key}|tall|${word}`, () => {
    const a = bAdv1(word, f);
    // never taller than 0.64 H: on a 16:9 frame 75 % of the short side ran from the top edge into the paw
    // print and the handle
    const fit = basicTallFit(a, bCapEm(f), Math.min((x.s.bxTall / 100) * x.S, 0.64 * x.H), 0.9 * x.W, 0.82 * f.squeeze);
    const sx = Math.min(fit.sx, f.squeeze);
    return { ...fit, sx, w: a * fit.px * sx };
  });
}

/**
 * The still box of a line of tall words (one at a time): the tallest of them, at least half the frame
 * wide, centred. The handle keys off it, so it holds one place for the line instead of hopping with
 * every word's width.
 */
function bTallAnchor(x: BCtx, words: string[]): { box: RainBox; cap: number } {
  return bCached(`${x.key}|tallanchor|${words.join('\u0001')}`, () => {
    let cap = 0;
    let w = 0.5 * x.W;
    for (const wd of words) {
      const T = bTall(x, wd);
      cap = Math.max(cap, T.cap);
      w = Math.max(w, T.w);
    }
    return { box: { x0: x.W / 2 - w / 2, y0: x.cy - cap / 2, x1: x.W / 2 + w / 2, y1: x.cy + cap / 2 }, cap };
  });
}

/** Script over caps: the giant muted caps word and the same word in script across it, tilted. */
function bxScript(x: BCtx): BOut {
  const i = x.act.i;
  const word = x.texts[i].toUpperCase();
  const T = bTall(x, word);
  const sp = bSprite(word, x.fx.tall, T.px, x.muted);
  const cx = x.W / 2;
  if (sp) drawCentered(x.c, sp, cx, x.cy, T.px, T.sx);
  const sf = x.fx.script;
  const lower = x.texts[i].toLowerCase();
  const sadv = Math.max(0.05, bAdv1(lower, sf));
  const spx = Math.min((T.w * 0.86) / sadv, T.px * 0.72, (0.92 * x.W) / sadv);
  const ss = bSprite(lower, sf, spx, x.ink);
  if (ss) {
    x.tc.save();
    // the script's lowercase sits low in its cap box: lifted onto the middle of the caps
    x.tc.translate(cx, x.cy - spx * 0.12);
    // a script line right after another one tilts the other way
    x.tc.rotate(((x.seg.variant % 2 === 1 ? -x.s.bxTilt : x.s.bxTilt) * Math.PI) / 180);
    drawCentered(x.tc, ss, 0, 0, spx);
    x.tc.restore();
  }
  const box = bEmpty();
  bGrow(box, cx - T.w / 2, x.cy - T.cap / 2, cx + T.w / 2, x.cy + T.cap / 2);
  const A = bTallAnchor(x, x.texts.map((t) => t.toUpperCase()));
  return bOut(x, box, T.cap, { anchor: A.box, anchorCap: 0 });
}

/**
 * Outline words: one tall word at a time, outline / solid alternately; a word in outline fills the syllable
 * being sung (reference IMMATURITY: I / MMA / TU / RI / TY).
 */
function bxOutline(x: BCtx): BOut {
  const i = x.act.i;
  const word = x.texts[i].toUpperCase();
  const T = bTall(x, word);
  const f = x.fx.tall;
  const cx = x.W / 2;
  const box = bEmpty();
  bGrow(box, cx - T.w / 2, x.cy - T.cap / 2, cx + T.w / 2, x.cy + T.cap / 2);
  const A = bTallAnchor(x, x.texts.map((t) => t.toUpperCase()));
  const extra = { anchor: A.box, anchorCap: 0 };
  const solid = bSprite(word, f, T.px, x.ink);
  const w = x.seg.words[i];
  const parts = bCached(`${x.key}|parts|${i}`, () => {
    const p = rainWordParts(w);
    const up = p.parts.map((q) => clean(q, x.style).toUpperCase());
    return { starts: p.partStarts, prefix: up.map((q) => bAdv1(q, f)) };
  });
  // an outline line right after another one starts solid instead (the two never open the same way)
  if (basicOutlineSolid(i + (x.seg.variant % 2), parts.prefix.length)) {
    if (solid) drawCentered(x.tc, solid, cx, x.cy, T.px, T.sx);
    return bOut(x, box, T.cap, extra);
  }
  const lw = Math.max(1, (x.s.bxStroke / 1000) * x.S);
  // the stroke em is quantised so a word keeps one sprite
  const em = Math.round((lw / T.px) * 2000) / 2000;
  const ol = bSprite(word, f, T.px, x.ink, { stroke: Math.max(0.0005, em) });
  if (ol) drawCentered(x.tc, ol, cx, x.cy, T.px, T.sx);
  if (parts.prefix.length > 1 && solid) {
    const k = basicPartAt(parts.starts, x.t);
    const sp = basicSyllableSpan(parts.prefix, k);
    const left = cx - T.w / 2;
    const pad = T.cap;
    const x0 = sp.a <= 0 ? left - pad : left + sp.a * T.w;
    const x1 = sp.b >= 1 ? left + T.w + pad : left + sp.b * T.w;
    if (x1 > x0) {
      x.tc.save();
      x.tc.beginPath();
      x.tc.rect(x0, 0, x1 - x0, x.H);
      x.tc.clip();
      drawCentered(x.tc, solid, cx, x.cy, T.px, T.sx);
      x.tc.restore();
    }
  }
  return bOut(x, box, T.cap, extra);
}

/** Backdrop word: the small line builds; its last word comes in giant behind it, syllable by syllable. */
function bxBackdrop(x: BCtx): BOut {
  const last = x.texts.length - 1;
  const { n, part } = rainShownAt(x.seg, x.t);
  const box = bEmpty();
  let cap = 0;
  const fullT = bTall(x, x.texts[last].toUpperCase());
  let anchor: RainBox = { x0: x.W / 2 - fullT.w / 2, y0: x.cy - fullT.cap / 2, x1: x.W / 2 + fullT.w / 2, y1: x.cy + fullT.cap / 2 };
  if (n - 1 === last) {
    const T = fullT;
    const shown = (part && part !== x.seg.words[last].text ? normWord(part, x.style, x.s) : x.texts[last]).toUpperCase();
    const sp = bSprite(shown, x.fx.tall, T.px, x.muted);
    if (sp) drawCentered(x.c, sp, x.W / 2, x.cy, T.px, T.sx);
    const w = bAdv1(shown, x.fx.tall) * T.px * T.sx;
    bGrow(box, x.W / 2 - w / 2, x.cy - T.cap / 2, x.W / 2 + w / 2, x.cy + T.cap / 2);
    cap = T.cap;
  }
  const words = bShownTexts(x, last);
  const lead = x.texts.slice(0, last);
  if (lead.length) anchor = bUnion(anchor, bBoxOf(bLine(x, lead, x.fx.sans, bSmallCap(x), 0.86 * x.W, 'bd', 1.45, lead)));
  if (words.length) {
    const L = bLine(x, words, x.fx.sans, bSmallCap(x), 0.86 * x.W, 'bd', 1.45, lead);
    bDrawWords(x.tc, L, words, x.fx.sans, x.ink, box);
    cap = Math.max(cap, L.cap);
  }
  return bOut(x, box, cap, { anchor, anchorCap: 0 });
}

/** One word: bold italic capitals, centred, one word at a time. */
function bxOneWord(x: BCtx): BOut {
  const word = x.texts[x.act.i].toUpperCase();
  const L = bLine(x, [word], x.fx.italic, bSmallCap(x, 1.7), 0.86 * x.W, 'one');
  const box = bEmpty();
  bDrawWords(x.tc, L, [word], x.fx.italic, x.ink, box);
  // the still anchor: the widest word of the line
  const anchor = bCached(`${x.key}|oneanchor`, () => {
    let b: RainBox | null = null;
    for (const t of x.texts) {
      const bb = bBoxOf(bLine(x, [t.toUpperCase()], x.fx.italic, bSmallCap(x, 1.7), 0.86 * x.W, 'one'));
      b = b ? bUnion(b, bb) : bb;
    }
    return b as RainBox;
  });
  return bOut(x, box, L.cap, { anchor, anchorCap: L.cap });
}

/**
 * Word walk: the whole line laid out left to right across the frame (as one or two balanced rows), only
 * the word being sung solid in its own place, the words already sung staying faint behind it, so each
 * word's spot reads as the next step along the line rather than a word dropped somewhere at random.
 */
function bxWalk(x: BCtx): BOut {
  const f = x.fx.sans;
  const { n, part } = rainShownAt(x.seg, x.t);
  const i = n - 1;
  const L = bLine(x, x.texts, f, bSmallCap(x, 1.25), 0.88 * x.W, 'walk');
  const a0 = x.tc.globalAlpha;
  const box = bEmpty();
  for (let k = 0; k <= i && k < x.texts.length; k++) {
    const a = basicWalkAlpha(k, i, 0.22);
    if (a <= 0) continue;
    const p = L.words[k];
    // the sung word may be a syllable step: it grows from its slot's left end
    const text = k === i && part && part !== x.seg.words[k].text ? normWord(part, x.style, x.s) : x.texts[k];
    const w = text === x.texts[k] ? p.w : bAdv1(text, f) * L.px;
    const cx = p.x - p.w / 2 + w / 2;
    const sp = bSprite(text, f, L.px, x.ink);
    if (!sp) continue;
    x.tc.globalAlpha = a0 * a;
    drawCentered(x.tc, sp, cx, p.y, L.px);
    if (k === i) bGrow(box, cx - w / 2, p.y - L.cap / 2, cx + w / 2, p.y + L.cap / 2);
  }
  x.tc.globalAlpha = a0;
  return bOut(x, box, L.cap, { anchor: bBoxOf(L), anchorCap: L.cap });
}

const base0 = (x: BCtx) => Math.min(x.H, 0.9 * x.W);

/**
 * Band: a solid band eases open across the middle; the line builds above it, the whole line sits under it.
 * A line too long for one row wraps into balanced rows (both blocks) instead of shrinking to a sliver (a
 * 9:16 frame drew a seven-word line a few pixels tall); the block above grows upward from the band.
 */
function bxBand(x: BCtx): BOut {
  const { band, text: onBand } = rainBandColors(x.col, x.light);
  const f = x.fx.italic;
  const cap0 = bSmallCap(x, 1.0);
  const pitchEm = 1.42;
  // the whole line, wrapped on its own (size and rows decided on the whole line)
  const whole = bLine(x, x.texts, f, cap0, 0.86 * x.W, 'band', pitchEm);
  const blockH = (whole.rows - 1) * whole.pitch + whole.cap;
  // the band's height is a share of the frame height, but never taller than the frame is wide (a tall
  // 9:16 frame got a band filling most of it), and narrower when the blocks around it would leave the
  // frame or run into the paw print at the bottom (both stay inside 6-84 % of the height)
  const room = 2 * Math.min(0.84 * x.H - x.cy, x.cy - 0.06 * x.H) - 2 * (blockH + 0.75 * whole.cap);
  const base = base0(x);
  const frac = Math.max(0.05, Math.min(x.s.bxBand / 100, room / base));
  const full = frac * base;
  const h = basicBandHeight(x.t - x.seg.start, 0.35, base, frac);
  x.c.fillStyle = band;
  x.c.fillRect(0, x.cy - h / 2, x.W, h);
  const gap = whole.cap * 0.75;
  // whole-line block under the band: its first row just under the band's lower edge
  const firstRowY = whole.words.length ? Math.min(...whole.words.map((p) => p.y)) : x.cy;
  const dyBot = x.cy + full / 2 + gap + whole.cap / 2 - firstRowY;
  const box = bEmpty();
  const drawAt = (L: BasicWrap, words: string[], dy: number, grow: boolean) => {
    for (let i = 0; i < words.length; i++) {
      const p = L.words[i];
      const sp = bSprite(words[i], f, L.px, x.ink);
      if (!sp) continue;
      drawCentered(x.tc, sp, p.x, p.y + dy, L.px);
      if (grow) bGrow(box, p.x - p.w / 2, p.y + dy - L.cap / 2, p.x + p.w / 2, p.y + dy + L.cap / 2);
    }
  };
  // the line so far above the band: same size and row breaks as the whole line, its last row just over
  // the band's upper edge
  const sofar = bShownTexts(x);
  if (sofar.length) {
    const L = bLine(x, sofar, f, cap0, 0.86 * x.W, 'band', pitchEm, x.texts);
    const lastRowY = Math.max(...L.words.map((p) => p.y));
    drawAt(L, sofar, x.cy - full / 2 - gap - whole.cap / 2 - lastRowY, true);
  }
  drawAt(whole, x.texts, dyBot, true);
  const wb = bBoxOf(whole);
  const cyB = x.cy;
  return bOut(x, box, whole.cap, {
    inkAt: (_px, py) => (Math.abs(py - cyB) < h / 2 ? onBand : x.ink),
    // the handle sits inside the band (in the band's text colour), not crowding the line under it
    anchor: { x0: wb.x0, y0: x.cy - h / 2, x1: wb.x1, y1: x.cy + h / 2 },
    anchorCap: whole.cap,
    // (shown once the band has opened over its spot)
    wmBand: { y0: x.cy - full / 2, y1: x.cy + full / 2, ink: onBand, alpha: full > 0 ? Math.max(0, Math.min(1, (h / full - 0.75) / 0.25)) : 0 },
  });
}
