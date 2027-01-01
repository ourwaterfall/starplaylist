/**
 * riri v3 renderer: flat navy / mint colours swapping on every word (mint flickering), then the
 * user's background video; centred condensed lyrics popping in word by word; a vertical stretch
 * glitch at section starts; a small outlined ringed planet spinning flat under the text; an optional
 * watermark. Timing and layout rules live in riri3Style.ts (pure, tested).
 *
 * Cheap on budget phones: one fill or one video draw, a handful of fillText calls and a few strokes
 * per frame, no offscreen passes or filters.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { applyTextCase } from './lyrics';
import { flipPoseWith } from './opSymbolFlip';
import { finisherDrawText, finisherSymbol, finisherText, typingFinisherFor, typingSchedule, wordFinisherSettings, type TypingFinisher } from './wordFinisher';
import { syllableTimingKey } from './syllableTiming';
import { maskCurseWord, shouldBlurLyricWord } from './profanity';
import { ARIAL_NARROW_STACK, ARIAL_STACK, canvasFontReady } from './fonts';
import { sharedFont } from './fontCatalogue';
import { gifFrameAt, gifFramesFor, previewVideoFor } from './movingBackdrop';
import type { PreparedPhoto } from './photoBackdrop';
import {
  RIRI3_FPS,
  RIRI3_GLITCH_DROP,
  buildRiri3Plan,
  riri3BgLight,
  riri3Colors,
  riri3FlickerShade,
  riri3FontPx,
  riri3GlitchAt,
  riri3PhraseAt,
  riri3Place,
  riri3Rows,
  riri3Settings,
  riri3SymbolAngle,
  riri3SymbolRise,
  riri3VideoAt,
  riri3VisibleCount,
  riri3WatermarkOn,
  type Riri3Phrase,
  type Riri3Plan,
  type Riri3Settings,
} from './riri3Style';
import { withResolvedWatermark } from './watermarkCreator';
import { noteTikTokAnchor, tiktokWmSettings } from './tiktokWatermark';

export interface Riri3FrameInput {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  /** Lyric clock (timing offset applied). */
  timeSec: number;
  /** Media clock (for the looping background video). */
  mediaTimeSec?: number;
  lyrics: LyricLine[];
  style: LyricStyleConfig;
  durationSec: number;
  exporting?: boolean;
  isPlaying?: boolean;
  backdropVideo?: HTMLVideoElement | null;
  backdropImage?: HTMLImageElement | HTMLCanvasElement | null;
  backdropPhotos?: PreparedPhoto[] | null;
}

// ---- caches ---------------------------------------------------------------------------------------

let planCache: { lyrics: LyricLine[]; key: string; plan: Riri3Plan } | null = null;

function planFor(lyrics: LyricLine[], s: Riri3Settings, durationSec: number, style?: LyricStyleConfig): Riri3Plan {
  const fin = wordFinisherSettings(style);
  const sym = fin.mode === 'typing' ? finisherText(fin) : '';
  const steps = sym ? (text: string, start: number, end: number) => typingSchedule(text, start, end, sym, fin.keepMark)?.times.slice(1) ?? [] : undefined;
  const key = [sym, fin.keepMark, sym ? syllableTimingKey() : '', s.videoMode, s.colourLines, s.videoLines, s.maxWords, s.italicChance, s.seed, s.glitch, s.glitchFrames, s.glitchAfterGapSec, s.flipOnWords, s.idleFlipSec, s.wmEvery, Math.round(durationSec * 10)].join('|');
  if (planCache && planCache.lyrics === lyrics && planCache.key === key) return planCache.plan;
  const plan = buildRiri3Plan(lyrics, s, durationSec, steps);
  planCache = { lyrics, key, plan };
  return plan;
}

const widthCache = new Map<string, number>();
function measure(ctx: CanvasRenderingContext2D, font: string, text: string): number {
  const k = font + '\u0000' + text;
  let w = widthCache.get(k);
  if (w === undefined) {
    ctx.font = font;
    w = ctx.measureText(text).width;
    // never cache a fallback face's width (fonts still loading on a slow phone)
    if (canvasFontReady(font)) {
      if (widthCache.size > 4000) widthCache.clear();
      widthCache.set(k, w);
    }
  }
  return w;
}

function fontStack(s: Riri3Settings): string {
  if (s.font.startsWith('custom:')) return `"${s.font.slice(7).replace(/"/g, '')}", ${ARIAL_NARROW_STACK}`;
  // 2026-12-31 any face of the one shared list (fontCatalogue.ts); 'narrow' / 'arial' keep their own stacks
  const shared = sharedFont(s.font);
  if (shared) return shared.stack;
  return s.font === 'arial' ? ARIAL_STACK : ARIAL_NARROW_STACK;
}

