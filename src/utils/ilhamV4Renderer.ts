/**
 * ilham v4 renderer (flower edit): Mickten lyrics on the left (white row + gradient row, glows,
 * words landing one at a time), the purple flower breathing on the right, over the user's
 * background graded dark and grey. The text oscillates and bends through Wave Warp and Fractal
 * Warp (ilhamV4Warp.ts); Fractal Warp can instead run on the whole video.
 *
 * Measurements and every rule live in ilhamV4Style.ts (pure, tested). Everything is a function of
 * the lyric clock: preview and export draw the same frame for the same time.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { maskCurseWord, shouldBlurLyricWord } from './profanity';
import { newCanvas, scratchCanvas, type ScratchCanvas, type ScratchCtx } from './scratchCanvas';
import {
  ILHAM_V4_FONT_STACK,
  V4_FLOWER_H,
  V4_FONT_H,
  V4_ROW1_BASELINE,
  V4_ROW_GAP,
  ilhamV4BlockPose,
  ilhamV4FlowerPose,
  ilhamV4FlowerWarp,
  ilhamV4GradientRows,
  ilhamV4Rows,
  ilhamV4RowTilt,
  ilhamV4RowLimit,
  ilhamV4Settings,
  ilhamV4SweepCentres,
  ilhamV4WarmLand,
  ilhamV4WhiteLand,
  smooth,
  type IlhamV4Settings,
} from './ilhamV4Style';
import { drawWarpedLayer, warpActive, type WarpJob } from './ilhamV4Warp';
import { drawTikTokWatermark, noteTikTokAnchor, tiktokStats, tiktokWarpsWithFrame } from './tiktokWatermark';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export interface IlhamV4FrameInput {
  ctx: Ctx;
  width: number;
  height: number;
  timeSec: number;
  lyrics: LyricLine[];
  style: LyricStyleConfig;
  durationSec: number;
  exporting?: boolean;
  beats?: number[] | null;
  backdropVideo?: HTMLVideoElement | null;
  backdropImage?: HTMLImageElement | HTMLCanvasElement | null;
}

// ---- flower sprite ---------------------------------------------------------------------------------

type FlowerSrc = CanvasImageSource & { width: number; height: number };
let flowerImg: FlowerSrc | null = null;
let flowerLoading = false;
const FLOWER_URL = (() => {
  try {
    return new URL('../assets/images/ilham_v4_flower.webp', import.meta.url).href;
  } catch {
    return '';
  }
})();

/** Frame harnesses / tests hand the sprite in (node has no Image loader). */
export function setIlhamV4FlowerImage(img: FlowerSrc | null) {
  flowerImg = img;
  tinted.clear();
}

function flower(): FlowerSrc | null {
  if (flowerImg) return flowerImg;
  if (!flowerLoading && typeof Image !== 'undefined' && FLOWER_URL) {
    flowerLoading = true;
    const im = new Image();
    im.decoding = 'async';
    im.onload = () => {
      flowerImg = im as FlowerSrc;
    };
    im.src = FLOWER_URL;
  }
  return null;
}

/** Export: resolve once the flower sprite is decoded (or could not load). */
export function preloadIlhamV4Flower(): Promise<void> {
  if (flowerImg || typeof Image === 'undefined' || !FLOWER_URL) return Promise.resolve();
  return new Promise((resolve) => {
    const im = new Image();
    im.decoding = 'async';
    im.onload = () => {
      flowerImg = im as FlowerSrc;
      resolve();
    };
    im.onerror = () => resolve();
    im.src = FLOWER_URL;
  });
}

