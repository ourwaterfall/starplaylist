/**
 * ourplaylist v1 renderer: switching black & white background clips, the grey-white wash + huge
 * difference-blended first word, word-by-word type reveal (steady size, no pop by default), the
 * instant last-word grow, text partly inverted against the picture (difference blend), a soft glow,
 * the end fade. All timing comes from ourplaylistStyle.ts (pure, tested).
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { applyTextCase } from './lyrics';
import { formatCanvasFontStack } from './fonts';
import { drawStyleWatermark } from './watermark';
import { maskCurseWord, shouldBlurLyricWord } from './profanity';
import {
  OUR_ASCENDER_EM,
  OUR_FLASH_BASELINE,
  OUR_FLASH_DESC_LIFT,
  OUR_FLASH_HEM,
  OUR_FLASH_VEM,
  OUR_TEXT_VEM,
  bgAt,
  OUR_PREVIEW_FPS,
  ourEndFadeAlpha,
  ourStrobeAlpha,
  ourStrobeCatchUp,
  ourStrobeEvents,
  ourStrobePlan,
  type OurStrobeMemo,
  type OurStrobePlan,
  buildBgSchedule,
  clipListKey,
  fadeAlpha,
  flashCatchUp,
  growFactors,
  OUR_BIG_FONT_REFERENCE,
  isLegacyOurplaylist,
  lineWords,
  ourDecoIndex,
  ourGhostState,
  ourTextState,
  ourUnit,
  ourplaylistSettings,
  popScale,
  type OurBgSegment,
  type OurFlashMemo,
  type OurTextState,
  type OurplaylistSettings,
} from './ourplaylistStyle';
import { drawableSize, registry, type Drawable } from './ourplaylistMedia';
import { drawCornerDecos, opBigFace, opLineFace } from './ourplaylistDecor';
import { ShadowSpriteCache, buildShadowSprite, drawShadowSprite, resolveTextShadow, type ResolvedTextShadow } from './textShadow';
import { finisherStepTimes } from './wordFinisher';

export interface OurplaylistFrameInput {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  /** Lyric time (timing offset applied). */
  timeSec: number;
  lyrics: LyricLine[];
  style: LyricStyleConfig;
  durationSec: number;
  bpm?: number;
  isPlaying: boolean;
  exporting: boolean;
  /** Export only: the decoded frame of the video clip on screen (undefined = use the preview registry). */
  clipFrame?: Drawable | null;
  /** Fallbacks when no clip is added: the project's own video, or an image backdrop. */
  fallbackVideo?: HTMLVideoElement | null;
  fallbackImage?: HTMLImageElement | HTMLCanvasElement | null;
  /** Song beats (black flash On beat / Continuous synced to beat); null = fixed grid. */
  beats?: number[] | null;
  /** Frame rate the black flash snaps to: the export's fps; preview = OUR_PREVIEW_FPS. */
  fps?: number;
  /** Timing offset in s (lyric time + shift = video time), so flash frames follow the video's frames. */
  shiftSec?: number;
}

// ---- black flash plan cache ------------------------------------------------------------------------

const strobeCache = new WeakMap<LyricLine[], { key: string; plan: OurStrobePlan }>();
function beatsKey(b: number[] | null | undefined): string {
  if (!b || !b.length) return '-';
  return `${b.length}:${b[0]}:${b[b.length >> 1]}:${b[b.length - 1]}`;
}
export function ourStrobePlanFor(lines: LyricLine[], s: OurplaylistSettings, durationSec: number, fps: number, shiftSec: number, beats: number[] | null): OurStrobePlan {
  const usesBeats = s.blackWhen === 'beat' || (s.blackWhen === 'continuous' && s.blackSync);
  const key = [s.blackOn, s.blackWhen, s.blackRate, s.blackSync, s.blackFrames, s.blackIntensity, s.endFadeSec, s.flashOn, s.flashMs, s.firstLinePlain, durationSec.toFixed(3), fps, shiftSec, usesBeats ? beatsKey(beats) : ''].join('/');
  const hit = strobeCache.get(lines);
  if (hit && hit.key === key) return hit.plan;
  const plan = ourStrobePlan(ourStrobeEvents(lines, s, durationSec, beats), s, fps, shiftSec);
  strobeCache.set(lines, { key, plan });
  return plan;
}

// ---- schedule cache ------------------------------------------------------------------------------

