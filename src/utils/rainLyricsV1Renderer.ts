/**
 * rain lyrics v1 renderer: a grey cloud (morphing under Fractal Warp) and black swapping on every word;
 * random-word clusters (Arial Narrow, big and small, each word sliding into place, the cluster pushed
 * along as words land, zooming or sliding away), giant Bebas words that stretch in or scale down and keep
 * growing while they hold, a circle growing at an even speed that inverts on every word, invert bars
 * gliding between heights, a paw print and the handle in the gaps. Rules, timings and measurements live
 * in rainLyricsV1Style.ts (pure, tested).
 *
 * Everything is a function of the lyric clock, so the preview and the export draw the same frame for
 * the same time, and every motion is continuous in it (no stepped ticks, no still frames while a word
 * holds). v2 (2026-12-24): the glitches are gone (torn slices, torn circle edge, smear exit); the
 * cloud morphs continuously under Fractal Warp (v1's whole-pixel drift of 23 px/s moved it once every
 * 2-3 frames at 60 fps: duplicate frames in exports). Words are cached sprites (textSpriteCache.ts); the
 * cloud is upscaled ONCE into a tile and copied every frame. Fractal Warp is the app's (kenn v1) field:
 * on the cloud only (default) it is computed on the CPU on a 256 px wide copy (the cloud is soft, so
 * nothing is lost; no GPU readback: ~1-2 ms), on the whole video it is kenn's WebGL renderWarpedFullFrame.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { maskCurseWord, shouldBlurLyricWord } from './profanity';
import { newCanvas, type ScratchCanvas, type ScratchCtx } from './scratchCanvas';
import { withResolvedWatermark } from './watermarkCreator';
import { capOf, hash3, measureAdvance, textSprite, type TextSprite } from './textSpriteCache';
import { computeFractalWarpDisplacement, renderWarpedFullFrame, type FractalWarpFieldContext, type FractalWarpParams } from './fractalWarp';
import { scratchCanvas } from './scratchCanvas';
import {
  planRain,
  rainBarAt,
  rainBigFace,
  rainBigScale,
  rainBigFit,
  rainCircleRadius,
  rainClusterFit,
  rainClusterOrigin,
  rainColors,
  rainLayoutCluster,
  rainLightAt,
  rainLyricsV1Settings,
  rainRandomFace,
  rainSegAt,
  rainShownAt,
  rainSmallFace,
  rainWordSlide,
  smooth01,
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
  const key = [s.only, s.wRandom, s.wBig, s.wCircle, s.wBars, s.maxWords, s.flipWords, s.startLight, s.scaleDownOn, s.randomExit, s.seed].join('|');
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

// ---- cloud texture ----------------------------------------------------------------------------------------

/**
 * The cloud: soft fractal value noise drawn ONCE into a small canvas (192 x 108 cells, blurred) and
 * drawn scaled up every frame with a slow drift. Keyed by colours, contrast, size and seed.
 */
let cloudCache: { key: string; cv: ScratchCanvas | null } | null = null;
function cloud(lo: string, hi: string, contrast: number, seed: number): ScratchCanvas | null {
  const key = `${lo}|${hi}|${contrast}|${seed}`;
  if (cloudCache && cloudCache.key === key) return cloudCache.cv;
  const w = 96;
  const h = 54;
  const cv = newCanvas(w, h);
  if (cv) {
    const c = cv.getContext('2d') as ScratchCtx | null;
    if (c) {
      const val = new Float32Array(w * h);
      const lattice = (gx: number, gy: number, o: number) => hash3(seed + o * 977, gx, gy);
      const noise = (x: number, y: number, o: number, period: number) => {
        const gx = Math.floor(x);
        const gy = Math.floor(y);
        const fx = x - gx;
        const fy = y - gy;
        const sx = fx * fx * (3 - 2 * fx);
        const sy = fy * fy * (3 - 2 * fy);
        const m = (v: number) => ((v % period) + period) % period;
        const a = lattice(m(gx), m(gy), o);
        const b = lattice(m(gx + 1), m(gy), o);
        const cc = lattice(m(gx), m(gy + 1), o);
        const d = lattice(m(gx + 1), m(gy + 1), o);
        return a + (b - a) * sx + (cc - a) * sy + (a - b - cc + d) * sx * sy;
      };
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          // tileable fbm (periods divide the canvas), billowy like soft cotton clouds
          // big soft blobs (reference: a few cloud lumps across the frame), a little detail on top
          let v = 0;
          let amp = 0.62;
          let f = 3;
          for (let o = 0; o < 3; o++) {
            v += amp * noise((x / w) * f, (y / h) * f, o, f);
            amp *= 0.45;
            f *= 2;
          }
          val[y * w + x] = v;
        }
      let mn = Infinity;
      let mx = -Infinity;
      for (let i = 0; i < val.length; i++) {
        mn = Math.min(mn, val[i]);
        mx = Math.max(mx, val[i]);
      }
      const img = c.createImageData(w, h);
      const a = rgb(lo);
      const b = rgb(hi);
      const k = contrast / 100;
      for (let i = 0; i < val.length; i++) {
        let u = (val[i] - mn) / Math.max(1e-6, mx - mn);
        u = 0.5 + (u - 0.5) * k;
        u = Math.max(0, Math.min(1, u));
        img.data[i * 4] = a[0] + (b[0] - a[0]) * u;
        img.data[i * 4 + 1] = a[1] + (b[1] - a[1]) * u;
        img.data[i * 4 + 2] = a[2] + (b[2] - a[2]) * u;
        img.data[i * 4 + 3] = 255;
      }
      c.putImageData(img, 0, 0);
    }
  }
  cloudCache = { key, cv };
  return cv;
}

