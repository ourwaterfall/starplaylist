/**
 * "thunderclouds v2" renderer: black & white, one centred script line that sways, flat light / black
 * flips with the text always the opposite colour, dark crushed night-video sections, and a small
 * serif watermark by the words. Timeline and numbers: thunder2Style.ts (pure, unit-tested).
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { applyTextCase } from './lyrics';
import { splitDisplayLyrics } from './displayLines';
import { canvasFontReady } from './fonts';
import { drawableSize, registry, type Drawable } from './ourplaylistMedia';
import { loopClipTime } from './ourplaylistStyle';
import type { PreparedPhoto } from './photoBackdrop';
import { newCanvas, type ScratchCanvas } from './scratchCanvas';
import {
  T2_BASELINE_EM,
  T2_FONT_PER_UNIT,
  T2_MAX_WORDS,
  T2_WM_DROP_EM,
  T2_WM_PER_UNIT,
  T2_WM_RIGHT_PAD,
  T2_WM_STACK,
  buildT2Plan,
  lineAt,
  sectionAt,
  stepAt,
  t2BackgroundAt,
  t2ClipTime,
  t2FontStack,
  t2SlamScale,
  t2Sway,
  t2Unit,
  t2WmVisible,
  thunder2Settings,
  type T2Plan,
  type T2Section,
  type Thunder2Settings,
} from './thunder2Style';

export interface Thunder2FrameInput {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  timeSec: number;
  lyrics: LyricLine[];
  style: LyricStyleConfig;
  durationSec: number;
  exporting: boolean;
  isPlaying: boolean;
  /** Export: decoded frame of the uploaded video clip on screen (undefined = use the preview registry). */
  clipFrame?: Drawable | null;
  /** The project's own video (imported with the song), when there is one. */
  backdropVideo?: HTMLVideoElement | null;
  backdropPhotos?: PreparedPhoto[] | null;
}

// ---- Fonts -------------------------------------------------------------------------------------

let fontsKicked = false;
function kickFonts(): void {
  if (fontsKicked || typeof document === 'undefined') return;
  fontsKicked = true;
  const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
  if (!fonts?.load) return;
  void Promise.allSettled([fonts.load('400 96px "Thunder Script"'), fonts.load('700 32px "Thunder Serif"')]).then(() => {
    // repaint a paused preview with the real faces
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('cadence-art-ready'));
  });
}

// ---- Plan cache --------------------------------------------------------------------------------

let planCache: { lyrics: LyricLine[] | null; key: string; plan: T2Plan } | null = null;

function planFor(lyrics: LyricLine[], s: Thunder2Settings, textCase: LyricStyleConfig['textCase']): T2Plan {
  const key = [s.reveal, s.sections, s.flipLines, s.videoLines, s.startWithFlip, s.flipChance, s.flipOnText, s.holdFlipSec, s.minFlipSec, s.seed, s.wmSpot, s.wmBgChance, textCase].join('|');
  if (planCache && planCache.lyrics === lyrics && planCache.key === key) return planCache.plan;
  const lines = splitDisplayLyrics(lyrics, T2_MAX_WORDS);
  const plan = buildT2Plan(lines, s, (x) => applyTextCase(x, textCase ?? 'none'));
  planCache = { lyrics, key, plan };
  return plan;
}

// ---- Text measuring (cached once the font has loaded) ------------------------------------------

const widthCache = new Map<string, number>();
function measure(ctx: CanvasRenderingContext2D, font: string, text: string): number {
  const k = `${font}|${text}`;
  const hit = widthCache.get(k);
  if (hit !== undefined) return hit;
  ctx.font = font;
  const w = ctx.measureText(text).width;
  if (canvasFontReady(font)) {
    if (widthCache.size > 600) widthCache.clear();
    widthCache.set(k, w);
  }
  return w;
}

// ---- Background --------------------------------------------------------------------------------

function grey(v: number): string {
  const g = Math.max(0, Math.min(255, Math.round(v)));
  return `rgb(${g},${g},${g})`;
}

function drawCover(ctx: CanvasRenderingContext2D, src: Drawable, W: number, H: number, zoom = 1): boolean {
  const { w, h } = drawableSize(src);
  if (!(w > 1 && h > 1)) return false;
  const k = Math.max(W / w, H / h) * zoom * 1.002;
  const dw = w * k;
  const dh = h * k;
  ctx.drawImage(src as CanvasImageSource, (W - dw) / 2, (H - dh) / 2, dw, dh);
  return true;
}

