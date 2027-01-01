/**
 * DEV-ONLY browser frame harness (`vite --mode harness`, open /?harness=style-frames): draws frames of
 * a style on a real <canvas> with the app's own @font-face fonts, the same way the live preview
 * (PreviewCanvas) and the export (videoExport) call the renderer, so a style can be checked in a
 * browser against the node renders of scripts/style-frames/render.ts. Never in production builds.
 *
 *   await window.styleFrames.render({ style: 'kenn-v1', t: 1.2, w: 720, h: 1280, mode: 'preview' })
 *   -> PNG data URL
 */
import { renderLyricFrame } from '../utils/canvasRenderer';
import { presetDefaults } from '../utils/styleSettings';
import { line, lyricSet } from '../../scripts/style-frames/lyrics';
import type { LyricAnimationStyle, LyricLine, LyricStyleConfig } from '../types/studio';
import type { PreparedPhoto } from '../utils/photoBackdrop';

interface FrameRequest {
  style: LyricAnimationStyle;
  t: number;
  w: number;
  h: number;
  /** 'preview' draws like PreviewCanvas, 'export' like videoExport (export quality). */
  mode?: 'preview' | 'export';
  lyrics?: string;
  patch?: Partial<LyricStyleConfig>;
  duration?: number;
  /** Pass the live preview's "falling behind" flag (fast warp sampling) like PreviewCanvas does when slow. */
  fastSample?: boolean;
  /** Draw this many frames leading up to t first (the renderers keep state between frames). */
  warmup?: number;
  /** An image URL that stands in for the imported background video / photo. */
  bg?: string;
  /** Also hand the bg image to the renderer as the first imported photo (the riri disc print). */
  photo?: boolean;
  /** Image URL of an uploaded cover photo (handed to the renderer as prepared photo id 'harness-cover'; pair with patch { ourplaylist3: { coverImageId: 'harness-cover' } }). */
  coverBg?: string;
  /** Video URL of an uploaded cover video, seeked to t (export mode only; the live preview's cover video needs the app's asset store). */
  coverVideoBg?: string;
  /** Export frame rate (export mode; motion blur spreads its sub-frames over one frame of it). Default 30. */
  fps?: number;
  /** Song title / artist handed to the renderer (lyric intros write them). */
  title?: string;
  artist?: string;
  /** Explicit lyric lines (overrides `lyrics`). */
  lines?: Array<{ text: string; start: number; per?: number }>;
  /** Real lyric lines with their own word times (e.g. an LRCLIB song), overriding `lines` / `lyrics`. */
  lyricLines?: LyricLine[];
  /** Song beats in seconds (the instrumental beat invert flips on them). */
  beats?: number[];
}

const bgImages = new Map<string, HTMLImageElement>();
async function bgImage(url?: string): Promise<HTMLImageElement | null> {
  if (!url) return null;
  let img = bgImages.get(url);
  if (!img) {
    img = new Image();
    img.src = url;
    await img.decode();
    bgImages.set(url, img);
  }
  return img;
}

/** The bg image as the app's PreparedPhoto (only what the renderers read: id, sharp, size). */
function photoFrom(img: HTMLImageElement | null): PreparedPhoto[] | null {
  if (!img || !img.naturalWidth) return null;
  const soft = document.createElement('canvas');
  soft.width = 64;
  soft.height = 64;
  return [{ id: 'harness-bg', sharp: img, soft, width: img.naturalWidth, height: img.naturalHeight }];
}

/** The uploaded cover photo as the app's PreparedPhoto (the id the style's coverImageId points at). */
async function coverPhoto(url?: string): Promise<PreparedPhoto[]> {
  const img = await bgImage(url);
  if (!img || !img.naturalWidth) return [];
  const soft = document.createElement('canvas');
  soft.width = 64;
  soft.height = 64;
  return [{ id: 'harness-cover', sharp: img, soft, width: img.naturalWidth, height: img.naturalHeight }];
}

const coverVideos = new Map<string, HTMLVideoElement>();
/** The uploaded cover video, seeked to t the way the export does before drawing a frame. */
async function coverVideoAt(url: string | undefined, t: number): Promise<HTMLVideoElement | null> {
  if (!url) return null;
  let v = coverVideos.get(url);
  if (!v) {
    v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    v.src = url;
    const vid = v;
    await new Promise<void>((res, rej) => {
      vid.addEventListener('loadeddata', () => res(), { once: true });
      vid.addEventListener('error', () => rej(new Error('cover video failed to load: ' + url)), { once: true });
    });
    coverVideos.set(url, vid);
  }
  const dur = v.duration;
  if (Number.isFinite(dur) && dur > 0) {
    const target = ((t % dur) + dur) % dur;
    if (Math.abs(v.currentTime - target) > 0.01) {
      const vid = v;
      await new Promise<void>((res) => {
        vid.addEventListener(
          'seeked',
          () => {
            // the seeked frame must be decoded (presented) before drawImage can paint it
            const done = () => res();
            if (typeof vid.requestVideoFrameCallback === 'function') {
              vid.requestVideoFrameCallback(done);
              setTimeout(done, 300);
            } else requestAnimationFrame(() => requestAnimationFrame(done));
          },
          { once: true }
        );
        vid.currentTime = target;
      });
    }
  }
  return v;
}