const scheduleCache = new WeakMap<LyricLine[], { key: string; segs: OurBgSegment[] }>();

export function ourSchedule(lines: LyricLine[], s: OurplaylistSettings, durationSec: number, bpm = 0): OurBgSegment[] {
  const key = [
    clipListKey(s.clips),
    s.switchMode,
    s.switchEvery,
    s.switchInterval,
    s.switchBpm,
    s.switchBeats,
    s.cutPoints.join(','),
    s.clipOrder,
    Math.round(durationSec * 10),
    bpm,
  ].join('/');
  const hit = scheduleCache.get(lines);
  if (hit && hit.key === key) return hit.segs;
  const segs = buildBgSchedule(lines, s, durationSec, bpm);
  scheduleCache.set(lines, { key, segs });
  return segs;
}

// ---- background ----------------------------------------------------------------------------------

let lastPreviewBg: { drawable: Drawable; key: string } | null = null;
let filterOk: boolean | null = null;
function canFilter(ctx: CanvasRenderingContext2D): boolean {
  if (filterOk !== null) return filterOk;
  try {
    const prev = ctx.filter;
    ctx.filter = 'contrast(1.1)';
    filterOk = ctx.filter === 'contrast(1.1)';
    ctx.filter = prev;
  } catch {
    filterOk = false;
  }
  return filterOk;
}

/** Cover fit: the source always fills the whole frame (never shows an edge). */
export function coverRect(sw: number, sh: number, W: number, H: number): { x: number; y: number; w: number; h: number } {
  const k = Math.max(W / Math.max(1, sw), H / Math.max(1, sh)) * 1.002;
  const w = sw * k;
  const h = sh * k;
  return { x: (W - w) / 2, y: (H - h) / 2, w, h };
}

