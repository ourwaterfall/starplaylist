/**
 * ourplaylist v4 renderer: one row of white, horizontally squeezed Inter words centred on a very
 * dark black & white night video; each word fades in from nothing over 0.32 s at its own start,
 * the line hard-cuts to the next one, and a small handle at the bottom centre runs its 15 s
 * typewriter loop (bar grows, slides, the handle types on with the bar at its front, holds,
 * shrinks, wipes away with the bar at its front, then the bar returns and shrinks).
 * The letters carry the style's Deep glow (applied in canvasRenderer.ts on the text layer only). Rules and measurements live in
 * ourplaylist4Style.ts (pure, tested).
 *
 * Everything is a function of the lyric clock (no state between frames), so the preview and the
 * export draw the same frame for the same time.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { maskCurseWord, shouldBlurLyricWord } from './profanity';
import { canvasFontReady } from './fonts';
import { withResolvedWatermark } from './watermarkCreator';
import {
  OURPLAYLIST4_GEOM,
  ourplaylist4Case,
  ourplaylist4EndFade,
  ourplaylist4Face,
  ourplaylist4SegAt,
  ourplaylist4Settings,
  ourplaylist4Unit,
  ourplaylist4WmState,
  ourplaylist4WordAlpha,
  planOurplaylist4,
  type Ourplaylist4Face,
  type Ourplaylist4Seg,
  type Ourplaylist4Settings,
} from './ourplaylist4Style';

export interface Ourplaylist4FrameInput {
  ctx: CanvasRenderingContext2D;
  /** When set, the lyrics are drawn on this (transparent) canvas instead of `ctx`: the background and
   *  the handle stay on `ctx`, so the caller can warp the lyrics layer alone (Fractal warp). */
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

type Ctx = CanvasRenderingContext2D & { letterSpacing?: string; filter?: string };

// ---- caches ----------------------------------------------------------------------------------------

let settingsCache: { src: unknown; style: unknown; s: Ourplaylist4Settings } | null = null;
function settingsFor(style: LyricStyleConfig): Ourplaylist4Settings {
  if (settingsCache && settingsCache.src === style.ourplaylist4 && settingsCache.style === style && style.ourplaylist4) return settingsCache.s;
  const s = withResolvedWatermark(ourplaylist4Settings(style), style);
  settingsCache = { src: style.ourplaylist4, style, s };
  return s;
}

let planCache: { lyrics: LyricLine[]; dur: number; segs: Ourplaylist4Seg[] } | null = null;
function planFor(lyrics: LyricLine[], durationSec: number): Ourplaylist4Seg[] {
  if (planCache && planCache.lyrics === lyrics && planCache.dur === durationSec) return planCache.segs;
  const segs = planOurplaylist4(lyrics, durationSec);
  planCache = { lyrics, dur: durationSec, segs };
  return segs;
}