const canvas = document.createElement('canvas');
document.body.style.margin = '0';
document.body.style.background = '#222';
document.body.appendChild(canvas);

async function render(req: FrameRequest): Promise<string> {
  const style = { ...presetDefaults(req.style), ...(req.patch || {}) } as LyricStyleConfig;
  canvas.width = req.w;
  canvas.height = req.h;
  const ctx = canvas.getContext('2d', { alpha: false })!;
  const lyrics = req.lyricLines ?? (req.lines ? req.lines.map((l) => line(l.text, l.start, l.per ?? 0.32)) : lyricSet(req.lyrics));
  const img = await bgImage(req.bg);
  const photos = [...(req.photo ? photoFrom(img) ?? [] : []), ...(await coverPhoto(req.coverBg))];
  const coverVideo = req.mode === 'export' ? await coverVideoAt(req.coverVideoBg, req.t) : null;
  const frame = (t: number) =>
    renderLyricFrame({
      ...(img ? { backdropImage: img } : {}),
      ...(img || coverVideo ? { backdropVideo: (coverVideo ?? img) as unknown as HTMLVideoElement } : {}),
      ...(photos.length ? { backdropPhotos: photos } : {}),
      ctx,
      width: req.w,
      height: req.h,
      currentTimeSec: t,
      durationSec: req.duration ?? 24,
      title: req.title ?? '',
      artist: req.artist ?? '',
      lyrics,
      style,
      timingOffsetMs: 0,
      ...(req.beats ? { beats: req.beats } : {}),
      ...(req.mode === 'export' ? { renderQuality: 'export' as const, fps: req.fps ?? 30 } : { previewScale: 1, isPlaying: !!req.fastSample, fastSample: !!req.fastSample }),
    } as never);
  for (let i = req.warmup ?? 0; i > 0; i--) frame(Math.max(0, req.t - i / 30));
  frame(req.t);
  return canvas.toDataURL('image/png');
}

/** Median ms per frame over `n` frames from req.t at 30 fps (no PNG encode), for cost checks. */
async function bench(req: FrameRequest, n = 60): Promise<{ median: number; p90: number; rain?: { simMs: number; bgPassMs: number; glMs: number; version: string; drops: number; droplets: number } }> {
  const { rainStats } = await import('../utils/rain/applyRain');
  const acc = { simMs: 0, bgPassMs: 0, glMs: 0 };
  const style = { ...presetDefaults(req.style), ...(req.patch || {}) } as LyricStyleConfig;
  canvas.width = req.w;
  canvas.height = req.h;
  const ctx = canvas.getContext('2d', { alpha: false })!;
  const lyrics = req.lyricLines ?? (req.lines ? req.lines.map((l) => line(l.text, l.start, l.per ?? 0.32)) : lyricSet(req.lyrics));
  const img = await bgImage(req.bg);
  const ms: number[] = [];
  for (let i = 0; i < n; i++) {
    const t0 = performance.now();
    renderLyricFrame({ ...(img ? { backdropImage: img, backdropVideo: img as unknown as HTMLVideoElement } : {}), ctx, width: req.w, height: req.h, currentTimeSec: req.t + i / 30, durationSec: req.duration ?? 24, title: '', artist: '', lyrics, style, timingOffsetMs: 0, ...(req.mode === 'export' ? { renderQuality: 'export' as const, fps: req.fps ?? 30 } : { previewScale: 1, isPlaying: true }) } as never);
    ctx.getImageData(0, 0, 1, 1); // wait for the GPU like a presented frame would
    ms.push(performance.now() - t0);
    acc.simMs += rainStats.simMs;
    acc.bgPassMs += rainStats.bgPassMs;
    acc.glMs += rainStats.glMs;
  }
  ms.sort((a, b) => a - b);
  const r = (v: number) => +(v / n).toFixed(2);
  return {
    median: +ms[n >> 1].toFixed(1),
    p90: +ms[Math.floor(n * 0.9)].toFixed(1),
    rain: { simMs: r(acc.simMs), bgPassMs: r(acc.bgPassMs), glMs: r(acc.glMs), version: rainStats.version, drops: rainStats.drops, droplets: rainStats.droplets },
  };
}

/**
 * Raindrops "keep lyrics sharp" check for one style: renders plain frames, then rain frames each
 * followed by a plain frame again. Reports, per time: pixels where the plain frame after a rain
 * frame differs from the first plain frame (the lyric-free pass must never change the style's
 * own state), the share of the frame that counts as lyrics, and lyric pixels the rain touched.
 */
