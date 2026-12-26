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
  isRainFx,
  rainFxExit,
  rainFxLayout,
  rainFxPose,
  rainFxRings,
  rainFxSec,
  rainGlassAmp,
  rainGlassShift,
  rainMistFog,
  rainPuddleFade,
  rainPuddleShift,
  rainRiseFill,
  rainRiseLevel,
  type RainFxEffect,
  type RainFxLayout,
} from './rainFx';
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
  const key = [s.only, s.wRandom, s.wBig, s.wCircle, s.wBars, s.wDrop, s.wMist, s.wRipple, s.wPuddle, s.wRise, s.wGlass, s.maxWords, s.flipWords, s.startLight, s.popOn, s.scaleDownOn, s.stretchOn, s.randomExit, s.seed, syllableTimingKey()].join('|');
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
  if (isRainFx(seg.effect)) {
    const f = drawFx(tc, seg, seg.effect, t, W, H, s, style, ink);
    return f ? { box: f.box, cap: f.cap, alpha: f.alpha, ink, under: bg, inkAt: () => ink } : null;
  }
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

// ---- the rain animations (Raindrops, Mist, Ripple, Puddle, Water rise, Rain on glass) ----------------------

const fxLayoutCache = new Map<string, RainFxLayout>();

function fxLayout(seg: RainSeg, texts: string[], W: number, H: number, s: RainLyricsV1Settings, family: string, weight: number, capEm: number, lift: number): RainFxLayout {
  const key = `${seg.index}|${W}x${H}|${texts.join(' ')}|${family}|${weight}|${s.fxSize}|${s.textY}|${lift}`;
  let l = fxLayoutCache.get(key);
  if (!l) {
    const adv1 = texts.map((tx) => measureAdvance(tx, family, weight, 100, -0.01) / 100);
    const space = measureAdvance('n n', family, weight, 100, -0.01) / 100 - 2 * (measureAdvance('n', family, weight, 100, -0.01) / 100);
    l = rainFxLayout(adv1, Math.max(0.18, space * 1.15), capEm, W, H, s.fxSize, s.textY, lift);
    if (fxLayoutCache.size > 64) fxLayoutCache.clear();
    fxLayoutCache.set(key, l);
  }
  return l;
}

/**
 * Mist's fog: the word's silhouette blurred once (a shadow cast from off-canvas, which every canvas
 * supports, unlike ctx.filter on older Safari) and cached with the sprite, so a frame only copies it.
 */
const fogCache = new WeakMap<TextSprite, { cv: ScratchCanvas; pad: number }>();
function fogSprite(sp: TextSprite, color: string): { cv: ScratchCanvas; pad: number } | null {
  const hit = fogCache.get(sp);
  if (hit) return hit;
  const r = Math.max(2, sp.px * 0.16);
  const pad = Math.ceil(r * 2.2);
  const cv = newCanvas(sp.w + pad * 2, sp.h + pad * 2);
  const c = cv?.getContext('2d') as ScratchCtx | null | undefined;
  if (!cv || !c) return null;
  const off = cv.width + sp.w + 50;
  c.shadowColor = color;
  c.shadowBlur = r;
  c.shadowOffsetX = off;
  c.drawImage(sp.canvas as unknown as CanvasImageSource, pad - off, pad);
  const out = { cv, pad };
  fogCache.set(sp, out);
  return out;
}

/** Draws sprite rows (strips `step` frame px tall) each shifted by shift(yCap) cap heights; used by the glass wave and the puddle. */
function drawStrips(c: Ctx, sp: TextSprite, left: number, top: number, k: number, step: number, rowFrom: number, rowTo: number, shift: (yCap: number) => number, alpha?: (yCap: number) => number) {
  const capPx = sp.cap * k;
  const src = step / k;
  const a0 = c.globalAlpha;
  for (let y = rowFrom; y < rowTo; y += src) {
    const h = Math.min(src, rowTo - y);
    // cap heights from the top of the caps (sprite row oy - cap is the cap line)
    const yCap = ((y + h / 2 - (sp.oy - sp.cap)) * k) / Math.max(1e-6, capPx);
    if (alpha) {
      const a = alpha(yCap);
      if (a <= 0.004) continue;
      c.globalAlpha = a0 * a;
    }
    c.drawImage(sp.canvas as unknown as CanvasImageSource, 0, y, sp.w, h, left + shift(yCap) * capPx, top + y * k, sp.w * k, h * k);
  }
  c.globalAlpha = a0;
}