function wordText(text: string, style: LyricStyleConfig): string {
  const cased = applyTextCase(text, style.textCase ?? 'none');
  return shouldBlurLyricWord(cased, style.blurProfanity !== false) ? maskCurseWord(cased) : cased;
}

function videoReady(v?: HTMLVideoElement | null): v is HTMLVideoElement {
  return Boolean(v && v.readyState >= 2 && v.videoWidth > 0 && v.videoHeight > 0);
}

function drawCover(ctx: CanvasRenderingContext2D, src: CanvasImageSource, sw: number, sh: number, W: number, H: number) {
  if (!(sw > 0 && sh > 0)) return;
  // cover (+1 px bleed): the frame is always filled
  const sc = Math.max((W + 2) / sw, (H + 2) / sh);
  const dw = sw * sc;
  const dh = sh * sc;
  ctx.drawImage(src, (W - dw) / 2, (H - dh) / 2, dw, dh);
}

/** Draws the background video (or picture) if there is one; false = nothing to draw. */
function drawVideoBackground(o: Riri3FrameInput, s: Riri3Settings): boolean {
  const { ctx, width: W, height: H } = o;
  const mt = o.mediaTimeSec ?? o.timeSec;
  let drew = false;
  try {
    if (s.bgMediaId && s.bgMediaKind === 'gif') {
      const g = gifFramesFor(s.bgMediaId);
      const f = g ? gifFrameAt(g, mt) : null;
      if (g && f) {
        drawCover(ctx, f, g.width, g.height, W, H);
        drew = true;
      }
    } else if (s.bgMediaId && s.bgMediaKind === 'video') {
      const v = o.exporting ? (videoReady(o.backdropVideo) ? o.backdropVideo : null) : previewVideoFor(s.bgMediaId, mt, Boolean(o.isPlaying));
      if (v) {
        drawCover(ctx, v, v.videoWidth, v.videoHeight, W, H);
        drew = true;
      }
    }
    if (!drew && videoReady(o.backdropVideo)) {
      drawCover(ctx, o.backdropVideo, o.backdropVideo.videoWidth, o.backdropVideo.videoHeight, W, H);
      drew = true;
    }
    if (!drew) {
      const ph = (o.backdropPhotos ?? []).find((p) => p && p.sharp && p.width > 0);
      if (ph) {
        drawCover(ctx, ph.sharp, ph.width, ph.height, W, H);
        drew = true;
      } else if (o.backdropImage) {
        const img = o.backdropImage as HTMLImageElement;
        const iw = img.naturalWidth || img.width;
        const ih = img.naturalHeight || img.height;
        if (iw > 0 && ih > 0) {
          drawCover(ctx, img, iw, ih, W, H);
          drew = true;
        }
      }
    }
  } catch {
    drew = false;
  }
  if (drew && s.videoDim > 0) {
    ctx.fillStyle = `rgba(0,0,0,${s.videoDim / 100})`;
    ctx.fillRect(0, 0, W, H);
  }
  return drew;
}

// ---- symbol ---------------------------------------------------------------------------------------

const TAU = Math.PI * 2;
// ringed planet, in planet radii (measured on the 6x crops)
const RING_O = { rx: 1.5, ry: 0.6 };
const RING_I = { rx: 1.25, ry: 0.39 };
const MOON = { x: 0.94, y: -0.27, r: 0.26 };

function clipOutside(ctx: CanvasRenderingContext2D, path: (c: CanvasRenderingContext2D) => void) {
  ctx.beginPath();
  ctx.rect(-50, -50, 100, 100);
  path(ctx);
  ctx.clip('evenodd');
}