/** The sprite with its hue turned (cached per hue). */
const tinted = new Map<number, ScratchCanvas>();
function flowerHued(hue: number): CanvasImageSource | null {
  const f = flower();
  if (!f) return null;
  const h = Math.round(hue);
  if (h === 0) return f;
  const hit = tinted.get(h);
  if (hit) return hit as CanvasImageSource;
  const c = newCanvas(f.width, f.height);
  const x = c?.getContext('2d') as ScratchCtx | null;
  if (!c || !x) return f;
  x.drawImage(f, 0, 0);
  const img = x.getImageData(0, 0, c.width, c.height);
  const d = img.data;
  // hue rotation matrix (luma preserving)
  const a = (h * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const m = [
    0.213 + cos * 0.787 - sin * 0.213, 0.715 - cos * 0.715 - sin * 0.715, 0.072 - cos * 0.072 + sin * 0.928,
    0.213 - cos * 0.213 + sin * 0.143, 0.715 + cos * 0.285 + sin * 0.14, 0.072 - cos * 0.072 - sin * 0.283,
    0.213 - cos * 0.213 - sin * 0.787, 0.715 - cos * 0.715 + sin * 0.715, 0.072 + cos * 0.928 + sin * 0.072,
  ];
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i];
    const g = d[i + 1];
    const b = d[i + 2];
    d[i] = m[0] * r + m[1] * g + m[2] * b;
    d[i + 1] = m[3] * r + m[4] * g + m[5] * b;
    d[i + 2] = m[6] * r + m[7] * g + m[8] * b;
  }
  x.putImageData(img, 0, 0);
  if (tinted.size > 6) tinted.clear();
  tinted.set(h, c);
  return c as CanvasImageSource;
}

// ---- helpers -------------------------------------------------------------------------------------------

type Rgb = [number, number, number];
const rgb = (h: string): Rgb => {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const mix = (a: Rgb, b: Rgb, k: number): Rgb => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
const css = (c: Rgb, a = 1) => `rgba(${Math.round(c[0])}, ${Math.round(c[1])}, ${Math.round(c[2])}, ${Math.max(0, Math.min(1, a)).toFixed(3)})`;
const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];

function videoReady(v?: HTMLVideoElement | null): v is HTMLVideoElement {
  return !!v && v.readyState >= 2 && v.videoWidth > 0;
}

function drawCover(ctx: Ctx, src: CanvasImageSource, sw: number, sh: number, W: number, H: number) {
  const k = Math.max(W / sw, H / sh);
  const w = sw * k;
  const h = sh * k;
  ctx.drawImage(src, (W - w) / 2, (H - h) / 2, w, h);
}

const hash = (a: number, b: number) => {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  return (h >>> 0) / 4294967296;
};