function drawFx(c: Ctx, seg: RainSeg, e: RainFxEffect, t: number, W: number, H: number, s: RainLyricsV1Settings, style: LyricStyleConfig, ink: string): { box: RainBox; cap: number; alpha: number } | null {
  const { n } = rainShownAt(seg, t);
  // water rise shows the whole line (dimmed) from its first word; the others show the words that landed
  const shown = e === 'rise' ? (n > 0 ? seg.words.length : 0) : n;
  if (shown <= 0) return null;
  const face = rainRandomFace(s.randomFont);
  const texts = seg.words.map((w) => clean(w.text, style));
  const capEm = capOf(face.family, face.weight, 0.7);
  const L = fxLayout(seg, texts, W, H, s, face.family, face.weight, capEm, e === 'puddle' ? 0.55 : 0);
  const exitA = rainFxExit(t, seg.until, seg.joined);
  if (exitA <= 0.003) return null;
  const sec = s.fxSec;
  const d = rainFxSec(e, sec);
  const step = Math.max(1.5, L.cap / 16);
  c.save();
  c.globalAlpha = exitA;
  for (let i = 0; i < shown; i++) {
    const p = L.words[i];
    const sp = textSprite({ text: texts[i], family: face.family, weight: face.weight, px: L.px, color: ink, tracking: -0.01, tight: true });
    if (!sp) continue;
    const w0 = seg.words[i];
    const dt = t - w0.start;
    const pose = rainFxPose(e, dt, sec);
    const k = L.px / sp.px;
    const base = p.y + L.cap / 2; // baseline
    // rings under the word (drawn first, the word sits on them)
    if (s.fxRings && (e === 'drop' || e === 'ripple')) {
      const rings = rainFxRings(e, dt, sec);
      for (const r of rings) {
        c.globalAlpha = exitA * r.alpha;
        c.strokeStyle = ink;
        c.lineWidth = Math.max(1, 0.0065 * H * r.width);
        const rx = (p.w / 2) * r.r;
        c.beginPath();
        c.ellipse(p.x, base + L.cap * 0.14, rx, Math.max(1, Math.min(L.cap * 0.18, rx * 0.13)), 0, 0, Math.PI * 2);
        c.stroke();
      }
    }
    const a = exitA * pose.alpha;
    if (e === 'mist' && dt >= 0 && dt < d) {
      const fa = rainMistFog(dt / d);
      const fog = fa > 0.004 ? fogSprite(sp, ink) : null;
      if (fog) {
        c.globalAlpha = exitA * fa * 0.85;
        const kk = k * pose.sx * 1.04;
        const cx = p.x;
        const cy = p.y + pose.dy * L.cap;
        c.drawImage(fog.cv as unknown as CanvasImageSource, cx - (sp.adv * kk) / 2 - (sp.ox + fog.pad) * kk, cy + (sp.cap * kk) / 2 - (sp.oy + fog.pad) * kk, fog.cv.width * kk, fog.cv.height * kk);
      }
    }
    if (e === 'rise') {
      const fill = rainRiseFill(t, w0.start, w0.end);
      const left = p.x - (sp.adv * k) / 2 - sp.ox * k;
      const top = base - sp.oy * k;
      if (fill < 0.999) {
        c.globalAlpha = exitA * (s.fxDim / 100);
        c.drawImage(sp.canvas as unknown as CanvasImageSource, left, top, sp.w * k, sp.h * k);
      }
      if (fill > 0.001) {
        c.globalAlpha = exitA;
        if (fill >= 0.999) c.drawImage(sp.canvas as unknown as CanvasImageSource, left, top, sp.w * k, sp.h * k);
        else {
          const desc = Math.max(0.05, ((sp.h - sp.oy) * k) / L.cap);
          const x0 = left;
          const x1 = left + sp.w * k;
          const segs = 14;
          c.save();
          c.beginPath();
          c.moveTo(x0, base + desc * L.cap + 2);
          for (let j = 0; j <= segs; j++) {
            const x = x0 + ((x1 - x0) * j) / segs;
            c.lineTo(x, base - rainRiseLevel(fill, (x - x0) / L.cap, t, desc) * L.cap);
          }
          c.lineTo(x1, base + desc * L.cap + 2);
          c.closePath();
          c.clip();
          c.drawImage(sp.canvas as unknown as CanvasImageSource, left, top, sp.w * k, sp.h * k);
          c.restore();
        }
      }
      continue;
    }
    if (a <= 0.003) continue;
    c.globalAlpha = a;
    const kx = k * pose.sx;
    const ky = k * pose.sy;
    const left = p.x + pose.dx * L.cap - (sp.adv * kx) / 2 - sp.ox * kx;
    const bl = base + pose.dy * L.cap;
    const top = bl - sp.oy * ky;
    const amp = e === 'glass' && dt >= 0 ? rainGlassAmp(dt / d) : 0;
    if (amp > 0.0005) {
      const ph = i * 1.7 + seg.index * 0.9;
      drawStrips(c, sp, left, top, k, step, 0, sp.h, (y) => rainGlassShift(y, t, amp, ph));
    } else c.drawImage(sp.canvas as unknown as CanvasImageSource, left, top, sp.w * kx, sp.h * ky);
    // only the bottom row stands on the water (an upper row's mirror would run into the row under it)
    if (e === 'puddle' && s.fxReflect > 0 && p.row === L.rows - 1) {
      // the mirror image under the waterline (just under the baseline), rippling, fading with depth
      const water = base + L.cap * 0.1;
      c.save();
      c.globalAlpha = exitA * pose.alpha * (s.fxReflect / 100);
      c.translate(0, water);
      c.scale(1, -0.82);
      c.translate(0, -base);
      drawStrips(
        c,
        sp,
        left,
        base - sp.oy * k + pose.dy * L.cap,
        k,
        step,
        0,
        sp.oy,
        // yCap counts from the cap line: depth below the waterline = 1 - yCap
        (y) => rainPuddleShift(Math.max(0, 1 - y), t),
        (y) => rainPuddleFade(Math.max(0, 1 - y)),
      );
      c.restore();
    }
  }
  c.restore();
  // the text box: the laid-out words shown (steady, so the watermark does not wobble with the entries)
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (let i = 0; i < shown; i++) {
    const p = L.words[i];
    b.x0 = Math.min(b.x0, p.x - p.w / 2);
    b.x1 = Math.max(b.x1, p.x + p.w / 2);
    b.y0 = Math.min(b.y0, p.y - L.cap / 2);
    b.y1 = Math.max(b.y1, p.y + L.cap / 2);
  }
  // the puddle's reflection belongs to the text (the watermark goes under it)
  if (e === 'puddle' && s.fxReflect > 0) b.y1 += L.cap * 0.95;
  return b.x1 > b.x0 ? { box: b, cap: L.cap, alpha: exitA } : null;
}
