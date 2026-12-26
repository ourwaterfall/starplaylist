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
import { noteTikTokAnchor } from './tiktokWatermark';
import { cloudGridSize, fillCloudGrid, rainCloudFields, rainWarpTable } from './rainCloudWarp';
import {
  easeGlide,
  easeOutPow,
  planRain,
  rainBarHeight,
  rainBarTilt,
  rainBigEntry,
  rainBigFace,
  rainBigFit,
  rainCircleRadius,
  rainClusterFit,
  rainClusterOrigin,
  rainBandColors,
  rainColors,
  rainCutProgress,
  rainCutRadius,
  rainDissolveAt,
  rainExitZoom,
  rainGiantWord,
  rainLayoutCluster,
  rainLightAt,
  rainLyricsV1Settings,
  rainRandomFace,
  rainScriptFace,
  rainSegAt,
  rainShownAt,
  rainSmallFace,
  rainSplitParts,
  rainStackRows,
  rainTextFace,
  rainWm2Spot,
  rainWmOnLine,
  rainWmSpot,
  smooth01,
  type RainBox,
  type RainCluster,
  type RainCutShape,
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
  const key = [
    s.only, s.wRandom, s.wBig, s.wCircle, s.wBars, s.wLine, s.wStack, s.wOutline, s.wLayered, s.wBadge, s.wSplit, s.wEcho,
    s.maxWords, s.flipWords, s.startLight, s.popOn, s.scaleDownOn, s.stretchOn, s.randomExit, s.seed, syllableTimingKey(),
  ].join('|');
  if (planCache && planCache.lyrics === lyrics && planCache.key === key) return planCache.plan;
  const plan = planRain(lyrics, s);
  planCache = { lyrics, key, plan };
  return plan;
}

const clusterCache = new Map<string, { c: RainCluster; fit: number }>();

function clean(text: string, style: LyricStyleConfig): string {
  return style.blurProfanity !== false && shouldBlurLyricWord(text, true) ? maskCurseWord(text) : text;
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
  const s = settingsFor(style);
  const col = rainColors(s);
  const plan = o.planOverride ?? planFor(Array.isArray(o.lyrics) ? o.lyrics : [], s);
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
  // boxes of any OTHER scene still visible this frame (a dissolving outgoing scene, or the old scene
  // inside the cutout shape): the stamp must stay clear of all visible text, not only the new scene
  const extraBoxes: Array<{ box: RainBox; cap: number }> = [];
  if (dis) {
    const off = scratchCanvas('rain-lyrics-v1-dissolve', W, H);
    if (off) {
      const oc = off.ctx;
      oc.setTransform(1, 0, 0, 1, 0, 0);
      oc.globalAlpha = 1;
      oc.globalCompositeOperation = 'source-over';
      drawSceneBg(oc, dis.seg, dis.tScene, W, H, s, col);
      const dfg = drawSceneFg(oc, oc, dis.seg, dis.tScene, W, H, s, style, col);
      c.save();
      c.globalAlpha = dis.alpha;
      const cy = (s.textY / 100) * H;
      const z = dis.zoom;
      if (dfg) {
        const cx = W / 2;
        const b = dfg.box;
        extraBoxes.push({
          box: { x0: cx + (b.x0 - cx) * z, y0: cy + (b.y0 - cy) * z, x1: cx + (b.x1 - cx) * z, y1: cy + (b.y1 - cy) * z },
          cap: dfg.cap * z,
        });
      }
      c.drawImage(off.canvas as unknown as CanvasImageSource, 0, 0, W, H, W / 2 - (W / 2) * z, cy - cy * z, W * z, H * z);
      c.restore();
    }
  }
  const fg = drawSceneFg(c, tc, seg, t, W, H, s, style, col);
  const cut = findCut(plan, seg, t, s);
  if (cut) {
    const cfg = drawCutOverlay(c, cut, W, H, s, style, col);
    if (cfg) {
      // the old scene is only visible inside the cut shape; clip its box to the shape's bounding box
      // (and the frame), and ignore it when that is still almost the whole frame (a zoomed-out old
      // line that fills the cut): anchoring to the new text keeps the stamp near the words instead
      // of pushing it to a corner for the length of the cut
      const r = rainCutRadius(cut.u, W, H) * 1.1;
      const cx = W / 2;
      const cy = (s.textY / 100) * H;
      const b = cfg.box;
      const bx = {
        x0: Math.max(0, cx - r, b.x0),
        y0: Math.max(0, cy - r, b.y0),
        x1: Math.min(W, cx + r, b.x1),
        y1: Math.min(H, cy + r, b.y1),
      };
      // a zoomed-out old line can have a huge unclipped box even when the cut shows only a tiny
      // piece of it; anchoring to that box would drag the stamp far from the new words
      if (b.x1 - b.x0 < W * 0.8 && b.y1 - b.y0 < H * 0.75 && bx.x1 > bx.x0 + 1 && bx.y1 > bx.y0 + 1) {
        extraBoxes.push({ box: bx, cap: cfg.cap });
      }
    }
  }
  prefetchBig(plan, si, t, W, H, s, style, col);
  if (s.pawShow) drawPaw(c, W / 2, H * 0.942, 0.062 * H * (s.pawSize / 100), col.inkDark, light ? col.inkLight : null);
  const wmOn = s.wmShow && withResolvedWatermark(s, style).wmText.trim() !== '';
  // Watermark v3 (the shared TikTok stamp): report where the text is NOW (box + the spot Watermark v1
  // would take), so the stamp follows the words frame by frame like v1
  if (wmOn && s.wmMode === 'v3') reportStamp(plan, si, seg, fg, extraBoxes, t, W, H, s, style);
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
  const a = fg.alpha * Math.min(1, Math.max(0, (t - seg.start) / WM_FADE_SEC));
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
  const p = rainWmSpot(place, fg.box, m0.w, m0.h, W, H, seg.index, s.seed);
  const ink = fg.inkAt(p.x, p.y);
  const m = ink === fg.ink ? m0 : wmSprite(txt, H, s, ink, 0.036);
  if (!m) return;
  c.save();
  c.globalAlpha = a * 0.9;
  drawCentered(c, m.sp, p.x, p.y, m.px);
  c.restore();
}

/**
 * Reports this frame to the TikTok stamp (Watermark v3). Rain v1 uses ONE fixed spot just under the
 * middle of the text (tight, constant gap, never touching), and the middle of the frame when no lyric
 * is on screen, so the stamp follows the words closely instead of jumping to corners / old positions.
 */