function drawBackground(ctx: Ctx, W: number, H: number, t: number, s: IlhamV4Settings, o: IlhamV4FrameInput) {
  ctx.save();
  ctx.fillStyle = '#060608';
  ctx.fillRect(0, 0, W, H);
  const v = o.backdropVideo;
  const img = o.backdropImage;
  let drew = false;
  const grade = `grayscale(${s.bgDesat}%) brightness(${Math.max(0.05, 1 - s.bgDim / 100 * 0.85)}) contrast(1.05)`;
  const canFilter = typeof (ctx as CanvasRenderingContext2D).filter === 'string';
  if (canFilter) (ctx as CanvasRenderingContext2D).filter = grade;
  if (videoReady(v)) {
    drawCover(ctx, v, v.videoWidth, v.videoHeight, W, H);
    drew = true;
  } else if (img && (img as HTMLImageElement).width > 0) {
    drawCover(ctx, img, (img as HTMLImageElement).width, (img as HTMLImageElement).height, W, H);
    drew = true;
  }
  if (canFilter) (ctx as CanvasRenderingContext2D).filter = 'none';
  if (drew && !canFilter) {
    // no ctx.filter: grey + dim by hand
    ctx.globalCompositeOperation = 'saturation';
    ctx.fillStyle = css([128, 128, 128], s.bgDesat / 100);
    ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = css(BLACK, (s.bgDim / 100) * 0.85);
    ctx.fillRect(0, 0, W, H);
  }
  if (!drew) {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#0B0B10');
    g.addColorStop(0.62, '#09090C');
    g.addColorStop(1, '#141418');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }
  // vignette
  const vg = ctx.createRadialGradient(W * 0.5, H * 0.5, Math.min(W, H) * 0.25, W * 0.5, H * 0.5, Math.max(W, H) * 0.75);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, 'rgba(0,0,0,0.55)');
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, W, H);
  // bokeh specks drifting
  if (s.bokeh > 0) {
    const n = Math.round(4 + s.bokeh / 8);
    const u = H / 720;
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < n; i++) {
      const life = 6 + hash(i, 1) * 6;
      const k = ((t + hash(i, 2) * life) % life) / life;
      const x = (hash(i, 3) + 0.03 * Math.sin(t * 0.3 + i)) * W;
      const y = (hash(i, 4) * 0.8 + 0.05) * H - k * 40 * u;
      const r = (3 + hash(i, 5) * 9) * u;
      const a = Math.sin(Math.PI * k) * (0.08 + hash(i, 6) * 0.14) * (s.bokeh / 50);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(255,236,214,${a.toFixed(3)})`);
      g.addColorStop(1, 'rgba(255,236,214,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    ctx.globalCompositeOperation = 'source-over';
  }
  ctx.restore();
}

// ---- the current phrase ------------------------------------------------------------------------

interface Phrase {
  line: LyricLine;
  index: number;
}

function currentPhrase(lyrics: LyricLine[], t: number, fadeOut: number): Phrase | null {
  for (let i = 0; i < lyrics.length; i++) {
    const l = lyrics[i];
    const next = lyrics[i + 1];
    const end = Math.min(l.end + fadeOut, next ? next.start : Infinity);
    if (t >= l.start && t < end) return { line: l, index: i };
  }
  return null;
}

interface Tok {
  text: string;
  start: number;
  hyphen: boolean;
  breakBefore: boolean;
}

function tokens(line: LyricLine, style: LyricStyleConfig): Tok[] {
  const words = Array.isArray(line.words) && line.words.length ? line.words : null;
  const raw = line.text || '';
  // user line breaks: "\n" or " / " in the line text mark where a row must start
  const breakWords = new Set<number>();
  {
    const parts = raw.split(/\s*(?:\n|\s\/\s)\s*/);
    let count = 0;
    for (let p = 0; p < parts.length; p++) {
      const n = parts[p].split(/\s+/).filter(Boolean).length;
      if (p > 0) breakWords.add(count);
      count += n;
    }
  }
  const list = words
    ? words.map((w) => ({ text: (w.layoutText || w.text || '').trim(), start: w.start }))
    : raw
        .replace(/\s\/\s/g, ' ')
        .split(/\s+/)
        .filter(Boolean)
        .map((w, i, a) => ({ text: w, start: line.start + ((line.end - line.start) * i) / Math.max(1, a.length) }));
  return list
    .filter((w) => w.text && w.text !== '/')
    .map((w, i) => {
      const text = shouldBlurLyricWord(w.text, style.blurProfanity !== false) ? maskCurseWord(w.text) : w.text;
      return { text, start: w.start, hyphen: /[-‐–]$/.test(text), breakBefore: breakWords.has(i) };
    });
}

// ---- text ----------------------------------------------------------------------------------------------

interface Layout {
  rows: number[][];
  x: number[];
  y: number[];
  font: string;
  px: number;
  widths: number[];
  rowW: number[];
  blockW: number;
  blockTop: number;
  blockBottom: number;
}

const LAYOUT_CACHE = new Map<string, Layout>();

function layout(ctx: Ctx, toks: Tok[], s: IlhamV4Settings, W: number, H: number, family: string): Layout {
  const unitH = Math.min(H, W * (9 / 16) * (W < H ? 1.6 : 1));
  const px = V4_FONT_H * unitH * (s.size / 100);
  const font = `400 ${px.toFixed(2)}px ${family}`;
  const maxW = ilhamV4RowLimit(s, W, H);
  const key = `${font}|${W}x${H}|${maxW.toFixed(1)}|${s.textX}|${s.textY}|${toks.map((t) => t.text + (t.breakBefore ? '/' : '')).join(' ')}`;
  const hit = LAYOUT_CACHE.get(key);
  if (hit) return hit;
  ctx.save();
  ctx.font = font;
  const widths = toks.map((t) => ctx.measureText(t.text).width);
  const space = ctx.measureText(' ').width;
  ctx.restore();
  const forced = toks.map((t, i) => (t.breakBefore ? i : -1)).filter((i) => i > 0);
  const rows = ilhamV4Rows(widths, maxW, toks.map((t) => t.hyphen), forced, space);
  const gap = V4_ROW_GAP * px;
  const x: number[] = [];
  const y: number[] = [];
  const rowW: number[] = [];
  const left = (s.textX / 100) * W;
  // reference: row 1 baseline at 0.476 H with the block centred at ~0.495 H (two rows)
  const centre = (s.textY / 100) * H;
  const twoRowCentre = V4_ROW1_BASELINE * unitH + gap / 2 - px * 0.36;
  const base1 = centre + (V4_ROW1_BASELINE * unitH - twoRowCentre) - ((Math.max(2, rows.length) - 2) * gap) / 2;
  rows.forEach((r, ri) => {
    let cx = left;
    for (const i of r) {
      x[i] = cx;
      y[i] = base1 + ri * gap;
      cx += widths[i] + space;
    }
    rowW.push(cx - space - left);
  });
  const out: Layout = {
    rows,
    x,
    y,
    font,
    px,
    widths,
    rowW,
    blockW: Math.max(1, ...rowW),
    blockTop: base1 - px * 0.82,
    blockBottom: base1 + (rows.length - 1) * gap + px * 0.25,
  };
  if (LAYOUT_CACHE.size > 80) LAYOUT_CACHE.clear();
  LAYOUT_CACHE.set(key, out);
  return out;
}

function fontFamily(style: LyricStyleConfig): string {
  const custom = (style.customFontFamily || '').trim();
  if (custom) return `"${custom.replace(/"/g, '')}", ${ILHAM_V4_FONT_STACK}`;
  const f = (style.fontFamily || '').trim();
  if (f && f !== 'Mickten') return `"${f.replace(/"/g, '')}", ${ILHAM_V4_FONT_STACK}`;
  return ILHAM_V4_FONT_STACK;
}

