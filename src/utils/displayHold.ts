/**
 * Display hold (2026-12 request): in every style a lyric line, and its last word, stays on screen
 * until the next line (or, in one-word-at-a-time styles, the next word) begins. Nothing blinks out
 * into a blank frame between two sung lines any more.
 *
 *  - Each line is held from its own end until the next line starts, at most `maxHoldSec` past its
 *    sung end (a genuinely long instrumental still clears the screen). The last line holds through
 *    the end of the clip (`holdThroughEnd`).
 *  - Inside a line each word stays the active word until the next word starts; the last word
 *    stays until the (held) line end.
 *  - Words sung faster than a frame still get on screen: word starts closer than `minWordSec` are
 *    nudged apart (display only, never past the line's end).
 *
 * The lyric data is never changed: renderers get a derived, cached array, exactly like
 * splitDisplayLyrics. A hold never makes two lines overlap (findActiveLyric shows the first line
 * that contains the time, so an overlap would hide the next line's start).
 */
import type { LyricLine, LyricWord } from '../types/studio';
import { tagWordIndexes } from './lyricTags';
import { cleanLyricLineBrackets } from './lyricClean';
import { doctorLyricTiming } from './lyricTimingDoctor';
import { MIN_WORD_STEP, limitRevealPace, renderSafeLyrics } from './renderTimings';

export interface DisplayHoldSettings {
  /** Longest a line stays after its sung end when the next line is further away (s). 0 = no hold. */
  maxHoldSec: number;
  /** The last line stays until the end of the clip. */
  holdThroughEnd: boolean;
  /** Shortest time a word is the active word on screen (s); 0.12 s ≈ 7 frames at 60 fps (was 0.05, which flashed). */
  minWordSec: number;
}

export const DEFAULT_DISPLAY_HOLD: DisplayHoldSettings = { maxHoldSec: 5, holdThroughEnd: true, minWordSec: 0.12 };
export const DISPLAY_HOLD_MAX_SEC = 15;

export function sanitizeDisplayHold(raw: unknown): DisplayHoldSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<DisplayHoldSettings>;
  const hold = Number(r.maxHoldSec);
  const minW = Number(r.minWordSec);
  return {
    maxHoldSec: Number.isFinite(hold) ? Math.min(DISPLAY_HOLD_MAX_SEC, Math.max(0, hold)) : DEFAULT_DISPLAY_HOLD.maxHoldSec,
    holdThroughEnd: r.holdThroughEnd === false ? false : DEFAULT_DISPLAY_HOLD.holdThroughEnd,
    minWordSec: Number.isFinite(minW) ? Math.min(0.2, Math.max(0, minW)) : DEFAULT_DISPLAY_HOLD.minWordSec,
  };
}

// The device setting (Lyrics settings), read once and kept in memory so the per-frame renderer
// never touches storage. syncSettings.saveSyncSettings updates it.
let current: DisplayHoldSettings = { ...DEFAULT_DISPLAY_HOLD };
export function setDisplayHoldSettings(next: Partial<DisplayHoldSettings>): void {
  current = sanitizeDisplayHold({ ...current, ...next });
}
export function getDisplayHoldSettings(): DisplayHoldSettings {
  return current;
}

const valid = (l: LyricLine | null | undefined): l is LyricLine => Boolean(l && typeof l === 'object' && Number.isFinite(l.start) && Number.isFinite(l.end));

/** Hold one line's words: each word active until the next starts, the last until `lineEnd`. */
function holdWords(words: LyricWord[], lineEnd: number, minWordSec: number): { words: LyricWord[]; changed: boolean } {
  let changed = false;
  const ok = words.every((w) => w && Number.isFinite(w.start) && Number.isFinite(w.end));
  if (!ok || words.length === 0) return { words, changed };
  // 1. starts at least minWordSec apart (display only; never past lineEnd - minWordSec)
  const starts = words.map((w) => w.start);
  if (minWordSec > 0) {
    for (let i = 1; i < starts.length; i++) {
      const lo = starts[i - 1] + minWordSec;
      if (starts[i] < lo) {
        starts[i] = lo;
        changed = true;
      }
    }
    // pushed past the line's end: pull back towards the end, but never earlier than the word is
    // sung (a word must not appear before its voice); spacing shrinks below minWordSec instead
    const n = starts.length;
    const limit = lineEnd - minWordSec;
    if (n > 1 && starts[n - 1] > limit) {
      for (let i = n - 1; i >= 1; i--) {
        const cap = i === n - 1 ? limit : starts[i + 1] - minWordSec;
        const v = Math.max(words[i].start, Math.min(starts[i], cap));
        if (v !== starts[i]) starts[i] = v;
      }
      for (let i = 1; i < n; i++) if (starts[i] < starts[i - 1]) starts[i] = starts[i - 1];
    }
  }
  const out = words.map((w, i) => {
    // active until the next word starts; the last word until the (held) line end
    const e = Math.max(starts[i], i + 1 < words.length ? starts[i + 1] : Math.max(lineEnd, w.end));
    if (Math.abs(e - w.end) > 1e-9 || Math.abs(starts[i] - w.start) > 1e-9) {
      changed = true;
      return { ...w, start: starts[i], end: e, sungEnd: w.sungEnd ?? w.end };
    }
    return w;
  });
  return { words: out, changed };
}