const REF = 200;
const metricCache = new Map<string, number>();
function measure(ctx: Ctx, font: string, text: string, spacing: number): number {
  const k = font + '\u0000' + spacing.toFixed(3) + '\u0000' + text;
  let w = metricCache.get(k);
  if (w === undefined) {
    ctx.save();
    ctx.font = font;
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${spacing}px`;
    w = ctx.measureText(text).width;
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
    ctx.restore();
    if (canvasFontReady(font)) {
      if (metricCache.size > 4000) metricCache.clear();
      metricCache.set(k, w);
    }
  }
  return w;
}

/** Cap height of a face as a fraction of the em (Inter 0.7275; measured from the font, 0.72 fallback). */
function capRatio(ctx: Ctx, f: Ourplaylist4Face): number {
  const font = `${f.weight} ${REF}px ${f.family}`;
  const k = 'cap\u0000' + font;
  let r = metricCache.get(k);
  if (r === undefined) {
    ctx.save();
    ctx.font = font;
    const m = ctx.measureText('H');
    r = m.actualBoundingBoxAscent > 1 ? m.actualBoundingBoxAscent / REF : 0.72;
    ctx.restore();
    if (canvasFontReady(font)) metricCache.set(k, r);
  }
  return r;
}

const fontStr = (f: Ourplaylist4Face, px: number) => `${f.weight} ${px.toFixed(3)}px ${f.family}`;

function clean(text: string, style: LyricStyleConfig): string {
  return shouldBlurLyricWord(text, style.blurProfanity !== false) ? maskCurseWord(text) : text;
}

// ---- colour helpers ----------------------------------------------------------------------------------

function rgbOf(h: string): [number, number, number] {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// ---- background ----------------------------------------------------------------------------------------

function videoReady(v?: HTMLVideoElement | null): v is HTMLVideoElement {
  return !!v && v.readyState >= 2 && v.videoWidth > 0;
}

function drawCover(ctx: Ctx, src: CanvasImageSource, sw: number, sh: number, W: number, H: number, pad = 0) {
  const k = Math.max((W + pad * 2) / sw, (H + pad * 2) / sh);
  const w = sw * k;
  const h = sh * k;
  ctx.drawImage(src, (W - w) / 2, (H - h) / 2, w, h);
}

/**
 * The background: the user's video as it is, except that the reference look is black & white
 * (greyscale on by default; darken, contrast, blur, bloom and vignette all default to off, as
 * measured on the reference clip). Without a video it is the flat near-black background colour.
 */
function drawBackground(ctx: Ctx, W: number, H: number, s: Ourplaylist4Settings, o: Ourplaylist4FrameInput, unit: number) {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = s.bg;
  ctx.fillRect(0, 0, W, H);
  const v = o.backdropVideo;
  const img = o.backdropImage;
  let src: { el: CanvasImageSource; w: number; h: number } | null = null;
  if (videoReady(v)) src = { el: v, w: v.videoWidth, h: v.videoHeight };
  else if (img && (img as HTMLImageElement).width > 0) src = { el: img, w: (img as HTMLImageElement).width, h: (img as HTMLImageElement).height };
  if (src) {
    const canFilter = typeof ctx.filter === 'string';
    const blur = s.bgBlur * unit;
    const bright = Math.max(0.03, 1 - (s.bgDim / 100) * 0.9);
    const gray = s.bgGrey ? 'grayscale(100%) ' : '';
    const contrast = `contrast(${(s.bgContrast / 100).toFixed(3)})`;
    if (canFilter) {
      ctx.filter = `${gray}brightness(${bright.toFixed(3)}) ${contrast} ${blur > 0.2 ? `blur(${blur.toFixed(1)}px) ` : ''}`;
      drawCover(ctx, src.el, src.w, src.h, W, H, blur * 2);
      ctx.filter = 'none';
    } else {
      drawCover(ctx, src.el, src.w, src.h, W, H);
      if (s.bgGrey) {
        ctx.globalCompositeOperation = 'saturation';
        ctx.fillStyle = 'rgba(128, 128, 128, 1)';
        ctx.fillRect(0, 0, W, H);
        ctx.globalCompositeOperation = 'source-over';
      }
      ctx.fillStyle = `rgba(0, 0, 0, ${((s.bgDim / 100) * 0.9).toFixed(3)})`;
      ctx.fillRect(0, 0, W, H);
    }
    // Bloom: a heavily blurred, lifted copy of the picture added back with 'lighter' — the big soft
    // halos around the street lamps in the reference.
    if (canFilter && s.bgBloom > 0) {
      const bblur = 16 * unit;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = Math.min(0.85, 0.6 * (s.bgBloom / 100));
      ctx.filter = `${gray}brightness(${(bright * 2.4).toFixed(3)}) ${contrast} blur(${bblur.toFixed(1)}px)`;
      drawCover(ctx, src.el, src.w, src.h, W, H, bblur * 2.5);
      ctx.restore();
      ctx.filter = 'none';
    }
  }
  if (s.vignette > 0) {
    const vg = ctx.createRadialGradient(W * 0.5, H * 0.5, Math.min(W, H) * 0.32, W * 0.5, H * 0.5, Math.hypot(W, H) * 0.58);
    vg.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vg.addColorStop(1, `rgba(0, 0, 0, ${(0.7 * (s.vignette / 100)).toFixed(3)})`);
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);
  }
  ctx.restore();
}

// ---- lyrics --------------------------------------------------------------------------------------------

interface LineLayout {
  key: string;
  words: string[];
  widths: number[];
  space: number;
  em: number;
  sx: number;
  spacing: number;
  font: string;
  total: number;
  x0: number;
  baseline: number;
}

let layoutCache: { key: string; L: LineLayout } | null = null;

function lineLayout(ctx: Ctx, seg: Ourplaylist4Seg, s: Ourplaylist4Settings, style: LyricStyleConfig, W: number, H: number, unit: number): LineLayout {
  const raw = seg.words.map((w) => clean(ourplaylist4Case(w.text, s.textCase), style)).join('\u0001');
  const key = [raw, W, H, s.font, s.textSize, s.letterWidth, s.letterSpacing, s.textX, s.textY, s.maxWidth, unit].join('|');
  if (layoutCache && layoutCache.key === key) return layoutCache.L;
  const face = ourplaylist4Face(s.font);
  const words = seg.words.map((w) => clean(ourplaylist4Case(w.text, s.textCase), style));
  const sx = s.letterWidth / 100;
  let em = OURPLAYLIST4_GEOM.em * unit * (s.textSize / 100);
  const at = (emPx: number) => {
    const font = fontStr(face, emPx);
    const spacing = (s.letterSpacing / 100) * emPx;
    const widths = words.map((w) => measure(ctx, font, w, spacing) * sx);
    const space = measure(ctx, font, ' ', spacing) * sx;
    const total = widths.reduce((a, b) => a + b, 0) + space * Math.max(0, words.length - 1);
    return { font, spacing, widths, space, total };
  };
  let m = at(em);
  const maxW = Math.max(10, (s.maxWidth / 100) * W);
  if (m.total > maxW) {
    em *= maxW / m.total;
    m = at(em);
  }
  const cap = capRatio(ctx, face) * em;
  const baseline = (s.textY / 100) * H + cap / 2;
  const x0 = (s.textX / 100) * W - m.total / 2;
  const L: LineLayout = { key, words, widths: m.widths, space: m.space, em, sx, spacing: m.spacing, font: m.font, total: m.total, x0, baseline };
  layoutCache = { key, L };
  return L;
}

/** Draws one line at time t: each word at its own fade-in alpha, all multiplied by `alphaMul`. */
function drawLine(out: Ctx, seg: Ourplaylist4Seg, t: number, s: Ourplaylist4Settings, style: LyricStyleConfig, W: number, H: number, unit: number, alphaMul: number) {
  if (alphaMul <= 0.002) return;
  const L = lineLayout(out, seg, s, style, W, H, unit);
  const [r, g, b] = rgbOf(s.text);
  const glowOn = s.glow > 0;
  const glowBlur = L.em * 0.16 * (s.glowSize / 100);
  const glowCol = `rgba(${r}, ${g}, ${b}, ${Math.min(1, 1.1 * (s.glow / 100)).toFixed(3)})`;
  out.save();
  out.textBaseline = 'alphabetic';
  out.textAlign = 'left';
  let x = L.x0;
  for (let i = 0; i < L.words.length; i++) {
    const a = alphaMul * ourplaylist4WordAlpha(t, seg.words[i].start, seg.start, s);
    if (a > 0.002) {
      out.save();
      out.globalAlpha = a;
      out.translate(x, L.baseline);
      out.scale(L.sx, 1);
      out.font = L.font;
      if ('letterSpacing' in out) out.letterSpacing = `${L.spacing}px`;
      out.fillStyle = s.text;
      if (glowOn) {
        out.shadowColor = glowCol;
        out.shadowBlur = glowBlur;
        out.shadowOffsetX = 0;
        out.shadowOffsetY = 0;
      }
      out.fillText(L.words[i], 0, 0);
      out.restore();
    }
    x += L.widths[i] + L.space;
  }
  out.restore();
}

// ---- handle ------------------------------------------------------------------------------------------

function drawWatermark(ctx: Ctx, t: number, W: number, H: number, s: Ourplaylist4Settings, unit: number) {
  if (!s.wmShow || !s.wmText) return;
  const em = OURPLAYLIST4_GEOM.wmEm * unit * (s.wmSize / 100);
  const sx = OURPLAYLIST4_GEOM.wmSx;
  const face = ourplaylist4Face(s.font);
  const font = fontStr(face, em);
  const spacing = (s.letterSpacing / 100) * em;
  const textW = measure(ctx, font, s.wmText, spacing) * sx;
  const textWem = em > 0 ? textW / em : 0;
  const st = ourplaylist4WmState(t, s, textWem);
  if (!st.wipe && !st.cursor) return;
  const x0 = W / 2 - textW / 2;
  const base = (s.wmY / 100) * H;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = s.wmOpacity / 100;
  ctx.fillStyle = s.text;
  if (st.wipe && st.wipe[1] > st.wipe[0]) {
    const [a, b] = st.wipe;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0 + a * textW - 1, base - em * 1.3, (b - a) * textW + 2, em * 1.8);
    ctx.clip();
    ctx.translate(x0, base);
    ctx.scale(sx, 1);
    ctx.font = font;
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${spacing}px`;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillText(s.wmText, 0, 0);
    ctx.restore();
  }
  if (st.cursor) {
    const cw = Math.max(1.5, OURPLAYLIST4_GEOM.wmBarW * em);
    const ch = st.cursor.h * em;
    if (ch > 0.3) ctx.fillRect(x0 + st.cursor.x * em, base + st.cursor.top * em, cw, ch);
  }
  ctx.restore();
}

// ---- frame -------------------------------------------------------------------------------------------

export function renderOurplaylist4Frame(o: Ourplaylist4FrameInput): void {
  const { ctx, width: W, height: H } = o;
  const t = Math.max(0, o.timeSec);
  const s = settingsFor(o.style);
  const unit = ourplaylist4Unit(W, H);

  drawBackground(ctx, W, H, s, o, unit);

  const textOut = (o.textCtx ?? ctx) as Ctx;
  const segs = planFor(o.lyrics || [], o.durationSec);
  const si = ourplaylist4SegAt(segs, t);
  const endA = ourplaylist4EndFade(t, o.durationSec, s);
  if (si >= 0) {
    // the old line, when Line change is Fade: it fades while the new one fades in
    if (s.lineChange === 'fade' && si > 0) {
      const prev = segs[si - 1];
      const a = 1 - (t - prev.until) / Math.max(0.02, s.lineFadeSec);
      if (a > 0) drawLine(textOut, prev, t, s, o.style, W, H, unit, Math.max(0, Math.min(1, a)) * endA);
    }
    drawLine(textOut, segs[si], t, s, o.style, W, H, unit, endA);
  }

  drawWatermark(ctx, t, W, H, s, unit);
}