/**
 * White light sweeps over one gradient row: soft "/" bands of light inside the letters only (not
 * the glow), drawn in layer coordinates so they ride along with the text and its warp.
 */
function drawSweeps(lctx: Ctx, L: Layout, toks: Tok[], row: number[], s: IlhamV4Settings, t: number, unit: number, k: number) {
  const sw = s.sweep;
  if (!sw.enabled || sw.strength <= 0 || k <= 0.01) return;
  const shown = row.filter((i) => t - toks[i].start >= 0);
  if (!shown.length) return;
  const x0 = L.x[shown[0]] - L.px * 0.2;
  const x1 = L.x[shown[shown.length - 1]] + L.widths[shown[shown.length - 1]] + L.px * 0.2;
  const yb = L.y[shown[0]];
  const top = yb - L.px * 1.0;
  const h = L.px * 1.35;
  const w = x1 - x0;
  const sc = scratchCanvas('ilham-v4-sweep', Math.ceil(w), Math.ceil(h));
  if (!sc) return;
  const c = sc.ctx;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalCompositeOperation = 'source-over';
  c.globalAlpha = 1;
  c.clearRect(0, 0, sc.canvas.width, sc.canvas.height);
  c.font = L.font;
  c.textBaseline = 'alphabetic';
  c.textAlign = 'left';
  c.fillStyle = '#fff';
  for (const i of shown) c.fillText(toks[i].text, L.x[i] - x0, L.y[i] - top);
  // the bands on their own canvas (they never wipe each other), then kept inside the letters
  const bands = scratchCanvas('ilham-v4-sweep-bands', Math.ceil(w), Math.ceil(h));
  if (!bands) return;
  const bc = bands.ctx;
  bc.setTransform(1, 0, 0, 1, 0, 0);
  bc.globalCompositeOperation = 'source-over';
  bc.globalAlpha = 1;
  bc.clearRect(0, 0, bands.canvas.width, bands.canvas.height);
  const col = rgb(sw.color);
  const a = (sw.strength / 100) * 0.62 * k;
  const th = (sw.angle * Math.PI) / 180;
  // band normal (the band's own direction is (sin th, -cos th): top leans right for th > 0)
  const nx = Math.cos(th);
  const ny = Math.sin(th);
  const hw = Math.max(1, sw.width * unit);
  const yRef = yb - L.px * 0.35 - top;
  for (const cx of ilhamV4SweepCentres(sw, t, unit, x0, x1, h)) {
    const bx = cx - x0;
    const g = bc.createLinearGradient(bx - nx * hw, yRef - ny * hw, bx + nx * hw, yRef + ny * hw);
    g.addColorStop(0, css(col, 0));
    g.addColorStop(0.3, css(col, a * 0.35));
    g.addColorStop(0.5, css(col, a));
    g.addColorStop(0.7, css(col, a * 0.35));
    g.addColorStop(1, css(col, 0));
    bc.fillStyle = g;
    // only the strip the band crosses (so neighbours never overpaint each other)
    const reach = hw + Math.abs(Math.tan(th)) * h;
    bc.fillRect(Math.max(0, bx - reach), 0, reach * 2, h);
  }
  c.globalCompositeOperation = 'source-in';
  c.drawImage(bands.canvas as CanvasImageSource, 0, 0);
  c.globalCompositeOperation = 'source-over';
  lctx.save();
  lctx.shadowBlur = 0;
  lctx.shadowColor = 'rgba(0,0,0,0)';
  lctx.globalAlpha = 1;
  lctx.drawImage(sc.canvas as CanvasImageSource, x0, top);
  // a faint bloom of the lit bands
  lctx.globalCompositeOperation = 'lighter';
  lctx.globalAlpha = 0.25;
  lctx.drawImage(sc.canvas as CanvasImageSource, x0, top);
  lctx.restore();
}