/**
 * The cloud tile at the frame's resolution: the small noise texture padded with its own wrap (so the
 * tile edges meet seamlessly), upscaled in two steps (4x bicubic, then bilinear) ONCE. Huge cloud
 * sizes are built at most ~1.3 frames of pixels and drawn scaled (bilinear, cheap).
 */
let tileCache: { key: string; cv: ScratchCanvas | null; tw: number; th: number; full: boolean } | null = null;
function cloudTile(W: number, H: number, s: RainLyricsV1Settings, col: ReturnType<typeof rainColors>): { cv: ScratchCanvas; tw: number; th: number; full: boolean } | null {
  const tw = Math.max(16, Math.round(W * (s.cloudScale / 100)));
  const th = Math.max(9, Math.round(tw * (54 / 96)));
  const key = `${col.cloudLo}|${col.cloudHi}|${s.cloudContrast}|${s.seed}|${tw}x${th}|${W}x${H}`;
  if (tileCache && tileCache.key === key) return tileCache.cv ? (tileCache as { cv: ScratchCanvas; tw: number; th: number; full: boolean }) : null;
  const small = cloud(col.cloudLo, col.cloudHi, s.cloudContrast, s.seed);
  let out: ScratchCanvas | null = null;
  const r = Math.min(1, Math.sqrt((W * H * 1.3) / (tw * th)));
  const bw = Math.max(16, Math.round(tw * r));
  const bh = Math.max(9, Math.round(th * r));
  if (small) {
    const P = 2;
    const pad = newCanvas(96 + P * 2, 54 + P * 2);
    const mid = newCanvas((96 + P * 2) * 4, (54 + P * 2) * 4);
    out = newCanvas(bw, bh);
    const pc = pad?.getContext('2d') as ScratchCtx | null | undefined;
    const mc = mid?.getContext('2d') as ScratchCtx | null | undefined;
    const oc = out?.getContext('2d') as ScratchCtx | null | undefined;
    if (pad && mid && out && pc && mc && oc) {
      const img = small as unknown as CanvasImageSource;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) pc.drawImage(img, P + dx * 96, P + dy * 54);
      if ('imageSmoothingQuality' in mc) (mc as CanvasRenderingContext2D).imageSmoothingQuality = 'high';
      mc.drawImage(pad as unknown as CanvasImageSource, 0, 0, (96 + P * 2) * 4, (54 + P * 2) * 4);
      if ('imageSmoothingQuality' in oc) (oc as CanvasRenderingContext2D).imageSmoothingQuality = 'low';
      const kx = bw / 96;
      const ky = bh / 54;
      oc.drawImage(mid as unknown as CanvasImageSource, -P * kx, -P * ky, (96 + P * 2) * kx, (54 + P * 2) * ky);
    } else out = null;
  }
  tileCache = { key, cv: out, tw, th, full: r >= 1 };
  return out ? { cv: out, tw, th, full: r >= 1 } : null;
}

/** Width the cloud is warped at (it is a 96 x 54 noise texture blown up: nothing finer to lose). */
export const RAIN_WARP_BG_W = 256;

