import type { LyricLine, LyricWord } from '../types/studio';

/**
 * Render-time lyric timing guard (every style, preview and export).
 *
 * Saved lyrics come from many places (free / Gemini transcription, the sync ladder, paste-and-fit,
 * manual nudges, old saves). Some of them carry timings that make a word-by-word style race:
 * words that share one start time (Whisper gives runs of identical starts), words crushed into the
 * last 20 ms of a line (normalizeWordTimings clamps late words to `end - 0.02`), starts that go
 * backwards, zero / negative durations, lines out of order. A style that reveals word i at
 * `words[i].start` then shows 3-6 words inside one or two frames: the "lyrics speed up rapidly then
 * go back to normal" glitch. Progress maths with a ~0 duration also jumps from 0 to 1 in one frame.
 *
 * This returns a copy that every renderer can draw smoothly, changing only what is broken:
 *  - lines with a non-finite start are dropped, lines are in start order, end >= start + 0.15 s
 *    (when the next line leaves room) so no line is a one-frame flash;
 *  - words inside a line start in order, inside the line, at least MIN_WORD_STEP apart when the line
 *    has room for that (else evenly spread); a crowded word moves later first (never before its
 *    voice) and a run only reaches back earlier when it would otherwise run past the line's end;
 *  - every word lasts at least MIN_WORD_DUR and ends inside its line.
 * It runs as the last step of the display pipeline (displayHold.ts holdLyricsForDisplay), after the
 * timing doctor and the holds, which leave exactly these cases behind: a run crushed into a line's
 * last frames stayed crushed (holdWords never moves a word earlier than its stamp), locked lines are
 * never doctored, and a word with a missing time passed through as NaN.
 * Clean lyrics come back as the SAME array (no copy), so caches keyed on the lyrics array keep
 * working, and a given array always maps to the same sanitized array (memoized).
 */

/** Fastest word-by-word reveal the renderer will show: 12.5 words / s. */
export const MIN_WORD_STEP = 0.08;
/** Shortest word duration (progress maths never divides by ~0). */
export const MIN_WORD_DUR = 0.05;
/** Shortest line on screen, when the next line leaves room. */
export const MIN_LINE_DUR = 0.15;

const EPS = 1e-4;
const memo = new WeakMap<readonly LyricLine[], Map<number, LyricLine[]>>();

const fin = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

/**
 * Spacing of sorted `starts` so consecutive ones are >= step apart, all inside [lo, hi] (hi = the
 * latest allowed start of the last one). Delay first: a crowded word moves later (it never shows
 * before its voice) and only when that would run past `hi` does the run reach back earlier. When
 * the span cannot hold `step` per word the words are spread evenly across it.
 */
export function spreadStarts(starts: number[], step: number, lo: number, hi: number): number[] {
  const n = starts.length;
  if (n === 0) return [];
  const room = Math.max(0, hi - lo);
  const st = n > 1 ? Math.max(0, Math.min(step, room / (n - 1))) : 0;
  const out = starts.map((s) => Math.min(Math.max(s, lo), Math.max(lo, hi)));
  for (let i = 1; i < n; i++) if (out[i] < out[i - 1] + st) out[i] = out[i - 1] + st;
  if (out[n - 1] > hi) out[n - 1] = Math.max(lo, hi);
  for (let i = n - 2; i >= 0; i--) if (out[i] > out[i + 1] - st) out[i] = out[i + 1] - st;
  for (let i = 0; i < n; i++) if (out[i] < lo + i * st) out[i] = lo + i * st;
  return out;
}

function wordsNeedFix(words: LyricWord[], lineStart: number, lineEnd: number, minStep: number): boolean {
  let prev = -Infinity;
  const room = lineEnd - MIN_WORD_DUR - lineStart;
  const step = words.length > 1 ? Math.min(minStep, Math.max(0, room) / (words.length - 1)) : 0;
  for (const w of words) {
    if (!w || !fin(w.start) || !fin(w.end)) return true;
    if (w.start < lineStart - EPS || w.end > lineEnd + EPS) return true;
    if (w.end - w.start < Math.min(MIN_WORD_DUR, lineEnd - lineStart) - EPS) return true;
    if (w.start - prev < step - EPS) return true;
    prev = w.start;
  }
  return false;
}

