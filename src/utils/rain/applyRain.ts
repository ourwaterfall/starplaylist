/**
 * Raindrops for every style: picks the version (v1 / v2 / v3), keeps the lyrics sharp when asked,
 * and falls back to v1 when WebGL2 is not there. Called by renderLyricFrame after the style has
 * drawn the frame; a pure function of the video time (see rainCore.ts), so the preview and the
 * export match.
 */
import type { RaindropSettings } from '../../types/studio';
import { applyRaindrops, lyricProtection, rainFrame, waterLook } from '../raindrops';
import { renderRaindropsGl } from '../raindropsGl';
import { scratchCanvas, type ScratchCanvas, type ScratchCtx } from '../scratchCanvas';
import { InstanceList, RainTimeline, SimCache, hash01, stepAt, virtualSize, STEP_HZ } from './rainCore';
import { RainV2Sim } from './rainV2Sim';
import { RaindropFxSim, RAINDROP_FX_DEFAULTS } from '../../vendor/raindrop-fx/simulator';
import { isRainGlAvailable, protectMixGl, renderV2Gl, renderV3Gl, type FrameInputs } from './rainGl';
import { frameHasText, withoutText } from './textIsolation';

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;

export type RainResult = 'none' | 'v1-gpu' | 'v1-cpu' | 'v2' | 'v3';

/** What the last frame did (perf checks / tests). */
export const rainStats = { version: 'none' as RainResult, simMs: 0, simSteps: 0, bgPassMs: 0, glMs: 0, drops: 0, droplets: 0 };