/**
 * Display timing that can never run ahead of the voice (2026-12-22): inside each line word starts
 * never go backwards (a word with an out-of-order time waits for the word before it), the line
 * appears exactly when its first word is sung (never before, never after), and a line never covers
 * the next one: its end is cut at the next line's first word, and a next line that starts a hair
 * (<= 0.25 s) before this line's last word waits for that word so no word is skipped. Display
 * only, like the holds.
 */
export function orderLyricsForDisplay(lines: LyricLine[], minWordSec = DEFAULT_DISPLAY_HOLD.minWordSec): LyricLine[] {
  if (!Array.isArray(lines) || lines.length === 0) return Array.isArray(lines) ? lines : [];
  let changed = false;
  const out = lines.map((line) => {
    if (!valid(line)) return line;
    const ws = Array.isArray(line.words) ? line.words : [];
    if (!ws.length || !ws.every((w) => w && Number.isFinite(w.start) && Number.isFinite(w.end))) return line;
    let floor = -Infinity;
    let wc = false;
    const words = ws.map((w) => {
      const st = Math.max(w.start, floor);
      floor = st;
      if (st !== w.start) {
        wc = true;
        return { ...w, start: st, end: Math.max(st, w.end) };
      }
      return w;
    });
    const start = words[0].start;
    const end = Math.max(line.end, start, words[words.length - 1].end);
    if (!wc && start === line.start && end === line.end) return line;
    changed = true;
    return { ...line, start, end, words };
  });
  // neighbours in time order
  const order = out.map((_, i) => i).filter((i) => valid(out[i])).sort((a, b) => out[a].start - out[b].start || a - b);
  for (let k = 0; k + 1 < order.length; k++) {
    const a = out[order[k]];
    const bi = order[k + 1];
    const b = out[bi];
    if (!(b.start > a.start)) continue;
    const aw = Array.isArray(a.words) ? a.words : [];
    const lastA = aw.length ? aw[aw.length - 1].start : a.start;
    const need = lastA + minWordSec;
    if (b.start < need && need - b.start <= 0.25) {
      // the next line waits a moment for this line's last word
      const bw = Array.isArray(b.words) ? b.words.map((w) => (w.start < need ? { ...w, start: need, end: Math.max(need, w.end) } : w)) : b.words;
      out[bi] = { ...b, start: need, end: Math.max(b.end, need), words: bw };
      changed = true;
    }
    const nb = out[bi];
    if (a.end > nb.start) {
      out[order[k]] = { ...a, end: nb.start, words: aw.map((w) => (w.end > nb.start ? { ...w, end: Math.max(w.start, nb.start) } : w)) };
      changed = true;
    }
  }
  return changed ? out : lines;
}

/**
 * The lyrics as they are shown, with holds applied (see file comment). `durationSec` is the clip
 * length (the last line holds to it).
 */
