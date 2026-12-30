/**
 * ilham v3 renderer: centred Arial Narrow lines over the user's video as it is (or a flat very
 * dark blue-black). Each word types in whole in its final place, light cyan that brightens to
 * white in 0.15 s; the line floats and settles on every line; a small grey handle sits at the
 * bottom centre. The letters carry the style's Deep glow (applied in canvasRenderer.ts on the text
 * layer only). Rules and measurements live in ilhamV3Style.ts (pure,
 * tested).
 *
 * Everything is a function of the lyric clock (no state between frames), so the preview and the
 * export draw the same frame.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { maskCurseWord, shouldBlurLyricWord } from './profanity';
import { canvasFontReady } from './fonts';
import { withResolvedWatermark } from './watermarkCreator';
import {
  ILHAM_V3_GEOM,
  ilhamV3ActiveMix,
  ilhamV3Case,
  ilhamV3ClipFade,
  ilhamV3Face,
  ilhamV3Float,
  ilhamV3LineAlpha,
  ilhamV3LineAt,
  ilhamV3Settings,
  ilhamV3Unit,
  ilhamV3WordAt,
  ilhamV3WordDur,
  planIlhamV3,
  type IlhamV3Face,
  type IlhamV3Line,
  type IlhamV3Settings,
} from './ilhamV3Style';

export interface IlhamV3FrameInput {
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

let settingsCache: { src: unknown; s: IlhamV3Settings } | null = null;
function settingsFor(style: LyricStyleConfig): IlhamV3Settings {
  if (settingsCache && settingsCache.src === style.ilhamV3 && style.ilhamV3) return settingsCache.s;
  const s = withResolvedWatermark(ilhamV3Settings(style), style);
  settingsCache = { src: style.ilhamV3, s };
  return s;
}

let planCache: { lyrics: LyricLine[]; key: string; plan: IlhamV3Line[] } | null = null;
function planFor(lyrics: LyricLine[], s: IlhamV3Settings, durationSec: number): IlhamV3Line[] {
  const key = [s.holdSec, s.fadeOutSec, Math.round(durationSec * 10)].join('|');
  if (planCache && planCache.lyrics === lyrics && planCache.key === key) return planCache.plan;
  const plan = planIlhamV3(lyrics, s, durationSec);
  planCache = { lyrics, key, plan };
  return plan;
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
function ascRatio(ctx: Ctx, f: IlhamV3Face): number {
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
const fontStr = (f: IlhamV3Face, px: number) => `${f.weight} ${px.toFixed(3)}px ${f.family}`;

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

// ---- background ----------------------------------------------------------------------------------------

/** Flat background colour with no video (very dark blue-black). */
const BG_FLAT: Rgb = [5, 7, 10];

function videoReady(v?: HTMLVideoElement | null): v is HTMLVideoElement {
  return !!v && v.readyState >= 2 && v.videoWidth > 0;
}

function drawCover(ctx: Ctx, src: CanvasImageSource, sw: number, sh: number, W: number, H: number) {
  const k = Math.max(W / sw, H / sh);
  const w = sw * k;
  const h = sh * k;
  ctx.drawImage(src, (W - w) / 2, (H - h) / 2, w, h);
}

/**
 * The night-drive grade: the video darkened, greyed, tinted dark blue-grey, contrast pushed (crushed
 * blacks) and a strong vignette; without a video, flat very dark blue-black.
 */