let forceNoGl = false;
/** Tests / harnesses: behave as if WebGL2 were missing (v2 / v3 fall back to v1). */
export function setRainNoGl(v: boolean): void {
  forceNoGl = v;
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

// ---- simulations -----------------------------------------------------------------------------------

const v2Sims = new SimCache<RainTimeline<RainV2Sim>>(2);
const v3Sims = new SimCache<RainTimeline<RaindropFxSim>>(2);

/** Tests: drop every cached simulation (the next frame starts from rain time 0). */
export function _clearRainSims(): void {
  v2Sims.clear();
  v3Sims.clear();
}

export function v2Options(s: RaindropSettings, vw: number, vh: number) {
  const k = s.v2Size / 100;
  return { width: vw, height: vh, seed: s.seed, rate: (s.v2Amount / 100) * 40, minR: 18 * k, maxR: 64 * k, maxDrops: 900 };
}

export function v3Options(s: RaindropSettings, vw: number, vh: number) {
  const k = s.v3Size / 100;
  const interval = s.v3Amount > 0 ? (0.1 * 50) / s.v3Amount : Number.POSITIVE_INFINITY;
  return {
    ...RAINDROP_FX_DEFAULTS,
    width: vw,
    height: vh,
    seed: s.seed,
    spawnInterval: [interval, interval] as [number, number],
    spawnSize: [60 * k, 100 * k] as [number, number],
  };
}

export function v2Timeline(s: RaindropSettings, vw: number, vh: number): RainTimeline<RainV2Sim> {
  const o = v2Options(s, vw, vh);
  const key = `${o.seed}|${o.rate}|${o.minR}|${Math.round(vw)}x${Math.round(vh)}`;
  return v2Sims.get(key, () => new RainTimeline(new RainV2Sim(o)));
}

export function v3Timeline(s: RaindropSettings, vw: number, vh: number): RainTimeline<RaindropFxSim> {
  const o = v3Options(s, vw, vh);
  const key = `${o.seed}|${o.spawnInterval[0]}|${o.spawnSize[0]}|${Math.round(vw)}x${Math.round(vh)}`;
  return v3Sims.get(key, () => new RainTimeline(new RaindropFxSim(o)));
}

/**
 * Seconds of rain already on the glass at video time 0, so the first frame is not a dry window
 * (raindrop-fx starts empty and takes ~20 s to fill up). Run once, then kept as a checkpoint.
 */
export const RAIN_PREROLL: Record<'v2' | 'v3', number> = { v2: 12, v3: 24 };

/** Rain time (s): the pre-roll plus the video time scaled by the version's speed. */
export function rainTime(s: RaindropSettings, timeSec: number): number {
  const v = s.version === 'v2' ? 'v2' : 'v3';
  const speed = v === 'v2' ? s.v2Speed : s.v3Speed;
  return RAIN_PREROLL[v] + Math.max(0, timeSec) * (speed / 100);
}

const V2_DRIZZLE_LIFE = 12;
const V3_DROPLET_LIFE = 10;
/** Share of the micro droplets kept on clear glass (misted glass keeps them all). */
export const MICRO_CLEAR = 0.6;

/** v2 drops + drizzle as instances (x, y, w, h, fade, r / rref). */
export function v2Instances(s: RaindropSettings, vw: number, vh: number, timeSec: number, out: InstanceList): { rref: number; drops: number; droplets: number } {
  const tl = v2Timeline(s, vw, vh);
  const rt = rainTime(s, timeSec);
  const [n, f] = stepAt(rt);
  const sim = tl.seek(n);
  rainStats.simSteps = tl.lastSteps;
  const rref = sim.o.maxR * 1.3;
  out.clear();
  for (let i = 0; i < sim.count; i++) {
    const d = sim.drops[i];
    const x = d.px + (d.x - d.px) * f;
    const y = d.py + (d.y - d.py) * f;
    out.push(x, y, 2 * d.r * (1 + d.spreadX), 2 * d.r * (1 + d.spreadY), 1, Math.min(1, d.r / rref));
  }
  const drops = out.count;
  // drizzle: a seeded stream of tiny still droplets; gone once a drop has run over them
  // clear glass: fewer micro droplets (each one is a tiny lens; too many speckle the text)
  const rate = (s.v2Drizzle / 100) * 900 * (s.glass === 'misted' ? 1 : MICRO_CLEAR);
  if (rate > 0) {
    const k0 = Math.max(0, Math.floor((rt - V2_DRIZZLE_LIFE) * rate));
    const k1 = Math.floor(rt * rate);
    const sz = Math.sqrt(s.v2Size / 100);
    for (let k = k0; k <= k1; k++) {
      const born = (k + hash01(k, s.seed, 4)) / rate;
      const age = rt - born;
      if (age < 0 || age > V2_DRIZZLE_LIFE) continue;
      const x = hash01(k, s.seed, 0) * vw;
      const y = hash01(k, s.seed, 1) * vh;
      if (sim.wipe.lastStepAt(x, y) >= Math.floor(born * STEP_HZ)) continue;
      const u = hash01(k, s.seed, 2);
      const r = (3 + 5 * u * u) * sz;
      const fade = Math.min(1, age / 0.25) * (1 - smooth(V2_DRIZZLE_LIFE - 2, V2_DRIZZLE_LIFE, age));
      out.push(x, y, 2 * r, 2 * r, fade, r / rref);
    }
  }
  return { rref, drops, droplets: out.count - drops };
}

/** v3 raindrops and droplets as instances, and the mist per wipe-grid cell (rows bottom-up). */
export function v3Instances(
  s: RaindropSettings,
  vw: number,
  vh: number,
  timeSec: number,
  drops: InstanceList,
  droplets: InstanceList,
  mist: { data: Uint8Array; cols: number; rows: number }
): void {
  const tl = v3Timeline(s, vw, vh);
  const rt = rainTime(s, timeSec);
  const [n, f] = stepAt(rt);
  const sim = tl.seek(n);
  rainStats.simSteps = tl.lastSteps;
  drops.clear();
  for (let i = 0; i < sim.count; i++) {
    const d = sim.drops[i];
    const x = d.px + (d.x - d.px) * f;
    const y = d.py + (d.y - d.py) * f;
    drops.push(x, y, d.sizeX, d.sizeY, 1, d.sizeX / 100);
  }
  // droplets (raindrop-fx: 500 / s, 10 - 30 px), kept until a drop wipes them (here: at most 10 s)
  droplets.clear();
  const rate = (s.v3Droplets / 50) * 500 * (s.glass === 'misted' ? 1 : MICRO_CLEAR);
  if (rate > 0) {
    const k0 = Math.max(0, Math.floor((rt - V3_DROPLET_LIFE) * rate));
    const k1 = Math.floor(rt * rate);
    for (let k = k0; k <= k1; k++) {
      const born = (k + hash01(k, s.seed, 4)) / rate;
      const age = rt - born;
      if (age < 0 || age > V3_DROPLET_LIFE) continue;
      const x = hash01(k, s.seed, 0) * vw;
      const y = hash01(k, s.seed, 1) * vh;
      if (sim.wipe.lastStepAt(x, y) >= Math.floor(born * STEP_HZ)) continue;
      // varied sizes, most of them small (raindrop-fx: 10 - 30 px, even); b = size / 100 so clear
      // glass bends each droplet by its own radius
      const u = hash01(k, s.seed, 2);
      const size = 8 + 24 * u * u;
      droplets.push(x, y, size, size, 1 - smooth(V3_DROPLET_LIFE - 1.5, V3_DROPLET_LIFE, age), size / 100);
    }
  }
  // mist grows back over 10 s (raindrop-fx mistTime) since the last wipe of each cell
  const g = sim.wipe;
  if (mist.data.length !== g.cols * g.rows) mist.data = new Uint8Array(g.cols * g.rows);
  mist.cols = g.cols;
  mist.rows = g.rows;
  const mistSteps = 10 * STEP_HZ;
  const cur = sim.step;
  // rows bottom-up (a WebGL texture's first row is its bottom)
  for (let cy = 0; cy < g.rows; cy++) {
    const src = cy * g.cols;
    const dst = (g.rows - 1 - cy) * g.cols;
    for (let cx = 0; cx < g.cols; cx++) {
      const v = g.last[src + cx];
      const since = v === 0 ? cur : cur - (v - 1) * 2;
      mist.data[dst + cx] = Math.max(0, Math.min(255, Math.round((since / mistSteps) * 255)));
    }
  }
}

function smooth(a: number, b: number, x: number): number {
  let t = (x - a) / (b - a);
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return t * t * (3 - 2 * t);
}

// ---- frame -----------------------------------------------------------------------------------------

const instA = new InstanceList();
const instB = new InstanceList();
const mistBuf = { data: new Uint8Array(0), cols: 0, rows: 0 };

function blit(ctx: Ctx2D, src: CanvasImageSource, W: number, H: number): void {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'copy';
  ctx.filter = 'none';
  ctx.drawImage(src, 0, 0, W, H);
  ctx.restore();
}

function resetCtx(c: ScratchCtx): void {
  const r = c as unknown as { reset?: () => void };
  if (typeof r.reset === 'function') r.reset();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalAlpha = 1;
  c.globalCompositeOperation = 'source-over';
  c.filter = 'none';
  c.shadowBlur = 0;
  c.shadowColor = 'rgba(0,0,0,0)';
}

/** The frame drawn again without any text (for "keep lyrics sharp"). */
function backgroundPass(W: number, H: number, drawStyle: (ctx: Ctx2D) => void): ScratchCanvas | null {
  const sc = scratchCanvas('rain-nolyrics', W, H);
  if (!sc) return null;
  resetCtx(sc.ctx);
  sc.ctx.fillStyle = '#000';
  sc.ctx.fillRect(0, 0, W, H);
  const t0 = now();
  withoutText(() => drawStyle(sc.ctx as Ctx2D));
  rainStats.bgPassMs = now() - t0;
  return sc.canvas;
}

/** Work (drop textures / blur) size as a fraction of the virtual frame, never above the output. */
export function workScaleFor(s: RaindropSettings, W: number, H: number, vw: number): number {
  const q = s.quality === 'full' ? 1 : 0.5;
  return Math.min(q, W / vw);
}

/**
 * Lays the raindrops over the frame already drawn in ctx. `drawStyle` draws the same frame into
 * another context (used for the lyric-free background pass).
 */
export function applyRain(ctx: Ctx2D, width: number, height: number, timeSec: number, s: RaindropSettings, drawStyle: (ctx: Ctx2D) => void): RainResult {
  rainStats.version = 'none';
  rainStats.bgPassMs = 0;
  rainStats.simMs = 0;
  rainStats.glMs = 0;
  rainStats.simSteps = 0;
  if (!s.enabled || width < 8 || height < 8) return 'none';
  const W = Math.round(width);
  const H = Math.round(height);
  const full = (ctx as { canvas?: unknown }).canvas as AnyCanvas | undefined;
  const sameSize = Boolean(full && full.width === W && full.height === H);
  const gl = !forceNoGl && sameSize && isRainGlAvailable();
  const version = s.version !== 'v1' && !gl ? 'v1' : s.version;
  // lyrics: by default part of the picture the drops bend; 'Keep lyrics out of the rain' keeps them
  // untouched; misted glass (v2 / v3) keeps them sharp between the drops. v1 on misted glass rains
  // over them as it always did.
  const mode = lyricProtection(s);
  const protect = sameSize && (mode === 'full' || (mode === 'outside' && version !== 'v1'));

  if (version === 'v1' && !protect) {
    const r = applyRaindrops(ctx, W, H, timeSec, s);
    rainStats.version = r === 'gpu' ? 'v1-gpu' : r === 'cpu' ? 'v1-cpu' : 'none';
    return rainStats.version;
  }

  // no text on this frame (a gap between lines): nothing to keep sharp, no second draw
  const needBg = protect && frameHasText();
  const bg = needBg ? backgroundPass(W, H, drawStyle) : null;
  if (needBg && !bg) {
    // no scratch canvas: plain v1 over the frame rather than nothing
    const r = applyRaindrops(ctx, W, H, timeSec, s);
    rainStats.version = r === 'gpu' ? 'v1-gpu' : r === 'cpu' ? 'v1-cpu' : 'none';
    return rainStats.version;
  }

  if (version === 'v1') {
    if (!bg) {
      const r = applyRaindrops(ctx, W, H, timeSec, s);
      rainStats.version = r === 'gpu' ? 'v1-gpu' : r === 'cpu' ? 'v1-cpu' : 'none';
      return rainStats.version;
    }
    return v1Protected(ctx, full as AnyCanvas, bg, W, H, timeSec, s, gl);
  }

  const [vw, vh] = virtualSize(W, H);
  const fi: FrameInputs = {
    full: full as AnyCanvas,
    bg,
    width: W,
    height: H,
    vw,
    vh,
    workScale: workScaleFor(s, W, H, vw),
    protect: mode === 'outside' ? 'outside' : 'full',
    water: waterLook(s),
  };
  let out: AnyCanvas | null = null;
  if (version === 'v2') {
    const t0 = now();
    const info = v2Instances(s, vw, vh, timeSec, instA);
    rainStats.simMs = now() - t0;
    rainStats.drops = info.drops;
    rainStats.droplets = info.droplets;
    const t1 = now();
    out = renderV2Gl(fi, {
      blurSteps: fi.water.clear ? 0 : (s.v2Blur / 100) * 5,
      fgSteps: fi.water.clear ? 0 : Math.min(1, (s.v2Blur / 100) * 5 * 0.4),
      refraction: s.v2Refraction / 100,
      mood: s.v2Mood / 100,
      rref: info.rref,
      drops: instA,
    });
    rainStats.glMs = now() - t1;
  } else {
    const t0 = now();
    v3Instances(s, vw, vh, timeSec, instA, instB, mistBuf);
    rainStats.simMs = now() - t0;
    rainStats.drops = instA.count;
    rainStats.droplets = instB.count;
    const t1 = now();
    const r = s.v3Refraction / 100;
    out = renderV3Gl(fi, {
      blurSteps: fi.water.clear ? 0 : (s.v3Blur / 100) * 5,
      refractBase: 0.4 * r,
      refractScale: 0.6 * r,
      mistAmount: fi.water.clear ? 0 : s.v3Mist / 100,
      raindrops: instA,
      droplets: instB,
      mist: mistBuf.data,
      mistCols: mistBuf.cols,
      mistRows: mistBuf.rows,
    });
    rainStats.glMs = now() - t1;
  }
  if (out) {
    blit(ctx, out as CanvasImageSource, W, H);
    rainStats.version = version;
    return version;
  }
  // the GPU failed on this frame: v1 instead of no rain
  if (bg) return v1Protected(ctx, full as AnyCanvas, bg, W, H, timeSec, s, false);
  const r = applyRaindrops(ctx, W, H, timeSec, s);
  rainStats.version = r === 'gpu' ? 'v1-gpu' : r === 'cpu' ? 'v1-cpu' : 'none';
  return rainStats.version;
}

/** v1 run over the lyric-free frame, then the lyrics put back on top. */
function v1Protected(ctx: Ctx2D, full: AnyCanvas, bg: ScratchCanvas, W: number, H: number, timeSec: number, s: RaindropSettings, gl: boolean): RainResult {
  const f = rainFrame(s, W, H, Math.max(0, timeSec));
  if (gl) {
    const rained = renderRaindropsGl(bg, f);
    const mixed = rained ? protectMixGl(full, bg, rained, W, H) : null;
    if (mixed) {
      blit(ctx, mixed as CanvasImageSource, W, H);
      rainStats.version = 'v1-gpu';
      return 'v1-gpu';
    }
  }
  // CPU: rain the lyric-free copy, then put back every pixel where the lyrics are
  const bctx = (bg as HTMLCanvasElement).getContext('2d') as Ctx2D | null;
  if (!bctx) return 'none';
  let fullImg: ImageData;
  let bgImg: ImageData;
  try {
    fullImg = ctx.getImageData(0, 0, W, H);
    bgImg = bctx.getImageData(0, 0, W, H);
  } catch {
    return 'none';
  }
  const r = applyRaindrops(bctx, W, H, timeSec, { ...s }, true);
  if (r === 'none') return 'none';
  const rained = bctx.getImageData(0, 0, W, H);
  protectMixCpu(fullImg.data, bgImg.data, rained.data, W, H);
  ctx.putImageData(rained, 0, 0);
  rainStats.version = 'v1-cpu';
  return 'v1-cpu';
}

/** CPU twin of the shader's protectMask + mix (writes into `rained`). */
export function protectMixCpu(full: Uint8ClampedArray, bg: Uint8ClampedArray, rained: Uint8ClampedArray, W: number, H: number): void {
  const diff = new Float32Array(W * H);
  for (let i = 0, p = 0; i < diff.length; i++, p += 4) {
    diff[i] = Math.max(Math.abs(full[p] - bg[p]), Math.abs(full[p + 1] - bg[p + 1]), Math.abs(full[p + 2] - bg[p + 2])) / 255;
  }
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const n = Math.max(diff[y * W + Math.max(0, x - 1)], diff[y * W + Math.min(W - 1, x + 1)], diff[Math.max(0, y - 1) * W + x], diff[Math.min(H - 1, y + 1) * W + x]);
      const m = smooth(0.018, 0.08, Math.max(diff[i], n * 0.8));
      if (m <= 0) continue;
      const p = i * 4;
      rained[p] += (full[p] - rained[p]) * m;
      rained[p + 1] += (full[p + 1] - rained[p + 1]) * m;
      rained[p + 2] += (full[p + 2] - rained[p + 2]) * m;
    }
  }
}
