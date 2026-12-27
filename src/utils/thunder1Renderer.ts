/**
 * "thunderclouds v1" frame renderer: a dark graded night-drive video (the imported video, or a
 * built-in night road), white glowing lyrics fading in word by word on the left, a CD case with
 * the user's picture spinning on the disc on the right, a handwritten handle under it; the case
 * breathes on the measured zoom cycle and everything but the video shakes a little by hand.
 *
 * Loaded lazily (thunder1Lazy.ts): nothing here is in the main bundle until the style is used.
 * Per frame: one video draw + 3 composite ops for the grade, three cached case bitmaps, cached
 * glow bitmaps per word (the glow is drawn once per word, never per frame). Everything is a
 * function of media time, so preview and export match frame for frame.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import {
  THUNDER1_CASE,
  THUNDER1_CASE_CX,
  THUNDER1_CASE_CY,
  THUNDER1_FONT_STACKS,
  THUNDER1_HAND_STACK,
  THUNDER1_PIVOT,
  THUNDER1_WM,
  findThunder1Phrase,
  thunder1DiscAngle,
  thunder1Font,
  thunder1FontSkew,
  thunder1TextMotion,
  thunder1Intro,
  thunder1Layout,
  thunder1RowBaseline,
  thunder1Rows,
  thunder1Settings,
  thunder1Shake,
  thunder1WordAlpha,
  thunder1Words,
  thunder1Zoom,
  type Thunder1IntroState,
  type Thunder1Layout,
  type Thunder1Settings,
} from './thunder1Style';
import {
  getThunder1CaseBack,
  getThunder1CaseFront,
  getThunder1Disc,
  getThunder1Sticker,
  thunder1ArtRes,
  thunder1Geom,
  type Thunder1DiscSource,
} from './thunder1Case';
export { preloadThunder1Art } from './thunder1Case';
import { canvasFontReady } from './fonts';
import { maskCurseWord, shouldBlurLyricWord } from './profanity';
import { applyTextCase } from './lyrics';
import { newCanvas, type ScratchCanvas } from './scratchCanvas';
import { drawableSize, registry, type Drawable } from './ourplaylistMedia';
import { drawBgHint } from './bgHint';
import { cdDefaultSource } from './cdImage';
import { getDiscSpecular } from './cdMaterial';
import type { PreparedPhoto } from './photoBackdrop';
import { withResolvedWatermark } from './watermarkCreator';
import { noteTikTokAnchor } from './tiktokWatermark';

export interface Thunder1FrameOptions {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  /** Media time with the project's timing offset applied. */
  timeSec: number;
  lyrics: LyricLine[];
  style: LyricStyleConfig;
  backdropPhotos?: PreparedPhoto[] | null;
  /** The imported video (preview: the playing element; export: the decoded frame). */
  backdropVideo?: (CanvasImageSource & { videoWidth?: number; videoHeight?: number; readyState?: number; width?: number; height?: number }) | null;
  durationSec?: number;
  /** Intro / outro (export, and the preview while playing). */
  introOutro?: boolean;
  quality?: 'preview' | 'export';
  /** The live preview is playing (an uploaded background video plays along). */
  isPlaying?: boolean;
  /** Export: decoded frame of the uploaded background video (undefined = use the preview registry). */
  clipFrame?: Drawable | null;
  /** Live preview only: show the "Upload your background" hint while there is none. */
  bgHint?: boolean;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

// ---- Glow text bitmaps ---------------------------------------------------------------------------

interface GlowWord {
  canvas: ScratchCanvas;
  /** Bitmap origin relative to the text origin (baseline left), in frame px. */
  dx: number;
  dy: number;
  w: number;
  h: number;
}

const glowCache = new Map<string, GlowWord>();

/**
 * A word (or the handle) with its glow, rendered once at frame scale: a tight white core, a halo
 * of ~4 px and a wide soft bloom of ~25 px at 1080p (measured fall-off: +58 / +15 / +6 grey levels
 * at 3 / 20 / 30 px from the letters at 720p).
 */
