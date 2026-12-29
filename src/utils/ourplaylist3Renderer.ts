/**
 * ourplaylist v3 renderer: the black minimal music-player screen from the reference clip (cover art
 * with a turning rounded-square outline, title / artist, repeat / progress / stop controls, a static
 * outer waveform, a gradient "card" with bars and a white wipe, the home indicator, the typed handle
 * and the karaoke lyric line). Rules, measurements and timing live in ourplaylist3Style.ts (pure,
 * unit tested). Every frame is a pure function of the lyric clock, so preview and export match.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { maskCurseWord, shouldBlurLyricWord } from './profanity';
import { previewVideoFor } from './movingBackdrop';
import type { PreparedPhoto } from './photoBackdrop';
import {
  OP3,
  OP3_CARD_GRADIENT,
  OURPLAYLIST3_FONT,
  op3ActiveLyric,
  op3CardBars,
  op3Fade,
  op3HandleAt,
  op3LyricPlan,
  op3OutlineGapStart,
  op3SweepProgress,
  op3Unit,
  op3WaveBars,
  ourplaylist3Settings,
  type Op3ActiveLyric,
  type Op3Bar,
  type Ourplaylist3Settings,
} from './ourplaylist3Style';

export interface Ourplaylist3FrameInput {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  /** Lyric clock (timing offset applied). */
  timeSec: number;
  lyrics: LyricLine[];
  style: LyricStyleConfig;
  durationSec: number;
  title?: string;
  artist?: string;
  backdropImage?: HTMLImageElement | HTMLCanvasElement | null;
  backdropVideo?: HTMLVideoElement | null;
  backdropPhotos?: PreparedPhoto[] | null;
  /** Live preview is playing (cover video follows the timeline). */
  isPlaying?: boolean;
  /** The editor's live player (never the style-library thumbnails). */
  livePreview?: boolean;
  exporting?: boolean;
}

type Ctx = CanvasRenderingContext2D & { filter?: string };

// ---- small canvas helpers ---------------------------------------------------------------------------