function symbolStrokes(ctx: CanvasRenderingContext2D) {
  // everything sits outside the moon (the ring and planet pass behind it)
  ctx.save();
  clipOutside(ctx, (c) => c.arc(MOON.x, MOON.y, MOON.r, 0, TAU));
  // ring, back half (lower arcs): hidden behind the planet
  ctx.save();
  clipOutside(ctx, (c) => c.arc(0, 0, 1, 0, TAU));
  ctx.beginPath();
  ctx.ellipse(0, 0, RING_O.rx, RING_O.ry, 0, 0, Math.PI);
  ctx.moveTo(RING_I.rx, 0);
  ctx.ellipse(0, 0, RING_I.rx, RING_I.ry, 0, 0, Math.PI);
  ctx.stroke();
  ctx.restore();
  // planet + highlights, hidden under the front of the ring band
  ctx.save();
  clipOutside(ctx, (c) => {
    c.moveTo(-RING_O.rx, 0);
    c.ellipse(0, 0, RING_O.rx, RING_O.ry, 0, Math.PI, TAU);
    c.lineTo(RING_I.rx, 0);
    c.ellipse(0, 0, RING_I.rx, RING_I.ry, 0, TAU, Math.PI, true);
    c.closePath();
  });
  ctx.beginPath();
  ctx.arc(0, 0, 1, 0, TAU);
  ctx.stroke();
  const d = Math.PI / 180;
  ctx.beginPath();
  ctx.arc(0, 0, 0.76, 123 * d, 171 * d);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, 0.82, 79 * d, 99 * d);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, 0.84, 54 * d, 58 * d);
  ctx.stroke();
  ctx.restore();
  // ring, front half (upper arcs) over the planet
  ctx.beginPath();
  ctx.ellipse(0, 0, RING_O.rx, RING_O.ry, 0, Math.PI, TAU);
  ctx.moveTo(-RING_I.rx, 0);
  ctx.ellipse(0, 0, RING_I.rx, RING_I.ry, 0, Math.PI, TAU);
  ctx.stroke();
  ctx.restore();
  // moon
  ctx.beginPath();
  ctx.arc(MOON.x, MOON.y, MOON.r, 0, TAU);
  ctx.stroke();
}

/**
 * The planet symbol centred at (cx, cy), planet radius R px. On a light background the lines are
 * light with a dark outline (as measured), elsewhere plain light lines.
 */
export function drawRiri3Symbol(ctx: CanvasRenderingContext2D, cx: number, cy: number, R: number, angle: number, line: string, outline: string | null, lwPx: number, outlineK = 1, mirrored = false) {
  if (!(R > 0.5)) return;
  ctx.save();
  ctx.translate(cx, cy);
  // mirrored: x-scale -1 about its own centre (the moon swaps sides); scale(-1,1).rotate(-a) is the
  // mirrored planet at screen angle a
  if (mirrored) ctx.scale(-1, 1);
  ctx.rotate(mirrored ? -angle : angle);
  ctx.scale(R, R);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (outline) {
    ctx.strokeStyle = outline;
    ctx.lineWidth = (lwPx * (1.6 + 2.0 * outlineK)) / R;
    symbolStrokes(ctx);
  }
  ctx.strokeStyle = line;
  ctx.lineWidth = (outline ? lwPx * 1.6 : lwPx) / R;
  symbolStrokes(ctx);
  ctx.restore();
}

// ---- text -----------------------------------------------------------------------------------------

interface Layout {
  fonts: string[];
  widths: number[];
  texts: string[];
  rows: number[];
  space: number;
}

const layoutCache = new Map<string, Layout>();

function layoutFor(ctx: CanvasRenderingContext2D, p: Riri3Phrase, style: LyricStyleConfig, s: Riri3Settings, px: number, W: number): Layout {
  const stack = fontStack(s);
  const k = `${p.index}|${p.start}|${p.words.length}|${stack}|${px.toFixed(2)}|${s.textWidth}|${s.rowEm}|${W}|${style.textCase ?? ''}|${style.blurProfanity !== false}|${p.words.map((w) => w.text + (w.italic ? '/' : '')).join(' ')}`;
  const hit = layoutCache.get(k);
  if (hit) return hit;
  const xs = s.textWidth / 100;
  const fonts = p.words.map((w) => `${w.italic ? 'italic ' : ''}400 ${px}px ${stack}`);
  const texts = p.words.map((w) => wordText(w.text, style));
  const widths = texts.map((t, i) => measure(ctx, fonts[i], t) * xs);
  const space = measure(ctx, `400 ${px}px ${stack}`, ' ') * xs;
  const maxRow = Math.min(s.rowEm * px, W * 0.92);
  const rows = riri3Rows(widths, space, maxRow);
  const lay = { fonts, widths, texts, rows, space };
  if (fonts.every((f) => canvasFontReady(f))) {
    if (layoutCache.size > 300) layoutCache.clear();
    layoutCache.set(k, lay);
  }
  return lay;
}

/**
 * The finisher step a word draws at `t` when the plan spaced its steps (`steps`: when each of the
 * schedule's texts shows), through the same case / mask rules as finisherDrawText; null = the word
 * as laid out.
 */