function glowWord(text: string, font: string, px: number, color: string, glowColor: string, glow: number, scale: number, sx = 1, skew = 0): GlowWord | null {
  const key = `${text}|${font}|${color}|${glowColor}|${glow}|${scale.toFixed(3)}|${sx}|${skew}`;
  const hit = glowCache.get(key);
  if (hit) return hit;
  const probe = newCanvas(8, 8);
  const pctx = probe?.getContext('2d') as CanvasRenderingContext2D | null;
  if (!pctx) return null;
  pctx.font = font;
  const m = pctx.measureText(text);
  const k = scale;
  const g = glow / 100;
  const margin = Math.ceil(px * k * 0.5 + 90 * k + 4);
  const asc = Math.ceil((m.actualBoundingBoxAscent || px * 0.8) * k);
  const desc = Math.ceil((m.actualBoundingBoxDescent || px * 0.25) * k);
  const left = Math.ceil(Math.max(0, m.actualBoundingBoxLeft || 0) * k);
  const right = Math.ceil(Math.max(m.width, m.actualBoundingBoxRight || 0) * k * sx + (m.actualBoundingBoxAscent || px * 0.8) * k * Math.max(0, skew));
  const w = left + right + margin * 2;
  const h = asc + desc + margin * 2;
  const c = newCanvas(Math.max(1, w), Math.max(1, h));
  const ctx = c?.getContext('2d') as CanvasRenderingContext2D | null;
  if (!c || !ctx) return null;
  const ox = margin + left;
  const oy = margin + asc;
  ctx.translate(ox, oy);
  ctx.scale(k * sx, k);
  // the slant as a shear about the baseline (x += skew * height above it)
  if (skew) ctx.transform(1, 0, -skew, 1, 0, 0);
  ctx.font = font;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  if (g > 0) {
    ctx.fillStyle = glowColor;
    // wide bloom then the tight halo (shadow only: the text itself is drawn off-canvas)
    const passes: Array<[number, number]> = [
      [56, 0.78],
      [56, 0.42],
      [22, 0.38],
    ];
    for (const [blur, a] of passes) {
      ctx.save();
      ctx.shadowColor = glowColor;
      ctx.shadowBlur = blur * k * 1.5;
      ctx.shadowOffsetX = 10000;
      ctx.globalAlpha = Math.min(1, a * g);
      ctx.fillText(text, -10000 / (k * sx), 0);
      ctx.restore();
    }
  }
  ctx.fillStyle = color;
  ctx.fillText(text, 0, 0);
  const out: GlowWord = { canvas: c, dx: -ox, dy: -oy, w, h };
  if (canvasFontReady(font)) {
    if (glowCache.size > 160) glowCache.delete(glowCache.keys().next().value as string);
    glowCache.set(key, out);
  }
  return out;
}

// ---- Phrase layout -------------------------------------------------------------------------------

interface PlacedWord {
  text: string;
  start: number;
  row: number;
  x: number;
}
interface PhraseLayout {
  words: PlacedWord[];
  rows: number;
  rowW: number[];
}

const phraseCache = new Map<string, PhraseLayout>();

