/**
 * natlusmd v1 canvas renderer: two-colour background that flips on every item, word-cloud lyrics
 * that fade and slide into place, blurred echo copies, "..." in gaps, the handle as a small word of
 * the cloud, frame flicker. All timing / layout logic is in natlusmdStyle.ts (pure, seeded), so the
 * preview and the export draw the same frames. Cheap enough for a budget phone: the only blur is
 * done on a small offscreen copy of the text (a few hundred px), never on the full frame.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { applyTextCase } from './lyrics';
import { maskCurseWord, shouldBlurLyricWord } from './profanity';
import { formatCanvasFontStack } from './fonts';
import { splitDisplayLyrics } from './displayLines';
import {
  NAT_DOT_PITCH,
  NAT_DOT_SIZE,
  NAT_DOT_Y,
  NAT_ECHO_B_ALPHA,
  natBgDarkAt,
  natColors,
  natEchoOffsets,
  natFlicker,
  natItemAlpha,
  natItemAt,
  natLayout,
  natlusmdSettings,
  natTimeline,
  natWordAt,
  natWordEntry,
  scaleHex,
  type NatItem,
  type NatPlaced,
  type NatTimeline,
  type NatlusmdSettings,
} from './natlusmdStyle';

export interface NatlusmdFrameInput {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  /** Lyric time (offset already applied). */
  timeSec: number;
  lyrics: LyricLine[];
  style: LyricStyleConfig;
  bpm?: number;
}

/** Font stack: Arial Narrow by default (Liberation Sans Narrow on Android, bundled). */
export function natFontStack(style: LyricStyleConfig): string {
  return formatCanvasFontStack(style.fontFamily || 'Arial Narrow', style.customFontFamily);
}

function fontsGen(): string {
  if (typeof document === 'undefined') return '0';
  const f = (document as Document & { fonts?: FontFaceSet }).fonts;
  return f ? `${f.size}${f.status}` : '0';
}

// ---- caches --------------------------------------------------------------------------------------

let tlCache: { lyrics: LyricLine[] | null; sig: string; tl: NatTimeline } = { lyrics: null, sig: '', tl: { items: [], bg: [] } };
const layoutCache = new Map<string, NatPlaced[]>();

function timelineFor(lines: LyricLine[], s: NatlusmdSettings, style: LyricStyleConfig, bpm?: number): NatTimeline {
  const shown = splitDisplayLyrics(lines, s.maxWords);
  const wmText = style.watermarkMode === 'off' ? '' : (style.watermarkText || '').trim();
  const sig = [s.maxWords, s.dotsOn, s.dotsGapSec, s.gapFlipBeats, s.gapFlipBpm, s.startDark, s.seed, s.italicChance, s.wmEvery, wmText, bpm ?? 0, shown.length].join('|');
  if (tlCache.lyrics !== shown || tlCache.sig !== sig) {
    tlCache = { lyrics: shown, sig, tl: natTimeline(shown, s, { bpm, wmText }) };
    layoutCache.clear();
  }
  return tlCache.tl;
}

function displayWord(t: string, style: LyricStyleConfig): string {
  const cased = applyTextCase(t, style.textCase ?? 'none');
  return shouldBlurLyricWord(cased, style.blurProfanity !== false) ? maskCurseWord(cased) : cased;
}

function fontFor(emPx: number, italic: boolean, weight: number, stack: string): string {
  return `${italic ? 'italic ' : ''}${weight} ${emPx.toFixed(2)}px ${stack}`;
}