function drawBackground(i: OurplaylistFrameInput, s: OurplaylistSettings): void {
  const { ctx, width: W, height: H } = i;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);

  let src: Drawable | null = null;
  let key = '';
  const segs = ourSchedule(i.lyrics, s, i.durationSec, i.bpm ?? 0);
  const at = bgAt(segs, s.clips, i.timeSec);
  if (at) {
    const clip = s.clips[at.clip];
    key = clip.id;
    if (i.exporting && clip.kind === 'video' && i.clipFrame !== undefined) src = i.clipFrame ?? registry.poster(clip.id);
    else if (clip.kind === 'photo') {
      registry.sync([clip]);
      src = (registry.photo(clip.id)?.sharp as Drawable) ?? null;
    } else {
      // realtime export fallback (no decoded frame handed in) plays the clips like the preview
      src = registry.frame(clip, at.clipTime, i.exporting ? true : i.isPlaying);
    }
    if (!i.exporting) {
      // keep the next clip seeked and ready a little before its cut
      const next = segs[at.seg + 1];
      if (next && next.start - i.timeSec < 1.5) {
        const nc = s.clips[next.clip];
        if (nc && nc.id !== clip.id) registry.prefetch(nc, next.clipStart);
      }
      registry.pauseAll(clip.id);
    }
  } else if (i.fallbackVideo && i.fallbackVideo.readyState >= 2 && i.fallbackVideo.videoWidth > 0) {
    src = i.fallbackVideo;
    key = 'fallback-video';
  } else if (i.fallbackImage) {
    src = i.fallbackImage as Drawable;
    key = 'fallback-image';
  }
  // Never flash black while a clip is still loading: keep the previous picture (preview only).
  if (!src && !i.exporting && lastPreviewBg && s.clips.length) src = lastPreviewBg.drawable;
  if (src && !i.exporting && key) lastPreviewBg = { drawable: src, key };

  const { w: sw, h: sh } = drawableSize(src);
  if (src && sw > 0 && sh > 0) {
    const r = coverRect(sw, sh, W, H);
    const scale = H / 720;
    const filters: string[] = [];
    if (s.contrast !== 100) filters.push(`contrast(${(s.contrast / 100).toFixed(3)})`);
    if (s.bgBlur > 0) filters.push(`blur(${(s.bgBlur * scale).toFixed(2)}px)`);
    const useFilter = filters.length > 0 && canFilter(ctx);
    if (useFilter) ctx.filter = filters.join(' ');
    try {
      ctx.drawImage(src, r.x, r.y, r.w, r.h);
    } catch {
      // a video element that lost its frame: leave black
    }
    if (useFilter) ctx.filter = 'none';
  } else {
    // nothing to show yet: a dark night-grey gradient, never pure black
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#1c1c1c');
    g.addColorStop(1, '#070707');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }

  // Grade: saturation (0 = black & white) with one cheap blend fill, brightness with a black / white fill.
  if (s.saturation < 100) {
    ctx.save();
    ctx.globalCompositeOperation = 'saturation';
    ctx.globalAlpha = 1 - s.saturation / 100;
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }
  if (s.brightness < 100) {
    ctx.fillStyle = `rgba(0,0,0,${(1 - s.brightness / 100).toFixed(3)})`;
    ctx.fillRect(0, 0, W, H);
  } else if (s.brightness > 100) {
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    ctx.fillStyle = `rgba(255,255,255,${((s.brightness - 100) / 100).toFixed(3)})`;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }
  if (s.vignette > 0) {
    const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.25, W / 2, H / 2, Math.hypot(W, H) / 2);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, `rgba(0,0,0,${(s.vignette / 100).toFixed(3)})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }
}


// ---- text ----------------------------------------------------------------------------------------

function rgba(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
}

interface TextCtx {
  ctx: CanvasRenderingContext2D;
  W: number;
  H: number;
  s: OurplaylistSettings;
  font: string;
  /** The Font picker's face (Arial Narrow by default): the reference huge first word. */
  styleFont: { stack: string; weight: number };
  vEm: number;
  fitK: number;
  cy: number;
  words: Array<{ text: string; start: number }>;
  /** The line's first word as the huge flash word draws it (its own case rule). */
  flashText: string;
  glowPx: number;
  /** Text shadow for the lines in pixels (null = none). */
  shadow: ResolvedTextShadow | null;
}

const lineShadowCache = new ShadowSpriteCache(8);

// ---- text layer -----------------------------------------------------------------------------------

let layerCanvas: HTMLCanvasElement | OffscreenCanvas | null = null;
function textLayer(W: number, H: number): CanvasRenderingContext2D | null {
  try {
    if (!layerCanvas) {
      layerCanvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(W, H) : document.createElement('canvas');
    }
    if (layerCanvas.width !== W) layerCanvas.width = W;
    if (layerCanvas.height !== H) layerCanvas.height = H;
    const c = layerCanvas.getContext('2d') as CanvasRenderingContext2D | null;
    if (!c) return null;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalCompositeOperation = 'source-over';
    c.globalAlpha = 1;
    c.clearRect(0, 0, W, H);
    return c;
  } catch {
    return null;
  }
}

/**
 * Composites a finished text layer (the glyphs, already in the text colour) onto the frame:
 * 1. difference pass at full strength (white text inverts the picture under it, as the reference),
 * 2. the soft glow (shadow only, so it never doubles the glyphs),
 * 3. plain text at (1 - invert) on top.
 * Result inside the glyphs = invert x |text - picture| + (1 - invert) x text. Drawing the whole
 * line as ONE layer keeps overlapping glyphs from inverting each other. With Invert 0 and no glow
 * (the default) the line is drawn straight onto the frame: plain white, no extra full-frame pass.
 */
function compositeTextLayer(ctx: CanvasRenderingContext2D, layer: CanvasImageSource, W: number, H: number, invert: number, glowPx: number, glowColor: string, glowAmt: number): void {
  const inv = Math.max(0, Math.min(1, invert));
  if (inv > 0.001) {
    ctx.save();
    ctx.globalCompositeOperation = 'difference';
    ctx.drawImage(layer, 0, 0, W, H);
    ctx.restore();
  }
  if (glowPx > 0.5 && glowAmt > 0.01) {
    const OFF = 30000;
    ctx.save();
    ctx.shadowOffsetX = OFF;
    ctx.shadowOffsetY = 0;
    ctx.shadowColor = rgba(glowColor, glowAmt * 0.4);
    ctx.shadowBlur = glowPx * 2.4;
    ctx.drawImage(layer, -OFF, 0, W, H);
    ctx.shadowColor = rgba(glowColor, glowAmt * 0.8);
    ctx.shadowBlur = glowPx;
    ctx.drawImage(layer, -OFF, 0, W, H);
    ctx.restore();
  }
  if (inv < 0.999) {
    ctx.save();
    ctx.globalAlpha = 1 - inv;
    ctx.drawImage(layer, 0, 0, W, H);
    ctx.restore();
  }
}

/**
 * Title Case that also works on lyrics typed in CAPITALS ("BREAK" -> "Break", "don't" -> "Don't"):
 * lower case, then a capital at the start of each word / after a hyphen, slash or opening mark.
 */
export function ourTitleCase(t: string): string {
  return t.toLowerCase().replace(/(^|[\s\-/(\["“‘¿¡])(\p{L})/gu, (_m, p: string, c: string) => p + c.toUpperCase());
}

/** A lyric word as drawn: the style's own case (OurplaylistSettings.textCase), then the censor. */
export function ourDisplayWord(t: string, style: Pick<LyricStyleConfig, 'blurProfanity'>, s: Pick<OurplaylistSettings, 'textCase'>): string {
  const cased = s.textCase === 'title' ? ourTitleCase(t) : applyTextCase(t, s.textCase);
  return shouldBlurLyricWord(cased, style.blurProfanity !== false) ? maskCurseWord(cased) : cased;
}

/** The huge flash word: the lines' case when flashFollowsCase, else CAPITALS (the reference). */
export function ourFlashWord(t: string, style: Pick<LyricStyleConfig, 'blurProfanity'>, s: Pick<OurplaylistSettings, 'textCase' | 'flashFollowsCase'>): string {
  return ourDisplayWord(t, style, { textCase: s.flashFollowsCase ? s.textCase : 'upper' });
}
const displayWord = ourDisplayWord;

/**
 * Returns the ink box of the line drawn (for the watermark). Every word of a line is drawn at the
 * same size and full brightness, appearing instantly; the only size change is the instant last-word
 * grow (as the reference). The optional pop (off by default) is the only animated scale.
 * Layout 'recentre' centres the words shown so far (reference); 'fixed' puts every word where the
 * full line puts it, so nothing already on screen moves when the next word comes in.
 */
function drawLineState(tc: TextCtx, st: OurTextState, alpha: number, t: number, withPop: boolean, revealFade: boolean): { left: number; right: number; top: number; bottom: number } | null {
  const { W, H, s, font, vEm, cy } = tc;
  const n = Math.min(st.visible, tc.words.length);
  if (n <= 0 || alpha <= 0.003) return null;
  const glowOn = s.glowOn && s.glowIntensity > 0 && tc.glowPx > 0.5;
  const g = st.grown ? growFactors(s.lastWordGrow) : { x: 1, y: 1 };
  const lw = s.letterWidth / 100;
  const sx = lw * g.x * tc.fitK;
  const sy = g.y * tc.fitK;
  const fixed = s.lineLayout === 'fixed';
  const laidOut = fixed ? tc.words.length : n;
  const texts = tc.words.slice(0, laidOut).map((w) => w.text);
  tc.ctx.save();
  tc.ctx.font = font;
  const space = tc.ctx.measureText(' ').width;
  const widths = texts.map((x) => tc.ctx.measureText(x).width);
  tc.ctx.restore();
  const total = widths.reduce((a, b) => a + b, 0) + space * (laidOut - 1);
  const base = OUR_ASCENDER_EM * vEm * 0.5; // baseline below the tall-letter centre
  const restA = s.restOpacity / 100;
  const glowAmt = s.glowOn ? s.glowIntensity / 100 : 0;
  // per word: x, alpha factor (fade reveal), pop scale
  const xs: number[] = [];
  const wordA: number[] = [];
  const pops: number[] = [];
  let x = -total / 2;
  for (let k = 0; k < n; k++) {
    let a = 1;
    let pop = 1;
    if (k === n - 1) {
      const age = t - st.since;
      if (revealFade) a = fadeAlpha(age + 1e-3);
      else if (withPop) pop = popScale(age, s.popAmount, s.popMs);
    }
    xs.push(x);
    wordA.push(a);
    pops.push(pop);
    x += widths[k] + space;
  }
  const halfW = (total / 2) * sx;
  const box = {
    left: W / 2 - halfW,
    right: W / 2 + halfW,
    top: cy - base * sy,
    bottom: cy + base * sy + 0.21 * vEm * sy,
  };
  /** Paints the visible words in frame coordinates on `c` (fill style set by the caller). */
  const paintWords = (c: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, colorAlpha: ((a: number) => void) | null) => {
    c.save();
    c.font = font;
    c.textAlign = 'left';
    c.textBaseline = 'alphabetic';
    c.translate(W / 2, cy);
    c.scale(sx, sy);
    for (let k = 0; k < n; k++) {
      const text = tc.words[k].text;
      if (colorAlpha) colorAlpha(wordA[k]);
      else c.globalAlpha = wordA[k];
      const pop = pops[k];
      if (pop !== 1) {
        c.save();
        const cxw = xs[k] + widths[k] / 2;
        c.translate(cxw, 0);
        c.scale(pop, pop);
        c.translate(-cxw, 0);
      }
      c.fillText(text, xs[k], base);
      if (pop !== 1) c.restore();
    }
    c.restore();
  };

  // Text shadow: one cached sprite per text state, drawn under the words (never under the glyphs).
  const sh = tc.shadow;
  if (sh) {
    const key = [W, H, font, sx.toFixed(4), sy.toFixed(4), cy.toFixed(1), texts.join('\u0001'), n, pops[n - 1].toFixed(2), wordA[n - 1].toFixed(1), sh.key].join('|');
    const sp = lineShadowCache.get(key, () => buildShadowSprite(box, sh, (c) => paintWords(c, null)));
    if (sp) drawShadowSprite(tc.ctx, sp, sh.alpha * alpha);
  }

  const layer = s.invert > 0.1 || glowOn ? textLayer(W, H) : null;
  const ctx = layer ?? tc.ctx;
  paintWords(ctx, (a) => {
    ctx.fillStyle = rgba(s.textColor, alpha * restA * a);
  });
  if (layer && layerCanvas) compositeTextLayer(tc.ctx, layerCanvas as CanvasImageSource, W, H, s.invert / 100, tc.glowPx, s.glowColor, glowAmt);
  return box;
}

/**
 * The huge first word. Measured on the reference: the new clip is washed with light grey at ~72 %,
 * then the huge word is WHITE drawn with a difference blend, so it reads dark grey (255 - wash) on
 * the wash and white over the dark clip (first line, tail frame).
 */
function drawFlashWord(tc: TextCtx, word: string, withWash: boolean, alpha: number): void {
  const { ctx, W, H, s } = tc;
  if (alpha <= 0.003) return;
  if (withWash && s.flashOpacity > 0) {
    ctx.fillStyle = rgba(s.flashColor, (s.flashOpacity / 100) * alpha);
    ctx.fillRect(0, 0, W, H);
  }
  const u = ourUnit(W, H);
  const size = s.flashWordSize / 100;
  if (s.bigFont !== OUR_BIG_FONT_REFERENCE) {
    drawFlashWordFace(tc, word, alpha, u, size);
    return;
  }
  const hEm = OUR_FLASH_HEM * u * size;
  const vEm = OUR_FLASH_VEM * H * size;
  ctx.save();
  ctx.font = `${tc.styleFont.weight} ${hEm.toFixed(2)}px ${tc.styleFont.stack}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  const m = ctx.measureText(word);
  // the reference spaces the huge letters out (tracking, measured 16 % of the horizontal em)
  const chars = Array.from(word);
  const track = (s.flashTracking / 100) * hEm;
  const adv = chars.map((c) => ctx.measureText(c).width);
  const total = adv.reduce((a, b) => a + b, 0) + track * Math.max(0, chars.length - 1);
  const sy = vEm / hEm;
  const sx = Math.min(1, (W * 0.96) / Math.max(1, total));
  const descPx = Math.max(0, m.actualBoundingBoxDescent || 0) * sy;
  const baseline = H * 0.5 + (OUR_FLASH_BASELINE - 0.5) * H * size - OUR_FLASH_DESC_LIFT * descPx;
  ctx.translate(W / 2, baseline);
  ctx.scale(sx, sy);
  ctx.globalCompositeOperation = 'difference';
  ctx.fillStyle = rgba(s.flashWordColor, alpha * (s.flashWordOpacity / 100));
  if (track === 0) ctx.fillText(word, -m.width / 2, 0);
  else {
    let x = -total / 2;
    for (let k = 0; k < chars.length; k++) {
      ctx.fillText(chars[k], x, 0);
      x += adv[k] + track;
    }
  }
  ctx.restore();
}

