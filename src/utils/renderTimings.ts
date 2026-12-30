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
 *  - words inside a line start in order, inside the line, at least MIN_WORD_STEP apart; a crowded
 *    word only ever moves LATER, never before its own time (the first word never before the line's
 *    first sung word; clip 1000040070: the whole last line was pulled back 0.5 s before the voice
 *    and its tail stacked at 0.03-0.08 s a word);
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
  const n0 = words.length;
  // fill missing times by interpolating between known neighbours (or the line bounds)
  const raw = words.map((w) => (w && fin(w.start) ? w.start : NaN));
  for (let i = 0; i < n0; i++) {
    if (Number.isFinite(raw[i])) continue;
    let a = i - 1;
    while (a >= 0 && !Number.isFinite(raw[a])) a--;
    let b = i + 1;
    while (b < n0 && !Number.isFinite(raw[b])) b++;
    const ta = a >= 0 ? raw[a] : lineStart;
    const tb = b < n0 ? raw[b] : lineEnd;
    const ia = a >= 0 ? a : -1;
    const ib = b < n0 ? b : n0;
    raw[i] = ta + ((tb - ta) * (i - ia)) / (ib - ia);
  }
  const lastDur = Math.min(MIN_WORD_DUR, Math.max(0, lineEnd - lineStart));
  // the line's first word is never shown before its own time (and never before the line starts)
  const lo = Math.max(lineStart, Math.min(Math.max(lineStart, lineEnd - lastDur), raw[0]));
  const hi = Math.max(lo, lineEnd - lastDur);
  // Crowded words are delayed first (never shown before their own time) and only reach back into
  // the line's own screen time before them when delaying would run past its end. When the line has
  // less room than the step needs the step shrinks to the line's room: the words stay in the line
  // and the reveal-pace limiter spreads the run across the lines after it.
  const step = n0 > 1 ? Math.max(0, Math.min(minStep, (hi - lo) / (n0 - 1))) : 0;
  const clamped = raw.map((s) => Math.min(Math.max(s, lo), hi));
  const starts = spreadStarts(clamped, step, lo, hi);
  return words.map((w, i) => {
    const s = Number(starts[i].toFixed(4));
    const nextS = i < n0 - 1 ? starts[i + 1] : lineEnd;
    const minDur = Math.min(MIN_WORD_DUR, Math.max(0, lineEnd - s));
    let e = w && fin(w.end) ? w.end : nextS;
    // a word that ran up to the next one (the display holds do that) still does, so there is never
    // a moment with no active word between them
    const nextW = i < n0 - 1 ? words[i + 1] : null;
    const touched = !(w && fin(w.end)) || (nextW && fin(nextW.start) && w.end >= nextW.start - EPS);
    if (i < n0 - 1) e = touched ? nextS : Math.min(e, nextS);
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

// ---------------------------------------------------------------------------------------------
// Reveal pace limiter (the user's recording, 2026-12-27): the words of a whole section crammed into
// a tiny window ("MY / PROMISE, / I'M / SORRY / i'm heartless, i'm nobody, / I / FEEL / LIKE / I'M"
// at 67-133 ms per word near the end of the clip, nine words in 0.57 s at its start), while the same
// lyric earlier in the song took 0.3-0.6 s per word. The timing doctor's floor (minWordSec, 0.12 s)
// only holds where a line has room, and these runs had none inside their own lines. The limiter
// looks across lines: a run of words faster than the song's own pace allows borrows time from the
// hold AFTER it (a word only ever waits longer, never shows before its voice), each word moving a
// bounded amount; when the clip ends before the run can reach the floor it is spread evenly over
// what is left.
// ---------------------------------------------------------------------------------------------

/** Words in a too-fast run may move this far (s); other words only RUN_NEIGHBOUR_SHIFT. */
export const RUN_MAX_SHIFT = 1.0;
export const RUN_NEIGHBOUR_SHIFT = 0.25;
/** The pace floor is this share of the song's median readable word step, inside [minWordSec, PACE_FLOOR_MAX]. */
export const PACE_FLOOR_SHARE = 0.45;
export const PACE_FLOOR_MAX = 0.22;

/** The pace floor for a song: 45 % of its median readable (>= 0.15 s) word-to-word step, at least `minFloor`. */
export function revealPaceFloor(lines: readonly LyricLine[], minFloor: number): number {
  const steps: number[] = [];
  let prev = NaN;
  for (const l of lines) {
    for (const w of Array.isArray(l?.words) ? l.words : []) {
      if (!w || !fin(w.start)) continue;
      const d = w.start - prev;
      // the song's comfortable pace: steps a reader can follow (the crammed runs themselves would
      // otherwise drag the estimate down to their own speed)
      if (d >= 0.15 && d < 1.5) steps.push(d);
      prev = w.start;
    }
  }
  if (steps.length < 4) return minFloor;
  steps.sort((a, b) => a - b);
  const pace = steps[Math.floor(steps.length * 0.5)];
  return Math.max(minFloor, Math.min(PACE_FLOOR_MAX, pace * PACE_FLOOR_SHARE));
}

/**
 * Spread too-fast runs of words across line boundaries (see above). `minFloor` is the display
 * hold's minWordSec (0 turns the limiter off, like the setting). Locked lines never move. Same
 * array back when nothing needed it. Expects lines in time order with ordered words (the display
 * pipeline's own output).
 */
export function limitRevealPace(lines: LyricLine[], durationSec: number, minFloor: number): LyricLine[] {
  if (!Array.isArray(lines) || lines.length === 0 || !(minFloor > 0)) return lines;
  const F = revealPaceFloor(lines, minFloor);
  type Ref = { li: number; wi: number; o: number; locked: boolean };
  const refs: Ref[] = [];
  lines.forEach((l, li) => {
    if (!l || !fin(l.start)) return;
    (Array.isArray(l.words) ? l.words : []).forEach((w, wi) => {
      if (w && fin(w.start)) refs.push({ li, wi, o: w.start, locked: l.locked === true });
    });
  });
  const n = refs.length;
  if (n < 2) return lines;
  // which words sit in a too-fast run
  const inRun = new Array<boolean>(n).fill(false);
  let any = false;
  for (let i = 1; i < n; i++) {
    if (refs[i].o - refs[i - 1].o < F - EPS) {
      inRun[i] = inRun[i - 1] = true;
      any = true;
    }
  }
  if (!any) return lines;
  const end = fin(durationSec) && durationSec > 0 ? durationSec : Infinity;
  // A word never moves earlier than its own time (clip 1000040070: the limiter reached back 1 s into
  // the previous line's hold and showed "I don't know, don't know, so don't ask me why" at 19.80,
  // cutting the hook line's last word short). It only moves later, within the shift limits; when the
  // clip ends before a run can reach the floor, the run is spread over the time that is left.
  const lo = refs.map((r) => r.o);
  const hi = refs.map((r, i) => (r.locked ? r.o : Math.min(end - MIN_WORD_DUR, r.o + (inRun[i] ? RUN_MAX_SHIFT : RUN_NEIGHBOUR_SHIFT))));
  // the song's last word keeps its time on screen before the clip ends (up to 0.6 s)
  hi[n - 1] = Math.max(refs[n - 1].o, Math.min(hi[n - 1], end - Math.min(0.6, end - refs[n - 1].o)));
  const s = refs.map((r) => r.o);
  // a too-fast word waits until the floor after the word before it ...
  for (let i = 1; i < n; i++) if (s[i] < s[i - 1] + F) s[i] = Math.max(s[i], Math.min(hi[i], s[i - 1] + F));
  // ... and the words pushed near the clip end move back, but never before their own time
  for (let i = n - 2; i >= 0; i--) if (s[i] > s[i + 1] - F) s[i] = Math.min(s[i], Math.max(lo[i], s[i + 1] - F));
  // never out of order
  for (let i = 1; i < n; i++) if (s[i] < s[i - 1]) s[i] = s[i - 1];
  // a run that still cannot get the floor (no slack left within the shift limits) is spread
  // evenly over the time it has, never left with words stacked on one instant and never before a
  // word's own time
  for (let i = 1; i < n; i++) {
    if (s[i] - s[i - 1] >= F - EPS) continue;
    const a = i - 1;
    let b = i;
    // the squeezed words plus the chain the passes packed at exactly the floor after them
    while (b + 1 < n && s[b + 1] - s[b] < F + EPS) b++;
    let fixed = false;
    for (let k = a; k <= b; k++) if (refs[k].locked) fixed = true;
    if (!fixed && b > a) {
      for (let k = a + 1; k < b; k++) s[k] = Math.max(refs[k].o, s[a] + ((s[b] - s[a]) * (k - a)) / (b - a));
      for (let k = a + 1; k <= b; k++) if (s[k] < s[k - 1]) s[k] = s[k - 1];
    }
    i = b;
  }
  let moved = false;
  for (let i = 0; i < n; i++) if (Math.abs(s[i] - refs[i].o) > 1e-6) moved = true;
  if (!moved) return lines;

  const newStarts = lines.map((l) => (Array.isArray(l?.words) ? l.words.map((w) => (w ? w.start : NaN)) : []));
  refs.forEach((r, i) => (newStarts[r.li][r.wi] = Number(s[i].toFixed(4))));
  const out = lines.map((l, li) => {
    if (!l || !fin(l.start) || !Array.isArray(l.words) || !l.words.length) return l;
    const st = newStarts[li];
    if (st.every((x, wi) => x === l.words[wi]?.start)) return l;
    const first = st.find((x) => Number.isFinite(x));
    const last = [...st].reverse().find((x) => Number.isFinite(x));
    const start = fin(first) ? Math.min(l.start, first) : l.start;
    const lineEnd = fin(last) ? Math.max(l.end, last + MIN_WORD_DUR) : l.end;
    const words = l.words.map((w, wi) => {
      if (!w || !Number.isFinite(st[wi])) return w;
      const ns = st[wi];
      const nextS = wi + 1 < st.length && Number.isFinite(st[wi + 1]) ? st[wi + 1] : lineEnd;
      const nextW = l.words[wi + 1];
      const touched = !fin(w.end) || (nextW && fin(nextW.start) && w.end >= nextW.start - EPS) || wi + 1 >= l.words.length;
      let e = touched ? (wi + 1 < l.words.length ? nextS : Math.max(w.end, ns + MIN_WORD_DUR)) : Math.min(w.end + (ns - w.start), nextS);
      e = Math.max(e, ns + Math.min(MIN_WORD_DUR, Math.max(0.02, nextS - ns)));
      return { ...w, start: ns, end: Number(e.toFixed(4)), sungEnd: w.sungEnd ?? w.end };
    });
    return { ...l, start, end: lineEnd, words };
  });
  // lines never overlap: a line ends (with its words) where the next one now starts
  for (let i = 0; i + 1 < out.length; i++) {
    const a = out[i];
    const b = out[i + 1];
    if (!a || !b || !fin(a.end) || !fin(b.start) || a.end <= b.start) continue;
    const cut = Math.max(a.start + 0.02, b.start);
    out[i] = {
      ...a,
      end: cut,
      words: (a.words || []).map((w) => (w && fin(w.end) && w.end > cut ? { ...w, end: Math.max(w.start + 0.02, cut) } : w)),
    };
  }
  return out;
}
