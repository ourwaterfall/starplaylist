/**
 * Primo v2 (kinetic-flip) side of Word explode + Vertical bars (wordFx.ts, 2026-12-28).
 *
 *  - The verse rows ("normal lines") of the video, in order, with the time each leaves the screen:
 *    the same rule canvasRenderer uses (a line too long for one row is cut: its first half is a verse
 *    row, the rest big words; otherwise verse / big alternate by source line or display chunk).
 *    Big-word screens never explode.
 *  - Each verse word's place on its row when the row leaves (same font, size fit, letter spacing
 *    and centring as the renderer's single row), so the letters start exactly where they were drawn.
 *  - v3: each row's start, last word and the next screen's start (explodeWindow: gone before the next line).
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { applyTextCase, splitKineticMatch, type ActiveLyricMatch } from './lyrics';
import { copyDisplayChunkMeta, displayChunkMeta } from './displayLines';
import { lineLayoutText } from './wordFinisher';
import { maskProfanityInText } from './profanity';
import { formatCanvasFontStack } from './fonts';
import { fitSingleRowFontPx } from './primoV2Layout';
import { computeUniformBigWordPx } from './lyrics';
import { shouldBlurLyricWord, maskCurseWord } from './profanity';
import { explodeRoomFreezes, explodeTimingKey, lyricsThroughFreezes, type BarsBox, type BarsLine, type ExplodeLine, type WordExplodeSettings } from './wordFx';
import type { ExplodeWordItem } from './wordFxRender';

export interface PrimoVerseSeg extends ExplodeLine {
  /** The row's line as the renderer drew it (the first half of a cut line). */
  line: LyricLine;
  lineIndex: number;
}

const SEG_CACHE = new WeakMap<readonly LyricLine[], PrimoVerseSeg[]>();
const BARS_CACHE = new WeakMap<readonly LyricLine[], PrimoBarsSeg[]>();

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
      out.push({ line: sub, lineIndex: i, start: sub.start, end: Math.max(sub.start, sub.end), lastWordStart: lastWordStart(sub), words: rowWords(sub) });
      return;
    }
    const meta = displayChunkMeta(line);
    const big = meta ? (meta.chunks > 1 ? meta.chunk % 2 === 1 : meta.sourceIndex % 2 === 1) : i % 2 === 1;
    if (big) return;
    out.push({ line, lineIndex: i, start: line.start, end: Math.max(line.start, line.end), lastWordStart: lastWordStart(line), words: rowWords(line) });
  });
  // v3: when the next screen (a verse row, a line's big words, the next line) appears - the explosion is
  // gone by then
  const screens = primoV2BarsLines(lyrics).map((x) => x.start);
  for (const seg of out) {
    let next = Infinity;
    for (const st of screens) if (st > seg.line.start + 1e-6 && st < next) next = st;
    seg.nextStart = next;
  }
  out.sort((a, b) => a.end - b.end);
  SEG_CACHE.set(lyrics, out);
  return out;
}

const ROOM_CACHE = new WeakMap<readonly LyricLine[], { key: string; out: LyricLine[] }>();

/**
 * 'Make room for explosion' (v4, 2026-12-28): the display lyrics with the screen after each exploding
 * verse row delayed just enough for its explosion (wordFx explodeRoomFreezes), so the row holds a moment
 * longer and the next screen (usually the same line's big words) waits. Same array when nothing waits.
 */
export function primoV2RoomLyrics(lyrics: LyricLine[], ex: WordExplodeSettings): LyricLine[] {
  if (!ex.on || !(ex.room > 0) || !lyrics.length) return lyrics;
  const key = explodeTimingKey(ex);
  const hit = ROOM_CACHE.get(lyrics);
  if (hit && hit.key === key) return hit.out;
  const fr = explodeRoomFreezes(primoV2VerseSegments(lyrics), ex);
  const out = lyricsThroughFreezes(lyrics, fr, copyDisplayChunkMeta);
  ROOM_CACHE.set(lyrics, { key, out });
  return out;
}

/** A screen for the bars: a verse row, or a big-word screen (one word at a time). */
export interface PrimoBarsSeg extends BarsLine {
  line: LyricLine;
  big: boolean;
}

/**
 * Every screen for the bars, in order: each lyric line, or both halves of a line cut in two (verse
 * row first, then its big words), with the same verse / big rule as the renderer.
 */
export function primoV2BarsLines(lyrics: readonly LyricLine[]): PrimoBarsSeg[] {
  const hit = BARS_CACHE.get(lyrics);
  if (hit) return hit;
  const out: PrimoBarsSeg[] = [];
  const push = (line: LyricLine, big: boolean) =>
    out.push({ line, big, start: line.start, end: Math.max(line.start, line.end), wordStarts: (line.words ?? []).map((w) => w.start).filter((x) => Number.isFinite(x)) });
  lyrics.forEach((line, i) => {
    if (!line || !Number.isFinite(line.start) || !Number.isFinite(line.end)) return;
    const a = splitKineticMatch(matchOf(line, i), line.start);
    if (a && a.match.line) {
      push(a.match.line, false);
      const b = splitKineticMatch(matchOf(line, i), Math.max(line.start, line.end) + 1e-3);
      if (b && b.big && b.match.line) push(b.match.line, true);
      return;
    }
    const meta = displayChunkMeta(line);
    const big = meta ? (meta.chunks > 1 ? meta.chunk % 2 === 1 : meta.sourceIndex % 2 === 1) : i % 2 === 1;
    push(line, big);
  });
  out.sort((x, y) => x.start - y.start);
  BARS_CACHE.set(lyrics, out);
  return out;
}