function phraseLayout(ctx: CanvasRenderingContext2D, line: LyricLine, font: string, ps: Thunder1Settings, maxRowW: number, blur: boolean): PhraseLayout {
  const words = thunder1Words(line);
  const key = `${line.id}|${font}|${ps.textCase}|${ps.maxChars}|${maxRowW.toFixed(0)}|${blur ? 1 : 0}|${words.map((w) => `${w.text}@${w.start.toFixed(3)}`).join(' ')}`;
  const hit = phraseCache.get(key);
  if (hit) return hit;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.font = font;
  const texts = words.map((w) => {
    const cased = applyTextCase(w.text, ps.textCase);
    return blur && shouldBlurLyricWord(cased, true) ? maskCurseWord(cased) : cased;
  });
  const widths = texts.map((s) => ctx.measureText(s).width);
  const spaceW = ctx.measureText(' ').width;
  ctx.restore();
  const rows = thunder1Rows(texts, widths, spaceW, ps.maxChars, maxRowW);
  const placed: PlacedWord[] = [];
  const rowW: number[] = [];
  rows.forEach((idxs, r) => {
    let x = 0;
    idxs.forEach((wi, k) => {
      if (k > 0) x += spaceW;
      placed[wi] = { text: texts[wi], start: words[wi].start, row: r, x };
      x += widths[wi];
    });
    rowW.push(x);
  });
  const out = { words: placed.filter(Boolean), rows: rows.length, rowW };
  if (canvasFontReady(font)) {
    if (phraseCache.size > 60) phraseCache.delete(phraseCache.keys().next().value as string);
    phraseCache.set(key, out);
  }
  return out;
}

// ---- Background ----------------------------------------------------------------------------------

function videoReady(v: Thunder1FrameOptions['backdropVideo']): v is NonNullable<Thunder1FrameOptions['backdropVideo']> {
  if (!v) return false;
  const vw = v.videoWidth ?? v.width ?? 0;
  if (!(vw > 0)) return false;
  return v.readyState === undefined || v.readyState >= 2;
}

function drawCover(ctx: CanvasRenderingContext2D, src: CanvasImageSource, iw: number, ih: number, W: number, H: number) {
  const k = Math.max(W / iw, H / ih);
  ctx.drawImage(src, (W - iw * k) / 2, (H - ih * k) / 2, iw * k, ih * k);
}

/** The user's own background: an uploaded clip / photo first, else the imported video, else nothing. */
function ownBackground(o: Thunder1FrameOptions, ps: Thunder1Settings, t: number): { src: Drawable; w: number; h: number; photo: boolean } | null {
  const clip = ps.clips[0];
  if (clip) {
    if (clip.kind === 'photo') {
      registry.sync([clip]);
      const p = registry.photo(clip.id)?.sharp as Drawable | undefined;
      const { w, h } = drawableSize(p);
      if (p && w > 1) return { src: p, w, h, photo: true };
    } else {
      const exporting = o.quality === 'export';
      const f = exporting && o.clipFrame !== undefined ? (o.clipFrame ?? registry.poster(clip.id)) : (registry.frame(clip, t, exporting ? true : Boolean(o.isPlaying)) ?? registry.poster(clip.id));
      const { w, h } = drawableSize(f);
      if (f && w > 1) return { src: f, w, h, photo: false };
    }
  }
  const v = o.backdropVideo;
  if (videoReady(v)) return { src: v as Drawable, w: v.videoWidth || v.width || 0, h: v.videoHeight || v.height || 0, photo: false };
  return null;
}

/**
 * The background, graded to the reference's dark navy (desaturate, multiply by the tint, darken).
 * There is no built-in background any more: without one of the user's own, the frame stays black
 * (the live preview alone shows a small "Upload your background" hint; exports never do).
 */