function drawText(lctx: Ctx, L: Layout, toks: Tok[], s: IlhamV4Settings, t: number, exitK: number, unit = 1, phrase = 0) {
  const grad = ilhamV4GradientRows(s.gradientRow, L.rows.length);
  const white = rgb(s.textColor);
  const accent = rgb(s.accent);
  const top = rgb(s.gradTop);
  const bottom = rgb(s.gradBottom);
  const lilac = mix(accent, WHITE, 0.62);
  const glowK = s.glow / 100;
  const blur = L.px * (0.12 + (s.glowSize / 100) * 0.42);
  lctx.save();
  lctx.font = L.font;
  lctx.textBaseline = 'alphabetic';
  lctx.textAlign = 'left';
  // exit: dim + grey
  const exitDim = 1 - 0.55 * exitK;
  L.rows.forEach((r, ri) => {
    const isGrad = grad[ri];
    // each row tilts on its own about its centre
    const tilt = ilhamV4RowTilt(s.wave, t, phrase, ri);
    lctx.save();
    if (tilt !== 0 && r.length) {
      const cx = L.x[r[0]] + L.rowW[ri] / 2;
      const cy = L.y[r[0]] - L.px * 0.3;
      lctx.translate(cx, cy);
      lctx.rotate(tilt);
      lctx.translate(-cx, -cy);
    }
    for (const i of r) {
      const tok = toks[i];
      const age = t - tok.start;
      if (age < 0) continue;
      const x = L.x[i];
      const y = L.y[i];
      if (!isGrad) {
        const land = ilhamV4WhiteLand(age, s.whiteSec);
        let col = mix(lilac, white, land.white);
        col = mix(col, [150, 150, 158], exitK * 0.6);
        const a = land.alpha * exitDim;
        // wide soft glow (two passes: broad + tight), then the letters
        lctx.shadowColor = css(mix(col, WHITE, 0.3), 0.9 * glowK * a);
        lctx.shadowBlur = blur * 1.7;
        lctx.fillStyle = css(col, a);
        lctx.fillText(tok.text, x, y);
        lctx.shadowBlur = blur * 0.9;
        lctx.fillStyle = css(col, a);
        lctx.fillText(tok.text, x, y);
        lctx.shadowBlur = blur * 0.4;
        lctx.shadowColor = css(WHITE, 0.6 * glowK * a);
        lctx.fillText(tok.text, x, y);
        lctx.shadowBlur = 0;
        lctx.shadowColor = 'rgba(0,0,0,0)';
        lctx.fillText(tok.text, x, y);
      } else {
        const land = ilhamV4WarmLand(age, s.warmSec);
        const k = land.light * exitDim;
        const deep = (c: Rgb) => mix(mix(c, [40, 0, 70], 1 - land.light), [130, 130, 138], exitK * 0.6);
        // the gradient spans the full cap height so the top of the letters reaches the bright magenta
        const g = lctx.createLinearGradient(0, y - L.px * 0.74, 0, y + L.px * 0.02);
        g.addColorStop(0, css(deep(top), land.alpha * exitDim));
        g.addColorStop(0.3, css(deep(top), land.alpha * exitDim));
        g.addColorStop(0.62, css(deep(mix(top, bottom, 0.5)), land.alpha * exitDim));
        g.addColorStop(1, css(deep(bottom), land.alpha * exitDim));
        lctx.fillStyle = g;
        // big purple haze, a tighter glow, then the letters
        lctx.shadowColor = css(accent, 0.9 * glowK * land.glow * k);
        lctx.shadowBlur = blur * 2.1;
        lctx.fillText(tok.text, x, y);
        lctx.shadowColor = css(accent, 0.95 * glowK * land.glow * k);
        lctx.shadowBlur = blur * 1.1;
        lctx.fillText(tok.text, x, y);
        lctx.shadowBlur = blur * 0.55;
        lctx.shadowColor = css(accent, 0.75 * glowK * land.glow * k);
        lctx.fillText(tok.text, x, y);
        lctx.shadowBlur = 0;
        lctx.shadowColor = 'rgba(0,0,0,0)';
        lctx.fillText(tok.text, x, y);
        // soft highlight sheen on the upper half (the reference's lit top edge)
        lctx.save();
        lctx.globalCompositeOperation = 'source-atop';
        const hl = lctx.createLinearGradient(0, y - L.px * 0.75, 0, y - L.px * 0.2);
        hl.addColorStop(0, css(WHITE, 0.06 * k));
        hl.addColorStop(1, css(WHITE, 0));
        lctx.fillStyle = hl;
        lctx.fillRect(x - 2, y - L.px, L.widths[i] + 4, L.px * 0.85);
        lctx.restore();
      }
    }
    if (isGrad) drawSweeps(lctx, L, toks, r, s, t, unit, (1 - exitK) * (1 - 0.6 * exitK));
    lctx.restore();
  });
  lctx.restore();
}