/** Black & white + crushed blacks + brightness, as full-frame blend fills (cheap on phones). */
function gradeVideo(ctx: CanvasRenderingContext2D, W: number, H: number, s: Thunder2Settings): void {
  ctx.save();
  if (s.videoMono) {
    ctx.globalCompositeOperation = 'saturation';
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, W, H);
  }
  if (s.videoCrush > 0) {
    // colour-burn by a flat grey g: out = 1 - (1 - in) / g -> levels with black point 1 - g, white kept
    ctx.globalCompositeOperation = 'color-burn';
    ctx.fillStyle = grey(255 * (1 - s.videoCrush / 100));
    ctx.fillRect(0, 0, W, H);
  }
  if (s.videoBright < 100) {
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = grey((255 * s.videoBright) / 100);
    ctx.fillRect(0, 0, W, H);
  } else if (s.videoBright > 100) {
    ctx.globalCompositeOperation = 'screen';
    ctx.fillStyle = grey((255 * (s.videoBright - 100)) / 200);
    ctx.fillRect(0, 0, W, H);
  }
  ctx.restore();
}

/** Built-in stand-in until the user adds a clip: a dark road at night (generic, drawn in code). */
function drawNightRoad(ctx: CanvasRenderingContext2D, W: number, H: number, t: number, u: number): void {
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  const vx = W / 2;
  const vy = H * 0.56;
  // faint glow over the horizon
  const g = ctx.createLinearGradient(0, vy - H * 0.25, 0, vy + H * 0.06);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(1, 'rgba(255,255,255,0.05)');
  ctx.fillStyle = g;
  ctx.fillRect(0, vy - H * 0.25, W, H * 0.31);
  // road surface
  ctx.fillStyle = 'rgba(255,255,255,0.035)';
  ctx.beginPath();
  ctx.moveTo(vx - W * 0.01, vy);
  ctx.lineTo(vx + W * 0.01, vy);
  ctx.lineTo(W * 1.25, H);
  ctx.lineTo(-W * 0.25, H);
  ctx.closePath();
  ctx.fill();
  // edge lines
  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.lineWidth = Math.max(1, u * 0.004);
  ctx.beginPath();
  ctx.moveTo(vx - W * 0.012, vy);
  ctx.lineTo(W * 0.06, H);
  ctx.moveTo(vx + W * 0.012, vy);
  ctx.lineTo(W * 0.94, H);
  ctx.stroke();
  // lane dashes rushing towards the camera
  ctx.fillStyle = 'rgba(255,255,255,0.2)';
  const speed = 0.55;
  for (let k = 0; k < 7; k++) {
    const z0 = ((k / 7 + t * speed) % 1 + 1) % 1;
    const z1 = Math.min(1, z0 + 0.05);
    const y0 = vy + (H - vy) * z0 * z0;
    const y1 = vy + (H - vy) * z1 * z1;
    const w0 = Math.max(0.6, u * 0.006 * z0 * 2);
    const w1 = Math.max(0.6, u * 0.006 * z1 * 2);
    for (const side of [-1, 1]) {
      const x0 = vx + side * (W * 0.16) * z0 * z0;
      const x1 = vx + side * (W * 0.16) * z1 * z1;
      ctx.beginPath();
      ctx.moveTo(x0 - w0, y0);
      ctx.lineTo(x0 + w0, y0);
      ctx.lineTo(x1 + w1, y1);
      ctx.lineTo(x1 - w1, y1);
      ctx.closePath();
      ctx.fill();
    }
  }
  // street lamps passing on both sides
  for (let k = 0; k < 4; k++) {
    const z = ((k / 4 + t * 0.32) % 1 + 1) % 1;
    const e = z * z * z;
    const r = u * (0.002 + 0.022 * e);
    const a = 0.55 * Math.min(1, z * 2.2) * (1 - Math.max(0, (z - 0.85) / 0.15));
    for (const side of [-1, 1]) {
      const x = vx + side * (W * 0.03 + W * 0.9 * e);
      const y = vy - H * 0.06 - H * 0.55 * e;
      const gl = ctx.createRadialGradient(x, y, 0, x, y, r * 3);
      gl.addColorStop(0, `rgba(255,255,255,${(0.9 * a).toFixed(3)})`);
      gl.addColorStop(0.25, `rgba(255,255,255,${(0.18 * a).toFixed(3)})`);
      gl.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = gl;
      ctx.fillRect(x - r * 3, y - r * 3, r * 6, r * 6);
    }
  }
}