function drawBackground(ctx: CanvasRenderingContext2D, o: Thunder1FrameOptions, ps: Thunder1Settings, t: number, alpha: number): boolean {
  const { width: W, height: H } = o;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  if (alpha <= 0.003) return true;
  if (ps.bgMode === 'solid') {
    ctx.globalAlpha = alpha;
    ctx.fillStyle = ps.bgColor;
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 1;
    return true;
  }
  const bg = ownBackground(o, ps, t);
  if (!bg) return false;
  ctx.save();
  ctx.globalAlpha = alpha;
  // photos get a slow push-in so a still never looks frozen
  const push = bg.photo ? 1 + 0.05 * (0.5 - 0.5 * Math.cos((2 * Math.PI * t) / 24)) : 1;
  const k = Math.max(W / bg.w, H / bg.h) * push;
  ctx.drawImage(bg.src as CanvasImageSource, (W - bg.w * k) / 2, (H - bg.h * k) / 2, bg.w * k, bg.h * k);
  ctx.globalAlpha = 1;
  // grade: saturation, tint (multiply), overall level
  const sat = ps.bgSaturation / 100;
  if (sat < 0.999) {
    ctx.globalCompositeOperation = 'saturation';
    ctx.globalAlpha = 1 - Math.min(1, sat);
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 1;
  }
  ctx.globalCompositeOperation = 'multiply';
  ctx.fillStyle = ps.bgTint;
  ctx.fillRect(0, 0, W, H);
  ctx.globalCompositeOperation = 'source-over';
  // level: the reference sits at ~1/4 of a normal night clip's brightness
  const keep = Math.min(1, 0.42 * (ps.bgBrightness / 100));
  ctx.fillStyle = `rgba(0,0,0,${1 - keep})`;
  ctx.fillRect(0, 0, W, H);
  if (alpha < 1) {
    ctx.fillStyle = `rgba(0,0,0,${1 - alpha})`;
    ctx.fillRect(0, 0, W, H);
  }
  ctx.restore();
  // a soft vignette
  const vg = ctx.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, 'rgba(0,0,0,0.45)');
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, W, H);
  return true;
}

// ---- Case ----------------------------------------------------------------------------------------

/**
 * The disc picture (cdImage.ts): the CD image / first background photo (backdropPhotos[0]), else the
 * uploaded background when it is a photo, else the default print.
 */
function discSource(photos: PreparedPhoto[] | null | undefined, ps: Thunder1Settings): Thunder1DiscSource | null {
  const p = (photos ?? []).find(Boolean);
  if (p && p.sharp && p.width) return { id: p.id, image: p.sharp };
  const clip = ps.clips[0];
  if (clip && clip.kind === 'photo') {
    registry.sync([clip]);
    const img = registry.photo(clip.id)?.sharp as (CanvasImageSource & { width: number; height: number }) | undefined;
    if (img && img.width > 1) return { id: `bg:${clip.id}`, image: img };
  }
  return cdDefaultSource();
}

/** Frame transform: design -> frame, plus the shake. */
function baseTransform(ctx: CanvasRenderingContext2D, lay: Thunder1Layout, shake: { dx: number; dy: number }) {
  ctx.setTransform(lay.s, 0, 0, lay.s, lay.ox + shake.dx * lay.s, lay.oy + shake.dy * lay.s);
}

/** Case group: the measured zoom about its pivot, then the user's offset / size about the case centre. */
function caseTransform(ctx: CanvasRenderingContext2D, lay: Thunder1Layout, zoom: number) {
  const px = THUNDER1_PIVOT.x + lay.caseDX + (THUNDER1_PIVOT.x - THUNDER1_CASE_CX) * (lay.caseK - 1);
  const py = THUNDER1_PIVOT.y + lay.caseDY + (THUNDER1_PIVOT.y - THUNDER1_CASE_CY) * (lay.caseK - 1);
  ctx.translate(px, py);
  ctx.scale(zoom, zoom);
  ctx.translate(-px, -py);
  ctx.translate(THUNDER1_CASE_CX + lay.caseDX, THUNDER1_CASE_CY + lay.caseDY);
  ctx.scale(lay.caseK, lay.caseK);
  ctx.translate(-THUNDER1_CASE_CX, -THUNDER1_CASE_CY);
}

