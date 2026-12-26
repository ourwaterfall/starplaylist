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
import { noteTikTokAnchor, type TikTokWmSpotName } from './tiktokWatermark';
import { cloudGridSize, fillCloudGrid, rainCloudFields, rainWarpTable } from './rainCloudWarp';
import {
  isRainTypo,
  rainTypoActive,
  rainTypoCellFill,
  rainTypoCellPx,
  rainTypoEase,
  rainTypoExit,
  rainTypoGlide,
  rainTypoGrid,
  rainTypoIris,
  rainTypoWrap,
  rainTypoRings,
  rainTypoSlash,
  rainTypoStack,
  rainTypoWipe,
  SLASH_BAND,
  SPLIT_GHOST,
  type RainTypoEffect,
  type TypoBox,
} from './rainTypo';
import {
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
  rainDissolveAt,
  rainExitZoom,
  rainLayoutCluster,
  rainLightAt,
  rainLyricsV1Settings,
  rainRandomFace,
  rainSegAt,
  rainShownAt,
  rainSmallFace,
  rainWm2Spot,
  rainWmOnLine,
  rainWmSpot,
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
  const key = [s.only, s.wRandom, s.wBig, s.wCircle, s.wBars, s.wSplit, s.wStack, s.wIris, s.wGrid, s.wSlash, s.wTunnel, s.maxWords, s.flipWords, s.startLight, s.popOn, s.scaleDownOn, s.stretchOn, s.randomExit, s.seed, syllableTimingKey()].join('|');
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
  if (s.pawShow) drawPaw(c, W / 2, H * 0.942, 0.062 * H * (s.pawSize / 100), col.inkDark, light ? col.inkLight : null);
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
  const p = rainWmSpot(s.wmPlace, fg.box, h * 7, h, W, H, seg.index, s.seed);
  noteTikTokAnchor(null, {
    x: fg.box.x0,
    y: fg.box.y1,
    cap: Math.max(1, fg.cap),
    screen: seg.index,
    start: seg.start,
    end: seg.until,
    box: fg.box,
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
  if (isRainTypo(seg.effect)) return drawTypo(c, tc, seg, seg.effect, t, W, H, s, style, light, col);
  if (seg.effect === 'circle') {
    const d = drawCircle(c, tc, seg, t, W, H, s, style, light, col);
    if (!d) return null;
    const cx = W / 2;
    const cy = (s.textY / 100) * H;
    return { box: d.box, cap: d.cap, alpha: 1, ink: d.txt, under: d.shape, inkAt: (x, y) => (Math.hypot(x - cx, y - cy) < d.r ? d.txt : ink) };
  }
  const d = drawBars(c, tc, seg, t, W, H, s, style, light, col);
  if (!d) return null;
  const cy = (s.textY / 100) * H;
  return { box: d.box, cap: d.cap, alpha: 1, ink: d.txt, under: d.shape, inkAt: (_x, y) => (Math.abs(y - cy) < d.r ? d.txt : ink) };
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

// ---- kinetic typography (Split screen, Stacked blocks, Iris, Grid, Diagonal slash, Box tunnel) -------------
//
// Whole-frame compositions: shapes on c in the background's opposite ink, words on tc, knocked out
// (drawn in the background colour) wherever a shape is under them, by drawing the words twice: once in
// the ink, once clipped to the shapes. Words are cached sprites; per frame only fillRect / one arc /
// a few strokes / clip paths and drawImage, no filters, no shadows, no text layout.

interface TypoOut extends FgInfo {}

interface TypoFont {
  family: string;
  weight: number;
  /** outline em added to emboldening a regular-weight face (Arial Narrow) */
  bold: number;
  tracking: number;
}

function typoFont(s: RainLyricsV1Settings): TypoFont {
  if (s.typoFont === 'big') {
    const f = rainBigFace(s.bigFont);
    return { family: f.family, weight: f.weight, bold: 0, tracking: 0.01 };
  }
  if (s.typoFont === 'small') {
    const f = rainSmallFace(s.smallFont);
    return { family: f.family, weight: f.weight, bold: 0, tracking: -0.01 };
  }
  const f = rainRandomFace(s.randomFont);
  return { family: f.family, weight: f.weight, bold: f.weight < 600 ? 0.016 : 0, tracking: 0.01 };
}

function typoTexts(seg: RainSeg, s: RainLyricsV1Settings, style: LyricStyleConfig): string[] {
  return seg.words.map((w) => {
    const x = clean(w.text, style);
    return s.typoUpper ? x.toUpperCase() : x;
  });
}

const typoMeasureCache = new Map<string, { adv1: number[]; space: number; capEm: number }>();
function typoMeasure(texts: string[], f: TypoFont): { adv1: number[]; space: number; capEm: number } {
  const key = `${f.family}|${f.weight}|${f.bold}|${f.tracking}|${texts.join('\u0001')}`;
  let m = typoMeasureCache.get(key);
  if (!m) {
    const adv1 = texts.map((tx) => measureAdvance(tx, f.family, f.weight, 100, f.tracking) / 100 + 2 * f.bold);
    const n1 = measureAdvance('n', f.family, f.weight, 100, f.tracking) / 100;
    const space = Math.max(0.2, measureAdvance('n n', f.family, f.weight, 100, f.tracking) / 100 - 2 * n1) * 1.1;
    const capEm = capOf(f.family, f.weight, 0.7) + 2 * f.bold;
    m = { adv1, space, capEm };
    if (typoMeasureCache.size > 128) typoMeasureCache.clear();
    typoMeasureCache.set(key, m);
  }
  return m;
}

function typoSprite(text: string, f: TypoFont, px: number, color: string, tracking = f.tracking): TextSprite | null {
  return textSprite({ text, family: f.family, weight: f.weight, px, color, tracking, tight: true, bold: f.bold || undefined });
}

/** A word centred on (cx, cy) (advance middle, cap middle) at px. */
function typoWord(c: Ctx, text: string, f: TypoFont, px: number, color: string, cx: number, cy: number, tracking?: number) {
  const sp = typoSprite(text, f, px, color, tracking);
  if (sp) drawCentered(c, sp, cx, cy, px);
}

const layoutCache = new Map<string, unknown>();
function cached<T>(key: string, make: () => T): T {
  let v = layoutCache.get(key) as T | undefined;
  if (v === undefined) {
    v = make();
    if (layoutCache.size > 96) layoutCache.clear();
    layoutCache.set(key, v);
  }
  return v;
}

const emptyBox = () => ({ x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
function grow(b: RainBox, x0: number, y0: number, x1: number, y1: number) {
  b.x0 = Math.min(b.x0, x0);
  b.y0 = Math.min(b.y0, y0);
  b.x1 = Math.max(b.x1, x1);
  b.y1 = Math.max(b.y1, y1);
}
const inBox = (x: number, y: number, b: TypoBox) => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1;

function drawTypo(c: Ctx, tc: Ctx, seg: RainSeg, e: RainTypoEffect, t: number, W: number, H: number, s: RainLyricsV1Settings, style: LyricStyleConfig, light: boolean, col: ReturnType<typeof rainColors>): TypoOut | null {
  const starts = seg.words.map((w) => w.start);
  const act = rainTypoActive(starts, t);
  if (act.i < 0) return null;
  const alpha = rainTypoExit(t, seg.until, seg.joined);
  if (alpha <= 0.003) return null;
  const ink = light ? col.inkLight : col.inkDark;
  const bg = light ? mix(col.cloudLo, col.cloudHi, 0.55) : col.dark;
  const { band: shape, text: onShape } = rainBandColors(col, light);
  const f = typoFont(s);
  const texts = typoTexts(seg, s, style);
  const m = typoMeasure(texts, f);
  const cy = (s.textY / 100) * H;
  const key = `${e}|${seg.index}|${W}x${H}|${texts.join(' ')}|${f.family}|${f.weight}|${s.typoSize}|${s.textY}|${s.slashAngle}`;
  const lw = Math.max(1, (s.typoStroke / 1000) * H);
  const sec = s.typoSec;
  // word size: cap height as a share of H; landscape frames (short H, wide) set the type 45 % larger
  const sz = (s.typoSize / 100) * (H >= W ? 1 : 1.45);
  const ctx: TypoCtx = { c, tc, seg, t, W, H, s, style, ink, bg, shape, onShape, f, texts, m, cy, key, lw, sec, act, starts, col, light, sz };
  c.save();
  c.globalAlpha = alpha;
  if (tc !== c) {
    tc.save();
    tc.globalAlpha = alpha;
  }
  let r: Omit<TypoOut, 'alpha'> | null = null;
  try {
    r = e === 'split' ? typoSplit(ctx) : e === 'stack' ? typoStack(ctx) : e === 'iris' ? typoIris(ctx) : e === 'grid' ? typoGrid(ctx) : e === 'slash' ? typoSlash(ctx) : typoTunnel(ctx);
  } finally {
    if (tc !== c) tc.restore();
    c.restore();
  }
  return r && r.box.x1 > r.box.x0 ? { ...r, alpha } : null;
}

interface TypoCtx {
  c: Ctx;
  tc: Ctx;
  seg: RainSeg;
  t: number;
  W: number;
  H: number;
  s: RainLyricsV1Settings;
  style: LyricStyleConfig;
  ink: string;
  bg: string;
  shape: string;
  onShape: string;
  f: TypoFont;
  texts: string[];
  m: { adv1: number[]; space: number; capEm: number };
  cy: number;
  key: string;
  lw: number;
  sec: number;
  act: { i: number; dt: number };
  starts: number[];
  col: ReturnType<typeof rainColors>;
  light: boolean;
  /** word size: cap height as a share of H */
  sz: number;
}

/**
 * Split screen: an ink panel from one edge to the seam, the seam gliding to the middle of the sung word.
 * Portrait frames stack the words one per row with a horizontal seam (big type); landscape frames set
 * one line with a vertical seam.
 */
function typoSplit(x: TypoCtx): Omit<TypoOut, 'alpha'> {
  const { c, tc, W, H, t, f, texts } = x;
  const rows = H > W * 1.15 && texts.length <= 7;
  const L = cached(x.key, () => (rows ? rainTypoWrap(x.m.adv1, x.m.space, x.m.capEm, W, H, x.sz * 1.9, x.cy, 0.84, 1, 1.4) : rainTypoWrap(x.m.adv1, x.m.space, x.m.capEm, W, H, x.sz * 1.5, x.cy, 0.88)));
  const seam = rainTypoGlide(
    L.words.map((w) => (rows ? w.y : w.x)),
    x.starts,
    t,
    x.sec * 1.5,
    0,
  );
  c.fillStyle = x.shape;
  if (rows) c.fillRect(0, 0, W, seam);
  else c.fillRect(0, 0, seam, H);
  const words = (color: string, ghost: boolean) => {
    const a0 = tc.globalAlpha;
    L.words.forEach((w, i) => {
      const sung = i <= x.act.i;
      if (!sung && !ghost) return;
      tc.globalAlpha = a0 * (sung ? 1 : SPLIT_GHOST);
      typoWord(tc, texts[i], f, L.px, color, w.x, w.y);
    });
    tc.globalAlpha = a0;
  };
  tc.save();
  tc.beginPath();
  if (rows) tc.rect(0, seam, W, H - seam);
  else tc.rect(seam, 0, W - seam, H);
  tc.clip();
  words(x.ink, true);
  tc.restore();
  tc.save();
  tc.beginPath();
  if (rows) tc.rect(0, 0, W, seam);
  else tc.rect(0, 0, seam, H);
  tc.clip();
  words(x.onShape, false);
  tc.restore();
  const b = emptyBox();
  for (const w of L.words) grow(b, w.x - w.w / 2, w.y - L.cap / 2, w.x + w.w / 2, w.y + L.cap / 2);
  return { box: b, cap: L.cap, ink: x.ink, under: x.bg, inkAt: (px, py) => ((rows ? py < seam : px < seam) ? x.onShape : x.ink) };
}

/** Stacked blocks: one block per word, wiping in from alternating sides, the word knocked out. */
function typoStack(x: TypoCtx): Omit<TypoOut, 'alpha'> {
  const { c, tc, W, H, t, f, texts } = x;
  const L = cached(x.key, () => rainTypoStack(x.m.adv1, x.m.capEm, W, H, x.sz * 1.3, x.cy));
  const shown: TypoBox[] = [];
  const b = emptyBox();
  for (let i = 0; i <= x.act.i && i < L.rows.length; i++) {
    const r = L.rows[i];
    const u = rainTypoWipe(t - x.starts[i], x.sec);
    const bw = (r.block.x1 - r.block.x0) * u;
    const blk = r.fromLeft ? { x0: r.block.x0, x1: r.block.x0 + bw, y0: r.block.y0, y1: r.block.y1 } : { x0: r.block.x1 - bw, x1: r.block.x1, y0: r.block.y0, y1: r.block.y1 };
    shown.push(blk);
    c.fillStyle = x.shape;
    c.fillRect(blk.x0, blk.y0, blk.x1 - blk.x0, blk.y1 - blk.y0);
    // the word rides in with the wipe (a third of a cap behind it), knocked out of the block
    const dx = (r.fromLeft ? -1 : 1) * (1 - u) * L.cap * 0.9;
    tc.save();
    tc.beginPath();
    tc.rect(blk.x0, blk.y0, blk.x1 - blk.x0, blk.y1 - blk.y0);
    tc.clip();
    typoWord(tc, texts[i], f, L.px, x.onShape, r.x + dx, r.y);
    tc.restore();
    grow(b, r.block.x0, r.block.y0, r.block.x1, r.block.y1);
  }
  return { box: b, cap: L.cap, ink: x.onShape, under: x.shape, inkAt: (px, py) => (shown.some((k) => inBox(px, py, k)) ? x.onShape : x.ink) };
}

/** Iris: the new background irises open from the centre on every word, the giant word inverting as it passes. */
function typoIris(x: TypoCtx): Omit<TypoOut, 'alpha'> {
  const { c, tc, W, H, t, s, col, seg } = x;
  const i = x.act.i;
  const prevLight = i === 0 ? !x.light : rainLightAt(seg, s, x.starts[i] - 1e-6);
  const oldInk = prevLight ? col.inkLight : col.inkDark;
  const big = rainBigFace(s.bigFont);
  const bf: TypoFont = { family: big.family, weight: big.weight, bold: 0, tracking: 0 };
  const word = x.texts[i].toUpperCase();
  const capEm = capOf(bf.family, bf.weight, 0.7);
  const adv1 = measureAdvance(word, bf.family, bf.weight, 1, 0);
  let px = Math.min(x.sz * 3.1 * H, 0.3 * W, 0.3 * H) / capEm;
  if (adv1 * px * big.squeeze > 0.84 * W) px = (0.84 * W) / (adv1 * big.squeeze);
  const bigCap = px * capEm;
  // the caption: the line so far, small letter-spaced capitals under the giant word
  const sm = rainSmallFace(s.smallFont);
  const sf: TypoFont = { family: sm.family, weight: sm.weight, bold: 0, tracking: 0.2 };
  const cap = x.texts
    .slice(0, i + 1)
    .map((w) => w.toUpperCase())
    .join(' ');
  const capEmS = capOf(sf.family, sf.weight, 0.7);
  let spx = (0.017 * H) / capEmS;
  const cw = measureAdvance(cap, sf.family, sf.weight, spx, sf.tracking);
  if (cw > 0.8 * W) spx *= (0.8 * W) / cw;
  const gap = Math.max(0.045 * H, bigCap * 0.3);
  const total = bigCap + gap + spx * capEmS;
  const wy = x.cy - total / 2 + bigCap / 2;
  const cyCap = wy + bigCap / 2 + gap + (spx * capEmS) / 2;
  const cx = W / 2;
  const r = rainTypoIris(x.act.dt, x.sec, W, H, cx, wy);
  const R = rainTypoIris(1e9, x.sec, W, H, cx, wy);
  // the old background outside the circle (the new one is already under everything)
  if (r < R) {
    c.save();
    c.beginPath();
    c.rect(0, 0, W, H);
    c.arc(cx, wy, Math.max(0, r), 0, Math.PI * 2, true);
    c.clip('evenodd');
    if (prevLight) drawLightBg(c, W, H, t, s, col);
    else {
      c.fillStyle = col.dark;
      c.fillRect(0, 0, W, H);
    }
    // a thin ring riding just outside the opening circle
    if (r > 0) {
      c.strokeStyle = oldInk;
      c.lineWidth = x.lw;
      c.beginPath();
      c.arc(cx, wy, r + 0.03 * Math.min(W, H), 0, Math.PI * 2);
      c.stroke();
    }
    c.restore();
  }
  const sx = big.squeeze;
  const drawAll = (color: string) => {
    const sp = typoSprite(word, bf, px, color);
    if (sp) drawCentered(tc, sp, cx, wy, px, sx);
    typoWord(tc, cap, sf, spx, color, cx, cyCap, sf.tracking);
  };
  if (r < R) {
    tc.save();
    tc.beginPath();
    tc.rect(0, 0, W, H);
    tc.arc(cx, wy, Math.max(0, r), 0, Math.PI * 2, true);
    tc.clip('evenodd');
    drawAll(oldInk);
    tc.restore();
  }
  if (r > 0) {
    tc.save();
    if (r < R) {
      tc.beginPath();
      tc.arc(cx, wy, r, 0, Math.PI * 2);
      tc.clip();
    }
    drawAll(x.ink);
    tc.restore();
  }
  const hw = Math.max((adv1 * px * sx) / 2, Math.min(0.4 * W, measureAdvance(cap, sf.family, sf.weight, spx, sf.tracking) / 2));
  const box = { x0: cx - hw, y0: wy - bigCap / 2, x1: cx + hw, y1: cyCap + (spx * capEmS) / 2 };
  return { box, cap: bigCap, ink: x.ink, under: x.bg, inkAt: (px2, py2) => (Math.hypot(px2 - cx, py2 - wy) < r ? x.ink : oldInk) };
}

/** Grid: thin poster grid, one cell per word; the sung word's cell fills, the last one empties. */
function typoGrid(x: TypoCtx): Omit<TypoOut, 'alpha'> {
  const { c, tc, W, H, t, f, texts, seg } = x;
  const n = texts.length;
  const G = cached(x.key, () => rainTypoGrid(n, W, H));
  const capMax = x.sz * 1.7 * H;
  // one size for every cell (the tightest fit), like a set poster
  const pxs = cached(x.key + '|px', () => {
    const one = Math.min(...G.cells.map((cell, i) => rainTypoCellPx(x.m.adv1[i], x.m.capEm, cell, capMax)));
    return G.cells.map(() => one);
  });
  // the grid draws itself in from the middle of every edge as the line starts
  const g = rainTypoEase(t - seg.start, x.sec * 1.8);
  c.strokeStyle = x.ink;
  c.lineWidth = x.lw;
  c.beginPath();
  const seg2 = (x0: number, y0: number, x1: number, y1: number) => {
    const mx = (x0 + x1) / 2;
    const my = (y0 + y1) / 2;
    c.moveTo(mx + (x0 - mx) * g, my + (y0 - my) * g);
    c.lineTo(mx + (x1 - mx) * g, my + (y1 - my) * g);
  };
  for (const k of G.cells) {
    seg2(k.x0, k.y0, k.x1, k.y0);
    seg2(k.x0, k.y1, k.x1, k.y1);
    seg2(k.x0, k.y0, k.x0, k.y1);
    seg2(k.x1, k.y0, k.x1, k.y1);
  }
  c.stroke();
  // fills: the sung cell grows from its middle, the one before shrinks away
  const fills: TypoBox[] = [];
  const i = x.act.i;
  const fillOf = (k: number, u: number) => {
    if (k < 0 || k >= G.cells.length || u <= 0.001) return;
    const cell = G.cells[k];
    const mx = (cell.x0 + cell.x1) / 2;
    const my = (cell.y0 + cell.y1) / 2;
    const hw = ((cell.x1 - cell.x0) / 2) * u;
    const hh = ((cell.y1 - cell.y0) / 2) * u;
    fills.push({ x0: mx - hw, y0: my - hh, x1: mx + hw, y1: my + hh });
  };
  fillOf(i, rainTypoCellFill(x.act.dt, x.sec));
  if (i > 0) fillOf(i - 1, 1 - rainTypoCellFill(x.act.dt, x.sec));
  c.fillStyle = x.shape;
  for (const b of fills) c.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
  // words (bottom-left of their cell) and the cell numbers (top-left)
  const sm = rainSmallFace(x.s.smallFont);
  const nf: TypoFont = { family: sm.family, weight: sm.weight, bold: 0, tracking: 0.12 };
  const npx = (0.0135 * H) / capOf(nf.family, nf.weight, 0.7);
  const place = G.cells.map((cell, k) => {
    const pad = 0.1 * Math.min(cell.x1 - cell.x0, cell.y1 - cell.y0);
    const w = x.m.adv1[k] * pxs[k];
    const cap = pxs[k] * x.m.capEm;
    return { wx: cell.x0 + pad + w / 2, wy: cell.y1 - pad - cap / 2, nx: cell.x0 + pad, ny: cell.y0 + pad + npx * 0.35, w, cap };
  });
  const draw = (color: string) => {
    G.cells.forEach((_, k) => {
      const p = place[k];
      const num = String(k + 1).padStart(2, '0');
      const sp = typoSprite(num, nf, npx, color, nf.tracking);
      if (sp) {
        const kk = npx / sp.px;
        drawCentered(tc, sp, p.nx + (sp.adv * kk) / 2, p.ny, npx);
      }
      if (k <= i) typoWord(tc, texts[k], f, pxs[k], color, p.wx, p.wy);
    });
  };
  draw(x.ink);
  if (fills.length) {
    tc.save();
    tc.beginPath();
    for (const b of fills) tc.rect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
    tc.clip();
    draw(x.onShape);
    tc.restore();
  }
  const pa = place[Math.max(0, i)];
  const box = { x0: pa.wx - pa.w / 2, y0: pa.wy - pa.cap / 2, x1: pa.wx + pa.w / 2, y1: pa.wy + pa.cap / 2 };
  return { box, cap: pa.cap, ink: x.ink, under: x.bg, inkAt: (px, py) => (fills.some((k) => inBox(px, py, k)) ? x.onShape : x.ink) };
}

/** Diagonal slash: the line on a tilted axis, a band gliding over it up to the sung word, inverting it. */
function typoSlash(x: TypoCtx): Omit<TypoOut, 'alpha'> {
  const { c, tc, W, H, t, f, texts } = x;
  const L = cached(x.key, () => rainTypoSlash(x.m.adv1, x.m.space, x.m.capEm, W, H, x.sz * 1.25, x.s.slashAngle));
  const ang = (x.s.slashAngle * Math.PI) / 180;
  const cx = W / 2;
  const cy = x.cy;
  const far = Math.hypot(W, H);
  const padX = L.cap * 0.5;
  const bandH = L.cap * SLASH_BAND;
  const sec = x.sec * 1.4;
  const by = rainTypoGlide(
    L.words.map((w) => L.rows[w.row].y),
    x.starts,
    x.t,
    sec,
    L.rows[0].y,
  );
  const bx = rainTypoGlide(
    L.words.map((w) => w.x + w.w / 2 + padX),
    x.starts,
    x.t,
    sec,
    -far / 2,
  );
  const tf = (k: Ctx) => {
    k.translate(cx, cy);
    k.rotate(ang);
  };
  c.save();
  tf(c);
  // hairlines along the axis at the band's edges (the path it rides on), then the band
  c.fillStyle = x.shape;
  c.fillRect(-far, by - bandH / 2, bx + far, bandH);
  c.restore();
  const draw = (color: string) => {
    for (let i = 0; i <= x.act.i && i < L.words.length; i++) {
      const w = L.words[i];
      typoWord(tc, texts[i], f, L.px, color, w.x, L.rows[w.row].y);
    }
  };
  tc.save();
  tf(tc);
  draw(x.ink);
  tc.beginPath();
  tc.rect(-far, by - bandH / 2, bx + far, bandH);
  tc.clip();
  draw(x.onShape);
  tc.restore();
  void t;
  // the frame box of the shown words
  const b = emptyBox();
  const ca = Math.cos(ang);
  const sa = Math.sin(ang);
  for (let i = 0; i <= x.act.i && i < L.words.length; i++) {
    const w = L.words[i];
    const y = L.rows[w.row].y;
    for (const [lx, ly] of [
      [w.x - w.w / 2, y - L.cap / 2],
      [w.x + w.w / 2, y - L.cap / 2],
      [w.x - w.w / 2, y + L.cap / 2],
      [w.x + w.w / 2, y + L.cap / 2],
    ]) {
      const X = cx + lx * ca - ly * sa;
      const Y = cy + lx * sa + ly * ca;
      grow(b, X, Y, X, Y);
    }
  }
  const inkAt = (px: number, py: number) => {
    const dx = px - cx;
    const dy = py - cy;
    const lx = dx * ca + dy * sa;
    const ly = -dx * sa + dy * ca;
    return lx <= bx && Math.abs(ly - by) <= bandH / 2 ? x.onShape : x.ink;
  };
  return { box: b, cap: L.cap, ink: x.ink, under: x.bg, inkAt };
}

/** Box tunnel: the sung word in a solid box gliding along the line, outlined boxes zooming out of it. */
function typoTunnel(x: TypoCtx): Omit<TypoOut, 'alpha'> {
  const { c, tc, W, H, t, f, texts } = x;
  // wider word gaps than a sentence: the box (padX each side) never covers a neighbour
  const L = cached(x.key, () => rainTypoWrap(x.m.adv1, x.m.space * 1.9, x.m.capEm, W, H, x.sz * 1.35, x.cy, 0.8, 99, 1.9));
  const padX = L.cap * 0.3;
  const padY = L.cap * 0.48;
  const sec = x.sec * 1.2;
  const bcx = rainTypoGlide(
    L.words.map((w) => w.x),
    x.starts,
    t,
    sec,
    L.words[0].x,
  );
  const bcy = rainTypoGlide(
    L.words.map((w) => w.y),
    x.starts,
    t,
    sec,
    L.words[0].y,
  );
  const bw = rainTypoGlide(
    L.words.map((w) => w.w + 2 * padX),
    x.starts,
    t,
    sec,
    L.words[0].w + 2 * padX,
  );
  // the box opens on the first word (from 40 % of its size)
  const k0 = 0.4 + 0.6 * rainTypoEase(t - x.starts[0], sec);
  const hw = (bw / 2) * k0;
  const hh = (L.cap / 2 + padY) * k0;
  const box = { x0: bcx - hw, y0: bcy - hh, x1: bcx + hw, y1: bcy + hh };
  // rings of every word still on their way out: each leaves its word's box and opens out to just past
  // the frame edges, so the outlines read as rectangles nested towards the frame (a tunnel)
  c.strokeStyle = x.ink;
  c.lineWidth = x.lw;
  const a0 = c.globalAlpha;
  const m = x.lw * 2;
  for (let j = 0; j <= x.act.i; j++) {
    const rs = rainTypoRings(t - x.starts[j], x.sec, 1);
    if (!rs.length) continue;
    const w = L.words[j];
    const r0 = { x0: w.x - w.w / 2 - padX, y0: w.y - L.cap / 2 - padY, x1: w.x + w.w / 2 + padX, y1: w.y + L.cap / 2 + padY };
    for (const r of rs) {
      const u = r.grow;
      c.globalAlpha = a0 * r.alpha;
      const rx0 = r0.x0 + (-m - r0.x0) * u;
      const ry0 = r0.y0 + (-m - r0.y0) * u;
      const rx1 = r0.x1 + (W + m - r0.x1) * u;
      const ry1 = r0.y1 + (H + m - r0.y1) * u;
      c.strokeRect(rx0, ry0, rx1 - rx0, ry1 - ry0);
    }
  }
  c.globalAlpha = a0;
  c.fillStyle = x.shape;
  c.fillRect(box.x0, box.y0, box.x1 - box.x0, box.y1 - box.y0);
  const draw = (color: string) => {
    for (let i = 0; i <= x.act.i && i < L.words.length; i++) typoWord(tc, texts[i], f, L.px, color, L.words[i].x, L.words[i].y);
  };
  draw(x.ink);
  tc.save();
  tc.beginPath();
  tc.rect(box.x0, box.y0, box.x1 - box.x0, box.y1 - box.y0);
  tc.clip();
  draw(x.onShape);
  tc.restore();
  const b = emptyBox();
  for (let i = 0; i <= x.act.i && i < L.words.length; i++) grow(b, L.words[i].x - L.words[i].w / 2, L.words[i].y - L.cap / 2, L.words[i].x + L.words[i].w / 2, L.words[i].y + L.cap / 2);
  grow(b, box.x0, box.y0, box.x1, box.y1);
  return { box: b, cap: L.cap, ink: x.ink, under: x.bg, inkAt: (px, py) => (inBox(px, py, box) ? x.onShape : x.ink) };
}