// luminance probe of the picture behind the words (tiny canvas, every few frames)
let probe: ScratchCanvas | null = null;
let probeKey = '';
let probeLum = 0;
function probeLuminance(src: Drawable, W: number, H: number, box: { x: number; y: number; w: number; h: number }, key: string, s: Thunder2Settings): number {
  if (key === probeKey) return probeLum;
  probeKey = key;
  try {
    if (!probe) probe = newCanvas(8, 4);
    const c = probe ? (probe.getContext('2d', { willReadFrequently: true } as CanvasRenderingContext2DSettings) as CanvasRenderingContext2D | null) : null;
    const { w, h } = drawableSize(src);
    if (!c || !(w > 1 && h > 1)) return (probeLum = 0);
    const k = Math.max(W / w, H / h);
    const ox = (W - w * k) / 2;
    const oy = (H - h * k) / 2;
    c.drawImage(src as CanvasImageSource, (box.x - ox) / k, (box.y - oy) / k, box.w / k, box.h / k, 0, 0, 8, 4);
    const d = c.getImageData(0, 0, 8, 4).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
    let l = sum / (d.length / 4);
    const bp = s.videoCrush / 100;
    l = Math.max(0, (l - bp) / Math.max(0.05, 1 - bp)) * (s.videoBright / 100);
    probeLum = l;
  } catch {
    probeLum = 0;
  }
  return probeLum;
}

interface VideoSource {
  src: Drawable | null;
  zoom: number;
}

function videoSourceFor(i: Thunder2FrameInput, s: Thunder2Settings, sec: T2Section | null, plan: T2Plan): VideoSource {
  const t = i.timeSec;
  const clips = s.clips;
  if (clips.length) {
    const n = clips.length;
    const clip = clips[(((sec?.clip ?? 0) % n) + n) % n];
    const ct = sec ? t2ClipTime(sec, t) : t;
    if (clip.kind === 'photo') {
      registry.sync([clip]);
      const p = registry.photo(clip.id);
      return { src: (p?.sharp as Drawable) ?? null, zoom: 1 + 0.06 * Math.min(1, ct / 12) };
    }
    if (i.exporting && i.clipFrame !== undefined) return { src: i.clipFrame ?? registry.poster(clip.id), zoom: 1 };
    const src = registry.frame(clip, ct, i.exporting ? true : i.isPlaying);
    // have the next video section's clip ready (seeked, paused) a little before it starts
    if (sec) {
      const next = plan.sections.find((x) => x.idx > sec.idx && x.mode === 'video');
      if (next && next.start - t < 1.5) {
        const nc = clips[((next.clip % n) + n) % n];
        if (nc && nc.id !== clip.id && nc.kind === 'video') registry.prefetch(nc, 0);
      }
    }
    registry.pauseAll(clip.id);
    return { src: src ?? registry.poster(clip.id), zoom: 1 };
  }
  const v = i.backdropVideo;
  if (v && v.readyState >= 2 && v.videoWidth > 0) return { src: v, zoom: 1 };
  const photos = i.backdropPhotos;
  if (photos && photos.length) {
    const p = photos[(((sec?.clip ?? 0) % photos.length) + photos.length) % photos.length];
    const ct = sec ? t2ClipTime(sec, t) : t;
    return { src: p.sharp as Drawable, zoom: 1 + 0.06 * Math.min(1, ct / 12) };
  }
  return { src: null, zoom: 1 };
}

// ---- Frame -------------------------------------------------------------------------------------