function drawCase(ctx: CanvasRenderingContext2D, ps: Thunder1Settings, src: Thunder1DiscSource | null, t: number, res: number) {
  // geometry of the active artwork: the sampled look (its own box, disc annulus and sticker box) or
  // the procedural fallback around THUNDER1_CASE
  const g = thunder1Geom(ps);
  const back = getThunder1CaseBack(ps, res);
  if (back) ctx.drawImage(back as CanvasImageSource, g.box.x, g.box.y, g.box.w, g.box.h);
  const disc = getThunder1Disc(src, ps, res);
  if (disc) {
    const R = g.disc.r + g.disc.pad;
    ctx.save();
    ctx.translate(g.disc.cx, g.disc.cy);
    ctx.rotate(thunder1DiscAngle(t, ps));
    ctx.drawImage(disc as CanvasImageSource, -R, -R, R * 2, R * 2);
    ctx.restore();
    // fixed light on the spinning disc (cached bitmap, screened): drawn disc only, the sampled looks
    // carry the clip's own lighting
    if (!g.sampled) {
      const spec = getDiscSpecular(Math.round(g.disc.r * res));
      if (spec) {
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        ctx.drawImage(spec as CanvasImageSource, g.disc.cx - g.disc.r, g.disc.cy - g.disc.r, g.disc.r * 2, g.disc.r * 2);
        ctx.restore();
      }
    }
  }
  const front = getThunder1CaseFront(ps, res);
  if (front) ctx.drawImage(front as CanvasImageSource, g.box.x, g.box.y, g.box.w, g.box.h);
  const st = getThunder1Sticker(ps, src, res);
  if (st && g.sticker) {
    const S = g.sticker;
    ctx.drawImage(st as CanvasImageSource, S.x - S.pad, S.y - S.pad, S.w + S.pad * 2, S.h + S.pad * 2);
  }
}

function drawWatermark(ctx: CanvasRenderingContext2D, ps: Thunder1Settings, frameScale: number, alpha: number) {
  const text = ps.wmText.trim();
  if (!text || alpha <= 0.003) return;
  const em = THUNDER1_WM.em * (ps.wmSize / 100);
  const font = `400 ${em}px ${THUNDER1_HAND_STACK}`;
  // the reference hand is taller and narrower than the font (ascenders 1.2x): drawn 1.21x, squeezed to 0.85
  const sx = 0.85;
  const gw = glowWord(text, font, em, ps.wmColor, ps.wmColor, ps.wmGlow * 0.4, frameScale, sx);
  if (!gw) return;
  // centre under the case, never wider than the case
  const inkW = (gw.w + 2 * gw.dx + 0) / frameScale; // approx text width (design px)
  const maxW = THUNDER1_CASE.w * 1.05;
  const fit = inkW > maxW ? maxW / inkW : 1;
  ctx.save();
  ctx.translate(THUNDER1_WM.cx, THUNDER1_WM.baseline);
  ctx.scale(fit / frameScale, fit / frameScale);
  ctx.globalAlpha = alpha * (ps.wmOpacity / 100);
  const textW = gw.w + 2 * gw.dx;
  ctx.drawImage(gw.canvas as CanvasImageSource, gw.dx - textW / 2, gw.dy, gw.w, gw.h);
  ctx.restore();
}

// ---- Intro overlay (shared look with the CD styles: ring, flash, scan bar) -------------------------