/** The app's Fractal Warp parameters for rain's own settings (whole layer = the frame). */
export function rainWarpParams(s: RainLyricsV1Settings): FractalWarpParams | null {
  if (!s.fwOn || s.fwMagnitude <= 0) return null;
  return {
    enabled: true,
    posXEnabled: true,
    posYEnabled: true,
    parallaxXEnabled: true,
    parallaxYEnabled: true,
    posX: 0,
    posY: 0,
    posXSpeed: s.fwSpeedX,
    posYSpeed: s.fwSpeedY,
    parallaxX: s.fwParallaxX,
    parallaxY: s.fwParallaxY,
    parallaxXSpeed: s.fwParallaxSpeed,
    parallaxYSpeed: s.fwParallaxSpeed,
    magnitude: s.fwMagnitude,
    detail: s.fwDetail,
    lacunarity: s.fwLacunarity,
    octaves: s.fwOctaves,
    screenSpace: true,
  };
}

const field = (w: number, h: number, t: number): FractalWarpFieldContext => ({ width: w, height: h, layerCenterX: w / 2, layerCenterY: h / 2, layerScale: 1, currentTimeSec: t });

/**
 * The cloud tile drawn over the frame at its drift offset: whole-pixel offsets, so it is a plain 1:1
 * blit (a scaled / sub-pixel draw resamples the whole frame: ~5 ms a frame on a software canvas). With
 * Fractal Warp on (default) the cloud is drawn by drawWarpedCloud instead, which moves continuously.
 */
function drawCloud(c: Ctx, W: number, H: number, t: number, s: RainLyricsV1Settings, tile: { cv: ScratchCanvas; tw: number; th: number; full: boolean }) {
  const { tw, th } = tile;
  const sp = (s.cloudDrift / 100) * 0.018;
  const ox = Math.round((((t * sp * W) % tw) + tw) % tw);
  const oy = Math.round((((t * sp * 0.6 * H + Math.sin(t * 0.21) * 0.04 * H) % th) + th) % th);
  const img = tile.cv as unknown as CanvasImageSource;
  for (let x = -ox; x < W; x += tw)
    for (let y = -oy; y < H; y += th) {
      if (tile.full) c.drawImage(img, x, y);
      else c.drawImage(img, x, y, tw, th);
    }
}

/**
 * The cloud's smooth source for the warp: the noise texture padded with its own wrap and upscaled 4x
 * (bicubic) ONCE, kept as pixels so the warp reads it without touching the GPU.
 */
const HI_P = 2;
let hiCache: { key: string; data: Uint8ClampedArray; w: number; h: number } | null = null;
function cloudHi(col: ReturnType<typeof rainColors>, s: RainLyricsV1Settings): { data: Uint8ClampedArray; w: number; h: number } | null {
  const key = `${col.cloudLo}|${col.cloudHi}|${s.cloudContrast}|${s.seed}`;
  if (hiCache && hiCache.key === key) return hiCache;
  const small = cloud(col.cloudLo, col.cloudHi, s.cloudContrast, s.seed);
  const pw = 96 + HI_P * 2;
  const ph = 54 + HI_P * 2;
  const pad = newCanvas(pw, ph);
  const mid = newCanvas(pw * 4, ph * 4);
  const pc = pad?.getContext('2d') as ScratchCtx | null | undefined;
  const mc = mid?.getContext('2d') as ScratchCtx | null | undefined;
  if (!small || !pad || !mid || !pc || !mc) return null;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) pc.drawImage(small as unknown as CanvasImageSource, HI_P + dx * 96, HI_P + dy * 54);
  if ('imageSmoothingQuality' in mc) (mc as CanvasRenderingContext2D).imageSmoothingQuality = 'high';
  mc.drawImage(pad as unknown as CanvasImageSource, 0, 0, pw * 4, ph * 4);
  const data = mc.getImageData(0, 0, pw * 4, ph * 4).data;
  hiCache = { key, data, w: pw * 4, h: ph * 4 };
  return hiCache;
}

let warpImg: { img: ImageData; w: number; h: number } | null = null;
let gridU = new Float32Array(0);
let gridV = new Float32Array(0);

/**
 * The cloud through the app's Fractal Warp (fractalWarp.ts computeFractalWarpDisplacement: the same
 * field as kenn v1's warp, in frame px), on the CPU at RAIN_WARP_BG_W px wide: the displacement on an
 * 8 px grid, bilinear between, each pixel read from the smooth 4x cloud with wrap, then drawn up to the
 * frame. ~37 k pixels and no GPU readback, so preview and export draw the same morph. False when no
 * canvas could be made (the plain cloud is drawn instead).
 */