function riri3StepText(raw: string, start: number, end: number, steps: number[], t: number, style: LyricStyleConfig, sym: string): string | null {
  const fin = wordFinisherSettings(style);
  const sched = typingSchedule(raw, start, end, sym, fin.keepMark);
  if (!sched || sched.texts.length !== steps.length) return null;
  let i = -1;
  for (let k = 0; k < steps.length; k++) if (t >= steps[k]) i = k;
  if (i < 0) return null;
  const at = steps[i] + 1e-9;
  const timed = (r: string, a: number, b: number, tt: number) => {
    void r; void a; void b; void tt;
    if (i === sched.texts.length - 1 && !fin.keepMark) return null;
    return sched.texts[i];
  };
  return finisherDrawText(timed, raw, start, end, at, (r) => wordText(r, style), sym);
}

/** What each word draws: the laid-out text, or the word finisher's step ("per-") in its slot. */
function drawnTexts(lay: Layout, p: Riri3Phrase, count: number, t: number, style: LyricStyleConfig, fin: TypingFinisher | null): string[] {
  if (!fin) return lay.texts;
  const sym = finisherSymbol(style);
  let out: string[] | null = null;
  for (let i = 0; i < Math.min(count, p.words.length); i++) {
    const w = p.words[i];
    const shown = w.steps ? riri3StepText(w.text, w.start, w.end ?? Number.NaN, w.steps, t, style, sym) : finisherDrawText(fin, w.text, w.start, w.end ?? Number.NaN, t, (r) => wordText(r, style), sym);
    if (shown == null) continue;
    if (!out) out = lay.texts.slice();
    out[i] = shown;
  }
  return out ?? lay.texts;
}

function drawWords(ctx: CanvasRenderingContext2D, lay: Layout, count: number, s: Riri3Settings, px: number, cx: number, cy: number, color: string, outline: string, texts: string[] = lay.texts): number {
  const pitch = (px * s.lineGap) / 100;
  const capH = px * 0.688;
  const pos = riri3Place(lay.widths, lay.rows, count, lay.space, pitch, capH, cx, cy);
  const xs = s.textWidth / 100;
  const lw = (0.036 * px * s.outline) / 100;
  ctx.fillStyle = color;
  ctx.strokeStyle = outline;
  ctx.lineJoin = 'round';
  ctx.lineWidth = lw;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  let lastBaseline = cy;
  for (let i = 0; i < pos.length; i++) {
    ctx.font = lay.fonts[i];
    ctx.save();
    ctx.translate(pos[i].x, pos[i].y);
    ctx.scale(xs, 1);
    // left-aligned at the finished word's slot: a finisher step ("per-") never moves its neighbours
    if (lw > 0.05) ctx.strokeText(texts[i], 0, 0);
    ctx.fillText(texts[i], 0, 0);
    ctx.restore();
    lastBaseline = pos[i].y;
  }
  return lastBaseline;
}

// ---- frame ----------------------------------------------------------------------------------------