/**
 * The huge first word in one of the big-word fonts (not the reference's stretched Arial Narrow): the
 * face at its own proportions, cap height 62 % of the layout unit, centred, fitted to the frame width,
 * the same difference blend and colours as the reference word.
 */
function drawFlashWordFace(tc: TextCtx, word: string, alpha: number, u: number, size: number): void {
  const { ctx, W, H, s } = tc;
  const face = opBigFace(ctx, s.bigFont);
  let cap = 0.62 * u * size;
  let px = cap / face.cap;
  const sq = face.squeeze;
  ctx.save();
  const chars = Array.from(word);
  const fontAt = (p: number) => `${face.weight} ${p.toFixed(2)}px ${face.stack}`;
  ctx.font = fontAt(px);
  const trackK = (s.flashTracking / 100) * 0.25;
  const widthAt = () => {
    const adv = chars.map((c) => ctx.measureText(c).width);
    return { adv, total: (adv.reduce((a, b) => a + b, 0) + trackK * px * Math.max(0, chars.length - 1)) * sq };
  };
  let m = widthAt();
  const maxW = W * 0.92;
  if (m.total > maxW) {
    const f = maxW / m.total;
    px *= f;
    cap *= f;
    ctx.font = fontAt(px);
    m = widthAt();
  }
  const track = trackK * px;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.translate(W / 2, H / 2 + cap / 2);
  ctx.scale(sq, 1);
  ctx.globalCompositeOperation = 'difference';
  ctx.fillStyle = rgba(s.flashWordColor, alpha * (s.flashWordOpacity / 100));
  let x = -m.total / sq / 2;
  for (let k = 0; k < chars.length; k++) {
    ctx.fillText(chars[k], x, 0);
    x += m.adv[k] + track;
  }
  ctx.restore();
}