function reportStamp(
  plan: RainPlan,
  si: number,
  seg: RainSeg | null,
  fg: FgInfo | null,
  extra: Array<{ box: RainBox; cap: number }>,
  t: number,
  W: number,
  H: number,
  s: RainLyricsV1Settings,
  style: LyricStyleConfig
) {
  const boxes: Array<{ box: RainBox; cap: number }> = [];
  if (fg) boxes.push(fg);
  boxes.push(...extra);
  let box: RainBox | null = null;
  let cap = 0;
  for (const f of boxes) {
    box = unionBox(box, f.box);
    cap = Math.max(cap, f.cap);
  }
  if (!box) {
    // no text on screen: centre the stamp in the frame
    const next = plan.segs.findIndex((x) => x.start > t);
    const prev = next < 0 ? plan.segs.length - 1 : next - 1;
    const gapCap = 0.04 * H;
    noteTikTokAnchor(null, {
      x: W / 2,
      y: H / 2,
      cap: gapCap,
      screen: 100000 + Math.max(0, next < 0 ? plan.segs.length : next),
      line: Math.max(0, next < 0 ? plan.segs.length : next),
      start: prev >= 0 ? plan.segs[prev].until : 0,
      end: next >= 0 ? plan.segs[next].start : Number.POSITIVE_INFINITY,
      box: { x0: W / 2, y0: H / 2, x1: W / 2, y1: H / 2 },
      followSpot: 'below-centre',
      center: true,
      tightGap: true,
    });
    return;
  }
  // the words fill the frame top to bottom (a giant zoom exit, a cut's zoomed old line): there is
  // no clear band above or below them, so let the stamp hide for these frames instead of touching
  const lc = Math.min(Math.max(1, cap), 0.12 * Math.min(W, H));
  const need = 0.62 * lc;
  if (H - box.y1 < need && box.y0 < need) return;
  // during a cutout gap the old scene is still visible inside the shape, with no current segment
  let screen: number;
  let start: number;
  let end: number;
  if (seg && si >= 0) {
    screen = seg.index;
    start = seg.start;
    end = seg.until;
  } else {
    const next = plan.segs.findIndex((x) => x.start > t);
    const prev = next < 0 ? plan.segs.length - 1 : next - 1;
    screen = 100000 + Math.max(0, next < 0 ? plan.segs.length : next);
    start = prev >= 0 ? plan.segs[prev].until : 0;
    end = next >= 0 ? plan.segs[next].start : Number.POSITIVE_INFINITY;
  }
  noteTikTokAnchor(null, {
    x: (box.x0 + box.x1) / 2,
    y: box.y1,
    cap: Math.max(1, cap),
    screen,
    start,
    end,
    box,
    followSpot: 'below-centre',
    fixedSpot: 'below-centre',
    tightGap: true,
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
    r = seg.effect === 'random' ? drawRandom(tc, seg, t, W, H, s, style, ink) : drawBig(c, tc, seg, t, W, H, s, style, ink, col, light);
    return r ? { box: r.box, cap: r.cap, alpha: r.alpha ?? 1, ink, under: bg, inkAt: () => ink } : null;
  }
  if (seg.effect === 'circle') {
    const d = drawCircle(c, tc, seg, t, W, H, s, style, light, col);
    if (!d) return null;
    const cx = W / 2;
    const cy = (s.textY / 100) * H;
    return { box: d.box, cap: d.cap, alpha: 1, ink: d.txt, under: d.shape, inkAt: (x, y) => (Math.hypot(x - cx, y - cy) < d.r ? d.txt : ink) };
  }
  if (seg.effect === 'bars') {
    const d = drawBars(c, tc, seg, t, W, H, s, style, light, col);
    if (!d) return null;
    const cy = (s.textY / 100) * H;
    return { box: d.box, cap: d.cap, alpha: 1, ink: d.txt, under: d.shape, inkAt: (_x, y) => (Math.abs(y - cy) < d.r ? d.txt : ink) };
  }
  if (seg.effect === 'line') return drawLineEffect(tc, seg, t, W, H, s, style, light, col);
  if (seg.effect === 'stack') return drawStackEffect(tc, seg, t, W, H, s, style, light, col);
  if (seg.effect === 'outline') return drawOutlineEffect(c, tc, seg, t, W, H, s, style, light, col);
  if (seg.effect === 'layered') return drawLayeredEffect(c, tc, seg, t, W, H, s, style, light, col);
  if (seg.effect === 'badge') return drawBadgeEffect(c, tc, seg, t, W, H, s, style, light, col);
  if (seg.effect === 'split') return drawSplitEffect(c, tc, seg, t, W, H, s, style, light, col);
  if (seg.effect === 'echo') return drawEchoEffect(c, tc, seg, t, W, H, s, style, light, col);
  return null;
}

function drawRandom(c: Ctx, seg: RainSeg, t: number, W: number, H: number, s: RainLyricsV1Settings, style: LyricStyleConfig, ink: string): { box: RainBox; cap: number; alpha: number } | null {
  const { n, part } = rainShownAt(seg, t);
  if (n <= 0) return null;
  const face = rainRandomFace(s.randomFont);
  const texts = seg.words.map((w) => clean(w.text, style));
  const key = `${seg.index}|${W}x${H}|${texts.join(' ')}|${s.randomFont}|${s.randomSize}|${s.randomSmall}|${s.randomSmallShare}|${s.randomJitter}|${s.randomRowWidth}|${s.randomTwoRows}|${s.seed}`;
  let cl = clusterCache.get(key);
  if (!cl) {
    const c0 = rainLayoutCluster(texts, W, H, s, seg.index, (txt, px) => measureAdvance(txt, face.family, face.weight, px, -0.01));
    const fit = rainClusterFit(c0, W, H);
    // a cluster too big for the frame is laid out again smaller (never leaves the frame)
    const c1 = fit < 1 ? rainLayoutCluster(texts, W, H, { ...s, randomSize: s.randomSize * fit }, seg.index, (txt, px) => measureAdvance(txt, face.family, face.weight, px, -0.01)) : c0;
    cl = { c: c1, fit };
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
    const txt = i === n - 1 && part && part !== seg.words[i].text ? clean(part, style) : texts[i];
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

function drawBig(
  c: Ctx,
  tc: Ctx,
  seg: RainSeg,
  t: number,
  W: number,
  H: number,
  s: RainLyricsV1Settings,
  style: LyricStyleConfig,
  ink: string,
  col: ReturnType<typeof rainColors>,
  light: boolean,
): { box: RainBox; cap: number } | null {
  const { n, landed } = rainShownAt(seg, t);
  if (n <= 0) return null;
  const i = n - 1;
  const big = bigSprite(seg, i, W, H, s, style, ink);
  if (!big) return null;
  const { fit } = big;
  const e = rainBigEntry(seg, i, t - landed, s);
  const cx = W / 2;
  const cy = (s.textY / 100) * H;
  const dt = t - landed;
  // stutter entry: rapid beats on the word; every other beat flips the colours when asked
  let stutterOn = false;
  let stutterBeat = 0;
  if (s.bigStutter) {
    const dur = Math.max(0, s.bigStutterCount) / Math.max(0.5, s.bigStutterRate);
    if (dt < dur) {
      stutterOn = true;
      stutterBeat = Math.floor(dt * Math.max(0.5, s.bigStutterRate));
    }
  }
  const invert = stutterOn && s.bigStutterInvert && stutterBeat % 2 === 1;
  const invInk = light ? col.inkDark : col.inkLight;
  const wordInk = invert ? invInk : ink;
  const beatK = stutterOn && !invert && stutterBeat % 2 === 1 ? 1.08 : 1;
  if (invert) {
    c.save();
    c.fillStyle = ink;
    c.fillRect(0, 0, W, H);
    c.restore();
  }
  const sprites = invert ? bigSprites(seg, i, W, H, s, style, wordInk) : big;
  if (!sprites) return null;
  const sp = sprites.sp;
  const px = fit.px;
  const sx = fit.sx * e.sx * beatK;
  const sy = e.sy * beatK;
  const alpha = 1;
  // 3D extrude: stacked copies of the word behind it, in the second accent colour
  if (s.bigStyle === 'extrude' && s.bigExtrude > 0) {
    const depth = (s.bigExtrude / 100) * px;
    const steps = Math.max(1, Math.min(10, Math.ceil(depth / 3)));
    const ex = textSprite({
      text: big.word,
      family: big.face.family,
      weight: big.face.weight,
      px,
      color: s.accent2,
      tight: true,
      bold: big.bold,
      distress: s.distress > 0 ? s.distress / 100 : undefined,
      distressScale: s.distressScale,
      distressSeed: 7,
    });
    if (ex) {
      for (let k = steps; k >= 1; k--) {
        const f = k / steps;
        drawCentered(tc, ex, cx + depth * 0.62 * f, cy + depth * 0.62 * f, px, sx, sy);
      }
    }
  }
  if (s.bigStyle === 'outline') {
    const os = textSprite({
      text: big.word,
      family: big.face.family,
      weight: big.face.weight,
      px,
      color: wordInk,
      tight: true,
      bold: big.bold,
      outline: s.bigOutline / 100,
      fill: false,
      distress: s.distress > 0 ? s.distress / 100 : undefined,
      distressScale: s.distressScale,
      distressSeed: 5,
    });
    if (os) {
      tc.save();
      tc.globalAlpha = alpha;
      drawCentered(tc, os, cx, cy, px, sx, sy);
      if (s.bigFill) {
        const p = lineProgress(seg, t);
        if (p > 0.001) {
          const k = px / sp.px;
          const hw = (sp.adv * k * sx) / 2;
          const hh = (sp.cap * k * sy) / 2;
          tc.save();
          tc.beginPath();
          tc.rect(cx - hw - px * 0.1, cy + hh - 2 * hh * p, 2 * hw + px * 0.2, 2 * hh * p + px * 0.1);
          tc.clip();
          drawCentered(tc, sp, cx, cy, px, sx, sy);
          tc.restore();
        }
      }
      tc.restore();
    }
  } else {
    tc.save();
    if (s.bigStyle === 'ghost') tc.globalAlpha = alpha * Math.max(0, Math.min(1, s.bigGhostAlpha / 100));
    else if (s.bigStyle === 'layered') tc.globalAlpha = alpha * Math.max(0, Math.min(1, s.bigGhostAlpha / 100));
    else tc.globalAlpha = alpha;
    drawCentered(tc, sp, cx, cy, px, sx, sy);
    tc.restore();
  }
  // script duplicate (over / under the big word)
  if ((s.bigScript || s.bigStyle === 'script' || s.bigStyle === 'layered') && !invert) {
    const sf = rainScriptFace(s.scriptFont);
    const scPx = px * Math.max(0.25, s.bigScriptScale / 100);
    const scText = clean(seg.words[i].text, style);
    const scSp = textSprite({
      text: scText,
      family: sf.family,
      weight: sf.weight,
      px: scPx,
      color: s.accent1,
      tight: true,
      distress: s.distress > 0 ? s.distress / 100 : undefined,
      distressScale: s.distressScale,
      distressSeed: 9,
    });
    if (scSp) {
      tc.save();
      tc.globalAlpha = alpha;
      drawCentered(tc, scSp, cx, cy + px * 0.1, scPx, 1, 1);
      tc.restore();
    }
  }
  const k = px / sp.px;
  const hw = (sp.adv * k * sx) / 2;
  const hh = (sp.cap * k * sy) / 2;
  return { box: { x0: cx - hw, y0: cy - hh, x1: cx + hw, y1: cy + hh }, cap: hh * 2 };
}

/**
 * A big word's sprite and fit: one ink-tight sprite per word at its resting size, scaled every frame
 * (the 0.12 s scale-down entry draws it enlarged: a 1.7x sprite cost ~9 M px to raster and stalled the
 * frame the word landed).
 */
interface BigSprites {
  sp: TextSprite;
  fit: { px: number; sx: number };
  word: string;
  face: ReturnType<typeof rainBigFace>;
  bold: number;
}

function bigSprites(seg: RainSeg, i: number, W: number, H: number, s: RainLyricsV1Settings, style: LyricStyleConfig, ink: string): BigSprites | null {
  const face = rainBigFace(s.bigFont);
  const word = clean(seg.words[i].text, style).toUpperCase();
  const bold = (s.bigBold / 100) * 0.03;
  // the outline adds `bold` em on every side: fitted as part of the word
  const outlineEm = s.bigStyle === 'outline' ? s.bigOutline / 100 : 0;
  const capEm = capOf(face.family, face.weight, 0.7) + 2 * (bold + outlineEm);
  const adv1 = measureAdvance(word, face.family, face.weight, 1, 0) + 2 * (bold + outlineEm);
  const fit = rainBigFit(adv1, capEm, W, H, s, face.squeeze);
  const sp = textSprite({
    text: word,
    family: face.family,
    weight: face.weight,
    px: fit.px,
    color: ink,
    tight: true,
    bold,
    distress: s.distress > 0 ? s.distress / 100 : undefined,
    distressScale: s.distressScale,
    distressSeed: 3,
  });
  return sp ? { sp, fit, word, face, bold } : null;
}
const bigSprite = bigSprites;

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
  const r = rainCircleRadius(seg, t, s, W, H);
  c.save();
  c.fillStyle = disc;
  c.beginPath();
  c.arc(cx, cy, r, 0, Math.PI * 2);
  c.fill();
  c.restore();
  const b = drawSmallLine(tc, seg, n, t, cx, cy, H, s, style, txtColor, Math.min(W * 0.9, r * 1.7));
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
  const b = drawSmallLine(tc, seg, n, t, cx, cy, H, s, style, txtColor, W * 0.86);
  return b ? { ...b, txt: txtColor, shape: band, r: (h * H) / 2 } : null;
}

/** The small Coolvetica line (circle / bars), centred, shrunk to fit maxW. */
function drawSmallLine(c: Ctx, seg: RainSeg, n: number, tNow: number, cx: number, cy: number, H: number, s: RainLyricsV1Settings, style: LyricStyleConfig, color: string, maxW: number): { box: RainBox; cap: number } | null {
  const face = rainSmallFace(s.smallFont);
  const { part } = rainShownAt(seg, tNow);
  const text = seg.words
    .slice(0, n)
    .map((w, i) => clean(i === n - 1 && part ? part : w.text, style))
    .join(' ');
  const capEm = capOf(face.family, face.weight, 0.7);
  let px = ((s.smallSize / 1000) * H) / capEm;
  const adv = measureAdvance(text, face.family, face.weight, px, -0.02);
  if (adv > maxW) px *= maxW / adv;
  const sp = textSprite({ text, family: face.family, weight: face.weight, px, color, tracking: -0.02, tight: true });
  if (!sp) return null;
  drawCentered(c, sp, cx, cy, px);
  const k = px / sp.px;
  const hw = (sp.adv * k) / 2;
  const hh = (sp.cap * k) / 2;
  return { box: { x0: cx - hw, y0: cy - hh, x1: cx + hw, y1: cy + hh }, cap: hh * 2 };
}

// ---- new reference effects (inline, stack, outline, layered, badge, split, echo) -------------------------

type FaceLike = { family: string; weight: number; italic?: boolean };
const clamp01 = (u: number) => Math.max(0, Math.min(1, u));
const invOut = (a: number) => 1 - clamp01(a);

function outAlpha(seg: RainSeg, t: number, sec = 0.2): number {
  if (seg.joined) return 1;
  const dur = Math.min(sec, Math.max(0.06, (seg.until - seg.start) * 0.35));
  return 1 - smooth01(clamp01((t - (seg.until - dur)) / dur));
}

function lineProgress(seg: RainSeg, t: number): number {
  const last = seg.words[seg.words.length - 1];
  if (!last) return 0;
  const span = Math.max(0.15, last.start - seg.start);
  return clamp01((t - seg.start) / span);
}

function mkSprite(text: string, face: FaceLike, px: number, color: string, s: RainLyricsV1Settings, o?: { tracking?: number; bold?: number; outline?: number; fill?: boolean; seed?: number }): TextSprite | null {
  return textSprite({
    text,
    family: face.family,
    weight: face.weight,
    px,
    color,
    tracking: o?.tracking ?? 0,
    fontStyle: face.italic ? 'italic' : undefined,
    tight: true,
    bold: o?.bold,
    outline: o?.outline,
    fill: o?.fill,
    distress: s.distress > 0 ? s.distress / 100 : undefined,
    distressScale: s.distressScale,
    distressSeed: o?.seed ?? 1,
  });
}

function roundRectPath(c: Ctx, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.max(0, Math.min(r, Math.min(w, h) / 2));
  c.beginPath();
  c.moveTo(x + rr, y);
  c.lineTo(x + w - rr, y);
  c.quadraticCurveTo(x + w, y, x + w, y + rr);
  c.lineTo(x + w, y + h - rr);
  c.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  c.lineTo(x + rr, y + h);
  c.quadraticCurveTo(x, y + h, x, y + h - rr);
  c.lineTo(x, y + rr);
  c.quadraticCurveTo(x, y, x + rr, y);
  c.closePath();
}

function activeScaleAt(words: RainSeg['words'], i: number, n: number, t: number, scale: number): number {
  const sc = Math.max(1, scale / 100);
  const w = words[i];
  if (!w) return 1;
  if (i === n - 1) return 1 + (sc - 1) * easeGlide(clamp01((t - w.start) / 0.2));
  const next = words[i + 1];
  if (!next) return 1;
  return 1 + (sc - 1) * (1 - easeGlide(clamp01((t - next.start) / 0.2)));
}

function pastAlphaAt(words: RainSeg['words'], i: number, n: number, t: number, pastPct: number): number {
  if (i >= n - 1) return 1;
  const next = words[i + 1];
  if (!next) return 1;
  const p = Math.max(0, Math.min(1, pastPct / 100));
  return 1 - (1 - p) * smooth01(clamp01((t - next.start) / 0.24));
}

function entryKAt(t: number, start: number): { k: number; a: number; dy: number } {
  const dt = Math.max(0, t - start);
  const e = easeOutPow(clamp01(dt / 0.22), 3);
  return { k: 0.9 + 0.1 * e, a: smooth01(clamp01(dt / 0.12)), dy: (1 - e) * 0.12 };
}

function unionBox(a: RainBox | null, b: RainBox): RainBox {
  if (!a) return b;
  return { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
}

function layoutRow(texts: string[], face: FaceLike, px: number, tracking: number, spaceEm: number): { xs: number[]; ws: number[]; total: number } {
  const italic = face.italic ? 'italic' : '';
  const ws = texts.map((txt) => measureAdvance(txt, face.family, face.weight, px, tracking, italic));
  const space = spaceEm * px;
  const total = ws.reduce((a, b) => a + b, 0) + space * Math.max(0, texts.length - 1);
  const xs: number[] = [];
  let x = 0;
  for (let i = 0; i < texts.length; i++) {
    xs.push(x + ws[i] / 2);
    x += ws[i] + space;
  }
  return { xs, ws, total };
}

function rowWidth1(texts: string[], face: FaceLike, tracking: number, spaceEm: number): number {
  const italic = face.italic ? 'italic' : '';
  let w = 0;
  for (const txt of texts) w += measureAdvance(txt, face.family, face.weight, 1, tracking, italic);
  return w + spaceEm * Math.max(0, texts.length - 1);
}

interface LineOpts {
  color?: string;
  clip?: RainBox;
  alpha?: number;
}

function drawLineEffect(
  tc: Ctx,
  seg: RainSeg,
  t: number,
  W: number,
  H: number,
  s: RainLyricsV1Settings,
  style: LyricStyleConfig,
  light: boolean,
  col: ReturnType<typeof rainColors>,
  opts?: LineOpts,
): FgInfo | null {
  const { n, part } = rainShownAt(seg, t);
  if (n <= 0) return null;
  const face = rainTextFace(s.lineFont);
  const italic = face.italic ? 'italic' : '';
  const capEm = capOf(face.family, face.weight, 0.7, italic);
  const ink = light ? col.inkLight : col.inkDark;
  const bg = light ? mix(col.cloudLo, col.cloudHi, 0.55) : col.dark;
  const full = seg.words.map((w) => {
    const txt = clean(w.text, style);
    return s.lineUppercase ? txt.toUpperCase() : txt;
  });
  const total1 = rowWidth1(full, face, s.lineTracking, s.lineSpace);
  const px0 = ((s.lineSize / 100) * H) / capEm;
  const maxW = (s.lineMaxW / 100) * W;
  const px = total1 * px0 > maxW ? maxW / Math.max(0.001, total1) : px0;
  const lay = layoutRow(full, face, px, s.lineTracking, s.lineSpace);
  const regX = (W - maxW) / 2;
  const x0 = s.lineAlign === 'left' ? regX : s.lineAlign === 'right' ? regX + maxW - lay.total : (W - lay.total) / 2;
  const cy = (s.textY / 100) * H;
  const capH = capEm * px;
  const outA = outAlpha(seg, t) * (opts?.alpha ?? 1);
  const force = opts?.color;
  tc.save();
  if (opts?.clip) {
    tc.beginPath();
    tc.rect(opts.clip.x0, opts.clip.y0, Math.max(1, opts.clip.x1 - opts.clip.x0), Math.max(1, opts.clip.y1 - opts.clip.y0));
    tc.clip();
  }
  let box: RainBox | null = null;
  for (let i = 0; i < n; i++) {
    const w = seg.words[i];
    const baseTxt = full[i];
    const txt = i === n - 1 && part ? (s.lineUppercase ? clean(part, style).toUpperCase() : clean(part, style)) : baseTxt;
    const ent = entryKAt(t, w.start);
    const kAct = force ? 1 : activeScaleAt(seg.words, i, n, t, s.lineActiveScale);
    const k = ent.k * kAct;
    const pastA = force ? 1 : pastAlphaAt(seg.words, i, n, t, s.linePast);
    const isActive = i === n - 1;
    const activeMode = s.lineActive;
    const useAccent = !force && isActive && activeMode === 'accent';
    const usePill = !force && isActive && activeMode === 'pill';
    const color = force ?? (useAccent ? s.accent1 : usePill ? bg : ink);
    const sp = mkSprite(txt, face, px, color, s, { tracking: s.lineTracking, seed: seg.index * 7 + i });
    if (!sp) continue;
    const wNow = measureAdvance(txt, face.family, face.weight, px, s.lineTracking, italic) * k;
    const cx = x0 + lay.xs[i];
    const yc = cy + ent.dy * capH;
    const alpha = ent.a * pastA * outA;
    if (usePill) {
      tc.save();
      tc.globalAlpha = ent.a * outA;
      tc.fillStyle = ink;
      const padX = px * 0.18;
      const padY = px * 0.12;
      roundRectPath(tc, cx - wNow / 2 - padX, yc - (capH * k) / 2 - padY, wNow + 2 * padX, capH * k + 2 * padY, px * 0.28);
      tc.fill();
      tc.restore();
    }
    tc.save();
    tc.globalAlpha = alpha;
    drawCentered(tc, sp, cx, yc, px * k);
    tc.restore();
    box = unionBox(box, { x0: cx - wNow / 2, y0: yc - (capH * k) / 2, x1: cx + wNow / 2, y1: yc + (capH * k) / 2 });
  }
  tc.restore();
  if (!box) return null;
  return { box, cap: capH, alpha: outA, ink, under: bg, inkAt: () => ink };
}

function drawStackEffect(tc: Ctx, seg: RainSeg, t: number, W: number, H: number, s: RainLyricsV1Settings, style: LyricStyleConfig, light: boolean, col: ReturnType<typeof rainColors>): FgInfo | null {
  const { n, part } = rainShownAt(seg, t);
  if (n <= 0) return null;
  const face = rainTextFace(s.stackFont);
  const italic = face.italic ? 'italic' : '';
  const capEm = capOf(face.family, face.weight, 0.7, italic);
  const ink = light ? col.inkLight : col.inkDark;
  const bg = light ? mix(col.cloudLo, col.cloudHi, 0.55) : col.dark;
  const full = seg.words.map((w) => {
    const txt = clean(w.text, style);
    return s.stackUppercase ? txt.toUpperCase() : txt;
  });
  const rows = rainStackRows(full, s.stackWords);
  const spaceEm = 0.26;
  const maxRow1 = Math.max(1, ...rows.map((r) => rowWidth1(r, face, 0, spaceEm)));
  const px0 = ((s.stackSize / 100) * H) / capEm;
  const maxW = (s.stackMaxW / 100) * W;
  const px = maxRow1 * px0 > maxW ? maxW / maxRow1 : px0;
  const capH = capEm * px;
  const rowStep = px * (0.9 + s.stackRowGap / 100);
  const totalH = (rows.length - 1) * rowStep + capH;
  const cy = (s.textY / 100) * H;
  const firstY = cy - totalH / 2 + capH / 2;
  const outA = outAlpha(seg, t);
  const rowColor = (r: number) => (s.stackAccent ? (r % 3 === 0 ? s.accent1 : r % 3 === 1 ? s.accent2 : ink) : ink);
  let box: RainBox | null = null;
  let gi = 0;
  for (let r = 0; r < rows.length; r++) {
    const lay = layoutRow(rows[r], face, px, 0, spaceEm);
    const x0 = (W - lay.total) / 2;
    const ycRow = firstY + r * rowStep;
    for (let j = 0; j < rows[r].length; j++, gi++) {
      if (gi >= n) break;
      const w = seg.words[gi];
      const baseTxt = rows[r][j];
      const txt = gi === n - 1 && part ? (s.stackUppercase ? clean(part, style).toUpperCase() : clean(part, style)) : baseTxt;
      const ent = entryKAt(t, w.start);
      const kAct = activeScaleAt(seg.words, gi, n, t, s.stackActiveScale);
      const k = ent.k * kAct;
      const isActive = gi === n - 1;
      const color = isActive && s.stackAccent ? s.accent1 : rowColor(r);
      const sp = mkSprite(txt, face, px, color, s, { tracking: 0, seed: seg.index * 11 + gi });
      if (!sp) continue;
      const wNow = measureAdvance(txt, face.family, face.weight, px, 0, italic) * k;
      const cx = x0 + lay.xs[j];
      const yc = ycRow + ent.dy * capH;
      tc.save();
      tc.globalAlpha = ent.a * pastAlphaAt(seg.words, gi, n, t, s.stackPast) * outA;
      drawCentered(tc, sp, cx, yc, px * k);
      tc.restore();
      box = unionBox(box, { x0: cx - wNow / 2, y0: yc - (capH * k) / 2, x1: cx + wNow / 2, y1: yc + (capH * k) / 2 });
    }
  }
  if (!box) return null;
  return { box, cap: capH, alpha: outA, ink, under: bg, inkAt: () => ink };
}

function drawOutlineEffect(c: Ctx, tc: Ctx, seg: RainSeg, t: number, W: number, H: number, s: RainLyricsV1Settings, style: LyricStyleConfig, light: boolean, col: ReturnType<typeof rainColors>): FgInfo | null {
  const { n } = rainShownAt(seg, t);
  if (n <= 0) return null;
  const raw = rainGiantWord(seg, s.giantSource);
  const word = clean(raw, style).toUpperCase();
  const face = rainBigFace(s.bigFont);
  const bold = (s.bigBold / 100) * 0.03;
  const outlineEm = s.outlineWidth / 100;
  const capEm = capOf(face.family, face.weight, 0.7) + 2 * (bold + outlineEm);
  const adv1 = measureAdvance(word, face.family, face.weight, 1, 0) + 2 * (bold + outlineEm);
  const pxCap = ((s.outlineSize / 100) * H) / capEm;
  const maxW = (s.outlineMaxW / 100) * W;
  const px = Math.min(pxCap, maxW / Math.max(0.001, adv1 * face.squeeze));
  const sx = face.squeeze;
  const cx = W / 2;
  const cy = (s.textY / 100) * H;
  const ink = light ? col.inkLight : col.inkDark;
  const bg = light ? mix(col.cloudLo, col.cloudHi, 0.55) : col.dark;
  const dt = t - seg.start;
  const ent = easeOutPow(clamp01(dt / 0.5), 4);
  const sc = 0.88 + 0.12 * ent;
  const outA = outAlpha(seg, t);
  const baseA = smooth01(clamp01(dt / 0.18)) * outA;
  const outline = mkSprite(word, face, px, ink, s, { outline: outlineEm, fill: false, bold, seed: 5 });
  const solid = mkSprite(word, face, px, ink, s, { bold, seed: 6 });
  if (!outline || !solid) return null;
  const k = px / solid.px;
  const hw = (solid.adv * k * sx * sc) / 2;
  const hh = (solid.cap * k * sc) / 2;
  const p = lineProgress(seg, t);
  tc.save();
  tc.globalAlpha = baseA * clamp01(s.outlineAlpha / 100);
  drawCentered(tc, outline, cx, cy, px, sx * sc, sc);
  tc.restore();
  if (s.outlineFill && p > 0.001) {
    tc.save();
    tc.globalAlpha = baseA * clamp01(s.outlineFillAlpha / 100);
    tc.beginPath();
    tc.rect(cx - hw - px * 0.1, cy + hh - 2 * hh * p, 2 * hw + px * 0.2, 2 * hh * p + px * 0.1);
    tc.clip();
    drawCentered(tc, solid, cx, cy, px, sx * sc, sc);
    tc.restore();
  }
  let box: RainBox = { x0: cx - hw, y0: cy - hh, x1: cx + hw, y1: cy + hh };
  const line = drawLineEffect(tc, seg, t, W, H, s, style, light, col, { alpha: outA });
  if (line) box = unionBox(box, line.box);
  if (s.outlineCross && s.outlineFill && p > 0.001 && line) {
    // invert the inline words where they cross the filled giant word
    drawLineEffect(tc, seg, t, W, H, s, style, light, col, {
      color: bg,
      alpha: outA * clamp01(s.outlineFillAlpha / 100),
      clip: { x0: cx - hw, y0: cy + hh - 2 * hh * p, x1: cx + hw, y1: cy + hh },
    });
  }
  return { box, cap: line?.cap ?? hh * 0.4, alpha: baseA, ink, under: bg, inkAt: () => ink };
}

function drawLayeredEffect(c: Ctx, tc: Ctx, seg: RainSeg, t: number, W: number, H: number, s: RainLyricsV1Settings, style: LyricStyleConfig, light: boolean, col: ReturnType<typeof rainColors>): FgInfo | null {
  const { n } = rainShownAt(seg, t);
  if (n <= 0) return null;
  const raw = clean(rainGiantWord(seg, s.giantSource), style);
  const word = s.layeredUppercase ? raw.toUpperCase() : raw;
  const face = rainBigFace(s.bigFont);
  const bold = (s.bigBold / 100) * 0.03;
  const outlineEm = s.layeredStyle === 'outline' ? s.bigOutline / 100 : 0;
  const capEm = capOf(face.family, face.weight, 0.7) + 2 * (bold + outlineEm);
  const adv1 = measureAdvance(word, face.family, face.weight, 1, 0) + 2 * (bold + outlineEm);
  const pxCap = ((s.layeredSize / 100) * H) / capEm;
  const maxW = (s.layeredMaxW / 100) * W;
  const px = Math.min(pxCap, maxW / Math.max(0.001, adv1 * face.squeeze));
  const sx = face.squeeze;
  const cx = W / 2;
  const cy = (s.textY / 100) * H;
  const ink = light ? col.inkLight : col.inkDark;
  const bg = light ? mix(col.cloudLo, col.cloudHi, 0.55) : col.dark;
  const dt = t - seg.start;
  const ent = easeOutPow(clamp01(dt / 0.5), 4);
  const sc = 0.88 + 0.12 * ent;
  const outA = outAlpha(seg, t);
  const baseA = smooth01(clamp01(dt / 0.18)) * outA;
  const sp = s.layeredStyle === 'outline'
    ? mkSprite(word, face, px, ink, s, { outline: outlineEm, fill: false, bold, seed: 8 })
    : mkSprite(word, face, px, ink, s, { bold, seed: 8 });
  if (!sp) return null;
  const k = px / sp.px;
  const hw = (sp.adv * k * sx * sc) / 2;
  const hh = (sp.cap * k * sc) / 2;
  if (s.layeredStyle === 'extrude' && s.layeredExtrude > 0) {
    const depth = (s.layeredExtrude / 100) * px * sc;
    const steps = Math.max(1, Math.min(10, Math.ceil(depth / 3)));
    const ex = mkSprite(word, face, px, s.accent2, s, { bold, seed: 8 });
    if (ex) {
      for (let q = steps; q >= 1; q--) {
        const f = q / steps;
        tc.save();
        tc.globalAlpha = baseA;
        drawCentered(tc, ex, cx + depth * 0.62 * f, cy + depth * 0.62 * f, px, sx * sc, sc);
        tc.restore();
      }
    }
  }
  tc.save();
  tc.globalAlpha = baseA * (s.layeredStyle === 'ghost' ? clamp01(s.layeredGhostAlpha / 100) : 1);
  drawCentered(tc, sp, cx, cy, px, sx * sc, sc);
  tc.restore();
  let box: RainBox = { x0: cx - hw, y0: cy - hh, x1: cx + hw, y1: cy + hh };
  if (s.layeredLine) {
    const line = drawLineEffect(tc, seg, t, W, H, s, style, light, col, { alpha: outA });
    if (line) box = unionBox(box, line.box);
  }
  if (s.layeredScript) {
    const sf = rainScriptFace(s.scriptFont);
    const scPx0 = px * Math.max(0.25, s.layeredScriptScale / 100) * sc;
    const advS = measureAdvance(raw, sf.family, sf.weight, scPx0, 0);
    const scPx = advS > W * 0.95 ? scPx0 * ((W * 0.95) / advS) : scPx0;
    const ssp = textSprite({
      text: raw,
      family: sf.family,
      weight: sf.weight,
      px: scPx,
      color: s.accent1,
      tight: true,
      distress: s.distress > 0 ? s.distress / 100 : undefined,
      distressScale: s.distressScale,
      distressSeed: 12,
    });
    if (ssp) {
      const scx = cx + (s.layeredScriptX / 100) * hw * 2;
      const scy = cy + (s.layeredScriptY / 100) * hh * 2;
      tc.save();
      tc.globalAlpha = baseA;
      drawCentered(tc, ssp, scx, scy, scPx);
      tc.restore();
      const kk = scPx / ssp.px;
      const shw = (ssp.adv * kk) / 2;
      const shh = (ssp.cap * kk) / 2;
      box = unionBox(box, { x0: scx - shw, y0: scy - shh, x1: scx + shw, y1: scy + shh });
    }
  }
  return { box, cap: Math.max(8, hh * 0.4), alpha: baseA, ink, under: bg, inkAt: () => ink };
}

function drawBadgeEffect(c: Ctx, tc: Ctx, seg: RainSeg, t: number, W: number, H: number, s: RainLyricsV1Settings, style: LyricStyleConfig, light: boolean, col: ReturnType<typeof rainColors>): FgInfo | null {
  const { n } = rainShownAt(seg, t);
  if (n <= 0) return null;
  const ink = light ? col.inkLight : col.inkDark;
  const bg = light ? mix(col.cloudLo, col.cloudHi, 0.55) : col.dark;
  const cx = W / 2;
  const cy = (s.textY / 100) * H;
  const r = Math.max(12, (s.badgeSize / 100) * H * 0.5);
  const dt = t - seg.start;
  const ent = easeOutPow(clamp01(dt / 0.45), 4);
  const sc = 0.74 + 0.26 * ent;
  const outA = outAlpha(seg, t);
  const alpha = smooth01(clamp01(dt / 0.16)) * outA;
  const txtColor = s.badgeStyle === 'solid' ? (light ? mix(col.cloudLo, col.cloudHi, 0.78) : col.dark) : ink;
  // badge disc / ring
  c.save();
  c.translate(cx, cy);
  c.scale(sc, sc);
  c.globalAlpha = alpha;
  if (s.badgeStyle === 'solid') {
    c.fillStyle = ink;
    c.beginPath();
    c.arc(0, 0, r, 0, Math.PI * 2);
    c.fill();
  } else {
    c.strokeStyle = ink;
    c.lineWidth = s.badgeStyle === 'ring' ? r * 0.15 : Math.max(2, r * 0.035);
    c.beginPath();
    c.arc(0, 0, r, 0, Math.PI * 2);
    c.stroke();
  }
  c.restore();
  // inside text
  const face = rainTextFace(s.badgeFont);
  const italic = face.italic ? 'italic' : '';
  const capEm = capOf(face.family, face.weight, 0.7, italic);
  const full = seg.words.map((w) => clean(w.text, style));
  const rows = s.badgeStack ? rainStackRows(full, 2) : [full];
  const spaceEm = 0.24;
  const maxRow1 = Math.max(1, ...rows.map((row) => rowWidth1(row, face, 0, spaceEm)));
  const px0 = ((s.badgeInside / 100) * H) / capEm;
  const maxW = r * (s.badgeStack ? 1.42 : 1.55);
  const px = Math.min(px0, maxW / Math.max(0.001, maxRow1));
  const capH = capEm * px;
  const rowStep = px * 0.95;
  const totalH = (rows.length - 1) * rowStep + capH;
  const firstY = -totalH / 2 + capH / 2;
  const spin = (s.badgeSpin * dt * Math.PI) / 180;
  tc.save();
  tc.translate(cx, cy);
  tc.scale(sc, sc);
  tc.globalAlpha = alpha;
  let gi = 0;
  for (let rI = 0; rI < rows.length; rI++) {
    const lay = layoutRow(rows[rI], face, px, 0, spaceEm);
    const x0 = -lay.total / 2;
    const ycRow = firstY + rI * rowStep;
    for (let j = 0; j < rows[rI].length; j++, gi++) {
      if (gi >= n) break;
      const w = seg.words[gi];
      const txt = rows[rI][j];
      const entK = entryKAt(t, w.start);
      const k = entK.k * activeScaleAt(seg.words, gi, n, t, 106);
      const sp = mkSprite(txt, face, px, txtColor, s, { tracking: 0, seed: seg.index * 17 + gi });
      if (!sp) continue;
      tc.save();
      tc.globalAlpha = alpha * entK.a * pastAlphaAt(seg.words, gi, n, t, 88);
      drawCentered(tc, sp, x0 + lay.xs[j], ycRow + entK.dy * capH, px * k);
      tc.restore();
    }
  }
  // curved arc text around the badge
  if (s.badgeArc) {
    const arcTxt = full.join(' ').toUpperCase();
    const sf = rainTextFace(s.badgeFont);
    const sCapEm = capOf(sf.family, sf.weight, 0.7, sf.italic ? 'italic' : '');
    let sPx = ((s.badgeArcSize / 100) * H) / sCapEm;
    const R = r * 1.17;
    let advTotal = measureAdvance(arcTxt, sf.family, sf.weight, sPx, 0.02, sf.italic ? 'italic' : '');
    const maxSpan = (Math.max(30, s.badgeArcSpan) * Math.PI) / 180;
    if (advTotal / R > maxSpan) {
      sPx *= maxSpan / (advTotal / R);
      advTotal = measureAdvance(arcTxt, sf.family, sf.weight, sPx, 0.02, sf.italic ? 'italic' : '');
    }
    const totalAngle = advTotal / R;
    let cur = -Math.PI / 2 + spin - totalAngle / 2;
    for (let i = 0; i < arcTxt.length; i++) {
      const ch = arcTxt[i];
      const cw = measureAdvance(ch, sf.family, sf.weight, sPx, 0.02, sf.italic ? 'italic' : '');
      if (ch.trim()) {
        const ang = cur + cw / (2 * R);
        const sp = mkSprite(ch, sf, sPx, ink, s, { tracking: 0.02, seed: 31 + i });
        if (sp) {
          tc.save();
          tc.translate(Math.cos(ang) * R, Math.sin(ang) * R);
          tc.rotate(ang + Math.PI / 2);
          drawCentered(tc, sp, 0, 0, sPx);
          tc.restore();
        }
      }
      cur += cw / R;
    }
  }
  tc.restore();
  const outer = r * 1.17 + ((s.badgeArcSize / 100) * H) * 0.75;
  const box: RainBox = { x0: cx - outer * sc, y0: cy - outer * sc, x1: cx + outer * sc, y1: cy + outer * sc };
  const shapeCol = s.badgeStyle === 'solid' ? ink : bg;
  return { box, cap: Math.max(capH, r * 0.28), alpha, ink, under: shapeCol, inkAt: (x, y) => (Math.hypot(x - cx, y - cy) < r * sc ? txtColor : ink) };
}

function drawSplitEffect(c: Ctx, tc: Ctx, seg: RainSeg, t: number, W: number, H: number, s: RainLyricsV1Settings, style: LyricStyleConfig, _light: boolean, col: ReturnType<typeof rainColors>): FgInfo | null {
  const { n, part } = rainShownAt(seg, t);
  if (n <= 0) return null;
  const topLight = !s.splitSwap;
  const base = (s.splitPos / 100) * H;
  const slope = Math.tan((s.splitAngle * Math.PI) / 180);
  const amp = (s.splitWave / 100) * H;
  const yAt = (x: number) => base + (x - W / 2) * slope + amp * Math.sin((x / W) * Math.PI * 2 * 1.25 + t * 1.15) + amp * 0.35 * Math.sin((x / W) * Math.PI * 2 * 2.3 - t * 0.7);
  // backgrounds: top and bottom halves
  if (topLight) drawLightBg(c, W, H, t, s, col);
  else {
    c.fillStyle = col.dark;
    c.fillRect(0, 0, W, H);
  }
  c.save();
  c.beginPath();
  c.moveTo(0, H);
  for (let k = 0; k <= 48; k++) {
    const x = (W * k) / 48;
    c.lineTo(x, yAt(x));
  }
  c.lineTo(W, H);
  c.closePath();
  c.clip();
  if (topLight) {
    c.fillStyle = col.dark;
    c.fillRect(0, 0, W, H);
  } else drawLightBg(c, W, H, t, s, col);
  c.restore();
  const face = rainTextFace(s.splitFont);
  const italic = face.italic ? 'italic' : '';
  const capEm = capOf(face.family, face.weight, 0.7, italic);
  const full = seg.words.map((w) => {
    const txt = clean(w.text, style);
    return s.splitUppercase ? txt.toUpperCase() : txt;
  });
  const parts = rainSplitParts(full.length);
  const spaceEm = 0.25;
  const topTexts = parts.top.map((i) => full[i]);
  const botTexts = parts.bottom.map((i) => full[i]);
  const maxW = W * 0.86;
  const px0 = ((s.splitSize / 100) * H) / capEm;
  let px = px0;
  for (const arr of [topTexts, botTexts]) {
    if (!arr.length) continue;
    const w1 = rowWidth1(arr, face, 0, spaceEm);
    if (w1 * px > maxW) px = maxW / w1;
  }
  const capH = capEm * px;
  const bCenter = yAt(W / 2);
  const topCy = Math.max(capH / 2 + H * 0.02, bCenter / 2);
  const botCy = Math.min(H - capH / 2 - H * 0.02, (bCenter + H) / 2);
  const outA = outAlpha(seg, t);
  const topColor = topLight ? col.inkLight : col.inkDark;
  const botColor = topLight ? col.inkDark : col.inkLight;
  let box: RainBox | null = null;
  const drawSide = (idxs: number[], texts: string[], sideColor: string, cy: number) => {
    if (!idxs.length) return;
    const lay = layoutRow(texts, face, px, 0, spaceEm);
    const x0 = (W - lay.total) / 2;
    for (let j = 0; j < idxs.length; j++) {
      const gi = idxs[j];
      if (gi >= n) break;
      const w = seg.words[gi];
      const baseTxt = texts[j];
      const txt = gi === n - 1 && part ? (s.splitUppercase ? clean(part, style).toUpperCase() : clean(part, style)) : baseTxt;
      const ent = entryKAt(t, w.start);
      const kAct = activeScaleAt(seg.words, gi, n, t, s.splitActiveScale);
      const k = ent.k * kAct;
      const isActive = gi === n - 1;
      const color = isActive && s.splitAccent ? s.accent1 : sideColor;
      const sp = mkSprite(txt, face, px, color, s, { tracking: 0, seed: seg.index * 19 + gi });
      if (!sp) continue;
      const wNow = measureAdvance(txt, face.family, face.weight, px, 0, italic) * k;
      const cx = x0 + lay.xs[j];
      const yc = cy + ent.dy * capH;
      tc.save();
      tc.globalAlpha = ent.a * pastAlphaAt(seg.words, gi, n, t, s.splitPast) * outA;
      drawCentered(tc, sp, cx, yc, px * k);
      tc.restore();
      box = unionBox(box, { x0: cx - wNow / 2, y0: yc - (capH * k) / 2, x1: cx + wNow / 2, y1: yc + (capH * k) / 2 });
    }
  };
  drawSide(parts.top, topTexts, topColor, topCy);
  drawSide(parts.bottom, botTexts, botColor, botCy);
  if (!box) return null;
  return { box, cap: capH, alpha: outA, ink: topColor, under: topLight ? mix(col.cloudLo, col.cloudHi, 0.55) : col.dark, inkAt: (x, y) => (y < yAt(x) ? topColor : botColor) };
}

function drawEchoEffect(c: Ctx, tc: Ctx, seg: RainSeg, t: number, W: number, H: number, s: RainLyricsV1Settings, style: LyricStyleConfig, _light: boolean, col: ReturnType<typeof rainColors>): FgInfo | null {
  const { n, part } = rainShownAt(seg, t);
  if (n <= 0) return null;
  const cy = (s.textY / 100) * H;
  const bandH = (s.echoBand / 100) * H;
  // light cloud above and below, a dark band through the middle
  drawLightBg(c, W, H, t, s, col);
  c.save();
  c.fillStyle = col.dark;
  c.fillRect(0, cy - bandH / 2, W, bandH);
  c.restore();
  const face = rainTextFace(s.echoFont);
  const italic = face.italic ? 'italic' : '';
  const capEm = capOf(face.family, face.weight, 0.7, italic);
  const full = seg.words.map((w) => {
    const txt = clean(w.text, style);
    return s.echoUppercase ? txt.toUpperCase() : txt;
  });
  const spaceEm = 0.25;
  const maxW = W * 0.86;
  const px0 = ((s.echoSize / 100) * H) / capEm;
  const w1 = rowWidth1(full, face, 0, spaceEm);
  const px = w1 * px0 > maxW ? maxW / w1 : px0;
  const capH = capEm * px;
  const lay = layoutRow(full, face, px, 0, spaceEm);
  const x0 = (W - lay.total) / 2;
  const gap = (s.echoGap / 100) * H;
  const upCy = Math.max(capH / 2 + H * 0.015, cy - bandH / 2 - gap - capH / 2);
  const loCy = Math.min(H - capH / 2 - H * 0.015, cy + bandH / 2 + gap + capH / 2);
  const outA = outAlpha(seg, t);
  const txtColor = col.inkLight;
  let box: RainBox | null = null;
  const drawRow = (yc: number, mirror: boolean) => {
    for (let i = 0; i < n; i++) {
      const w = seg.words[i];
      const baseTxt = full[i];
      const txt = i === n - 1 && part ? (s.echoUppercase ? clean(part, style).toUpperCase() : clean(part, style)) : baseTxt;
      const ent = entryKAt(t, w.start);
      const kAct = activeScaleAt(seg.words, i, n, t, 108);
      const k = ent.k * kAct;
      const isActive = i === n - 1;
      const color = isActive && s.echoAccent ? s.accent1 : txtColor;
      const sp = mkSprite(txt, face, px, color, s, { tracking: 0, seed: seg.index * 23 + i });
      if (!sp) continue;
      const wNow = measureAdvance(txt, face.family, face.weight, px, 0, italic) * k;
      const cx = x0 + lay.xs[i];
      const yc2 = yc + (mirror ? -ent.dy * capH : ent.dy * capH);
      tc.save();
      tc.globalAlpha = ent.a * pastAlphaAt(seg.words, i, n, t, s.echoPast) * outA;
      drawCentered(tc, sp, cx, yc2, px * k, k, mirror ? -k : k);
      tc.restore();
      box = unionBox(box, { x0: cx - wNow / 2, y0: yc2 - (capH * k) / 2, x1: cx + wNow / 2, y1: yc2 + (capH * k) / 2 });
    }
  };
  drawRow(upCy, false);
  drawRow(loCy, s.echoMirror);
  if (!box) return null;
  return { box, cap: capH, alpha: outA, ink: txtColor, under: mix(col.cloudLo, col.cloudHi, 0.55), inkAt: () => txtColor };
}

// ---- cutout scene transitions ----------------------------------------------------------------------------

interface CutState {
  prev: RainSeg;
  tOld: number;
  u: number;
  shape: Exclude<RainCutShape, 'none'>;
  rot: number;
}

function findCut(plan: RainPlan, seg: RainSeg | null, t: number, s: RainLyricsV1Settings): CutState | null {
  if (s.cutShape === 'none' || s.cutSec <= 0) return null;
  const shape = s.cutShape;
  const inWin = (start: number) => t >= start && t < start + s.cutSec;
  const rot = (u: number) => ((s.cutSpin * Math.PI) / 180) * clamp01(u);
  for (let i = 0; i < plan.segs.length; i++) {
    const a = plan.segs[i];
    if (inWin(a.start) && i > 0) {
      const prev = plan.segs[i - 1];
      if (prev.until <= a.start + 1e-4) {
        const u = (t - a.start) / s.cutSec;
        return { prev, tOld: Math.max(prev.start, prev.until - 1e-4), u, shape, rot: rot(u) };
      }
    }
  }
  if (s.cutGaps && !seg) {
    for (let i = 0; i < plan.segs.length; i++) {
      const a = plan.segs[i];
      const next = plan.segs[i + 1];
      const gapEnd = next ? next.start : Number.POSITIVE_INFINITY;
      if (a.until > t || t >= gapEnd) continue;
      if (inWin(a.until)) {
        const u = (t - a.until) / s.cutSec;
        return { prev: a, tOld: Math.max(a.start, a.until - 1e-4), u, shape, rot: rot(u) };
      }
    }
  }
  return null;
}

function cutShapePath(c: Ctx, shape: Exclude<RainCutShape, 'none'>, cx: number, cy: number, r: number, rot: number) {
  c.beginPath();
  if (shape === 'circle') {
    c.arc(cx, cy, r, 0, Math.PI * 2);
    c.closePath();
    return;
  }
  if (shape === 'blob') {
    const N = 48;
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2;
      const rr = r * (0.82 + 0.16 * Math.sin(3 * a + rot) + 0.08 * Math.sin(5 * a - 2 * rot) + 0.04 * Math.cos(2 * a + 3 * rot));
      const x = cx + Math.cos(a) * rr;
      const y = cy + Math.sin(a) * rr;
      if (i === 0) c.moveTo(x, y);
      else c.lineTo(x, y);
    }
    c.closePath();
    return;
  }
  let pts: Array<[number, number]> = [];
  if (shape === 'star') {
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + rot + (i * Math.PI) / 5;
      const rr = i % 2 === 0 ? r : r * 0.45;
      pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
    }
  } else if (shape === 'sparkle') {
    for (let i = 0; i < 8; i++) {
      const a = -Math.PI / 2 + rot + (i * Math.PI) / 4;
      const rr = i % 2 === 0 ? r : r * 0.2;
      pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
    }
  } else {
    for (let i = 0; i < 4; i++) {
      const a = -Math.PI / 2 + rot + (i * Math.PI) / 2;
      pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
  }
  pts.forEach(([x, y], i) => (i === 0 ? c.moveTo(x, y) : c.lineTo(x, y)));
  c.closePath();
}

function drawCutOverlay(c: Ctx, cut: CutState, W: number, H: number, s: RainLyricsV1Settings, style: LyricStyleConfig, col: ReturnType<typeof rainColors>): FgInfo | null {
  const r = rainCutRadius(cut.u, W, H);
  if (r <= 0.5) return null;
  const off = scratchCanvas('rain-lyrics-v1-cut', W, H);
  if (!off) return null;
  const oc = off.ctx;
  oc.setTransform(1, 0, 0, 1, 0, 0);
  oc.globalAlpha = 1;
  oc.globalCompositeOperation = 'source-over';
  drawSceneBg(oc, cut.prev, cut.tOld, W, H, s, col);
  const oldFg = drawSceneFg(oc, oc, cut.prev, cut.tOld, W, H, s, style, col);
  c.save();
  c.beginPath();
  c.rect(0, 0, W, H);
  cutShapePath(c, cut.shape, W / 2, (s.textY / 100) * H, r, cut.rot);
  c.clip('evenodd');
  c.drawImage(off.canvas as unknown as CanvasImageSource, 0, 0);
  c.restore();
  return oldFg;
}