function layoutFor(ctx: CanvasRenderingContext2D, item: NatItem, W: number, H: number, s: NatlusmdSettings, style: LyricStyleConfig): NatPlaced[] {
  const stack = natFontStack(style);
  const weight = style.fontWeight ?? 400;
  const key = [item.key, W, H, s.seed, s.textSize, s.sizeVariety, s.spacing, s.slideDist, s.slideTime, s.wmSize, s.entry, stack, weight, style.textCase ?? 'none', fontsGen(), item.start, item.end, item.words.map((w) => w.text).join(' ')].join('|');
  const hit = layoutCache.get(key);
  if (hit) return hit;
  const shownItem: NatItem = { ...item, words: item.words.map((w) => (w.wm ? w : { ...w, text: displayWord(w.text, style) })) };
  ctx.save();
  const placed = natLayout(shownItem, W, H, s, (text, em, italic) => {
    ctx.font = fontFor(em, italic, weight, stack);
    const m = ctx.measureText(text);
    const asc = Number.isFinite(m.actualBoundingBoxAscent) ? m.actualBoundingBoxAscent : em * 0.72;
    const des = Number.isFinite(m.actualBoundingBoxDescent) ? m.actualBoundingBoxDescent : 0;
    return { width: m.width, ascent: asc, descent: Math.max(0, des) };
  });
  ctx.restore();
  if (layoutCache.size > 80) layoutCache.delete(layoutCache.keys().next().value as string);
  layoutCache.set(key, placed);
  return placed;
}

// ---- drawing -------------------------------------------------------------------------------------

interface DrawWord {
  text: string;
  font: string;
  x: number;
  y: number;
  alpha: number;
  clipFrom: number;
  width: number;
  ascent: number;
  descent: number;
}

function drawWords(ctx: CanvasRenderingContext2D, words: DrawWord[], color: string, dots: { alpha: number } | null, W: number, H: number): void {
  ctx.fillStyle = color;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  for (const w of words) {
    if (w.alpha <= 0.003) continue;
    ctx.globalAlpha = Math.min(1, w.alpha);
    ctx.font = w.font;
    if (w.clipFrom > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(w.x + w.width * w.clipFrom, w.y - w.ascent - 4, w.width * (1 - w.clipFrom) + 8, w.ascent + w.descent + 8);
      ctx.clip();
      ctx.fillText(w.text, w.x, w.y);
      ctx.restore();
    } else ctx.fillText(w.text, w.x, w.y);
  }
  if (dots && dots.alpha > 0.003) {
    const u = H; // dots measured against the 720 p height
    const sz = Math.max(1, NAT_DOT_SIZE * Math.min(u, W * 0.5625));
    const pitch = NAT_DOT_PITCH * Math.min(u, W * 0.5625);
    ctx.globalAlpha = Math.min(1, dots.alpha);
    for (let k = -1; k <= 1; k++) ctx.fillRect(W / 2 + k * pitch - sz / 2, H * NAT_DOT_Y - sz / 2, sz, sz);
  }
  ctx.globalAlpha = 1;
}

let echoCanvas: HTMLCanvasElement | OffscreenCanvas | null = null;
let echoCanvas2: HTMLCanvasElement | OffscreenCanvas | null = null;
let filterSupported: boolean | null = null;

function makeCanvas(w: number, h: number): HTMLCanvasElement | OffscreenCanvas | null {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }
  return null;
}

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Blurred copy of the text layer, drawn small (sigma ~2.5 px there) and scaled up. */
function blurredLayer(words: DrawWord[], color: string, dots: { alpha: number } | null, W: number, H: number, sigmaPx: number): { canvas: HTMLCanvasElement | OffscreenCanvas; sc: number } | null {
  const sc = Math.min(1, Math.max(0.12, 2.5 / Math.max(0.5, sigmaPx)));
  const cw = Math.max(2, Math.ceil(W * sc));
  const ch = Math.max(2, Math.ceil(H * sc));
  if (!echoCanvas || echoCanvas.width !== cw || echoCanvas.height !== ch) echoCanvas = makeCanvas(cw, ch);
  if (!echoCanvas) return null;
  const c = echoCanvas.getContext('2d') as Ctx2D | null;
  if (!c) return null;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, cw, ch);
  const small = sigmaPx * sc;
  if (filterSupported === null) filterSupported = 'filter' in c && typeof (c as CanvasRenderingContext2D).filter === 'string';
  c.save();
  if (filterSupported && small > 0.2) (c as CanvasRenderingContext2D).filter = `blur(${small.toFixed(2)}px)`;
  c.setTransform(sc, 0, 0, sc, 0, 0);
  drawWords(c as CanvasRenderingContext2D, words, color, dots, W, H);
  c.restore();
  if (!filterSupported && small > 0.4) {
    // no canvas filter (older Safari): a 3x3 tent of offset copies on a second small canvas
    if (!echoCanvas2 || echoCanvas2.width !== cw || echoCanvas2.height !== ch) echoCanvas2 = makeCanvas(cw, ch);
    const c2 = echoCanvas2?.getContext('2d') as Ctx2D | null;
    if (echoCanvas2 && c2) {
      c2.clearRect(0, 0, cw, ch);
      const d = small;
      const ws = [1, 2, 1];
      let total = 0;
      for (let yy = 0; yy < 3; yy++) for (let xx = 0; xx < 3; xx++) total += ws[xx] * ws[yy];
      let acc = 0;
      for (let yy = 0; yy < 3; yy++)
        for (let xx = 0; xx < 3; xx++) {
          const wgt = (ws[xx] * ws[yy]) / total;
          acc += wgt;
          c2.globalAlpha = wgt / acc; // running average
          c2.drawImage(echoCanvas as CanvasImageSource, (xx - 1) * d, (yy - 1) * d);
        }
      c2.globalAlpha = 1;
      return { canvas: echoCanvas2, sc };
    }
  }
  return { canvas: echoCanvas, sc };
}