function rrPath(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  const rad = Math.max(0, Math.min(r, Math.min(w, h) / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.arc(x + w - rad, y + rad, rad, -Math.PI / 2, 0);
  ctx.lineTo(x + w, y + h - rad);
  ctx.arc(x + w - rad, y + h - rad, rad, 0, Math.PI / 2);
  ctx.lineTo(x + rad, y + h);
  ctx.arc(x + rad, y + h - rad, rad, Math.PI / 2, Math.PI);
  ctx.lineTo(x, y + rad);
  ctx.arc(x + rad, y + rad, rad, Math.PI, Math.PI * 1.5);
  ctx.closePath();
}

/** Rounded rect path starting at the top edge (left corner end) and going clockwise. */
function rrClockwise(ctx: Ctx, x0: number, y0: number, x1: number, y1: number, r: number) {
  const rad = Math.max(0, Math.min(r, Math.min(x1 - x0, y1 - y0) / 2));
  ctx.beginPath();
  ctx.moveTo(x0 + rad, y0);
  ctx.lineTo(x1 - rad, y0);
  ctx.arc(x1 - rad, y0 + rad, rad, -Math.PI / 2, 0);
  ctx.lineTo(x1, y1 - rad);
  ctx.arc(x1 - rad, y1 - rad, rad, 0, Math.PI / 2);
  ctx.lineTo(x0 + rad, y1);
  ctx.arc(x0 + rad, y1 - rad, rad, Math.PI / 2, Math.PI);
  ctx.lineTo(x0, y0 + rad);
  ctx.arc(x0 + rad, y0 + rad, rad, Math.PI, Math.PI * 1.5);
  ctx.closePath();
}

const gray = (v: number) => {
  const g = Math.max(0, Math.min(255, Math.round(v)));
  return `rgb(${g},${g},${g})`;
};

const fontStr = (weight: number, px: number) => `${weight} ${Math.max(1, px).toFixed(2)}px ${OURPLAYLIST3_FONT}`;

/** Largest px <= `px` at which `text` fits in `maxW`. */
function fitPx(ctx: Ctx, text: string, weight: number, px: number, maxW: number): number {
  if (maxW <= 0 || !text) return px;
  ctx.font = fontStr(weight, px);
  const w = ctx.measureText(text).width;
  if (w <= maxW || w <= 0) return px;
  return Math.max(4, px * (maxW / w));
}

function videoReady(v?: HTMLVideoElement | null): v is HTMLVideoElement {
  return !!v && v.readyState >= 2 && v.videoWidth > 0;
}

function imageReady(img?: HTMLImageElement | HTMLCanvasElement | null): img is HTMLImageElement | HTMLCanvasElement {
  return !!img && (img as HTMLImageElement).width > 0 && (img as HTMLImageElement).height > 0;
}

/** Cover-fit `src` into the rect. */
function drawCoverFit(ctx: Ctx, src: CanvasImageSource, sw: number, sh: number, x: number, y: number, w: number, h: number) {
  const k = Math.max(w / sw, h / sh);
  const dw = sw * k;
  const dh = sh * k;
  ctx.drawImage(src, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}

// ---- the pieces ---------------------------------------------------------------------------------------

function drawWave(ctx: Ctx, U: number, CX: number, bars: Op3Bar[]) {
  ctx.fillStyle = '#ffffff';
  for (const b of bars) {
    const w = b.w * U;
    const h = b.h * U;
    rrPath(ctx, CX + b.dx * U - w / 2, OP3.waveY * U - h / 2, w, h, w / 2);
    ctx.fill();
  }
}

/** Placeholder album art: a dark vinyl record, so the cover reads as album art with no image. */
function drawPlaceholderArt(ctx: Ctx, cx: number, cy: number, side: number) {
  const half = side / 2;
  ctx.save();
  ctx.beginPath();
  ctx.rect(cx - half, cy - half, side, side);
  ctx.clip();
  const bg = ctx.createRadialGradient(cx - half * 0.2, cy - half * 0.3, side * 0.05, cx, cy, side * 0.9);
  bg.addColorStop(0, '#1b1b1b');
  bg.addColorStop(1, '#080808');
  ctx.fillStyle = bg;
  ctx.fillRect(cx - half, cy - half, side, side);
  // the record
  const r = side * 0.34;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = '#141414';
  ctx.fill();
  ctx.lineWidth = Math.max(0.6, side * 0.004);
  ctx.strokeStyle = 'rgba(255,255,255,0.055)';
  for (let i = 1; i <= 7; i++) {
    ctx.beginPath();
    ctx.arc(cx, cy, r * (0.42 + i * 0.08), 0, Math.PI * 2);
    ctx.stroke();
  }
  // sheen
  const sh = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
  sh.addColorStop(0, 'rgba(255,255,255,0.10)');
  sh.addColorStop(0.45, 'rgba(255,255,255,0)');
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = sh;
  ctx.fill();
  // label + spindle
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.34, 0, Math.PI * 2);
  ctx.fillStyle = '#2b2b2b';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.07, 0, Math.PI * 2);
  ctx.fillStyle = '#050505';
  ctx.fill();
  ctx.restore();
}

function drawCover(
  ctx: Ctx,
  U: number,
  CX: number,
  s: Ourplaylist3Settings,
  img: { src: CanvasImageSource; w: number; h: number } | null,
  video: HTMLVideoElement | null,
  t: number
) {
  const k = s.coverSize / 100;
  const side = OP3.coverSide * U * k;
  const cx = CX;
  const cy = s.coverY * U;
  const rad = s.coverRadius * U * k;

  if (s.coverOn) {
    ctx.save();
    rrPath(ctx, cx - side / 2, cy - side / 2, side, side, rad);
    ctx.clip();
    if (video) drawCoverFit(ctx, video, video.videoWidth, video.videoHeight, cx - side / 2, cy - side / 2, side, side);
    else if (img) drawCoverFit(ctx, img.src, img.w, img.h, cx - side / 2, cy - side / 2, side, side);
    else drawPlaceholderArt(ctx, cx, cy, side);
    ctx.restore();
  }

  // the turning rounded-square outline (the reference's cover frame)
  if (s.coverOutlineOn && s.outlineWidth > 0) {
    const half = OP3.coverOutlineHalf * U * k;
    const x0 = cx - half;
    const x1 = cx + half;
    const y0 = cy - half;
    const y1 = cy + half;
    const r = OP3.coverOutlineRadius * U * k;
    const L = 4 * (2 * half - 2 * r) + 2 * Math.PI * r;
    const gap = Math.max(0, Math.min(0.95, s.outlineGap / 100));
    const on = 1 - gap;
    ctx.save();
    ctx.lineWidth = s.outlineWidth * U * k;
    ctx.strokeStyle = '#ffffff';
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'round';
    rrClockwise(ctx, x0, y0, x1, y1, r);
    if (gap > 0.001) {
      const g = op3OutlineGapStart(t, s.outlineSpin);
      ctx.setLineDash([on * L, gap * L]);
      // the pattern starts "on"; shift it so the gap begins at fraction g of the path
      ctx.lineDashOffset = (on - g) * L;
    }
    ctx.stroke();
    ctx.restore();
  }

  // the pause glyph (3 bars) inside the cover, bottom left
  if (s.pauseGlyphOn && s.coverOn) {
    const w = OP3.pauseW * U * k;
    const top = s.coverY * U + (OP3.pauseTop - 131.5) * U * k;
    const h = (OP3.pauseBottom - OP3.pauseTop) * U * k;
    ctx.fillStyle = '#ffffff';
    for (const dx of OP3.pauseX) {
      rrPath(ctx, cx + dx * U * k - w / 2, top, w, h, w / 2);
      ctx.fill();
    }
  }
}

function drawTitleArtist(ctx: Ctx, U: number, CX: number, W: number, s: Ourplaylist3Settings, title: string, artist: string, lyricTitle: Op3ActiveLyric | null) {
  const maxW = W * 0.9;
  if (s.titleOn) {
    const text = title.trim();
    if (s.lyricPos === 'title' && lyricTitle) {
      drawLyricLine(ctx, U, CX, W, s, lyricTitle, s.titleY, s.titleSize, 'center');
    } else if (text) {
      const px = fitPx(ctx, text, 700, s.titleSize * U, maxW);
      ctx.font = fontStr(700, px);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = s.titleColor;
      ctx.fillText(text, CX, s.titleY * U);
    }
  }
  if (s.artistOn) {
    const text = artist.trim();
    if (text) {
      const px = fitPx(ctx, text, 400, s.artistSize * U, maxW);
      ctx.font = fontStr(400, px);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = s.artistColor;
      ctx.fillText(text, CX, s.artistY * U);
    }
  }
}

function drawControls(ctx: Ctx, U: number, CX: number, s: Ourplaylist3Settings) {
  const y = s.controlsY * U;
  // repeat circle + lemniscate
  ctx.save();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = OP3.repeatStroke * U;
  ctx.beginPath();
  ctx.arc(CX + OP3.repeatX * U, y, OP3.repeatR * U, 0, Math.PI * 2);
  ctx.stroke();
  const ix = CX + OP3.repeatX * U;
  const a = OP3.infHalfW * U;
  const b = OP3.infHalfH * U;
  ctx.lineWidth = OP3.infStroke * U;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(ix, y);
  ctx.bezierCurveTo(ix - a * 0.22, y - b * 1.12, ix - a, y - b * 1.12, ix - a, y);
  ctx.bezierCurveTo(ix - a, y + b * 1.12, ix - a * 0.22, y + b * 1.12, ix, y);
  ctx.bezierCurveTo(ix + a * 0.22, y - b * 1.12, ix + a, y - b * 1.12, ix + a, y);
  ctx.bezierCurveTo(ix + a, y + b * 1.12, ix + a * 0.22, y + b * 1.12, ix, y);
  ctx.stroke();
  ctx.restore();

  // progress line
  ctx.fillStyle = '#424242';
  const lh = OP3.lineH * U;
  rrPath(ctx, CX - OP3.lineHalf * U, y - lh / 2, 2 * OP3.lineHalf * U, lh, lh / 2);
  ctx.fill();

  // the three dots
  ctx.fillStyle = '#5b5b5b';
  for (const dx of OP3.dotX) {
    ctx.beginPath();
    ctx.arc(CX + dx * U, y, OP3.dotR * U, 0, Math.PI * 2);
    ctx.fill();
  }

  // the light pill (the "buffered" part)
  ctx.fillStyle = '#bdbdbd';
  const pw = (OP3.pillX1 - OP3.pillX0) * U;
  const ph = OP3.pillH * U;
  rrPath(ctx, CX + OP3.pillX0 * U, y - ph / 2, pw, ph, ph / 2);
  ctx.fill();

  // stop button: white disc with a black rounded square
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(CX + OP3.stopX * U, y, OP3.stopR * U, 0, Math.PI * 2);
  ctx.fill();
  const sq = OP3.stopSquare * U;
  ctx.fillStyle = '#000000';
  rrPath(ctx, CX + OP3.stopX * U - sq / 2, y - sq / 2, sq, sq, OP3.stopSquareR * U);
  ctx.fill();
}

function cardGradient(ctx: Ctx, U: number, CX: number) {
  const du0 = OP3_CARD_GRADIENT[0][0];
  const du1 = OP3_CARD_GRADIENT[OP3_CARD_GRADIENT.length - 1][0];
  const x0 = CX + du0 * U;
  const dx = (du1 - du0) * 0.8974 * U;
  const dy = (du1 - du0) * 0.3033 * U;
  const g = ctx.createLinearGradient(x0, 0, x0 + dx, dy);
  for (const [du, v] of OP3_CARD_GRADIENT) g.addColorStop(Math.max(0, Math.min(1, (du - du0) / (du1 - du0))), gray(v));
  return g;
}

/** A dark gradient bar (the card's two dark bars): dark at the top, light at the bottom. */
function darkBarFill(ctx: Ctx, top: number, bottom: number) {
  const g = ctx.createLinearGradient(0, top, 0, bottom);
  g.addColorStop(0, '#555555');
  g.addColorStop(0.3, '#595959');
  g.addColorStop(0.5, '#646464');
  g.addColorStop(0.65, '#7d7d7d');
  g.addColorStop(0.8, '#a0a0a0');
  g.addColorStop(1, '#c4c4c4');
  return g;
}

function drawCardBars(ctx: Ctx, U: number, CX: number, bars: Op3Bar[]) {
  for (const b of bars) {
    const w = b.w * U;
    const h = b.h * U;
    const x = CX + b.dx * U - w / 2;
    const y = OP3.cardBarY * U - h / 2;
    if (b.dark) {
      ctx.save();
      // the sliver at the left edge is soft (blurred) in the reference
      const soft = b.dx < OP3.cardBarX0 - 1;
      if (soft && typeof ctx.filter === 'string') ctx.filter = `blur(${(1.1 * U).toFixed(2)}px)`;
      ctx.fillStyle = darkBarFill(ctx, y, y + h);
      rrPath(ctx, x, y, w, h, w / 2);
      ctx.fill();
      ctx.restore();
    } else {
      ctx.fillStyle = '#d8d8d8';
      rrPath(ctx, x, y, w, h, w / 2);
      ctx.fill();
    }
  }
}

function drawCard(ctx: Ctx, U: number, CX: number, s: Ourplaylist3Settings, t: number, durationSec: number) {
  const x0 = CX + OP3.cardX0 * U;
  const x1 = CX + OP3.cardX1 * U;
  const y0 = OP3.cardY0 * U;
  const y1 = OP3.cardY1 * U;
  const r = OP3.cardRadius * U;
  const ins = OP3.cardInset * U;
  const ix0 = x0 + ins;
  const ix1 = x1 - ins;
  const iy0 = y0 + ins;
  const iy1 = y1 - ins;
  const ir = OP3.cardInnerRadius * U;
  const bars = op3CardBars(s.cardBars, s.cardBarScale, s.cardBarWidth);

  // the grey gradient card (ring + interior) with its bars
  ctx.save();
  rrPath(ctx, x0, y0, x1 - x0, y1 - y0, r);
  ctx.fillStyle = cardGradient(ctx, U, CX);
  ctx.fill();
  rrPath(ctx, ix0, iy0, ix1 - ix0, iy1 - iy0, ir);
  ctx.clip();
  drawCardBars(ctx, U, CX, bars);
  ctx.restore();

  // the white part of the wipe (a rounded-rect interior clipped at the moving boundary)
  const sweep = op3SweepProgress(t, durationSec, s);
  if (sweep > 0.0005) {
    const bx = s.sweepDir === 'rtl' ? ix1 - sweep * (ix1 - ix0) : ix0 + sweep * (ix1 - ix0);
    ctx.save();
    rrPath(ctx, ix0, iy0, ix1 - ix0, iy1 - iy0, ir);
    ctx.clip();
    ctx.beginPath();
    if (s.sweepDir === 'rtl') ctx.rect(ix0 - 2, iy0 - 2, bx - ix0 + 2, iy1 - iy0 + 4);
    else ctx.rect(bx, iy0 - 2, ix1 - bx + 2, iy1 - iy0 + 4);
    ctx.clip();
    ctx.fillStyle = '#fdfdfd';
    ctx.fillRect(ix0, iy0, ix1 - ix0, iy1 - iy0);
    drawCardBars(ctx, U, CX, bars);
    ctx.restore();

    // the soft dark leading edge of the wipe
    if (sweep > 0.001 && sweep < 0.999) {
      const sw = 2.4 * U;
      ctx.save();
      rrPath(ctx, ix0, iy0, ix1 - ix0, iy1 - iy0, ir);
      ctx.clip();
      const gx0 = s.sweepDir === 'rtl' ? bx : bx - sw;
      const g = ctx.createLinearGradient(gx0, 0, gx0 + sw, 0);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(0.55, 'rgba(0,0,0,0.55)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(gx0, iy0, sw, iy1 - iy0);
      ctx.restore();
    }
  }
}

function drawHomeBar(ctx: Ctx, U: number, CX: number) {
  ctx.fillStyle = '#ffffff';
  const w = (OP3.homeX1 - OP3.homeX0) * U;
  const h = OP3.homeH * U;
  rrPath(ctx, CX + OP3.homeX0 * U, OP3.homeY0 * U, w, h, h / 2);
  ctx.fill();
}

function hexRgb(h: string): [number, number, number] {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function drawLyricLine(ctx: Ctx, U: number, CX: number, W: number, s: Ourplaylist3Settings, L: Op3ActiveLyric, baseY: number, sizePx: number, align: 'center' | 'left' = 'center') {
  const space = ' ';
  let px = sizePx * U;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  const widths: number[] = [];
  const measureAll = (size: number) => {
    ctx.font = fontStr(600, size);
    let total = 0;
    widths.length = 0;
    for (const w of L.words) {
      const ww = ctx.measureText(w.text).width;
      widths.push(ww);
      total += ww;
    }
    total += ctx.measureText(space).width * Math.max(0, L.words.length - 1);
    return total;
  };
  let total = measureAll(px);
  const maxW = W * 0.92;
  if (total > maxW) {
    px = Math.max(6, px * (maxW / total));
    total = measureAll(px);
  }
  const spaceW = ctx.measureText(space).width;
  let x = align === 'center' ? CX - total / 2 : CX - W * 0.46;
  const [r, g, b] = hexRgb(s.lyricColor);
  const dim = Math.max(0, Math.min(1, s.lyricDim / 100));
  ctx.save();
  ctx.globalAlpha *= L.alpha;
  for (let i = 0; i < L.words.length; i++) {
    const w = L.words[i];
    ctx.font = fontStr(w.now ? 700 : 600, px);
    ctx.fillStyle = w.on ? s.lyricColor : `rgba(${r},${g},${b},${dim.toFixed(3)})`;
    ctx.fillText(w.text, x, baseY * U);
    x += widths[i] + spaceW;
  }
  ctx.restore();
}

function drawHandle(ctx: Ctx, U: number, CX: number, W: number, s: Ourplaylist3Settings, t: number) {
  const st = op3HandleAt(t, s);
  if (!st) return;
  const baseY = s.handleY * U;
  const px = fitPx(ctx, s.handleText, 400, s.handleSize * U, W * 0.8);
  ctx.save();
  ctx.globalAlpha *= st.alpha;
  ctx.font = fontStr(400, px);
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  const fullW = ctx.measureText(s.handleText).width;
  const left = CX - fullW / 2;
  if (st.text) {
    if (st.wipe > 0.0005) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(left + st.wipe * fullW, baseY - px * 1.4, fullW + px, px * 2);
      ctx.clip();
      ctx.fillStyle = s.handleColor;
      ctx.fillText(st.text, left, baseY);
      ctx.restore();
    } else {
      ctx.fillStyle = s.handleColor;
      ctx.fillText(st.text, left, baseY);
    }
  }
  if (st.caret) {
    const cw = OP3.handleCaretW * U;
    const ch = OP3.handleCaretH * U;
    const cx = left + fullW + OP3.handleCaretGap * U;
    ctx.fillStyle = s.handleColor;
    ctx.fillRect(cx, baseY - ch + 1.5 * U, cw, ch);
  }
  ctx.restore();
}

// ---- the frame ----------------------------------------------------------------------------------------

function clean(text: string, style: LyricStyleConfig): string {
  return shouldBlurLyricWord(text, style.blurProfanity !== false) ? maskCurseWord(text) : text;
}

export function renderOurplaylist3Frame(input: Ourplaylist3FrameInput): void {
  const { ctx, width: W, height: H, timeSec, lyrics, style, durationSec } = input;
  const s = ourplaylist3Settings(style);
  const U = op3Unit(H);
  const CX = W / 2;
  const t = timeSec;
  const D = Math.max(0.001, durationSec);

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, W, H);

  const alpha = op3Fade(t, D, s.fadeInSec, s.fadeOutSec);
  if (alpha <= 0.001) {
    ctx.restore();
    return;
  }
  ctx.globalAlpha = alpha;
  const [br, bgc, bb] = hexRgb(s.bg);
  ctx.fillStyle = `rgb(${br},${bgc},${bb})`;
  ctx.fillRect(0, 0, W, H);

  // cover media: an uploaded video (loops with the timeline, muted) > an uploaded photo > the
  // background photo (backdropImage / first prepared photo) > the dark vinyl placeholder.
  const photos = input.backdropPhotos ?? [];
  const ownPhoto = s.coverImageId ? photos.find((p) => p.id === s.coverImageId && p.sharp && p.width > 0) : null;
  const firstPhoto = photos.find((p) => p.sharp && p.width > 0) ?? null;
  const img: { src: CanvasImageSource; w: number; h: number } | null = ownPhoto
    ? { src: ownPhoto.sharp, w: ownPhoto.width, h: ownPhoto.height }
    : s.coverImageId
      ? null
      : imageReady(input.backdropImage)
        ? { src: input.backdropImage, w: input.backdropImage.width, h: input.backdropImage.height }
        : firstPhoto
          ? { src: firstPhoto.sharp, w: firstPhoto.width, h: firstPhoto.height }
          : null;
  const coverVideo = s.coverVideoId
    ? input.exporting
      ? videoReady(input.backdropVideo)
        ? input.backdropVideo
        : null
      : input.livePreview || input.isPlaying
        ? previewVideoFor(s.coverVideoId, t, Boolean(input.isPlaying))
        : null
    : null;

  // the player
  if (s.playerOn) {
    if (s.waveOn) drawWave(ctx, U, CX, op3WaveBars(s.waveBars, s.waveScale, s.waveWidth));
    if (s.coverOn || s.coverOutlineOn || s.pauseGlyphOn) drawCover(ctx, U, CX, s, img, coverVideo, t);
    drawTitleArtist(ctx, U, CX, W, s, input.title ?? '', input.artist ?? '', null);
    if (s.controlsOn) drawControls(ctx, U, CX, s);
    if (s.cardOn) drawCard(ctx, U, CX, s, t, D);
    if (s.homeBarOn) drawHomeBar(ctx, U, CX);
  }

  // lyrics: the band between the card and the home indicator (or the title spot, drawn with the title)
  const plan = s.lyricsOn ? op3LyricPlan(lyrics) : [];
  const active = plan.length ? op3ActiveLyric(plan, t, s) : null;
  if (active && s.lyricsOn) {
    const cleaned: Op3ActiveLyric = { ...active, words: active.words.map((w) => ({ ...w, text: clean(w.text, style) })) };
    if (s.lyricPos === 'title') {
      if (!s.playerOn || !s.titleOn) drawLyricLine(ctx, U, CX, W, s, cleaned, s.titleY, s.titleSize);
    } else {
      drawLyricLine(ctx, U, CX, W, s, cleaned, s.lyricY, s.lyricSize);
    }
  }

  // the typed handle at the top centre
  drawHandle(ctx, U, CX, W, s, t);

  ctx.restore();
}
