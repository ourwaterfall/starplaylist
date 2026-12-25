/**
 * ilham v5 renderer: centred lower-case Arial Narrow lyrics building word by word (and syllable by
 * syllable) over the user's dark, grey video (or flat black). Every new word / syllable smears in for
 * a frame, the block alternates small / big on every step, each line's first word lands stretched
 * tall, and the old line smears out before the next. Rules and measurements live in ilhamV5Style.ts
 * (pure, tested).
 *
 * Everything is a function of the lyric clock (no state between frames), so the preview and the
 * export draw the same frame for the same time. Per frame: the background, the text drawn once into
 * one or two layers (old words / the new part), then copied onto the frame (a few copies along the
 * smear while a step lands).
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { maskCurseWord, shouldBlurLyricWord } from './profanity';
import { canvasFontReady } from './fonts';
import { scratchCanvas, type ScratchCanvas, type ScratchCtx } from './scratchCanvas';
import { syllableTimingKey } from './syllableTiming';
import { withResolvedWatermark } from './watermarkCreator';
import { noteTikTokAnchor } from './tiktokWatermark';
import {
  ILHAM_V5_GEOM,
  ilhamV5Case,
  ilhamV5CharsAt,
  ilhamV5Colors,
  ilhamV5Curly,
  ilhamV5ExitAt,
  ilhamV5Face,
  ilhamV5PartText,
  ilhamV5PreSmearAt,
  ilhamV5Rows,
  ilhamV5ScaleAt,
  ilhamV5SegAt,
  ilhamV5Settings,
  ilhamV5SmearAt,
  ilhamV5SmearVertical,
  ilhamV5StepAt,
  ilhamV5StretchAt,
  ilhamV5Unit,
  planIlhamV5,
  type IlhamV5Face,
  type IlhamV5Seg,
  type IlhamV5Settings,
} from './ilhamV5Style';

export interface IlhamV5FrameInput {
  ctx: CanvasRenderingContext2D;
  /** Fractal warp on the lyrics: the text goes here (the background and the handle stay on ctx). */
  textCtx?: CanvasRenderingContext2D | null;
  width: number;
  height: number;
  /** Lyric clock (timing offset applied). */
  timeSec: number;
  lyrics: LyricLine[];
  style: LyricStyleConfig;
  durationSec: number;
  exporting?: boolean;
  backdropVideo?: HTMLVideoElement | null;
  backdropImage?: HTMLImageElement | HTMLCanvasElement | null;
}

type Ctx = (CanvasRenderingContext2D | ScratchCtx) & { letterSpacing?: string; filter?: string };

// ---- caches ----------------------------------------------------------------------------------------

let settingsCache: { src: unknown; style: unknown; s: IlhamV5Settings } | null = null;
function settingsFor(style: LyricStyleConfig): IlhamV5Settings {
  if (settingsCache && settingsCache.src === style.ilhamV5 && settingsCache.style === style && style.ilhamV5) return settingsCache.s;
  const s = withResolvedWatermark(ilhamV5Settings(style), style);
  settingsCache = { src: style.ilhamV5, style, s };
  return s;
}

let planCache: { lyrics: LyricLine[]; key: string; segs: IlhamV5Seg[] } | null = null;
function planFor(lyrics: LyricLine[], s: IlhamV5Settings, durationSec: number): IlhamV5Seg[] {
  const key = [s.maxWords, s.syllables, s.syllableMinLetters, s.syllableMinSec, s.holdSec, Math.round(durationSec * 10), syllableTimingKey()].join('|');
  if (planCache && planCache.lyrics === lyrics && planCache.key === key) return planCache.segs;
  const segs = planIlhamV5(lyrics, s, durationSec);
  planCache = { lyrics, key, segs };
  return segs;
}