function drawState(tc: TextCtx, st: OurTextState, alpha: number, t: number): { left: number; right: number; top: number; bottom: number } | null {
  if (st.phase === 'flash') {
    drawFlashWord(tc, tc.flashText, !st.plain, alpha);
    return null;
  }
  if (st.phase === 'text') {
    // tail frame: the huge word (no wash) is still up with the small line. It is drawn last with its
    // difference blend, as the reference: white over the clip, the small word under it turns black.
    const box = drawLineState(tc, st, alpha * st.alpha, t, true, tc.s.reveal === 'fade');
    if (st.tail) drawFlashWord(tc, tc.flashText, false, alpha);
    return box;
  }
  return null;
}

// ---- preview flash guarantee ---------------------------------------------------------------------

const previewFlash: OurFlashMemo = { lastT: Number.NEGATIVE_INFINITY, shownStart: Number.NaN };
const previewStrobe: OurStrobeMemo = { lastT: Number.NEGATIVE_INFINITY, shown: Number.NaN };

// ---- frame ---------------------------------------------------------------------------------------

/** The Font picker's stack: Arial Narrow by default (Liberation Sans Narrow on Android); v1 saves still on the old Arial default move too. */
export function ourFontStack(style: LyricStyleConfig): string {
  const fam = style.fontFamily || 'Arial Narrow';
  const legacyArial = fam === 'Arial' && !style.customFontFamily && isLegacyOurplaylist(style.ourplaylist);
  return formatCanvasFontStack(legacyArial ? 'Arial Narrow' : fam, style.customFontFamily);
}