function drawBackground(ctx: Ctx, W: number, H: number, s: IlhamV3Settings, o: IlhamV3FrameInput, unit: number) {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = css(BG_FLAT);
  ctx.fillRect(0, 0, W, H);
  const v = o.backdropVideo;
  const img = o.backdropImage;
  let src: { el: CanvasImageSource; w: number; h: number } | null = null;
  if (videoReady(v)) src = { el: v, w: v.videoWidth, h: v.videoHeight };
  else if (img && (img as HTMLImageElement).width > 0) src = { el: img, w: (img as HTMLImageElement).width, h: (img as HTMLImageElement).height };
  const tint = rgb(s.bgTintColor);
  if (src) {
    const canFilter = typeof ctx.filter === 'string';
    const blur = s.bgBlur * unit;
    const bright = Math.max(0.05, 1 - (s.bgDim / 100) * 0.85);
    if (canFilter) {
      ctx.filter = `${blur > 0.2 ? `blur(${blur.toFixed(1)}px) ` : ''}grayscale(${s.bgDesat}%) contrast(${s.bgContrast}%) brightness(${bright.toFixed(3)})`;
    }
    if (blur > 0.2) {
      const pad = blur * 2;
      ctx.save();
      ctx.translate(W / 2, H / 2);
      ctx.scale((W + pad * 2) / W, (H + pad * 2) / H);
      ctx.translate(-W / 2, -H / 2);
      drawCover(ctx, src.el, src.w, src.h, W, H);
      ctx.restore();
    } else drawCover(ctx, src.el, src.w, src.h, W, H);
    if (canFilter) ctx.filter = 'none';
    else {
      // no canvas filter: grey it, then darken with a black wash
      ctx.globalCompositeOperation = 'saturation';
      ctx.fillStyle = css([128, 128, 128], s.bgDesat / 100);
      ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = css([0, 0, 0], (s.bgDim / 100) * 0.85);
      ctx.fillRect(0, 0, W, H);
    }
    if (s.bgTint > 0) {
      // the tint colour's hue and saturation, the video keeps its light (blue-grey night)
      ctx.globalCompositeOperation = 'color';
      ctx.fillStyle = css(tint, s.bgTint / 100);
      ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'source-over';
    }
  }
  if (s.vignette > 0) {
    const vg = ctx.createRadialGradient(W * 0.5, H * 0.5, Math.min(W, H) * 0.3, W * 0.5, H * 0.5, Math.hypot(W, H) * 0.56);
    vg.addColorStop(0, css([0, 0, 0], 0));
    vg.addColorStop(1, css([0, 0, 0], 0.92 * (s.vignette / 100)));
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);
  }
  ctx.restore();
}

// ---- text layout -----------------------------------------------------------------------------------------

interface LineLayout {
  key: string;
  words: string[];
  em: number;
  spacing: number;
  space: number;
  asc: number;
  font: string;
  face: IlhamV3Face;
  /** x of each word's left edge from the line's left edge. */
  xs: number[];
  width: number;
}

let layoutCache: { line: IlhamV3Line | null; key: string; L: LineLayout } | null = null;

function lineLayout(ctx: Ctx, line: IlhamV3Line, s: IlhamV3Settings, style: LyricStyleConfig, W: number, H: number): LineLayout {
  const unit = ilhamV3Unit(W, H);
  const face = ilhamV3Face(s.font);
  const key = [W, H, s.font, s.textSize, s.letterSpacing, s.textCase, style.blurProfanity !== false].join('|');
  if (layoutCache && layoutCache.line === line && layoutCache.key === key) return layoutCache.L;
  const words = line.words.map((w) => clean(ilhamV3Case(w.text, s.textCase), style));
  let em = ILHAM_V3_GEOM.em * unit * (s.textSize / 100);
  const fit = (emPx: number) => {
    const font = fontStr(face, emPx);
    const spacing = (s.letterSpacing / 100) * emPx;
    const widths = words.map((w) => measure(ctx, font, w, spacing));
    const space = measure(ctx, font, ' ', spacing);
    const xs: number[] = [];
    let x = 0;
    for (let i = 0; i < widths.length; i++) {
      if (i) x += space;
      xs.push(x);
      x += widths[i];
    }
    return { font, spacing, space, xs, width: x };
  };
  let m = fit(em);
  // a line wider than the frame shrinks to fit
  const maxW = W * ILHAM_V3_GEOM.maxLineW;
  if (m.width > maxW && m.width > 0) {
    em *= maxW / m.width;
    m = fit(em);
  }
  const asc = ascRatio(ctx, face) * em;
  const L: LineLayout = { key, words, em, spacing: m.spacing, space: m.space, asc, font: m.font, face, xs: m.xs, width: m.width };
  layoutCache = { line, key, L };
  return L;
}

// ---- drawing ---------------------------------------------------------------------------------------------

/** One word at (x, baseline y) with an optional glow (canvas shadow, offset 0) and shadow. */
function drawWord(c: Ctx, text: string, x: number, y: number, L: LineLayout, fill: string, alpha: number, glow: { color: string; blur: number } | null, shadow: { color: string; blur: number } | null) {
  if (!text || alpha <= 0.002) return;
  c.save();
  c.globalAlpha = alpha;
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
    c.fillText(text, x, y);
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
  c.fillText(text, x, y);
  c.restore();
}