const REF = 100;
const metricCache = new Map<string, number>();
function measure(ctx: Ctx, font: string, text: string, spacing: number): number {
  const k = font + '\u0000' + spacing.toFixed(3) + '\u0000' + text;
  let w = metricCache.get(k);
  if (w === undefined) {
    ctx.font = font;
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${spacing}px`;
    w = ctx.measureText(text).width;
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
    if (canvasFontReady(font)) {
      if (metricCache.size > 6000) metricCache.clear();
      metricCache.set(k, w);
    }
  }
  return w;
}
/** Ascender of "h" as a fraction of the em. */
function ascRatio(ctx: Ctx, f: IlhamV5Face): number {
  const font = fontStr(f, REF);
  const k = 'asc\u0000' + font;
  let r = metricCache.get(k);
  if (r === undefined) {
    ctx.font = font;
    const m = ctx.measureText('h');
    r = m.actualBoundingBoxAscent > 1 ? m.actualBoundingBoxAscent / REF : 0.72;
    if (canvasFontReady(font)) metricCache.set(k, r);
  }
  return r;
}
const fontStr = (f: IlhamV5Face, px: number) => `${f.weight} ${px.toFixed(3)}px ${f.family}`;

function clean(text: string, style: LyricStyleConfig): string {
  return shouldBlurLyricWord(text, style.blurProfanity !== false) ? maskCurseWord(text) : text;
}

// ---- colour helpers ----------------------------------------------------------------------------------

type Rgb = [number, number, number];
const rgb = (h: string): Rgb => {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const css = (c: Rgb, a = 1) => `rgba(${Math.round(c[0])}, ${Math.round(c[1])}, ${Math.round(c[2])}, ${Math.max(0, Math.min(1, a)).toFixed(3)})`;
const lum = (c: Rgb) => (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;

// ---- background ------------------------------------------------------------------------------------------

function videoReady(v?: HTMLVideoElement | null): v is HTMLVideoElement {
  return !!v && v.readyState >= 2 && v.videoWidth > 0;
}

function drawCover(ctx: Ctx, src: CanvasImageSource, sw: number, sh: number, W: number, H: number) {
  const k = Math.max(W / sw, H / sh);
  const w = sw * k;
  const h = sh * k;
  ctx.drawImage(src, (W - w) / 2, (H - h) / 2, w, h);
}

function drawBackground(ctx: Ctx, W: number, H: number, s: IlhamV5Settings, bg: Rgb, o: IlhamV5FrameInput, unit: number) {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = css(bg);
  ctx.fillRect(0, 0, W, H);
  const v = o.backdropVideo;
  const img = o.backdropImage;
  let src: { el: CanvasImageSource; w: number; h: number } | null = null;
  if (videoReady(v)) src = { el: v, w: v.videoWidth, h: v.videoHeight };
  else if (img && (img as HTMLImageElement).width > 0) src = { el: img, w: (img as HTMLImageElement).width, h: (img as HTMLImageElement).height };
  if (src) {
    const canFilter = typeof (ctx as CanvasRenderingContext2D).filter === 'string';
    const blur = s.bgBlur * unit;
    if (canFilter) (ctx as CanvasRenderingContext2D).filter = `${blur > 0.2 ? `blur(${blur.toFixed(1)}px) ` : ''}grayscale(${s.bgDesat}%) brightness(${Math.max(0.03, 1 - (s.bgDim / 100) * 0.9).toFixed(3)})`;
    if (blur > 0.2) {
      // blur pulls the edge colour in: draw a little bigger
      const pad = blur * 2;
      ctx.save();
      ctx.translate(W / 2, H / 2);
      ctx.scale((W + pad * 2) / W, (H + pad * 2) / H);
      ctx.translate(-W / 2, -H / 2);
      drawCover(ctx, src.el, src.w, src.h, W, H);
      ctx.restore();
    } else drawCover(ctx, src.el, src.w, src.h, W, H);
    if (canFilter) (ctx as CanvasRenderingContext2D).filter = 'none';
    else {
      ctx.globalCompositeOperation = 'saturation';
      ctx.fillStyle = css([128, 128, 128], s.bgDesat / 100);
      ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = css([0, 0, 0], (s.bgDim / 100) * 0.9);
      ctx.fillRect(0, 0, W, H);
    }
    if (s.bgTint > 0) {
      // the combo's background colour tints the video (its hue / saturation, the video keeps its light)
      ctx.globalCompositeOperation = 'color';
      ctx.fillStyle = css(bg, s.bgTint / 100);
      ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'source-over';
    }
  }
  if (s.vignette > 0) {
    const vg = ctx.createRadialGradient(W * 0.5, H * 0.5, Math.min(W, H) * 0.3, W * 0.5, H * 0.5, Math.hypot(W, H) * 0.55);
    const dark: Rgb = [0, 0, 0];
    vg.addColorStop(0, css(dark, 0));
    vg.addColorStop(1, css(dark, 0.6 * (s.vignette / 100)));
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);
  }
  ctx.restore();
}

// ---- text layout -----------------------------------------------------------------------------------------

interface SegLayout {
  key: string;
  /** Display text of each word (case applied, censored). */
  words: string[];
  /** Rows of word indices (the finished line). */
  rows: number[][];
  em: number;
  sx: number;
  spacing: number;
  space: number;
  asc: number;
  pitch: number;
  font: string;
  face: IlhamV5Face;
}

let layoutCache: { seg: IlhamV5Seg | null; key: string; L: SegLayout } | null = null;

function segLayout(ctx: Ctx, seg: IlhamV5Seg, s: IlhamV5Settings, style: LyricStyleConfig, W: number, H: number): SegLayout {
  const unit = ilhamV5Unit(W, H);
  const face = ilhamV5Face(s.font);
  const key = [W, H, s.font, s.textSize, s.letterWidth, s.letterSpacing, s.lineGap, s.textCase, s.curlyQuotes, s.rowWidth, s.maxRows, style.blurProfanity !== false].join('|');
  if (layoutCache && layoutCache.seg === seg && layoutCache.key === key) return layoutCache.L;
  const words = seg.words.map((w) => {
    const t = clean(ilhamV5Case(w.text, s.textCase), style);
    return s.curlyQuotes ? ilhamV5Curly(t) : t;
  });
  const sx = s.letterWidth / 100;
  let em = ILHAM_V5_GEOM.em * unit * (s.textSize / 100);
  const fit = (emPx: number) => {
    const font = fontStr(face, emPx);
    const spacing = (s.letterSpacing / 100) * emPx;
    const widths = words.map((w) => measure(ctx, font, w, spacing) * sx);
    const space = measure(ctx, font, ' ', spacing) * sx;
    return { font, spacing, widths, space };
  };
  const maxBlockW = W * 0.92;
  let m = fit(em);
  let rowMax = Math.min(maxBlockW, (s.rowWidth / 100) * ILHAM_V5_GEOM.refW * unit);
  let rows = ilhamV5Rows(m.widths, m.space, rowMax);
  // too many rows: widen the rows (up to the frame), then make the text smaller
  while (rows.length > s.maxRows && rowMax < maxBlockW - 1) {
    rowMax = Math.min(maxBlockW, rowMax * 1.15);
    rows = ilhamV5Rows(m.widths, m.space, rowMax);
  }
  const popMax = Math.max(1, s.popMode === 'off' ? 1 : s.popScale / 100);
  for (let guard = 0; guard < 12; guard++) {
    const widest = Math.max(...rows.map((r) => r.reduce((a, i, j) => a + m.widths[i] + (j ? m.space : 0), 0)));
    const tooWide = widest * popMax > maxBlockW;
    const tooTall = rows.length > s.maxRows || em * (s.lineGap / 100) * rows.length * popMax > H * 0.85;
    if (!tooWide && !tooTall) break;
    em *= 0.88;
    m = fit(em);
    rows = ilhamV5Rows(m.widths, m.space, rowMax);
  }
  const asc = ascRatio(ctx, face) * em;
  const L: SegLayout = { key, words, rows, em, sx, spacing: m.spacing, space: m.space, asc, pitch: em * (s.lineGap / 100), font: m.font, face };
  layoutCache = { seg, key, L };
  return L;
}

// ---- layers ---------------------------------------------------------------------------------------------

interface Layer {
  canvas: ScratchCanvas;
  ctx: Ctx;
}
function layer(key: string, W: number, H: number): Layer | null {
  const sc = scratchCanvas(key, W, H);
  if (!sc) return null;
  const c = sc.ctx as Ctx;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalAlpha = 1;
  c.globalCompositeOperation = 'source-over';
  c.clearRect(0, 0, W, H);
  return { canvas: sc.canvas, ctx: c };
}

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
const grow = (b: Box | null, x0: number, y0: number, x1: number, y1: number): Box => (b ? { x0: Math.min(b.x0, x0), y0: Math.min(b.y0, y0), x1: Math.max(b.x1, x1), y1: Math.max(b.y1, y1) } : { x0, y0, x1, y1 });

/** A run of text at (x, baseline y), drawn squeezed horizontally by sx about its left edge. */
function drawRun(c: Ctx, text: string, x: number, y: number, L: SegLayout, fill: string, glow: { color: string; blur: number } | null, shadow: { color: string; blur: number } | null) {
  if (!text) return;
  c.save();
  c.translate(x, y);
  c.scale(L.sx, 1);
  c.font = L.font;
  if ('letterSpacing' in c) c.letterSpacing = `${L.spacing}px`;
  c.textBaseline = 'alphabetic';
  c.textAlign = 'left';
  c.fillStyle = fill;
  if (shadow) {
    c.shadowColor = shadow.color;
    c.shadowBlur = shadow.blur;
    c.shadowOffsetX = 0;
    c.shadowOffsetY = shadow.blur * 0.15;
    c.fillText(text, 0, 0);
  }
  if (glow) {
    c.shadowColor = glow.color;
    c.shadowBlur = glow.blur;
    c.shadowOffsetX = 0;
    c.shadowOffsetY = 0;
  } else {
    c.shadowColor = 'transparent';
    c.shadowBlur = 0;
  }
  c.fillText(text, 0, 0);
  c.restore();
}

/**
 * Copies a layer's box onto `out` under the block transform, smeared along `dir` over `len` px (frame
 * px) with `n` copies averaged (an even motion blur), at `alpha`.
 */
function composite(out: Ctx, src: ScratchCanvas, box: Box, xf: { cx: number; cy: number; sx: number; sy: number }, smear: { len: number; vertical: boolean }, alpha: number, W: number, H: number, unit: number) {
  if (alpha <= 0.002) return;
  const pad = Math.ceil(4 * unit);
  const bx = Math.max(0, Math.floor(box.x0 - pad));
  const by = Math.max(0, Math.floor(box.y0 - pad));
  const bw = Math.min(W, Math.ceil(box.x1 + pad)) - bx;
  const bh = Math.min(H, Math.ceil(box.y1 + pad)) - by;
  if (bw <= 0 || bh <= 0) return;
  const img = src as unknown as CanvasImageSource;
  const place = (c: Ctx) => {
    c.translate(xf.cx, xf.cy);
    c.scale(xf.sx, xf.sy);
    c.translate(-xf.cx, -xf.cy);
  };
  const len = Math.max(0, smear.len);
  // a copy every ~1.2 px (at 720p) keeps the smear smooth instead of a comb of ghosts
  const n = len < 1.5 * unit ? 1 : Math.max(4, Math.min(48, Math.round(len / (1.2 * unit))));
  if (n === 1) {
    out.save();
    out.globalAlpha = alpha;
    place(out);
    out.drawImage(img, bx, by, bw, bh, bx, by, bw, bh);
    out.restore();
    return;
  }
  // average n copies into a scratch layer ('lighter' at 1/n each = an exact box blur), then lay it on
  const acc = layer('ilham-v5-smear', W, H);
  const target = acc ? acc.ctx : out;
  target.save();
  if (acc) target.globalCompositeOperation = 'lighter';
  target.globalAlpha = acc ? 1 / n : alpha / n;
  place(target);
  for (let i = 0; i < n; i++) {
    const off = (i / (n - 1) - 0.5) * len;
    const dx = smear.vertical ? 0 : off / xf.sx;
    const dy = smear.vertical ? off / xf.sy : 0;
    target.drawImage(img, bx, by, bw, bh, bx + dx, by + dy, bw, bh);
  }
  target.restore();
  if (acc) {
    const ex = smear.vertical ? 0 : len;
    const ey = smear.vertical ? len : 0;
    // the smeared box in frame px
    const fx0 = xf.cx + (bx - xf.cx) * xf.sx - ex;
    const fy0 = xf.cy + (by - xf.cy) * xf.sy - ey;
    const fx1 = xf.cx + (bx + bw - xf.cx) * xf.sx + ex;
    const fy1 = xf.cy + (by + bh - xf.cy) * xf.sy + ey;
    const x0 = Math.max(0, Math.floor(fx0));
    const y0 = Math.max(0, Math.floor(fy0));
    const x1 = Math.min(W, Math.ceil(fx1));
    const y1 = Math.min(H, Math.ceil(fy1));
    if (x1 > x0 && y1 > y0) {
      out.save();
      out.globalAlpha = alpha;
      out.drawImage(acc.canvas as unknown as CanvasImageSource, x0, y0, x1 - x0, y1 - y0, x0, y0, x1 - x0, y1 - y0);
      out.restore();
    }
  }
}

// ---- watermark ------------------------------------------------------------------------------------------

function drawWatermark(ctx: Ctx, W: number, H: number, s: IlhamV5Settings, text: Rgb, unit: number, alpha: number) {
  // "Near the lyrics": the shared TikTok stamp draws the handle instead (reported in drawSegment)
  if (!s.wmShow || !s.wmText || alpha <= 0 || s.wmPos === 'lyrics') return;
  const em = ILHAM_V5_GEOM.wmEm * unit * (s.wmSize / 100);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = (s.wmOpacity / 100) * alpha;
  ctx.font = `400 ${em.toFixed(2)}px "Cadence Arial", Arial, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = css(text);
  ctx.fillText(s.wmText, W / 2, (s.wmY / 100) * H);
  ctx.restore();
}

// ---- frame -----------------------------------------------------------------------------------------------

export function renderIlhamV5Frame(o: IlhamV5FrameInput): void {
  const { ctx, width: W, height: H } = o;
  const t = Math.max(0, o.timeSec);
  const s = settingsFor(o.style);
  const unit = ilhamV5Unit(W, H);
  const col = ilhamV5Colors(s);
  const bg = rgb(col.bg);
  const ink = rgb(col.text);

  drawBackground(ctx as Ctx, W, H, s, bg, o, unit);

  const segs = planFor(o.lyrics || [], s, o.durationSec);
  const si = ilhamV5SegAt(segs, t);
  const textOut = (o.textCtx ?? ctx) as Ctx;
  // the warp's WebGL pass reads the text layer as premultiplied, so a soft see-through glow would come
  // out as a hard white rim: lyrics-only warp draws the letters without it
  if (si >= 0) drawSegment(textOut, segs[si], si, t, o.textCtx ? { ...s, glow: 0 } : s, o.style, W, H, unit, ink);

  // the handle, and (export) close to black at the end like the reference
  let edge = 1;
  if (o.exporting && s.clipFade && o.durationSec > 0) edge = smooth((o.durationSec - t) / 0.6);
  drawWatermark(ctx as Ctx, W, H, s, ink, unit, 1);
  if (edge < 1) {
    for (const c of o.textCtx ? [ctx, o.textCtx] : [ctx]) {
      c.save();
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.globalAlpha = 1;
      if (c === ctx) {
        c.fillStyle = css([0, 0, 0], 1 - edge);
        c.fillRect(0, 0, W, H);
      } else {
        // the text layer fades with the frame
        c.globalCompositeOperation = 'destination-out';
        c.fillStyle = css([0, 0, 0], 1 - edge);
        c.fillRect(0, 0, W, H);
      }
      c.restore();
    }
  }
}

const smooth = (x: number) => {
  const u = Math.max(0, Math.min(1, x));
  return u * u * (3 - 2 * u);
};

function drawSegment(out: Ctx, seg: IlhamV5Seg, si: number, t: number, s: IlhamV5Settings, style: LyricStyleConfig, W: number, H: number, unit: number, ink: Rgb) {
  const k = ilhamV5StepAt(seg, t);
  if (k < 0) return;
  const L = segLayout(out, seg, s, style, W, H);
  const step = seg.steps[k];
  const dt = t - step.t;
  const chars = ilhamV5CharsAt(seg, k);
  const prevChars = k > 0 ? ilhamV5CharsAt(seg, k - 1) : seg.words.map(() => 0);

  // visible text per word, split into the part that was there and the part this step adds
  const shown = L.words.map((w, i) => ilhamV5PartText(w, chars[i], s.syllableMark));
  const oldText = L.words.map((w, i) => (i === step.word ? (prevChars[i] > 0 ? Array.from(w).slice(0, prevChars[i]).join('').replace(/[\s\-\u2013\u2014]+$/, '') : '') : shown[i]));

  // rows of the finished line that have something to show; each row centred on what it shows
  const cx = (s.textX / 100) * W;
  const cy = (s.textY / 100) * H;
  const vis = L.rows.map((r) => r.filter((i) => chars[i] > 0)).filter((r) => r.length > 0);
  if (!vis.length) return;
  const rowWidths = vis.map((r) => r.reduce((a, i, j) => a + measure(out, L.font, shown[i], L.spacing) * L.sx + (j ? L.space : 0), 0));
  const blockH = L.asc + (vis.length - 1) * L.pitch;
  const top = cy - blockH / 2;

  const glowOn = s.glow > 0;
  const glow = glowOn ? { color: css(ink, Math.min(1, 0.26 * (s.glow / 30))), blur: L.em * 0.16 * (s.glowSize / 100) } : null;
  const shadowDark: Rgb = lum(ink) > 0.45 ? [0, 0, 0] : [255, 255, 255];
  const shadow = s.shadow > 0 ? { color: css(shadowDark, 0.85 * (s.shadow / 100)), blur: L.em * 0.12 } : null;
  const fill = css(ink);

  const A = layer('ilham-v5-old', W, H);
  const B = layer('ilham-v5-new', W, H);
  let boxA: Box | null = null;
  let boxB: Box | null = null;
  const reach = L.em * 0.5 * (glowOn ? Math.max(1, s.glowSize / 100) : 1);
  vis.forEach((r, ri) => {
    const y = top + L.asc + ri * L.pitch;
    let x = cx - rowWidths[ri] / 2;
    r.forEach((i, j) => {
      if (j) x += L.space;
      const full = measure(out, L.font, shown[i], L.spacing) * L.sx;
      if (A && B) {
        const before = oldText[i];
        const bw = before ? measure(out, L.font, before, L.spacing) * L.sx : 0;
        if (before) {
          drawRun(A.ctx, before, x, y, L, fill, glow, shadow);
          boxA = grow(boxA, x - reach, y - L.asc - reach, x + bw + reach, y + L.em * 0.3 + reach);
        }
        if (i === step.word) {
          const added = Array.from(shown[i]).slice(Array.from(before).length).join('');
          if (added) {
            drawRun(B.ctx, added, x + bw, y, L, fill, glow, shadow);
            boxB = grow(boxB, x + bw - reach, y - L.asc - reach, x + full + reach, y + L.em * 0.3 + reach);
          }
        }
      } else {
        // no offscreen canvas: draw straight onto the frame, no smear
        out.save();
        const sc = ilhamV5ScaleAt(s, k, dt);
        out.translate(cx, cy);
        out.scale(sc, sc);
        out.translate(-cx, -cy);
        drawRun(out, shown[i], x, y, L, fill, glow, shadow);
        out.restore();
      }
      x += full;
    });
  });
  if (!A || !B) return;

  // motion
  const sc = ilhamV5ScaleAt(s, k, dt);
  let sy = 1;
  let sxk = 1;
  const firstStep = k === 0;
  const stretch = firstStep ? ilhamV5StretchAt(s, dt) : 1;
  if (stretch > 1) {
    sy = stretch;
    sxk = 1 + ((s.stretchWidth / 100) - 1) * ((stretch - 1) / Math.max(0.01, s.stretchAmount / 100 - 1));
  }
  const xf = { cx, cy: top + blockH / 2, sx: sc * sxk, sy: sc * sy };
  const ex = ilhamV5ExitAt(s, seg, t);
  if (s.wmShow && s.wmPos === 'lyrics') reportStamp(seg, si, cx, top, blockH, Math.max(...rowWidths), L, sc, ilhamV5Colors(s).text);
  const u720 = unit;
  const smear = ilhamV5SmearAt(s, dt);
  const vertical = ilhamV5SmearVertical(s, si, k);
  const newAlpha = 1 - (s.typeFade / 100) * smear;
  const exitLen = ex.smear * ILHAM_V5_GEOM.typeSmear * u720 * (s.exitSmear / 100);
  // the frame before the next word lands: what is shown starts to smear already
  const next = seg.steps[k + 1];
  const pre = next ? ilhamV5PreSmearAt(s, next.t - t) : 0;
  const preLen = pre * ILHAM_V5_GEOM.typeSmear * 0.5 * u720 * (s.typeSmear / 100);
  const oldLen = Math.max(smear * ILHAM_V5_GEOM.lineSmear * u720 * (s.lineSmear / 100), exitLen, preLen);
  let newLen = Math.max(smear * ILHAM_V5_GEOM.typeSmear * u720 * (s.typeSmear / 100), exitLen, preLen);
  let newVertical = vertical;
  if (stretch > 1) {
    // the stretched first word streaks up and down
    newLen = Math.max(newLen * 0.4, (stretch - 1) * L.em * 0.22 * (s.stretchBlur / 100) * sc);
    newVertical = true;
  }
  const exitVertical = ex.smear > 0 && !smear ? false : vertical;
  if (boxA) composite(out, A.canvas, boxA, xf, { len: oldLen, vertical: ex.smear > 0 ? exitVertical : vertical }, ex.alpha, W, H, unit);
  if (boxB) composite(out, B.canvas, boxB, xf, { len: newLen, vertical: ex.smear > 0 && stretch <= 1 ? exitVertical : newVertical }, ex.alpha * newAlpha, W, H, unit);
}

/**
 * Watermark position "Near the lyrics": reports the line on screen to the shared TikTok stamp
 * (Watermark v3), in frame px at the block's current small / big size (not the first-word stretch,
 * so the stamp does not jump while the first word lands tall). Every line reports; the stamp's own
 * Shows setting (Always / Every N lines ...) picks when it is on.
 */
function reportStamp(seg: IlhamV5Seg, si: number, cx: number, top: number, blockH: number, widest: number, L: SegLayout, sc: number, ink: string) {
  const cy = top + blockH / 2;
  const mx = (x: number) => cx + (x - cx) * sc;
  const my = (y: number) => cy + (y - cy) * sc;
  const x0 = mx(cx - widest / 2);
  const x1 = mx(cx + widest / 2);
  const y0 = my(top);
  const y1 = my(top + blockH + L.em * 0.22);
  noteTikTokAnchor(null, {
    x: x0,
    y: my(top + L.asc),
    cap: Math.max(1, L.asc * sc),
    screen: si,
    line: seg.index,
    start: seg.start,
    end: seg.until,
    box: { x0, y0, x1, y1 },
    ink,
  });
}
