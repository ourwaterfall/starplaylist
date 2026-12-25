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
import { lyricSet } from '../../scripts/style-frames/lyrics';
import { glassWmLastFrame } from '../utils/glassWatermark';
import type { LyricAnimationStyle, LyricStyleConfig } from '../types/studio';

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
  const lyrics = lyricSet(req.lyrics);
  const frame = (t: number) =>
    renderLyricFrame({
      ctx,
      width: req.w,
      height: req.h,
      currentTimeSec: t,
      durationSec: req.duration ?? 24,
      title: '',
      artist: '',
      lyrics,
      style,
      timingOffsetMs: 0,
      ...(req.mode === 'export' ? { renderQuality: 'export' as const } : { previewScale: 1, isPlaying: !!req.fastSample, fastSample: !!req.fastSample }),
    } as never);
  for (let i = req.warmup ?? 0; i > 0; i--) frame(Math.max(0, req.t - i / 30));
  frame(req.t);
  return canvas.toDataURL('image/png');
}

/** Median ms per frame over `n` frames from req.t at 30 fps (no PNG encode), for cost checks. */
async function bench(req: FrameRequest, n = 60): Promise<{ median: number; p90: number }> {
  const style = { ...presetDefaults(req.style), ...(req.patch || {}) } as LyricStyleConfig;
  canvas.width = req.w;
  canvas.height = req.h;
  const ctx = canvas.getContext('2d', { alpha: false })!;
  const lyrics = lyricSet(req.lyrics);
  const ms: number[] = [];
  for (let i = 0; i < n; i++) {
    const t0 = performance.now();
    renderLyricFrame({ ctx, width: req.w, height: req.h, currentTimeSec: req.t + i / 30, durationSec: req.duration ?? 24, title: '', artist: '', lyrics, style, timingOffsetMs: 0, ...(req.mode === 'export' ? { renderQuality: 'export' as const } : { previewScale: 1, isPlaying: true }) } as never);
    ctx.getImageData(0, 0, 1, 1); // wait for the GPU like a presented frame would
    ms.push(performance.now() - t0);
  }
  ms.sort((a, b) => a - b);
  return { median: +ms[n >> 1].toFixed(1), p90: +ms[Math.floor(n * 0.9)].toFixed(1) };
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

/** Renders a frame and returns it with the lyric rectangles and the glass watermark's box / sweep. */
async function glass(req: FrameRequest): Promise<{ png: string; info: ReturnType<typeof glassWmLastFrame> }> {
  const png = await render(req);
  const info = glassWmLastFrame();
  return { png, info: { rects: info.rects.map((r) => ({ ...r })), box: info.box ? { ...info.box } : null, sweep: info.sweep } };
}

declare global {
  interface Window {
    styleFrames: { render: typeof render; glass: typeof glass; bench: typeof bench; loadAllFonts: typeof loadAllFonts; fonts: () => string[] };
  }
}
window.styleFrames = {
  render,
  glass,
  bench,
  loadAllFonts,
  fonts: () => Array.from(document.fonts).map((f) => `${f.family} ${f.weight} ${f.style} ${f.status}`),
};
document.title = 'style-frames ready';