/**
 * The lines' face: Coolvetica Rg (Onest until the device has it or the user uploads it; an uploaded
 * font picked in Font still goes first) or the Font picker's face ("Font above").
 */
export function ourLineFont(ctx: CanvasRenderingContext2D, style: LyricStyleConfig, s: Pick<OurplaylistSettings, 'lineFont'>): { stack: string; weight: number } {
  if (s.lineFont === 'style') return { stack: ourFontStack(style), weight: style.fontWeight ?? 400 };
  const face = opLineFace(ctx, (style.customFontFamily || '').trim());
  return { stack: face.stack, weight: face.bold };
}

export function renderOurplaylistFrame(i: OurplaylistFrameInput): void {
  const { ctx, width: W, height: H, style, timeSec: t } = i;
  const s = ourplaylistSettings(style);
  if (!i.exporting) {
    registry.sync(s.clips);
  }
  ctx.save();
  drawBackground(i, s);
  ctx.restore();

  const lines = i.lyrics;
  // black flash: a hard cut to black for whole frames (0 or Intensity, never a fade)
  let strobe = 0;
  if (s.blackOn && s.blackIntensity > 0) {
    const fps = i.fps && i.fps > 0 ? i.fps : OUR_PREVIEW_FPS;
    const plan = ourStrobePlanFor(lines, s, i.durationSec, fps, i.shiftSec ?? 0, i.beats ?? null);
    strobe = i.exporting ? ourStrobeAlpha(plan, t) : ourStrobeCatchUp(plan, t, i.isPlaying, previewStrobe);
  }
  const fillBlack = (a: number) => {
    ctx.fillStyle = a >= 0.999 ? '#000' : `rgba(0,0,0,${a.toFixed(3)})`;
    ctx.fillRect(0, 0, W, H);
  };
  // Keep lyrics visible: the black frame goes under the text, so the white words stay on screen
  if (strobe > 0 && s.blackKeepText) fillBlack(strobe);
  let st = ourTextState(lines, t, s);
  if (!i.exporting) st = flashCatchUp(lines, st, t, s, i.isPlaying, previewFlash);
  let box: { left: number; right: number; top: number; bottom: number } | null = null;
  if (st.phase !== 'none') {
    const line = lines[st.lineIndex];
    const rawWords = lineWords(line);
    const words = rawWords.map((w) => ({ ...w, text: displayWord(w.text, style, s) }));
    const u = ourUnit(W, H);
    const vEm = OUR_TEXT_VEM * u * (s.textSize / 100);
    const lf = ourLineFont(ctx, style, s);
    const font = `${lf.weight} ${vEm.toFixed(2)}px ${lf.stack}`;
    // shrink the whole line (all states alike) when its full, grown width would not fit
    ctx.save();
    ctx.font = font;
    const fullW = ctx.measureText(words.map((w) => w.text).join(' ')).width * (s.letterWidth / 100) * growFactors(s.lastWordGrow).x;
    ctx.restore();
    const fitK = Math.min(1, ((s.maxLineWidth / 100) * W) / Math.max(1, fullW));
    const tc: TextCtx = {
      ctx,
      W,
      H,
      s,
      font,
      styleFont: { stack: ourFontStack(style), weight: style.fontWeight ?? 400 },
      vEm,
      fitK,
      cy: H * ((style.verticalPosition ?? 50) / 100),
      words,
      flashText: rawWords[0] ? ourFlashWord(rawWords[0].text, style, s) : '',
      glowPx: s.glowRadius * (H / 720),
      shadow: s.textShadow.lyrics ? resolveTextShadow(s.textShadow, u) : null,
    };
    const ghost = s.reveal === 'type' && st.phase === 'text' ? ourGhostState(lines, t, s, s.ghostMs / 1000) : null;
    if (ghost) {
      // optional overlap frame (reference): the old layout stays drawn at full strength with the new one
      const prevTc = ghost.prev.lineIndex === st.lineIndex ? tc : { ...tc, words: lineWords(lines[ghost.prev.lineIndex]).map((w) => ({ ...w, text: displayWord(w.text, style, s) })), flashText: '' };
      if (ghost.prev.phase === 'text') drawLineState(prevTc, ghost.prev, ghost.prev.alpha, t, false, false);
    }
    box = drawState(tc, st, 1, t);
  }

  // corner decorations (stay put, or swap to the opposite corners every line / word)
  // 'Mirror symbols on each step': one mirror per word / word-finisher step, on the frame it shows
  // (finisherStepTimes: the clock the finisher draws "per-" -> "perfect~" -> "perfection" by)
  if (s.decoOn) drawCornerDecos(ctx, W, H, ourUnit(W, H), t, s, s.decoColorMode === 'custom' ? s.decoColor : s.textColor, ourDecoIndex(lines, t, s.decoSwitchOn), 1, undefined, undefined, s.mirrorOnSteps ? finisherStepTimes(lines, style) : undefined);

  // watermark (blank text draws the creator handle; Off hides it)
  const wmFont = ourLineFont(ctx, style, s);
  try {
    drawStyleWatermark({
      ctx,
      width: W,
      height: H,
      timeSec: t,
      style,
      color: s.textColor,
      fontStack: wmFont.stack,
      fontWeight: wmFont.weight,
      block: box ? { ...box, centerX: (box.left + box.right) / 2, centerY: (box.top + box.bottom) / 2 } : null,
      shadow: true,
      textShadow: s.textShadow.watermark ? resolveTextShadow(s.textShadow, Math.min(W, H)) : null,
    });
  } catch {
    // watermark is decoration only
  }

  if (strobe > 0 && !s.blackKeepText) fillBlack(strobe);
  // end fade to black: its own setting, only while playing / exporting (never part of the flash)
  const fade = i.exporting || i.isPlaying ? ourEndFadeAlpha(lines, t, s) : 0;
  if (fade > 0.003) fillBlack(fade);
}