function drawIntroOverlay(ctx: CanvasRenderingContext2D, width: number, height: number, intro: Thunder1IntroState) {
  if (!(intro.ringR > 0 || intro.white > 0 || intro.bar > 0 || intro.edgeGlow > 0)) return;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  const cx = width / 2;
  const cy = height / 2;
  if (intro.ringR > 0) {
    const r = intro.ringR * height;
    const lw = Math.max(2, r * 0.12);
    const r0 = Math.max(0, r - lw * 1.6);
    const r1 = r + Math.max(r * 2.6, height * 0.05);
    const at = (rr: number) => clamp01((rr - r0) / Math.max(1e-3, r1 - r0));
    const gr = ctx.createRadialGradient(cx, cy, r0, cx, cy, r1);
    gr.addColorStop(0, 'rgba(255,255,255,0)');
    gr.addColorStop(at(r - lw * 0.5), 'rgba(255,255,255,0.85)');
    gr.addColorStop(at(r), 'rgba(255,255,255,1)');
    gr.addColorStop(at(r + lw), 'rgba(255,255,255,0.75)');
    gr.addColorStop(at(r + r * 0.45), 'rgba(255,255,255,0.22)');
    gr.addColorStop(at(r + r * 1.2), 'rgba(255,255,255,0.07)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = gr;
    ctx.fillRect(0, 0, width, height);
    ctx.globalCompositeOperation = 'source-over';
  }
  if (intro.edgeGlow > 0) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(width / height, 1);
    const R = height * 0.72;
    const gr = ctx.createRadialGradient(0, 0, R * 0.55, 0, 0, R);
    gr.addColorStop(0, 'rgba(255,255,255,0)');
    gr.addColorStop(0.55, `rgba(255,255,255,${0.45 * intro.edgeGlow})`);
    gr.addColorStop(1, `rgba(255,255,255,${0.95 * intro.edgeGlow})`);
    ctx.fillStyle = gr;
    ctx.fillRect(-width, -height, width * 2, height * 2);
    ctx.restore();
  }
  if (intro.white > 0) {
    if (intro.ringR > 0 && intro.white < 0.999) {
      const r = intro.ringR * height;
      const gr = ctx.createRadialGradient(cx, cy, r * 0.75, cx, cy, r * 1.35);
      gr.addColorStop(0, 'rgba(255,255,255,0)');
      gr.addColorStop(1, `rgba(255,255,255,${clamp01(intro.white)})`);
      ctx.fillStyle = gr;
    } else ctx.fillStyle = `rgba(255,255,255,${clamp01(intro.white)})`;
    ctx.fillRect(0, 0, width, height);
  }
  if (intro.bar > 0) {
    const bh = intro.barH * height;
    const by = intro.barY * height;
    const gr = ctx.createLinearGradient(0, by - bh / 2, 0, by + bh / 2);
    gr.addColorStop(0, 'rgba(255,255,255,0)');
    gr.addColorStop(0.35, `rgba(255,255,255,${0.5 * intro.bar})`);
    gr.addColorStop(0.5, `rgba(255,255,255,${0.95 * intro.bar})`);
    gr.addColorStop(0.65, `rgba(255,255,255,${0.5 * intro.bar})`);
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gr;
    ctx.fillRect(0, by - bh / 2, width, bh);
    ctx.fillStyle = `rgba(0,0,0,${0.12 * intro.bar})`;
    const step = Math.max(3, Math.round(height / 270));
    for (let y = Math.round(by - bh / 2); y < by + bh / 2; y += step) ctx.fillRect(0, y, width, 1);
  }
  ctx.restore();
}

// ---- Frame -------------------------------------------------------------------------------------