export function renderNatlusmdFrame(i: NatlusmdFrameInput): void {
  const { ctx, width: W, height: H, style, timeSec: t } = i;
  const s = natlusmdSettings(style);
  const tl = timelineFor(i.lyrics, s, style, i.bpm);
  const cols = natColors(s);
  const dark = natBgDarkAt(tl, t);
  const k = natFlicker(t, s.seed, s.flicker);
  const bg = scaleHex(dark ? cols.dark : cols.light, k);
  const fg = scaleHex(dark ? cols.light : cols.dark, k);

  ctx.save();
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const idx = natItemAt(tl, t);
  if (idx >= 0) {
    const item = tl.items[idx];
    const itemAlpha = natItemAlpha(item, t, s.fadeOutMs);
    const words: DrawWord[] = [];
    let dots: { alpha: number } | null = null;
    if (item.kind === 'dots') {
      dots = { alpha: natWordEntry(s.entry === 'flicker' ? 'flicker' : 'fade', t - item.start, s.fadeInMs, s.seed, item.key).alpha * itemAlpha };
    } else {
      const stack = natFontStack(style);
      const weight = style.fontWeight ?? 400;
      for (const p of layoutFor(ctx, item, W, H, s, style)) {
        if (t < p.start) continue;
        const st = natWordAt(p, t, s);
        words.push({
          text: p.text,
          font: fontFor(p.emPx, item.italic, weight, stack),
          x: st.x,
          y: st.y,
          alpha: st.alpha * itemAlpha,
          clipFrom: st.clipFrom,
          width: p.width,
          ascent: p.ascent,
          descent: p.descent,
        });
      }
    }
    if (itemAlpha > 0.003 && (words.length || dots)) {
      if (s.echoOn && s.echoOpacity > 0) {
        const sigma = s.echoBlur * (Math.min(H, W * 0.5625) / 720);
        const layer = blurredLayer(words, fg, dots, W, H, sigma);
        if (layer) {
          const off = natEchoOffsets(s.seed);
          ctx.imageSmoothingEnabled = true;
          (ctx as CanvasRenderingContext2D & { imageSmoothingQuality?: string }).imageSmoothingQuality = 'high';
          const sw = layer.canvas.width;
          const sh = layer.canvas.height;
          const dw = sw / layer.sc;
          const dh = sh / layer.sc;
          ctx.globalAlpha = Math.min(1, (s.echoOpacity / 100) * NAT_ECHO_B_ALPHA);
          ctx.drawImage(layer.canvas as CanvasImageSource, 0, 0, sw, sh, off.b.x * W, off.b.y * H, dw, dh);
          ctx.globalAlpha = Math.min(1, s.echoOpacity / 100);
          ctx.drawImage(layer.canvas as CanvasImageSource, 0, 0, sw, sh, off.a.x * W, off.a.y * H, dw, dh);
          ctx.globalAlpha = 1;
        }
      }
      drawWords(ctx, words, fg, dots, W, H);
    }
  }
  ctx.restore();
}
