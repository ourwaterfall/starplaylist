/**
 * Thumbnails / cover images drawn on a canvas in the browser (2026-12-24). The background is the
 * current video frame from the live preview (when the browser lets us read it), a free cloud AI
 * picture (Gemini image model, Pollinations or AI Horde), or the style's own colours; the song
 * title and a lyric line go on top.
 * Layout helpers are pure (tested in thumbnail.test.ts).
 */
import type { AspectRatio } from '../../types/studio';

export function thumbnailSize(aspect: AspectRatio | undefined): { width: number; height: number } {
  switch (aspect) {
    case '9:16':
      return { width: 1080, height: 1920 };
    case '1:1':
      return { width: 1080, height: 1080 };
    case '4:3':
      return { width: 1440, height: 1080 };
    default:
      return { width: 1920, height: 1080 };
  }
}

/** Greedy word wrap with a measuring function; long words are kept whole. */
export function wrapText(text: string, maxWidth: number, measure: (s: string) => number, maxLines = 3): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (!cur || measure(next) <= maxWidth) cur = next;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = `${kept[maxLines - 1].replace(/[.,;:!?]*$/, '')}…`;
    return kept;
  }
  return lines;
}

/** The largest font size (px) at which the text fits in maxLines lines of maxWidth. */
export function fitFontSize(text: string, maxWidth: number, maxLines: number, measureAt: (s: string, px: number) => number, hi = 220, lo = 28): number {
  for (let px = hi; px >= lo; px -= 4) {
    const lines = wrapText(text, maxWidth, (s) => measureAt(s, px), maxLines + 1);
    if (lines.length <= maxLines && lines.every((l) => measureAt(l, px) <= maxWidth)) return px;
  }
  return lo;
}

/** The live preview's current frame, or null when it is blank or cannot be read. */
export function capturePreviewFrame(): HTMLCanvasElement | null {
  const src = document.querySelector('canvas[data-testid="lyric-preview-canvas"]') as HTMLCanvasElement | null;
  if (!src || !src.width || !src.height) return null;
  try {
    const c = document.createElement('canvas');
    c.width = src.width;
    c.height = src.height;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(src, 0, 0);
    const probe = ctx.getImageData(0, 0, c.width, c.height).data;
    let lit = 0;
    const step = Math.max(4, Math.floor(probe.length / 4 / 2000) * 4);
    for (let i = 0; i < probe.length; i += step) if (probe[i] + probe[i + 1] + probe[i + 2] > 24 || probe[i + 3] < 250) lit++;
    return lit > 5 ? c : null;
  } catch {
    return null;
  }
}

export interface ThumbnailInput {
  width: number;
  height: number;
  background?: CanvasImageSource | null;
  bgFrom: string;
  bgTo: string;
  fg: string;
  accent: string;
  title: string;
  subtitle?: string;
  lyric?: string;
  fontFamily?: string;
}

function cover(ctx: CanvasRenderingContext2D, img: CanvasImageSource, w: number, h: number) {
  const iw = (img as HTMLCanvasElement).width || (img as HTMLImageElement).naturalWidth || w;
  const ih = (img as HTMLCanvasElement).height || (img as HTMLImageElement).naturalHeight || h;
  const s = Math.max(w / iw, h / ih);
  ctx.drawImage(img, (w - iw * s) / 2, (h - ih * s) / 2, iw * s, ih * s);
}

export function renderThumbnail(inp: ThumbnailInput): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = inp.width;
  c.height = inp.height;
  const ctx = c.getContext('2d')!;
  const { width: w, height: h } = inp;
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, inp.bgFrom);
  g.addColorStop(1, inp.bgTo);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  if (inp.background) {
    cover(ctx, inp.background, w, h);
  }
  // readable lower half
  const shade = ctx.createLinearGradient(0, h * 0.35, 0, h);
  shade.addColorStop(0, 'rgba(0,0,0,0)');
  shade.addColorStop(1, 'rgba(0,0,0,0.72)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, w, h);
  const font = inp.fontFamily ? `"${inp.fontFamily}", "Cadence UI Sans", system-ui, sans-serif` : '"Cadence UI Sans", system-ui, sans-serif';
  const pad = Math.round(Math.min(w, h) * 0.07);
  const maxW = w - pad * 2;
  const measureAt = (s: string, px: number) => {
    ctx.font = `800 ${px}px ${font}`;
    return ctx.measureText(s).width;
  };
  const title = (inp.title || 'Untitled').trim();
  const titlePx = fitFontSize(title, maxW, 2, measureAt, Math.round(Math.min(w, h) * 0.16), 32);
  ctx.font = `800 ${titlePx}px ${font}`;
  const titleLines = wrapText(title, maxW, (s) => ctx.measureText(s).width, 2);
  const subPx = Math.round(titlePx * 0.36);
  const lyricPx = Math.round(titlePx * 0.42);
  let y = h - pad;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.shadowColor = 'rgba(0,0,0,0.55)';
  ctx.shadowBlur = Math.round(titlePx * 0.18);
  if (inp.subtitle) {
    ctx.font = `600 ${subPx}px ${font}`;
    ctx.fillStyle = inp.accent;
    ctx.fillText(inp.subtitle.toUpperCase(), pad, y);
    y -= subPx * 1.5;
  }
  ctx.font = `800 ${titlePx}px ${font}`;
  ctx.fillStyle = inp.fg;
  for (let i = titleLines.length - 1; i >= 0; i--) {
    ctx.fillText(titleLines[i], pad, y);
    y -= titlePx * 1.02;
  }
  if (inp.lyric) {
    ctx.font = `italic 500 ${lyricPx}px ${font}`;
    ctx.fillStyle = inp.fg;
    ctx.globalAlpha = 0.85;
    const lyricLines = wrapText(`“${inp.lyric.trim()}”`, maxW, (s) => ctx.measureText(s).width, 2);
    y -= lyricPx * 0.4;
    for (let i = lyricLines.length - 1; i >= 0; i--) {
      ctx.fillText(lyricLines[i], pad, y);
      y -= lyricPx * 1.2;
    }
    ctx.globalAlpha = 1;
  }
  return c;
}

export function canvasToBlob(c: HTMLCanvasElement, type = 'image/png', quality = 0.92): Promise<Blob> {
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode the image'))), type, quality));
}