export function holdLyricsForDisplay(input: LyricLine[], durationSec: number, settings: DisplayHoldSettings = current): LyricLine[] {
  if (!Array.isArray(input) || input.length === 0) return Array.isArray(input) ? input : [];
  const s = settings;
  // the timing doctor first (lyricTimingDoctor.ts): overlaps resolved without hiding words, stray
  // first words, duplicates and squeezed words fixed, so nothing flashes or gets cut off
  const doctored = doctorLyricTiming(input, { durationSec, minWordSec: s.minWordSec, tailSec: 0, dropSqueezedBacking: true }).lines;
  const ordered = orderLyricsForDisplay(doctored, s.minWordSec);
  // non-lyric tags ("[music]", "(applause)", "♪") are never shown (lyricTags.ts): dropped here, and
  // where one starts the line before stops holding (its time is a gap, not more of that line).
  // No bracket ever reaches the screen either: sung "(oh-oh)" shows as "oh-oh" (lyricClean.ts).
  const barriers: number[] = [];
  let tagged = false;
  const lines: LyricLine[] = [];
  for (const l of ordered) {
    if (!valid(l)) {
      lines.push(l);
      continue;
    }
    const st = cleanLyricLineBrackets(l);
    if (st === l) {
      lines.push(l);
      continue;
    }
    tagged = true;
    const ws = Array.isArray(l.words) ? l.words : [];
    if (ws.length) {
      const tags = tagWordIndexes(ws);
      ws.forEach((w, i) => tags.has(i) && Number.isFinite(w?.start) && barriers.push(w.start));
      if (!st && !tags.size && Number.isFinite(l.start)) barriers.push(l.start);
    } else if (!st) barriers.push(l.start);
    if (st) lines.push(st);
  }
  barriers.sort((a, b) => a - b);
  // next line start for each line, in time order (lines are normally sorted; be safe)
  const order = lines.map((l, i) => i).filter((i) => valid(lines[i])).sort((a, b) => lines[a].start - lines[b].start || a - b);
  const nextStart = new Map<number, number>();
  for (let k = 0; k < order.length; k++) {
    const i = order[k];
    let n = Number.POSITIVE_INFINITY;
    for (let q = k + 1; q < order.length; q++) {
      if (lines[order[q]].start > lines[i].start) {
        n = lines[order[q]].start;
        break;
      }
    }
    nextStart.set(i, n);
  }
  const dur = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : Number.POSITIVE_INFINITY;
  let changed = tagged;
  const out = lines.map((line, i) => {
    if (!valid(line)) return line;
    const ws = Array.isArray(line.words) ? line.words : [];
    const lastWordEnd = ws.reduce((m, w) => (w && Number.isFinite(w.end) ? Math.max(m, w.end) : m), line.start);
    const sungEnd = Math.max(line.end, line.start, lastWordEnd);
    let next = nextStart.get(i) ?? Number.POSITIVE_INFINITY;
    for (const b of barriers) {
      if (b >= sungEnd - 1e-6) {
        next = Math.min(next, Math.max(b, sungEnd));
        break;
      }
    }
    let end = sungEnd;
    if (Number.isFinite(next)) {
      // hold up to the next line, at most maxHoldSec past the sung end; never into the next line
      if (s.maxHoldSec > 0) end = Math.max(sungEnd, Math.min(next, sungEnd + s.maxHoldSec));
      if (end > next && line.end <= next) end = Math.max(line.end, next);
    } else if (s.holdThroughEnd && Number.isFinite(dur)) {
      end = Math.max(sungEnd, dur);
    } else if (s.maxHoldSec > 0) {
      end = Math.min(Number.isFinite(dur) ? Math.max(sungEnd, dur) : sungEnd + s.maxHoldSec, sungEnd + s.maxHoldSec);
    }
    // a line still gets at least ~3 frames on screen
    if (end - line.start < 0.05) end = Math.min(line.start + 0.05, Number.isFinite(next) ? Math.max(next, line.end) : line.start + 0.05);
    const held = ws.length ? holdWords(ws, end, s.minWordSec) : { words: ws, changed: false };
    if (!held.changed && Math.abs(end - line.end) < 1e-9) return line;
    changed = true;
    return { ...line, end, words: held.words };
  });
  // last guard (renderTimings.ts): no word-by-word race (crushed / locked runs, missing times),
  // no line out of order. Same array back when nothing needed it.
  const safe = renderSafeLyrics(changed ? out : ordered, Math.min(MIN_WORD_STEP, s.minWordSec));
  // reveal pace (renderTimings.ts): a section crammed into a tiny window borrows time from the holds
  // around it, across lines, so words never race past at 2-4 frames each
  return limitRevealPace(safe, durationSec, s.minWordSec);
}

const CACHE = new WeakMap<LyricLine[], { sig: string; out: LyricLine[] }>();

function signature(lines: LyricLine[], durationSec: number, s: DisplayHoldSettings): string {
  let sig = `${durationSec}|${s.maxHoldSec}|${s.holdThroughEnd}|${s.minWordSec}|${lines.length}`;
  for (const l of lines) {
    if (!l) {
      sig += '|x';
      continue;
    }
    const w = Array.isArray(l.words) ? l.words : [];
    sig += `|${l.start},${l.end},${w.length}`;
    for (const x of w) sig += `,${x?.start},${x?.end}`;
  }
  return sig;
}

/** Cached holdLyricsForDisplay (per lyrics array; re-derived if it was edited in place). */
export function heldDisplayLyrics(lines: LyricLine[] | null | undefined, durationSec: number, settings: DisplayHoldSettings = current): LyricLine[] {
  if (!Array.isArray(lines) || !lines.length) return Array.isArray(lines) ? lines : [];
  const sig = signature(lines, durationSec, settings);
  const hit = CACHE.get(lines);
  if (hit && hit.sig === sig) return hit.out;
  const out = holdLyricsForDisplay(lines, durationSec, settings);
  CACHE.set(lines, { sig, out });
  return out;
}