function fixWords(words: LyricWord[], lineStart: number, lineEnd: number, minStep: number): LyricWord[] {
  const n = words.length;
  // fill missing times by interpolating between known neighbours (or the line bounds)
  const raw = words.map((w) => (w && fin(w.start) ? w.start : NaN));
  for (let i = 0; i < n; i++) {
    if (Number.isFinite(raw[i])) continue;
    let a = i - 1;
    while (a >= 0 && !Number.isFinite(raw[a])) a--;
    let b = i + 1;
    while (b < n && !Number.isFinite(raw[b])) b++;
    const ta = a >= 0 ? raw[a] : lineStart;
    const tb = b < n ? raw[b] : lineEnd;
    const ia = a >= 0 ? a : -1;
    const ib = b < n ? b : n;
    raw[i] = ta + ((tb - ta) * (i - ia)) / (ib - ia);
  }
  const lastDur = Math.min(MIN_WORD_DUR, Math.max(0, lineEnd - lineStart));
  const lo = lineStart;
  const hi = Math.max(lo, lineEnd - lastDur);
  const clampedStarts = raw.map((s) => Math.min(Math.max(s, lo), hi));
  const starts = spreadStarts(clampedStarts, minStep, lo, hi);
  return words.map((w, i) => {
    const s = Number(starts[i].toFixed(4));
    const nextS = i < n - 1 ? starts[i + 1] : lineEnd;
    const minDur = Math.min(MIN_WORD_DUR, Math.max(0, lineEnd - s));
    let e = w && fin(w.end) ? w.end : nextS;
    // a word that ran up to the next one (the display holds do that) still does, so there is never
    // a moment with no active word between them
    const nextW = i < n - 1 ? words[i + 1] : null;
    const touched = !(w && fin(w.end)) || (nextW && fin(nextW.start) && w.end >= nextW.start - EPS);
    if (i < n - 1) e = touched ? nextS : Math.min(e, nextS);
    e = Math.max(e, s + minDur);
    e = Math.min(e, lineEnd);
    if (e < s + minDur) e = s + minDur;
    const base = (w && typeof w === 'object' ? w : { text: '' }) as LyricWord;
    return { ...base, start: s, end: Number(e.toFixed(4)) };
  });
}

/** Lyrics every renderer can draw without races. Same array back when nothing needed fixing. */
export function renderSafeLyrics(lyrics: readonly LyricLine[] | null | undefined, minWordStep = MIN_WORD_STEP): LyricLine[] {
  if (!Array.isArray(lyrics) || lyrics.length === 0) return (lyrics as LyricLine[]) ?? [];
  const step = Number.isFinite(minWordStep) ? Math.max(0, minWordStep) : MIN_WORD_STEP;
  let byStep = memo.get(lyrics);
  if (!byStep) memo.set(lyrics, (byStep = new Map()));
  const hit = byStep.get(step);
  if (hit) return hit;
  const result = sanitize(lyrics, step);
  byStep.set(step, result);
  return result;
}

function sanitize(lyrics: readonly LyricLine[], minStep: number): LyricLine[] {
  let changed = false;
  let lines = lyrics.filter((l) => {
    const ok = Boolean(l) && fin(l.start);
    if (!ok) changed = true;
    return ok;
  });
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].start < lines[i - 1].start - EPS) {
      lines = lines.map((l, k) => ({ l, k })).sort((a, b) => a.l.start - b.l.start || a.k - b.k).map((x) => x.l);
      changed = true;
      break;
    }
  }
  const out = lines.map((line, i) => {
    const nextStart = i < lines.length - 1 ? lines[i + 1].start : Infinity;
    let end = fin(line.end) ? line.end : NaN;
    const words = Array.isArray(line.words) ? line.words : [];
    if (!Number.isFinite(end)) {
      const lastW = words.length ? words[words.length - 1] : null;
      end = lastW && fin(lastW.end) && lastW.end > line.start ? lastW.end : line.start + 2;
    }
    if (end < line.start + MIN_LINE_DUR) {
      // a one-frame line: give it the minimum when the next line leaves room
      end = Math.max(end, Math.min(line.start + MIN_LINE_DUR, Math.max(end, nextStart)));
      if (end < line.start + 0.02) end = line.start + 0.02;
    }
    const lineChanged = end !== line.end || !Array.isArray(line.words);
    const needWords = words.length > 0 && wordsNeedFix(words, line.start, end, minStep);
    if (!lineChanged && !needWords) return line;
    changed = true;
    return { ...line, end, words: needWords ? fixWords(words, line.start, end, minStep) : words };
  });
  return changed ? out : (lyrics as LyricLine[]);
}
