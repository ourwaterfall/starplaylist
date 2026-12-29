/**
 * Primo v2 (kinetic-flip) side of Word explode + Vertical bars (wordFx.ts, 2026-12-28).
 *
 *  - The verse rows ("normal lines") of the video, in order, with the time each leaves the screen:
 *    the same rule canvasRenderer uses (a line too long for one row is cut: its first half is a verse
 *    row, the rest big words; otherwise verse / big alternate by source line or display chunk).
 *    Big-word screens never explode.
 *  - Each verse word's place on its row when the row leaves (same font, size fit, letter spacing
 *    and centring as the renderer's single row), so the shards are cut from the word as it was drawn.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { applyTextCase, splitKineticMatch, type ActiveLyricMatch } from './lyrics';
import { displayChunkMeta } from './displayLines';
import { lineLayoutText } from './wordFinisher';
import { maskProfanityInText } from './profanity';
import { formatCanvasFontStack } from './fonts';
import { fitSingleRowFontPx } from './primoV2Layout';
import type { BarsLine, ExplodeLine } from './wordFx';
import type { ExplodeWordItem } from './wordFxRender';

export interface PrimoVerseSeg extends ExplodeLine {
  /** The row's line as the renderer drew it (the first half of a cut line). */
  line: LyricLine;
  lineIndex: number;
}

const SEG_CACHE = new WeakMap<readonly LyricLine[], PrimoVerseSeg[]>();
const BARS_CACHE = new WeakMap<readonly LyricLine[], BarsLine[]>();

const matchOf = (line: LyricLine, i: number): ActiveLyricMatch => ({ lineIndex: i, line, wordIndex: -1, wordProgress: 0, lineProgress: 0, isInGap: false });

/** The verse rows of the video in order (cached per lyrics array). */
export function primoV2VerseSegments(lyrics: readonly LyricLine[]): PrimoVerseSeg[] {
  const hit = SEG_CACHE.get(lyrics);
  if (hit) return hit;
  const out: PrimoVerseSeg[] = [];
  lyrics.forEach((line, i) => {
    if (!line || !Number.isFinite(line.start) || !Number.isFinite(line.end)) return;
    const split = splitKineticMatch(matchOf(line, i), line.start);
    if (split) {
      if (split.big || !split.match.line) return;
      const sub = split.match.line;
      out.push({ line: sub, lineIndex: i, end: Math.max(sub.start, sub.end), words: rowWords(sub) });
      return;
    }
    const meta = displayChunkMeta(line);
    const big = meta ? (meta.chunks > 1 ? meta.chunk % 2 === 1 : meta.sourceIndex % 2 === 1) : i % 2 === 1;
    if (big) return;
    out.push({ line, lineIndex: i, end: Math.max(line.start, line.end), words: rowWords(line) });
  });
  out.sort((a, b) => a.end - b.end);
  SEG_CACHE.set(lyrics, out);
  return out;
}

/** Every lyric line for the bars (on screen from its start; its typed words). */
export function primoV2BarsLines(lyrics: readonly LyricLine[]): BarsLine[] {
  const hit = BARS_CACHE.get(lyrics);
  if (hit) return hit;
  const out: BarsLine[] = lyrics
    .filter((l) => l && Number.isFinite(l.start) && Number.isFinite(l.end))
    .map((l) => ({ start: l.start, end: Math.max(l.start, l.end), wordStarts: (l.words ?? []).map((w) => w.start).filter((x) => Number.isFinite(x)) }))
    .sort((a, b) => a.start - b.start);
  BARS_CACHE.set(lyrics, out);
  return out;
}

function rowWords(line: LyricLine): string[] {
  return String(lineLayoutText(line) || '').split(/\s+/).filter(Boolean);
}

/** The renderer's verse font for this style (family / weight / stack). */
function verseFace(style: LyricStyleConfig) {
  const fontFamily = style.fontFamily || 'Coolvetica';
  const fontWeight = fontFamily === 'Coolvetica' ? 400 : fontFamily === 'Arial Narrow' ? style.fontWeight || 400 : Math.max(500, style.fontWeight || 600);
  return { fontFamily, fontWeight, fontStack: formatCanvasFontStack(fontFamily, style.customFontFamily) };
}

function setLs(ctx: CanvasRenderingContext2D, v: string) {
  if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = v;
}

/**
 * The verse row's words as drawn when it leaves the screen: font, size and each word's left edge /
 * width / baseline (only the words in `which`).
 */
export function primoV2VerseWordItems(ctx: CanvasRenderingContext2D, style: LyricStyleConfig, width: number, height: number, seg: PrimoVerseSeg, which: readonly number[], age: number, seeds: readonly number[]): ExplodeWordItem[] {
  if (!which.length) return [];
  const { fontWeight, fontStack } = verseFace(style);
  const blurProfanity = style.blurProfanity !== false;
  const caseMode = style.textCase === 'none' ? 'lower' : style.textCase;
  const raw = applyTextCase(lineLayoutText(seg.line), caseMode);
  const fullText = blurProfanity ? maskProfanityInText(raw, true) : raw;
  const parts = fullText.split(/\s+/).filter(Boolean);
  if (!parts.length) return [];
  const normalSize = style.normalTextSize ?? style.fontSize ?? 110;
  const lineFontPx = Math.max(22, Math.round((normalSize / 1080) * (height > width ? width * 1.48 : Math.min(width * 0.85, height * 1.32))));
  const safeVertPos = Number.isFinite(style.verticalPosition) ? style.verticalPosition : 50;
  const centerFrameY = height * (Math.max(22, Math.min(78, safeVertPos)) / 100);
  ctx.save();
  setLs(ctx, '-0.02em');
  const rowPx = fitSingleRowFontPx(
    (t, px) => {
      ctx.font = `${fontWeight} ${px}px ${fontStack}`;
      return ctx.measureText(t).width;
    },
    fullText,
    lineFontPx,
    width * 0.86
  );
  const font = `${fontWeight} ${rowPx}px ${fontStack}`;
  ctx.font = font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  const wl = parts.join(' ');
  const m = ctx.measureText(wl);
  const ascent = typeof m.actualBoundingBoxAscent === 'number' ? m.actualBoundingBoxAscent : rowPx * 0.72;
  const descent = typeof m.actualBoundingBoxDescent === 'number' ? m.actualBoundingBoxDescent : rowPx * 0.16;
  const leftBox = typeof m.actualBoundingBoxLeft === 'number' ? m.actualBoundingBoxLeft : m.width / 2;
  const rightBox = typeof m.actualBoundingBoxRight === 'number' ? m.actualBoundingBoxRight : m.width / 2;
  const drawX = width / 2 + (leftBox - rightBox) / 2;
  const drawY = centerFrameY + (ascent - descent) / 2;
  const rowLeft = drawX - m.width / 2;
  ctx.textAlign = 'left';
  const out: ExplodeWordItem[] = [];
  which.forEach((wi, q) => {
    if (wi < 0 || wi >= parts.length) return;
    const prefix = wi > 0 ? `${parts.slice(0, wi).join(' ')} ` : '';
    const x = rowLeft + (prefix ? ctx.measureText(prefix).width : 0);
    const w = ctx.measureText(parts[wi]).width;
    out.push({ text: parts[wi], font, fontPx: rowPx, ls: -0.02 * rowPx, sq: 1, x, baseline: drawY, w, age, seed: seeds[q] ?? wi });
  });
  ctx.restore();
  return out;
}