function drawLine(out: Ctx, line: IlhamV3Line, t: number, s: IlhamV3Settings, style: LyricStyleConfig, W: number, H: number, unit: number) {
  const L = lineLayout(out, line, s, style, W, H);
  const cx = (s.textX / 100) * W;
  const cy = (s.textY / 100) * H;
  // per-line float: a damped swing that restarts on every line
  const f = ilhamV3Float(s, t - line.start);
  const x0 = cx - L.width / 2 + f.x * unit;
  const base = cy + L.asc / 2 + f.y * unit;
  const alphaLine = ilhamV3LineAlpha(s, line, t);
  if (alphaLine <= 0) return;

  const ink = '#FFFFFF';
  const active = rgb(s.activeColor);
  const glowOn = s.glow > 0;
  const blur = L.em * 0.16 * (s.glowSize / 100);
  const glowWhite = glowOn ? { color: css([255, 255, 255], Math.min(1, 0.26 * (s.glow / 30))), blur } : null;
  const glowActive = glowOn ? { color: css(active, Math.min(1, 0.26 * (s.glow / 30) * (1 + s.activeGlow / 100))), blur } : null;
  const shadow = s.shadow > 0 ? { color: css([0, 0, 0], 0.85 * (s.shadow / 100)), blur: L.em * 0.12 } : null;

  // which words are on screen at t: everything from the first word whose start has come
  const shown: Array<{ i: number; dt: number; dur: number; st: ReturnType<typeof ilhamV3WordAt> }> = [];
  for (let i = 0; i < line.words.length; i++) {
    const dt = t - line.words[i].start;
    if (dt < 0) break;
    const dur = ilhamV3WordDur(s, line.words[i]);
    const st = s.typeOn ? ilhamV3WordAt(s, dt, dur) : { alpha: 1, cyan: 0, white: 1 };
    if (st.alpha > 0) shown.push({ i, dt, dur, st });
  }
  if (!shown.length) return;

  out.save();
  out.setTransform(1, 0, 0, 1, 0, 0);
  // settled words first (white), then the active word (cyan) on top
  for (const w of shown) {
    if (w.st.white <= 0) continue;
    drawWord(out, L.words[w.i], x0 + L.xs[w.i], base, L, ink, w.st.white * alphaLine, glowWhite, shadow);
  }
  for (const w of shown) {
    if (w.st.cyan <= 0) continue;
    const m = s.typeOn ? ilhamV3ActiveMix(s, w.dt, w.dur) : { b: 1, w: 0 };
    // dim cyan that brightens to full while white is mixed in (white by the end of the hold)
    const col: Rgb = [active[0] * m.b + 255 * m.w, active[1] * m.b + 255 * m.w, active[2] * m.b + 255 * m.w];
    drawWord(out, L.words[w.i], x0 + L.xs[w.i], base, L, css(col), w.st.cyan * alphaLine, glowActive, shadow);
  }
  out.restore();
}

function drawWatermark(ctx: Ctx, W: number, H: number, s: IlhamV3Settings, unit: number, alpha: number) {
  const text = s.wmText.trim();
  if (!s.wmShow || !text || alpha <= 0) return;
  const em = ILHAM_V3_GEOM.wmEm * unit * (s.wmSize / 100);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = (s.wmOpacity / 100) * alpha;
  ctx.font = `400 ${em.toFixed(2)}px "Arial Narrow", "ArialNarrow", "Liberation Sans Narrow", "Helvetica Neue Condensed", "Nimbus Sans Narrow", Arial, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(text, W / 2, (s.wmY / 100) * H);
  ctx.restore();
}

// ---- frame -----------------------------------------------------------------------------------------------

export function renderIlhamV3Frame(o: IlhamV3FrameInput): void {
  const { ctx, width: W, height: H } = o;
  const t = Math.max(0, o.timeSec);
  const s = settingsFor(o.style);
  const unit = ilhamV3Unit(W, H);

  drawBackground(ctx as Ctx, W, H, s, o, unit);

  const textOut = (o.textCtx ?? ctx) as Ctx;
  const plan = planFor(o.lyrics || [], s, o.durationSec);
  const li = ilhamV3LineAt(plan, t);
  if (li >= 0) drawLine(textOut, plan[li], t, s, o.style, W, H, unit);

  drawWatermark(ctx as Ctx, W, H, s, unit, 1);

  // export: fade in from black at the start and to black at the end, like the reference clip
  if (o.exporting) {
    const edge = ilhamV3ClipFade(s, t, o.durationSec);
    if (edge < 1) {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.fillStyle = css([0, 0, 0], 1 - edge);
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
      if (o.textCtx) {
        // the lyrics layer fades with the frame
        o.textCtx.save();
        o.textCtx.setTransform(1, 0, 0, 1, 0, 0);
        o.textCtx.globalAlpha = 1;
        o.textCtx.globalCompositeOperation = 'destination-out';
        o.textCtx.fillStyle = css([0, 0, 0], 1 - edge);
        o.textCtx.fillRect(0, 0, W, H);
        o.textCtx.restore();
      }
    }
  }
}