export function renderThunder1Frame(o: Thunder1FrameOptions): void {
  const { ctx, width, height } = o;
  const t = Number.isFinite(o.timeSec) ? o.timeSec : 0;
  const ps = withResolvedWatermark(thunder1Settings(o.style), o.style);
  const lay = thunder1Layout(width, height, ps);
  const intro = thunder1Intro(t, o.durationSec, ps, Boolean(o.introOutro));
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  const hasBg = drawBackground(ctx, o, ps, t, intro.bg);

  const content = intro.content;
  if (content > 0.003) {
    const shake = thunder1Shake(t, ps);
    const zoom = thunder1Zoom(t, ps);
    const src = discSource(o.backdropPhotos, ps);
    const res = thunder1ArtRes(lay.s * lay.caseK * zoom * 1.04);
    baseTransform(ctx, lay, shake);
    ctx.save();
    caseTransform(ctx, lay, zoom);
    ctx.globalAlpha = content;
    drawCase(ctx, ps, src, t, res);
    drawWatermark(ctx, ps, lay.s * lay.caseK * zoom, content);
    ctx.restore();

    // lyrics: cached glow bitmaps at frame scale, placed in design space
    const em = ps.textSize;
    const font = thunder1Font(ps.font, em);
    const lines = Array.isArray(o.lyrics) ? o.lyrics : [];
    const idx = findThunder1Phrase(lines, t, ps.holdSec);
    if (idx >= 0 && lines[idx]) {
      const blur = o.style.blurProfanity !== false;
      const L = phraseLayout(ctx, lines[idx], font, ps, lay.maxRowW, blur);
      const per = Math.max(1, ps.maxRows);
      // the page holding the newest started word; the page is laid out for all its rows at once
      let lastRow = 0;
      for (const w of L.words) if (w.start <= t) lastRow = Math.max(lastRow, w.row);
      const first = Math.floor(lastRow / per) * per;
      const nRows = Math.min(per, L.rows - first);
      const pitch = em * ps.lineSpacing;
      const fs = lay.s;
      // lyric motion: breathe with the case zoom about the block's centre, plus a slow drift
      const tm = thunder1TextMotion(t, ps);
      const skew = thunder1FontSkew(ps.font);
      const blockW = Math.max(0, ...L.rowW.slice(first, first + nRows));
      const pcx = lay.align === 'center' ? lay.textX : lay.textX + blockW / 2;
      const pcy = lay.textY;
      ctx.save();
      ctx.translate(pcx + tm.dx, pcy + tm.dy);
      ctx.scale(tm.k, tm.k);
      ctx.translate(-pcx, -pcy);
      {
        // TikTok watermark: under the page's first row, on its left edge (the text motion applied)
        const r0W = L.rowW[first] ?? 0;
        const line = lines[idx];
        const next = lines[idx + 1];
        noteTikTokAnchor(ctx, {
          x: lay.align === 'center' ? lay.textX - r0W / 2 : lay.textX,
          y: thunder1RowBaseline(0, nRows, pitch, lay.textY),
          cap: em * 0.716,
          screen: idx,
          start: line.start,
          end: next && Number.isFinite(next.start) ? next.start : (Number.isFinite(line.end) ? line.end : t) + ps.holdSec,
          ...(nRows > 1 ? { nextTop: thunder1RowBaseline(1, nRows, pitch, lay.textY) - em * 0.716 } : {}),
          box: {
            x0: lay.align === 'center' ? lay.textX - blockW / 2 : lay.textX,
            x1: lay.align === 'center' ? lay.textX + blockW / 2 : lay.textX + blockW,
            y0: thunder1RowBaseline(0, nRows, pitch, lay.textY) - em * 0.76,
            y1: thunder1RowBaseline(nRows - 1, nRows, pitch, lay.textY) + em * 0.22,
          },
        });
      }
      for (const w of L.words) {
        if (w.row < first || w.row >= first + nRows) continue;
        const a = thunder1WordAlpha(t - w.start, ps) * content;
        if (a <= 0.004) continue;
        const gw = glowWord(w.text, font, em, ps.textColor, ps.glowColor, ps.glow, fs, 1, skew);
        if (!gw) continue;
        const rowW = L.rowW[w.row] ?? 0;
        const x0 = lay.align === 'center' ? lay.textX - rowW / 2 : lay.textX;
        const x = x0 + w.x;
        const y = thunder1RowBaseline(w.row - first, nRows, pitch, lay.textY);
        ctx.globalAlpha = a;
        const gs = fs;
        ctx.drawImage(gw.canvas as CanvasImageSource, x + gw.dx / gs, y + gw.dy / gs, gw.w / gs, gw.h / gs);
      }
      ctx.restore();
      ctx.globalAlpha = 1;
    }
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  drawIntroOverlay(ctx, width, height, intro);
  if (!hasBg && o.bgHint && o.quality !== 'export') drawBgHint(ctx, width, height);
  ctx.restore();
}

/** Font faces this style draws with (export / preview preload). */
export const THUNDER1_FONT_LOADS = [
  ...Object.values(THUNDER1_FONT_STACKS).map((f) => `${f.weight} 64px "Liberation Sans Narrow"`),
  `400 64px ${THUNDER1_HAND_STACK.split(',')[0]}`,
];