/**
 * Watermark v3 (TikTok stamp): the box of the words on screen NOW, in frame px, after the block's
 * bob / sway / scale and padded by the warp's reach, so the stamp sits right next to the text and
 * moves with it every frame. Screen = the phrase index (smart random re-picks per lyric line).
 */
function reportTikTok(
  L: Layout,
  toks: Tok[],
  t: number,
  ph: Phrase,
  lyrics: LyricLine[],
  s: IlhamV4Settings,
  f: { left: number; midY: number; pose: { dx: number; dy: number; rot: number; scale: number }; unit: number }
) {
  const shown = toks.map((_, i) => i).filter((i) => t - toks[i].start >= 0);
  if (!shown.length) return;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const i of shown) {
    x0 = Math.min(x0, L.x[i]);
    x1 = Math.max(x1, L.x[i] + L.widths[i]);
    y0 = Math.min(y0, L.y[i] - L.px * 0.78);
    y1 = Math.max(y1, L.y[i] + L.px * 0.22);
  }
  const { left, midY, pose, unit } = f;
  const cos = Math.cos(pose.rot);
  const sin = Math.sin(pose.rot);
  const map = (x: number, y: number) => {
    const lx = (x - left) * pose.scale;
    const ly = (y - midY) * pose.scale;
    return { x: left + pose.dx + lx * cos - ly * sin, y: midY + pose.dy + lx * sin + ly * cos };
  };
  const pts = [map(x0, y0), map(x1, y0), map(x0, y1), map(x1, y1)];
  const tiltReach = s.wave.enabled ? Math.tan((s.wave.rowTilt * Math.PI) / 180) * L.blockW * 0.5 * pose.scale : 0;
  const reach =
    tiltReach +
    (s.wave.enabled ? s.wave.magnitude : 0) * unit +
    (s.fractal.enabled && (s.fractal.target === 'text' || s.fractal.target === 'both') ? s.fractal.magnitude : 0) * unit;
  const box = {
    x0: Math.min(...pts.map((p) => p.x)) - reach,
    y0: Math.min(...pts.map((p) => p.y)) - reach,
    x1: Math.max(...pts.map((p) => p.x)) + reach,
    y1: Math.max(...pts.map((p) => p.y)) + reach,
  };
  const first = map(L.x[shown[0]], L.y[shown[0]]);
  const next = lyrics[ph.index + 1];
  const end = Math.min(ph.line.end + s.fadeOut, next ? next.start : Infinity);
  noteTikTokAnchor(null, { x: first.x, y: first.y, cap: L.px * 0.7 * pose.scale, screen: ph.index, start: ph.line.start, end, box });
}