async function rainCheck(req: FrameRequest & { times: number[] }): Promise<Array<{ t: number; corrupt: number; box: number[] | null; textShare: number; textTouched: number; version: string }>> {
  const { rainStats } = await import('../utils/rain/applyRain');
  const { scratchCanvas } = await import('../utils/scratchCanvas');
  const base = { ...presetDefaults(req.style), ...(req.patch || {}) } as LyricStyleConfig;
  const plainStyle = { ...base, raindrops: { ...(base.raindrops || {}), enabled: false } } as LyricStyleConfig;
  canvas.width = req.w;
  canvas.height = req.h;
  const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true })!;
  const lyrics = req.lyricLines ?? (req.lines ? req.lines.map((l) => line(l.text, l.start, l.per ?? 0.32)) : lyricSet(req.lyrics));
  const img = await bgImage(req.bg);
  const draw = (t: number, style: LyricStyleConfig) =>
    renderLyricFrame({
      ...(img ? { backdropImage: img, backdropVideo: img as unknown as HTMLVideoElement } : {}),
      ctx, width: req.w, height: req.h, currentTimeSec: t, durationSec: req.duration ?? 24, title: '', artist: '', lyrics, style, timingOffsetMs: 0,
      renderQuality: 'export',
    } as never);
  const grab = () => ctx.getImageData(0, 0, req.w, req.h).data;
  const plain = req.times.map((t) => {
    draw(t, plainStyle);
    return grab();
  });
  const out = [];
  for (let i = 0; i < req.times.length; i++) {
    const t = req.times[i];
    draw(t, base);
    const rained = grab();
    const version = rainStats.version;
    const nl = scratchCanvas('rain-nolyrics', req.w, req.h);
    const bg = nl ? nl.ctx.getImageData(0, 0, req.w, req.h).data : null;
    draw(t, plainStyle);
    const again = grab();
    const A = plain[i];
    let corrupt = 0;
    const box = [1e9, 1e9, -1, -1];
    let text = 0;
    let touched = 0;
    for (let p = 0; p < A.length; p += 4) {
      if (Math.abs(A[p] - again[p]) + Math.abs(A[p + 1] - again[p + 1]) + Math.abs(A[p + 2] - again[p + 2]) > 6) {
        corrupt++;
        const x = (p / 4) % req.w;
        const y = Math.floor(p / 4 / req.w);
        box[0] = Math.min(box[0], x);
        box[1] = Math.min(box[1], y);
        box[2] = Math.max(box[2], x);
        box[3] = Math.max(box[3], y);
      }
      if (bg) {
        const d = Math.max(Math.abs(A[p] - bg[p]), Math.abs(A[p + 1] - bg[p + 1]), Math.abs(A[p + 2] - bg[p + 2]));
        if (d > 0.08 * 255) {
          text++;
          if (Math.abs(A[p] - rained[p]) + Math.abs(A[p + 1] - rained[p + 1]) + Math.abs(A[p + 2] - rained[p + 2]) > 6) touched++;
        }
      }
    }
    out.push({ t, corrupt, box: corrupt ? box : null, textShare: +(text / (A.length / 4)).toFixed(4), textTouched: touched, version });
  }
  return out;
}

/** Resolves when every @font-face the page declares has loaded (or failed). */
async function loadAllFonts(): Promise<string[]> {
  const out: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    for (const r of Array.from(rules)) if (r instanceof CSSFontFaceRule) out.push(r.style.getPropertyValue('font-family'));
  }
  await Promise.allSettled(Array.from(document.fonts).map((f) => f.load()));
  await document.fonts.ready;
  return out;
}

/** Motion blur v2 / v3 counters (reference frames drawn / reused, blurred frames, skipped). */
async function mbStats() {
  const { motionBlurGpuStats, isMotionBlurGpuAvailable } = await import('../utils/motionBlurGl');
  motionBlurGpuStats.measure = true;
  return { ...motionBlurGpuStats, gpu: isMotionBlurGpuAvailable() };
}

declare global {
  interface Window {
    styleFrames: { render: typeof render; bench: typeof bench; rainCheck: typeof rainCheck; loadAllFonts: typeof loadAllFonts; fonts: () => string[]; mbStats: typeof mbStats; galaxyStats: () => Promise<Record<string, unknown>> };
  }
}
window.styleFrames = {
  render,
  bench,
  rainCheck,
  loadAllFonts,
  mbStats,
  /** What the last frame's Galaxy particles did ('gpu' / 'cpu', layer, render size, ms). */
  galaxyStats: async () => ({ ...(await import('../utils/galaxy')).galaxyStats }),
  fonts: () => Array.from(document.fonts).map((f) => `${f.family} ${f.weight} ${f.style} ${f.status}`),
};
document.title = 'style-frames ready';