const BOX_CACHE = new Map<string, BarsBox[]>();

/**
 * The text's box on a screen once each of its words is typed, frame px, as the renderer lays it out:
 * a verse row = the words shown so far, centred, at the row's fitted size; a big screen = that one
 * big word, centred at the big-word height. (The renderer's small 'enter' and 'pop' scales are left out.)
 */
export function primoV2BarsBoxes(ctx: CanvasRenderingContext2D, style: LyricStyleConfig, width: number, height: number, seg: PrimoBarsSeg, hasSymbol: boolean): BarsBox[] {
  const { fontWeight, fontStack } = verseFace(style);
  const safeVertPos = Number.isFinite(style.verticalPosition) ? style.verticalPosition : 50;
  const centerFrameY = height * (Math.max(22, Math.min(78, safeVertPos)) / 100);
  const blurProfanity = style.blurProfanity !== false;
  const key = [seg.line.id, seg.big ? 'b' : 'v', seg.line.text, width, height, fontWeight, fontStack, style.normalTextSize ?? style.fontSize ?? 110, style.bigWordSize ?? 74, safeVertPos, style.textCase, hasSymbol ? 1 : 0, blurProfanity ? 1 : 0].join('|');
  const hit = BOX_CACHE.get(key);
  if (hit) return hit;
  const out: BarsBox[] = [];
  ctx.save();
  if (seg.big) {
    const px = computeUniformBigWordPx(width, height, style.bigWordSize ?? 74, hasSymbol);
    const y = !hasSymbol ? centerFrameY : Math.min(centerFrameY, height * 0.47);
    ctx.font = `${fontWeight} ${px}px ${fontStack}`;
    setLs(ctx, '0px');
    const words = (seg.line.words?.length ? seg.line.words.map((w) => w.text) : String(lineLayoutText(seg.line) || '').split(/\s+/)).filter(Boolean);
    for (const w of words.length ? words : ['']) {
      const raw = String(w).replace(/[^a-zA-Z0-9'\u00C0-\u024F-]/g, '').toUpperCase() || String(w).toUpperCase();
      const text = shouldBlurLyricWord(w, blurProfanity) || shouldBlurLyricWord(raw, blurProfanity) ? maskCurseWord(raw) : raw;
      const m = ctx.measureText(text);
      const asc = typeof m.actualBoundingBoxAscent === 'number' ? m.actualBoundingBoxAscent : px * 0.74;
      const desc = typeof m.actualBoundingBoxDescent === 'number' ? m.actualBoundingBoxDescent : 0;
      const hw = m.width / 2;
      const hh = (asc + desc) / 2;
      out.push({ x0: width / 2 - hw, x1: width / 2 + hw, y0: y - hh, y1: y + hh });
    }
  } else {
    const caseMode = style.textCase === 'none' ? 'lower' : style.textCase;
    const raw = applyTextCase(lineLayoutText(seg.line), caseMode);
    const fullText = blurProfanity ? maskProfanityInText(raw, true) : raw;
    const parts = fullText.split(/\s+/).filter(Boolean);
    const normalSize = style.normalTextSize ?? style.fontSize ?? 110;
    const lineFontPx = Math.max(22, Math.round((normalSize / 1080) * (height > width ? width * 1.48 : Math.min(width * 0.85, height * 1.32))));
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
    ctx.font = `${fontWeight} ${rowPx}px ${fontStack}`;
    for (let k = 0; k < Math.max(1, parts.length); k++) {
      const vis = parts.slice(0, k + 1).join(' ');
      const m = ctx.measureText(vis);
      const asc = typeof m.actualBoundingBoxAscent === 'number' ? m.actualBoundingBoxAscent : rowPx * 0.72;
      const desc = typeof m.actualBoundingBoxDescent === 'number' ? m.actualBoundingBoxDescent : rowPx * 0.16;
      const drawY = centerFrameY + (asc - desc) / 2;
      out.push({ x0: width / 2 - m.width / 2, x1: width / 2 + m.width / 2, y0: drawY - asc, y1: drawY + desc });
    }
  }
  ctx.restore();
  BOX_CACHE.set(key, out);
  while (BOX_CACHE.size > 64) BOX_CACHE.delete(BOX_CACHE.keys().next().value as string);
  return out;
}

/** When the row's last word appears (the row's start without word times). */
function lastWordStart(line: LyricLine): number {
  const ws = (line.words ?? []).map((w) => w?.start).filter((x): x is number => typeof x === 'number' && Number.isFinite(x));
  return ws.length ? Math.max(line.start, Math.max(...ws)) : line.start;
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
export function primoV2VerseWordItems(ctx: CanvasRenderingContext2D, style: LyricStyleConfig, width: number, height: number, seg: PrimoVerseSeg, which: readonly number[], age: number, seeds: readonly number[], dur?: number): ExplodeWordItem[] {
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
    out.push({ text: parts[wi], font, fontPx: rowPx, ls: -0.02 * rowPx, sq: 1, x, baseline: drawY, w, age, dur, seed: seeds[q] ?? wi });
  });
  ctx.restore();
  return out;
}