function drawWarpedCloud(c: Ctx, W: number, H: number, t: number, s: RainLyricsV1Settings, col: ReturnType<typeof rainColors>, warp: FractalWarpParams): boolean {
  const hi = cloudHi(col, s);
  const ow = Math.min(Math.round(W), RAIN_WARP_BG_W);
  const oh = Math.max(9, Math.round((H * ow) / W));
  const dst = hi ? scratchCanvas('rain-cloud-warp', ow, oh) : null;
  if (!hi || !dst) return false;
  if (!warpImg || warpImg.w !== ow || warpImg.h !== oh) warpImg = { img: dst.ctx.createImageData(ow, oh), w: ow, h: oh };
  const out = warpImg.img.data;
  // the tile (frame px) and its drift, as drawCloud
  const tw = Math.max(16, W * (s.cloudScale / 100));
  const th = tw * (54 / 96);
  const sp = (s.cloudDrift / 100) * 0.018;
  const ox = t * sp * W;
  const oy = t * sp * 0.6 * H + Math.sin(t * 0.21) * 0.04 * H;
  const fc = field(W, H, t);
  const G = 8;
  const gw = Math.ceil(ow / G) + 1;
  const gh = Math.ceil(oh / G) + 1;
  if (gridU.length < gw * gh) {
    gridU = new Float32Array(gw * gh);
    gridV = new Float32Array(gw * gh);
  }
  const fx = W / ow;
  const fy = H / oh;
  for (let gy = 0; gy < gh; gy++)
    for (let gx = 0; gx < gw; gx++) {
      const X = gx * G * fx;
      const Y = gy * G * fy;
      const d = computeFractalWarpDisplacement(X, Y, warp, fc);
      // texture units (0..96 across a tile), unwrapped so the interpolation never crosses a seam
      gridU[gy * gw + gx] = ((X + d.dx + ox) / tw) * 96;
      gridV[gy * gw + gx] = ((Y + d.dy + oy) / th) * 54;
    }
  const { data: src, w: sw } = hi;
  const inv = 1 / G;
  for (let y = 0; y < oh; y++) {
    const gyf = y * inv;
    const gy0 = gyf | 0;
    const ty = gyf - gy0;
    const r0 = gy0 * gw;
    const r1 = Math.min(gh - 1, gy0 + 1) * gw;
    for (let x = 0; x < ow; x++) {
      const gxf = x * inv;
      const gx0 = gxf | 0;
      const tx = gxf - gx0;
      const gx1 = Math.min(gw - 1, gx0 + 1);
      const uT = gridU[r0 + gx0] + (gridU[r0 + gx1] - gridU[r0 + gx0]) * tx;
      const uB = gridU[r1 + gx0] + (gridU[r1 + gx1] - gridU[r1 + gx0]) * tx;
      const vT = gridV[r0 + gx0] + (gridV[r0 + gx1] - gridV[r0 + gx0]) * tx;
      const vB = gridV[r1 + gx0] + (gridV[r1 + gx1] - gridV[r1 + gx0]) * tx;
      let u = uT + (uB - uT) * ty;
      let v = vT + (vB - vT) * ty;
      u -= Math.floor(u / 96) * 96;
      v -= Math.floor(v / 54) * 54;
      const hx = (HI_P + u) * 4;
      const hy = (HI_P + v) * 4;
      const x0 = hx | 0;
      const y0 = hy | 0;
      const ax = hx - x0;
      const ay = hy - y0;
      const p00 = (y0 * sw + x0) * 4;
      const p10 = p00 + 4;
      const p01 = p00 + sw * 4;
      const p11 = p01 + 4;
      const w00 = (1 - ax) * (1 - ay);
      const w10 = ax * (1 - ay);
      const w01 = (1 - ax) * ay;
      const w11 = ax * ay;
      const o = (y * ow + x) * 4;
      out[o] = src[p00] * w00 + src[p10] * w10 + src[p01] * w01 + src[p11] * w11;
      out[o + 1] = src[p00 + 1] * w00 + src[p10 + 1] * w10 + src[p01 + 1] * w01 + src[p11 + 1] * w11;
      out[o + 2] = src[p00 + 2] * w00 + src[p10 + 2] * w10 + src[p01 + 2] * w01 + src[p11 + 2] * w11;
      out[o + 3] = 255;
    }
  }
  dst.ctx.putImageData(warpImg.img, 0, 0);
  c.save();
  c.imageSmoothingEnabled = true;
  if ('imageSmoothingQuality' in c) (c as CanvasRenderingContext2D).imageSmoothingQuality = 'low';
  c.drawImage(dst.canvas as unknown as CanvasImageSource, 0, 0, W, H);
  c.restore();
  return true;
}

