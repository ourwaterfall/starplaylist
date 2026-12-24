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
import { cloudGridSize, fillCloudGrid, rainCloudFields, rainWarpTable } from './rainCloudWarp';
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
  const key = [s.only, s.wRandom, s.wBig, s.wCircle, s.wBars, s.maxWords, s.flipWords, s.startLight, s.popOn, s.scaleDownOn, s.stretchOn, s.randomExit, s.seed, syllableTimingKey()].join('|');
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

export function renderRainLyricsV1Frame(o: RainLyricsV1FrameInput) {
  const c = o.ctx as Ctx;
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
      drawSceneFg(oc, dis.seg, dis.tScene, W, H, s, style, col);
      c.save();
      c.globalAlpha = dis.alpha;
      const cy = (s.textY / 100) * H;
      const z = dis.zoom;
      c.drawImage(off.canvas as unknown as CanvasImageSource, 0, 0, W, H, W / 2 - (W / 2) * z, cy - cy * z, W * z, H * z);
      c.restore();
    }
  }
  drawSceneFg(c, seg, t, W, H, s, style, col);
  prefetchBig(plan, si, t, W, H, s, style, col);
  if (s.pawShow) drawPaw(c, W / 2, H * 0.942, 0.062 * H * (s.pawSize / 100), col.inkDark, light ? col.inkLight : null);
  c.restore();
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

/** A scene's effect at t, or the handle in a gap. */
function drawSceneFg(c: Ctx, seg: RainSeg | null, t: number, W: number, H: number, s: RainLyricsV1Settings, style: LyricStyleConfig, col: ReturnType<typeof rainColors>) {
  const light = seg ? rainLightAt(seg, s, t) : true;
  const ink = light ? col.inkLight : col.inkDark;
  if (seg) {
    if (seg.effect === 'random') drawRandom(c, seg, t, W, H, s, style, ink);
    else if (seg.effect === 'big') drawBig(c, seg, t, W, H, s, style, ink);
    else if (seg.effect === 'circle') drawCircle(c, seg, t, W, H, s, style, light, col);
    else drawBars(c, seg, t, W, H, s, style, light, col);
  } else if (s.wmShow) {
    const txt = withResolvedWatermark(s, style).wmText.trim();
    if (txt) {
      const face = rainSmallFace('arial');
      const px = 0.042 * H * (s.wmSize / 100);
      const sp = textSprite({ text: txt, family: face.family, weight: 400, px, color: ink, tracking: -0.01, tight: true });
      if (sp) {
        c.save();
        c.globalAlpha = 0.85;
        drawCentered(c, sp, W / 2, H / 2, px);
        c.restore();
      }
    }
  }
}

function drawRandom(c: Ctx, seg: RainSeg, t: number, W: number, H: number, s: RainLyricsV1Settings, style: LyricStyleConfig, ink: string) {
  const { n, part } = rainShownAt(seg, t);
  if (n <= 0) return;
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
  for (let i = 0; i < n; i++) {
    const p = cl.c.words[i];
    // one sprite per word; the exit zoom scales it up (fast motion, no new sprites per frame)
    // the last word may still be a syllable ("ba" of "baby,"): drawn from the word's left edge
    const txt = i === n - 1 && part && part !== seg.words[i].text ? clean(part, style) : texts[i];
    const sp = textSprite({ text: txt, family: face.family, weight: face.weight, px: p.px * 1.6, color: ink, tracking: -0.01, tight: true });
    if (!sp) continue;
    const k = p.px / sp.px;
    const cx = txt === texts[i] ? org.x + p.x : org.x + p.x - p.w / 2 + (sp.adv * k) / 2;
    drawCentered(c, sp, cx, org.y + p.y - sp.cap * k * 0.5, p.px);
  }
  c.restore();
}

function drawBig(c: Ctx, seg: RainSeg, t: number, W: number, H: number, s: RainLyricsV1Settings, style: LyricStyleConfig, ink: string) {
  const { n, landed } = rainShownAt(seg, t);
  if (n <= 0) return;
  const i = n - 1;
  const big = bigSprite(seg, i, W, H, s, style, ink);
  if (!big) return;
  const { sp, fit } = big;
  const e = rainBigEntry(seg, i, t - landed, s);
  drawCentered(c, sp, W / 2, (s.textY / 100) * H, fit.px, fit.sx * e.sx, e.sy);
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

function drawCircle(c: Ctx, seg: RainSeg, t: number, W: number, H: number, s: RainLyricsV1Settings, style: LyricStyleConfig, light: boolean, col: ReturnType<typeof rainColors>) {
  const { n } = rainShownAt(seg, t);
  if (n <= 0) return;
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
  drawSmallLine(c, seg, n, t, cx, cy, H, s, style, txtColor, Math.min(W * 0.9, r * 1.7));
}

function drawBars(c: Ctx, seg: RainSeg, t: number, W: number, H: number, s: RainLyricsV1Settings, style: LyricStyleConfig, light: boolean, col: ReturnType<typeof rainColors>) {
  const { n } = rainShownAt(seg, t);
  if (n <= 0) return;
  const band = light ? col.inkLight : col.inkDark;
  const txtColor = light ? col.inkDark : col.dark;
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
  drawSmallLine(c, seg, n, t, cx, cy, H, s, style, txtColor, W * 0.86);
}

/** The small Coolvetica line (circle / bars), centred, shrunk to fit maxW. */
function drawSmallLine(c: Ctx, seg: RainSeg, n: number, tNow: number, cx: number, cy: number, H: number, s: RainLyricsV1Settings, style: LyricStyleConfig, color: string, maxW: number) {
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
  if (sp) drawCentered(c, sp, cx, cy, px);
}