// ---- frame -------------------------------------------------------------------------------------------

export function renderIlhamV4Frame(o: IlhamV4FrameInput): void {
  const { ctx, width: W, height: H } = o;
  const t = Math.max(0, o.timeSec);
  const s = ilhamV4Settings(o.style);
  const unit = Math.min(H, W * (9 / 16)) / 720;

  const fractalOnVideo = s.fractal.enabled && s.fractal.target === 'video' && s.fractal.magnitude > 0;
  const fractalOnText = s.fractal.enabled && (s.fractal.target === 'text' || s.fractal.target === 'both') && s.fractal.magnitude > 0;
  // whole-video fractal: compose into a layer first
  const frameLayer = fractalOnVideo ? scratchCanvas('ilham-v4-frame', W, H) : null;
  const target: Ctx = frameLayer ? frameLayer.ctx : ctx;
  if (frameLayer) {
    frameLayer.ctx.setTransform(1, 0, 0, 1, 0, 0);
    frameLayer.ctx.clearRect(0, 0, W, H);
  }

  drawBackground(target, W, H, t, s, o);

  // the flower (breathing + Oscillate + optional Wave Warp & Fractal Warp on its own layer)
  const fl = s.flower ? flowerHued(s.flowerHue) : null;
  if (fl) {
    const pose = ilhamV4FlowerPose(s, t, unit, o.beats);
    const sideX = s.flowerSide === 'left' ? 100 - s.flowerX : s.flowerX;
    const portrait = W < H * 0.9;
    const cx = portrait ? W * 0.5 : (sideX / 100) * W;
    const cy = portrait ? H * 0.3 : (s.flowerY / 100) * H;
    const size = V4_FLOWER_H * Math.min(H, portrait ? W * 1.1 : H) * (s.flowerSize / 100) * pose.scale * 1.22;
    const fadeIn = smooth((t - 0.1) / 0.45);
    const fadeOutEnd = o.durationSec > 0 ? smooth((o.durationSec - t) / 0.5) : 1;
    const drawFlower = (fctx: Ctx) => {
      fctx.save();
      fctx.globalAlpha = fadeIn * fadeOutEnd;
      fctx.translate(cx + pose.dx, cy + pose.dy);
      fctx.rotate(pose.rot);
      if (s.flowerGlow > 0) {
        const gr = fctx.createRadialGradient(0, 0, size * 0.1, 0, 0, size * 0.62);
        const ac = rgb(s.accent);
        gr.addColorStop(0, css(ac, 0.22 * (s.flowerGlow / 50)));
        gr.addColorStop(1, css(ac, 0));
        fctx.fillStyle = gr;
        fctx.fillRect(-size * 0.7, -size * 0.7, size * 1.4, size * 1.4);
      }
      fctx.drawImage(fl, -size / 2, -size / 2, size, size);
      fctx.restore();
    };
    const fw = ilhamV4FlowerWarp(s);
    const flowerJob: WarpJob = {
      wave: fw.wave,
      fractal: fw.fractal,
      frame: { originX: cx + pose.dx, originY: cy + pose.dy, rot: pose.rot, scale: pose.scale, spanW: size, spanH: size, unit, t },
      box: (() => {
        const reach = ((fw.wave?.magnitude ?? 0) + (fw.fractal?.magnitude ?? 0) * 1.8) * unit;
        const half = size * 0.72 + reach;
        return { x: cx + pose.dx - half, y: cy + pose.dy - half, w: half * 2, h: half * 2 };
      })(),
    };
    const flLayer = warpActive(flowerJob) ? scratchCanvas('ilham-v4-flower', W, H) : null;
    if (flLayer) {
      flLayer.ctx.setTransform(1, 0, 0, 1, 0, 0);
      flLayer.ctx.clearRect(0, 0, W, H);
      drawFlower(flLayer.ctx);
      drawWarpedLayer(target, flLayer.canvas, W, H, flowerJob);
    } else {
      drawFlower(target);
    }
  }

  // the lyrics
  const ph = currentPhrase(o.lyrics || [], t, s.fadeOut);
  if (ph) {
    const toks = tokens(ph.line, o.style);
    if (toks.length) {
      const family = fontFamily(o.style);
      const L = layout(target, toks, s, W, H, family);
      const age = t - ph.line.start;
      const pose = ilhamV4BlockPose(s.oscillate, t, age, unit, o.beats);
      const exitK = s.fadeOut > 0 ? smooth((t - ph.line.end) / s.fadeOut) : 0;
      const left = (s.textX / 100) * W;
      const midY = (L.blockTop + L.blockBottom) / 2;
      const layer = scratchCanvas('ilham-v4-text', W, H);
      if (layer) {
        const lc = layer.ctx;
        lc.setTransform(1, 0, 0, 1, 0, 0);
        lc.clearRect(0, 0, W, H);
        lc.save();
        lc.translate(left + pose.dx, midY + pose.dy);
        lc.rotate(pose.rot);
        lc.scale(pose.scale, pose.scale);
        lc.translate(-left, -midY);
        drawText(lc, L, toks, s, t, exitK, unit, ph.index);
        lc.restore();
        const warpReach = ((s.wave.enabled ? s.wave.magnitude : 0) + (fractalOnText ? s.fractal.magnitude * 1.8 : 0)) * unit;
        const pad = L.px * 1.4 + warpReach;
        const job: WarpJob = {
          wave: s.wave,
          fractal: fractalOnText ? s.fractal : null,
          frame: { originX: left + pose.dx, originY: midY + pose.dy, rot: pose.rot, scale: pose.scale, spanW: L.blockW, spanH: L.blockBottom - L.blockTop, unit, t },
          box: { x: left + pose.dx - pad, y: L.blockTop + pose.dy - pad, w: L.blockW * pose.scale + pad * 2, h: (L.blockBottom - L.blockTop) * pose.scale + pad * 2 },
        };
        drawWarpedLayer(target, layer.canvas, W, H, job);
        reportTikTok(L, toks, t, ph, o.lyrics || [], s, { left, midY, pose, unit });
        // "Warp the watermark too": Fractal warp on the text bends Watermark v3 (the TikTok stamp) with
        // the same field (same layer frame, so it ripples in step with the words); renderLyricFrame then skips it
        if (fractalOnText && tiktokWarpsWithFrame(o.style)) {
          const sl = scratchCanvas('ilham-v4-stamp', W, H);
          if (sl) {
            sl.ctx.setTransform(1, 0, 0, 1, 0, 0);
            sl.ctx.clearRect(0, 0, W, H);
            drawTikTokWatermark(sl.ctx, W, H, t, o.style);
            if (tiktokStats.drawn) {
              const p = tiktokStats.r * 1.2 + s.fractal.magnitude * unit * 2;
              drawWarpedLayer(target, sl.canvas, W, H, {
                wave: null,
                fractal: s.fractal,
                frame: job.frame,
                box: { x: tiktokStats.x - p, y: tiktokStats.y - tiktokStats.r - p, w: tiktokStats.w + p * 2, h: tiktokStats.r * 2 + p * 2 },
              });
            }
          }
        }
      }
    }
  }

  // open from / close to black on the clip
  if (o.exporting && o.durationSec > 0) {
    const k = Math.min(smooth(t / 0.35), smooth((o.durationSec - t) / 0.35));
    if (k < 1) {
      target.save();
      target.fillStyle = css(BLACK, 1 - k);
      target.fillRect(0, 0, W, H);
      target.restore();
    }
  }

  if (frameLayer) {
    // "Warp the watermark too": Watermark v3 (the TikTok stamp) goes into the frame before the whole-video warp
    if (tiktokWarpsWithFrame(o.style)) drawTikTokWatermark(frameLayer.ctx, W, H, t, o.style);
    ctx.save();
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    drawWarpedLayer(ctx, frameLayer.canvas, W, H, {
      wave: null,
      fractal: s.fractal,
      frame: { originX: W / 2, originY: H / 2, rot: 0, scale: 1, spanW: W, spanH: H, unit, t },
      box: null,
      clampEdges: true,
    });
    ctx.restore();
  }
}