function drawLightBg(c: Ctx, W: number, H: number, t: number, s: RainLyricsV1Settings, col: ReturnType<typeof rainColors>, warp: FractalWarpParams | null) {
  if (!s.cloudOn) {
    c.fillStyle = mix(col.cloudLo, col.cloudHi, 0.55);
    c.fillRect(0, 0, W, H);
    return;
  }
  // the cloud alone through the Fractal Warp (the words stay crisp on top)
  if (warp && s.fwBgOnly && drawWarpedCloud(c, W, H, t, s, col, warp)) return;
  const tile = cloudTile(W, H, s, col);
  if (!tile) {
    c.fillStyle = mix(col.cloudLo, col.cloudHi, 0.55);
    c.fillRect(0, 0, W, H);
    return;
  }
  drawCloud(c, W, H, t, s, tile);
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
  const s = settingsFor(o.style);
  const warp = rainWarpParams(s);
  if (warp && !s.fwBgOnly) {
    // the whole video through the Fractal Warp (as kenn v1 / ourplaylist v2): drawn offscreen, warped
    const scene = scratchCanvas('rain-scene', o.width, o.height);
    if (scene) {
      scene.ctx.save();
      scene.ctx.setTransform(1, 0, 0, 1, 0, 0);
      drawFrame({ ...o, ctx: scene.ctx as CanvasRenderingContext2D }, s, null);
      scene.ctx.restore();
      renderWarpedFullFrame(o.ctx, o.width, o.height, scene.canvas as HTMLCanvasElement, field(o.width, o.height, o.timeSec), warp, { quality: o.exporting ? 'export' : 'preview' });
      return;
    }
  }
  drawFrame(o, s, warp);
}

function drawFrame(o: RainLyricsV1FrameInput, s: RainLyricsV1Settings, warp: FractalWarpParams | null) {
  const c = o.ctx as Ctx;
  const W = o.width;
  const H = o.height;
  const t = o.timeSec;
  const style = o.style;
  const col = rainColors(s);
  const plan = planFor(Array.isArray(o.lyrics) ? o.lyrics : [], s);
  const si = rainSegAt(plan, t);
  const seg = si >= 0 ? plan.segs[si] : null;
  const light = seg ? rainLightAt(seg, s, t) : true;
  const ink = light ? col.inkLight : col.inkDark;

  c.save();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalAlpha = 1;
  c.globalCompositeOperation = 'source-over';
  if (light) drawLightBg(c, W, H, t, s, col, warp);
  else {
    c.fillStyle = col.dark;
    c.fillRect(0, 0, W, H);
  }

  if (seg) {
    // the last big word of the line before leaves over the start of this one, zooming up past the
    // frame as it fades (reference: "LOVE" huge and see-through over the cloud, ~0.2 s)
    const prev = si > 0 ? plan.segs[si - 1] : null;
    if (prev && prev.effect === 'big' && s.fadeSec > 0 && t < seg.start + s.fadeSec && prev.until >= seg.start - 1e-6) {
      const u = smooth01((t - seg.start) / s.fadeSec);
      c.save();
      c.globalAlpha = 0.6 * (1 - u);
      drawBig(c, prev, prev.until - 1e-3, W, H, s, style, ink, 1 + (s.bigExitZoom / 100 - 1) * u);
      c.restore();
    }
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
        c.globalAlpha = 0.85;
        drawCentered(c, sp, W / 2, H / 2, px);
        c.globalAlpha = 1;
      }
    }
  }
  prefetchBig(plan, si, t, W, H, s, style, col);
  if (s.pawShow) drawPaw(c, W / 2, H * 0.942, 0.062 * H * (s.pawSize / 100), col.inkDark, light ? col.inkLight : null);
  c.restore();
}