export function renderRiri3Frame(o: Riri3FrameInput): void {
  const { ctx, width: W, height: H, style } = o;
  const t = Number.isFinite(o.timeSec) ? o.timeSec : 0;
  const s = withResolvedWatermark(riri3Settings(style), style);
  const col = riri3Colors(s);
  const plan = planFor(o.lyrics, s, o.durationSec || 0, style);
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = 'none';

  // 1) background: the video section, else the flat colours
  let light = riri3BgLight(plan, s, t);
  let onVideo = false;
  if (riri3VideoAt(plan, s, t)) onVideo = drawVideoBackground(o, s);
  const bgFill = light ? (s.flicker && riri3FlickerShade(t) ? col.light2 : col.light) : col.dark;
  if (!onVideo) {
    ctx.fillStyle = bgFill;
    ctx.fillRect(0, 0, W, H);
  } else light = false;
  const textCol = light ? col.textOnLight : col.textOnDark;

  // 2) lyrics
  const px = riri3FontPx(s, W, H);
  const cx = (W * s.textX) / 100;
  const cy = (H * s.textY) / 100;
  const idx = riri3PhraseAt(plan, t);
  if (idx >= 0) {
    const p = plan.phrases[idx];
    const lay = layoutFor(ctx, p, style, s, px, W);
    const count = riri3VisibleCount(p, t);
    // word finisher ("typing"): rows are laid out with the finished words, only the drawn text changes
    const texts = drawnTexts(lay, p, count, t, style, typingFinisherFor(style));
    const g = riri3GlitchAt(plan, s, idx, t);
    // TikTok watermark: the box of the words on screen NOW (rows re-centre as words land, so it
    // follows them), reported under the transform the words are drawn with (the glitch's squash)
    const tiktok = () => {
      const pitch = (px * s.lineGap) / 100;
      const capH = px * 0.688;
      const n = Math.max(1, Math.min(count, lay.widths.length));
      const vis = riri3Place(lay.widths, lay.rows, n, lay.space, pitch, capH, cx, cy);
      if (!vis.length) return;
      let x0 = Infinity;
      let x1 = -Infinity;
      for (let i = 0; i < vis.length; i++) {
        x0 = Math.min(x0, vis[i].x);
        x1 = Math.max(x1, vis[i].x + lay.widths[i]);
      }
      const lastY = vis[vis.length - 1].y;
      const second = lay.rows.indexOf(1);
      noteTikTokAnchor(ctx, {
        x: x0,
        y: vis[0].y,
        cap: capH,
        screen: p.index,
        start: p.start,
        end: p.until,
        ...(second >= 0 && second < n ? { nextTop: vis[0].y + pitch - capH } : {}),
        box: { x0, y0: vis[0].y - capH * 1.08, x1, y1: lastY + px * 0.2 },
      });
    };
    // entry frame 0: the new text already has the next background's colour (the cut lands a frame later)
    let color = textCol;
    if (g.active && p.glitchIn && t < p.start + 1 / RIRI3_FPS) {
      const nextLight = riri3BgLight(plan, s, p.start + 1 / RIRI3_FPS);
      color = p.video ? col.textOnDark : nextLight ? col.textOnLight : col.textOnDark;
    }
    let lastBaseline = cy;
    if (g.active) {
      if (g.ghost) drawWords(ctx, lay, count, s, px, cx, cy, color, col.textOnLight, texts);
      ctx.save();
      ctx.translate(cx, cy + RIRI3_GLITCH_DROP * H);
      ctx.scale(g.sx, g.sy);
      ctx.translate(-cx, -cy);
      tiktok();
      drawWords(ctx, lay, count, s, px, cx, cy, color, col.textOnLight, texts);
      ctx.restore();
    } else {
      // optional one-frame ghost of the previous layout (the reference's cut overlap)
      if (s.ghostFrame && count > 1 && t < p.words[count - 1].start + 1 / RIRI3_FPS) {
        drawWords(ctx, lay, count - 1, s, px, cx, cy, color, col.textOnLight, texts);
      }
      tiktok();
      lastBaseline = drawWords(ctx, lay, count, s, px, cx, cy, color, col.textOnLight, texts);
      // the style's own plain handle is the same element as the TikTok stamp: only one of them shows
      if (!tiktokWmSettings(style).enabled && riri3WatermarkOn(p, s, t)) {
        const wpx = Math.max(5, 0.036 * Math.min(W, H) * (s.wmSize / 100));
        ctx.font = `400 ${wpx}px ${fontStack(s)}`;
        ctx.textAlign = 'center';
        ctx.fillStyle = color;
        ctx.save();
        ctx.translate(cx, lastBaseline + 0.61 * px);
        ctx.scale(s.textWidth / 100, 1);
        if (s.outline > 0) {
          ctx.strokeStyle = col.textOnLight;
          ctx.lineJoin = 'round';
          ctx.lineWidth = (0.036 * wpx * s.outline) / 100;
          ctx.strokeText(s.wmText.trim(), 0, 0);
        }
        ctx.fillText(s.wmText.trim(), 0, 0);
        ctx.restore();
      }
    }
  }

  // 3) the spinning planet
  if (s.symbol) {
    const k = s.symbolSize / 100;
    const short = Math.min(W, H);
    const R = 0.0354 * short * k;
    const lw = Math.max(0.8, 0.0019 * short * Math.sqrt(k));
    const y = (H * s.symbolY) / 100 + riri3SymbolRise(s, t) * H;
    // dark outline always (it only shows on the light colour, like the reference: there the lines
    // read as double dark lines with the background colour between them)
    // 'Mirror symbols on each step' (default on): the planet flips left-right on every word and
    // word-finisher step ("per-" -> "perfect~" -> "perfection"), its spin carrying on (opSymbolFlip.ts)
    const pose = s.mirrorOnSteps ? flipPoseWith(plan.mirrors ?? [], t, (x) => riri3SymbolAngle(s, x), true, Math.PI * 2) : { phi: riri3SymbolAngle(s, t), count: 0 };
    drawRiri3Symbol(ctx, W / 2, y, R, pose.phi, light && s.outline > 0 ? bgFill : s.symbolColor, s.outline > 0 ? col.textOnLight : null, lw, s.outline / 100, pose.count % 2 === 1);
  }
  ctx.restore();
}