export function renderThunder2Frame(i: Thunder2FrameInput): void {
  const { ctx, width: W, height: H } = i;
  const t = i.timeSec;
  const s = thunder2Settings(i.style);
  kickFonts();
  const u = t2Unit(W, H);
  const plan = planFor(i.lyrics, s, i.style.textCase);
  const bg = t2BackgroundAt(plan, t, s);

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = 'none';

  // 1) background
  let videoSrc: VideoSource | null = null;
  if (bg.kind === 'video') {
    videoSrc = videoSourceFor(i, s, bg.section, plan);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    if (videoSrc.src && drawCover(ctx, videoSrc.src, W, H, videoSrc.zoom)) gradeVideo(ctx, W, H, s);
    else {
      videoSrc = null;
      drawNightRoad(ctx, W, H, t, u);
    }
    if (bg.fade < 1) {
      ctx.fillStyle = `rgba(0,0,0,${(1 - bg.fade).toFixed(3)})`;
      ctx.fillRect(0, 0, W, H);
    }
  } else {
    if (s.clips.length) registry.pauseAll();
    ctx.fillStyle = grey(bg.level);
    ctx.fillRect(0, 0, W, H);
  }

  // 2) the line
  const L = lineAt(plan, t);
  const st = L ? stepAt(L, t) : null;
  if (L && st) {
    const face = t2FontStack(s);
    const basePx = u * T2_FONT_PER_UNIT * (s.textSize / 100) * face.scale;
    const fontAt = (px: number) => `${face.italic ? 'italic ' : ''}400 ${Math.max(4, Math.round(px * 10) / 10)}px ${face.family}`;
    const wx = s.widthPct / 100;
    // one size per line: shrink a long line so the finished line fits
    const fullW = measure(ctx, fontAt(basePx), L.full) * wx;
    const fit = Math.min(1, (W * (s.maxWidth / 100)) / Math.max(1, fullW));
    const px = basePx * fit;
    const font = fontAt(px);
    const text = st.step.text;
    const sw = t2Sway(t, s);
    const slam = st.index === 0 ? t2SlamScale(t - st.step.t, s) : 1;
    const cx = W / 2 + sw.dx * u;
    const cy = H * (s.posY / 100) + sw.dy * u;
    const tw = measure(ctx, font, text) * wx;

    // text colour
    let color = '#FFFFFF';
    let blend: GlobalCompositeOperation = 'source-over';
    if (s.colorMode === 'white') color = '#FFFFFF';
    else if (s.colorMode === 'black') color = '#000000';
    else if (s.colorMode === 'difference') {
      color = '#FFFFFF';
      blend = 'difference';
    } else if (bg.kind === 'light') color = bg.level >= 128 ? '#000000' : '#FFFFFF';
    else if (bg.kind === 'dark') color = bg.level >= 128 ? '#000000' : '#FFFFFF';
    else if (videoSrc?.src) {
      const box = { x: cx - tw / 2, y: cy - px * 0.45, w: Math.max(8, tw), h: px * 0.7 };
      const lum = probeLuminance(videoSrc.src, W, H, box, `${bg.section?.idx}|${Math.floor(t * 7.5)}|${L.idx}`, s) * bg.fade;
      color = lum > 0.55 ? '#000000' : '#FFFFFF';
    }

    ctx.save();
    ctx.globalCompositeOperation = blend;
    ctx.fillStyle = color;
    ctx.translate(cx, cy);
    const k = sw.zoom * slam;
    ctx.scale(k, k);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.font = font;
    const base = px * T2_BASELINE_EM;
    ctx.save();
    ctx.scale(wx, 1);
    ctx.fillText(text, 0, base);
    ctx.restore();

    // 3) watermark by the words
    const onDark = bg.kind === 'dark';
    if (t2WmVisible(L, t, s, onDark) && L.wm.spot !== 'bg') {
      const wpx = u * T2_WM_PER_UNIT * (s.wmSize / 100);
      ctx.font = `700 ${Math.round(wpx * 10) / 10}px ${T2_WM_STACK}`;
      const fullTw = measure(ctx, font, L.full) * wx;
      const y = base + px * T2_WM_DROP_EM;
      if (L.wm.spot === 'right') {
        ctx.textAlign = 'right';
        ctx.fillText(s.wmText, fullTw / 2 + T2_WM_RIGHT_PAD * u, y);
      } else {
        ctx.textAlign = 'left';
        ctx.fillText(s.wmText, -fullTw / 2 + T2_WM_RIGHT_PAD * u, y);
      }
    }
    ctx.restore();

    // watermark on the background (a random spot, not by the words)
    if (t2WmVisible(L, t, s, onDark) && L.wm.spot === 'bg') {
      const wpx = u * T2_WM_PER_UNIT * (s.wmSize / 100);
      ctx.save();
      ctx.globalCompositeOperation = blend;
      ctx.fillStyle = bg.kind === 'video' ? (s.colorMode === 'black' ? '#000000' : '#FFFFFF') : color;
      ctx.font = `700 ${Math.round(wpx * 10) / 10}px ${T2_WM_STACK}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(s.wmText, L.wm.bx * W + sw.dx * u * 0.5, L.wm.by * H + sw.dy * u * 0.5);
      ctx.restore();
    }
  }
  ctx.restore();
}

/** Which uploaded clip (if any) is on screen at t, and where inside it (export planning). */
export function thunder2ClipAt(
  lyrics: LyricLine[],
  style: LyricStyleConfig,
  t: number
): { section: number; clipIndex: number; clipTime: number } | null {
  const s = thunder2Settings(style);
  if (!s.clips.length) return null;
  const plan = planFor(lyrics, s, style.textCase);
  const bg = t2BackgroundAt(plan, t, s);
  if (bg.kind !== 'video') return null;
  const sec = bg.section ?? sectionAt(plan.sections, t);
  if (!sec) return null;
  const n = s.clips.length;
  const clipIndex = (((sec.clip < 0 ? 0 : sec.clip) % n) + n) % n;
  const clip = s.clips[clipIndex];
  const ct = t2ClipTime(sec, t);
  return { section: sec.idx, clipIndex, clipTime: clip.kind === 'video' && clip.dur > 0 ? loopClipTime(ct, clip.dur) : ct };
}