function drawRandom(c: Ctx, seg: RainSeg, t: number, W: number, H: number, s: RainLyricsV1Settings, style: LyricStyleConfig, ink: string) {
  const { n } = rainShownAt(seg, t);
  if (n <= 0) return;
  const face = rainRandomFace(s.randomFont);
  const texts = seg.words.map((w) => clean(w.text, style));
  const key = `${seg.index}|${W}x${H}|${texts.join(' ')}|${s.randomFont}|${s.randomSize}|${s.randomSmall}|${s.randomSmallShare}|${s.randomJitter}|${s.randomRowWidth}|${s.seed}`;
  let cl = clusterCache.get(key);
  if (!cl) {
    const c0 = rainLayoutCluster(texts, W, H, s, seg.index, (txt, px) => measureAdvance(txt, face.family, face.weight, px, -0.01));
    const fit = rainClusterFit(c0, W, H);
    // a cluster too big for the frame is laid out again smaller (never leaves the frame)
    const c1 = fit < 1 ? rainLayoutCluster(texts, W, H, { ...s, randomSize: s.randomSize * fit, randomRowWidth: s.randomRowWidth }, seg.index, (txt, px) => measureAdvance(txt, face.family, face.weight, px, -0.01)) : c0;
    cl = { c: c1, fit };
    if (clusterCache.size > 64) clusterCache.clear();
    clusterCache.set(key, cl);
  }
  const org = rainClusterOrigin(seg, cl.c, t, W, H, s);
  // exit: the last exitSec of the hold (after the last word): zoom up past the frame and fade, or
  // slide away to the side (each word a beat after the one before) and fade
  const lastStart = seg.words[seg.words.length - 1].start;
  const win = Math.min(s.exitSec, Math.max(0, (seg.until - lastStart) * 0.5));
  const u = win > 0 ? Math.max(0, (t - (seg.until - win)) / win) : 0;
  let zoom = 1;
  let alpha = 1;
  if (u > 0 && seg.exit === 'zoom') {
    zoom = 1 + (s.exitZoom / 100 - 1) * u * u;
    alpha = 1 - smooth01((u - 0.6) / 0.4) * 0.35;
  }
  const sliding = u > 0 && seg.exit === 'slide';
  const dir = hash3(s.seed, seg.index, 9) < 0.5 ? -1 : 1;
  // the zoom grows from the middle of the words (a little below: "trust" rushes at the camera)
  const bx = cl.c.words.slice(0, n);
  const fcx = org.x + bx.reduce((a, p) => a + p.x, 0) / Math.max(1, bx.length);
  const fcy = org.y + bx.reduce((a, p) => a + p.y, 0) / Math.max(1, bx.length);
  c.save();
  if (zoom !== 1) {
    c.translate(fcx, fcy);
    c.scale(zoom, zoom);
    c.translate(-fcx, -fcy);
  }
  for (let i = 0; i < n; i++) {
    const p = cl.c.words[i];
    // one sprite per word; the exit zoom scales it up (fast motion, no new sprites per frame)
    const sp = textSprite({ text: texts[i], family: face.family, weight: face.weight, px: p.px * 1.6, color: ink, tracking: -0.01, tight: true });
    if (!sp) continue;
    const sl = rainWordSlide(cl.c, i, seg.words[i].start, t, W, H, s);
    let ox = sl.dx;
    let a = alpha;
    if (sliding) {
      const ui = Math.max(0, Math.min(1, (u - (i / Math.max(1, n)) * 0.35) / 0.65));
      const e = ui * ui * (3 - 2 * ui);
      ox += dir * e * e * 0.45 * W;
      a *= 1 - e;
    }
    if (a <= 0.002) continue;
    c.globalAlpha = a;
    const cx = org.x + p.x + ox;
    const cy = org.y + p.y + sl.dy - sp.cap * (p.px / sp.px) * 0.5;
    drawCentered(c, sp, cx, cy, p.px);
  }
  c.restore();
}

function drawBig(c: Ctx, seg: RainSeg, t: number, W: number, H: number, s: RainLyricsV1Settings, style: LyricStyleConfig, ink: string, exitZoom = 0) {
  const { n, landed } = rainShownAt(seg, t);
  if (n <= 0) return;
  const i = n - 1;
  const big = bigSprite(seg, i, W, H, s, style, ink);
  if (!big) return;
  const { sp, fit } = big;
  const { kx, ky } = rainBigScale(t - landed, i === 0, seg.scaleDown, s);
  // the last word fades a little at the end of the hold (and leaves zooming over the next line)
  let alpha = 1;
  if (!exitZoom && i === seg.words.length - 1 && s.fadeSec > 0) {
    const f0 = seg.until - Math.min(s.fadeSec * 0.5, Math.max(0, (seg.until - landed) * 0.6));
    if (t > f0) alpha = 1 - 0.4 * smooth01((t - f0) / Math.max(0.01, seg.until - f0));
  }
  const z = exitZoom || 1;
  c.save();
  c.globalAlpha *= alpha;
  drawCentered(c, sp, W / 2, (s.textY / 100) * H, fit.px * z, fit.sx * kx, ky);
  c.restore();
}

/**
 * A big word's sprite and fit: one ink-tight sprite per word at its resting size, scaled every frame
 * (the 0.12 s scale-down entry draws it enlarged: a 1.7x sprite cost ~9 M px to raster and stalled the
 * frame the word landed).
 */
function bigSprite(seg: RainSeg, i: number, W: number, H: number, s: RainLyricsV1Settings, style: LyricStyleConfig, ink: string): { sp: TextSprite; fit: { px: number; sx: number } } | null {
  const face = rainBigFace(s.bigFont);
  const word = clean(seg.words[i].text, style).toUpperCase();
  const capEm = capOf(face.family, face.weight, 0.7);
  const adv1 = measureAdvance(word, face.family, face.weight, 1, 0);
  const fit = rainBigFit(adv1, capEm, W, H, s, face.squeeze);
  const sp = textSprite({ text: word, family: face.family, weight: face.weight, px: fit.px, color: ink, tight: true });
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
  const r = rainCircleRadius(seg, t, s) * H;
  c.save();
  c.fillStyle = disc;
  if (r * r > (W * W + H * H) / 4 + 4) c.fillRect(0, 0, W, H);
  else {
    c.beginPath();
    c.arc(cx, cy, r, 0, Math.PI * 2);
    c.fill();
  }
  c.restore();
  drawSmallLine(c, seg, n, cx, cy, H, s, style, txtColor, Math.min(W * 0.9, r * 1.7));
}

function drawBars(c: Ctx, seg: RainSeg, t: number, W: number, H: number, s: RainLyricsV1Settings, style: LyricStyleConfig, light: boolean, col: ReturnType<typeof rainColors>) {
  const { n } = rainShownAt(seg, t);
  if (n <= 0) return;
  const band = light ? col.inkLight : col.inkDark;
  const txtColor = light ? col.inkDark : col.dark;
  const { h, deg } = rainBarAt(seg, t, s);
  const lastStart = seg.words[seg.words.length - 1].start;
  let alpha = 1;
  if (s.barFadeSec > 0) {
    const f0 = seg.until - Math.min(s.barFadeSec, Math.max(0, (seg.until - lastStart) * 0.5));
    if (t > f0) alpha = 1 - smooth01((t - f0) / Math.max(0.01, seg.until - f0));
  }
  const cx = W / 2;
  const cy = (s.textY / 100) * H;
  c.save();
  c.globalAlpha = alpha;
  c.translate(cx, cy);
  c.rotate((deg * Math.PI) / 180);
  c.fillStyle = band;
  const bw = Math.hypot(W, H) * 1.1;
  c.fillRect(-bw / 2, (-h * H) / 2, bw, h * H);
  c.restore();
  c.save();
  c.globalAlpha = alpha;
  drawSmallLine(c, seg, n, cx, cy, H, s, style, txtColor, W * 0.86);
  c.restore();
}

/** The small Coolvetica line (circle / bars), centred, shrunk to fit maxW. */
function drawSmallLine(c: Ctx, seg: RainSeg, n: number, cx: number, cy: number, H: number, s: RainLyricsV1Settings, style: LyricStyleConfig, color: string, maxW: number) {
  const face = rainSmallFace(s.smallFont);
  const text = seg.words
    .slice(0, n)
    .map((w) => clean(w.text, style))
    .join(' ');
  const capEm = capOf(face.family, face.weight, 0.7);
  let px = ((s.smallSize / 1000) * H) / capEm;
  const adv = measureAdvance(text, face.family, face.weight, px, -0.02);
  if (adv > maxW) px *= maxW / adv;
  const sp = textSprite({ text, family: face.family, weight: face.weight, px, color, tracking: -0.02, tight: true });
  if (sp) drawCentered(c, sp, cx, cy, px);
}
