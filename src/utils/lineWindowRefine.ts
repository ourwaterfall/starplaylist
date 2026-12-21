/**
 * v3 close-up word pass (server, pure helpers): after the whole-song word pass, every line is
 * re-timed on a SHORT audio window around it (the line ± a margin). A model listening to 3-8 s of
 * audio places words far more precisely than on a 60 s chunk, and a window cannot drift.
 *
 * Every window answer is validated before it may replace anything (strict schema, monotonic, inside
 * the window, enough of the line's words, consistent with the first pass); a line whose answer
 * fails keeps its first-pass times. Nothing here talks to the network: server.ts runs the calls.
 */
import type { IndexedWordTime } from './syncCore';

export interface WindowLine {
  text: string;
  start: number;
  end: number;
  words: Array<{ text: string; start: number; end: number }>;
}

export interface LineWindow {
  line: number;
  startSec: number;
  endSec: number;
}

/** Window around each timed line: 0.8 s before, 0.8 s after (clamped to the clip), at most 14 s. */
export function planLineWindows(lines: WindowLine[], durationSec: number, padSec = 0.8, maxSec = 14): LineWindow[] {
  const out: LineWindow[] = [];
  lines.forEach((l, i) => {
    if (!l || !Array.isArray(l.words) || !l.words.length || !Number.isFinite(l.start) || !Number.isFinite(l.end)) return;
    const s = Math.max(0, Math.min(l.start, l.words[0].start) - padSec);
    let e = Math.min(durationSec, Math.max(l.end, l.words[l.words.length - 1].end) + padSec);
    if (e - s > maxSec) e = s + maxSec;
    if (e - s < 0.6) return;
    out.push({ line: i, startSec: s, endSec: e });
  });
  return out;
}

/** Strict check of one window answer. Returns absolute word times (s) per word index, or null. */
export function validateWindowAnswer(raw: unknown, wordCount: number, win: LineWindow, first: WindowLine): Array<{ start: number; end: number } | null> | null {
  const arr = raw && typeof raw === 'object' && Array.isArray((raw as { words?: unknown }).words) ? ((raw as { words: unknown[] }).words as unknown[]) : null;
  if (!arr) return null;
  const lenMs = (win.endSec - win.startSec) * 1000;
  const out: Array<{ start: number; end: number } | null> = new Array(wordCount).fill(null);
  let last = -1;
  let lastI = -1;
  for (const w of arr) {
    const x = w as Partial<IndexedWordTime>;
    if (!Number.isInteger(x.i) || !Number.isFinite(x.s) || !Number.isFinite(x.e)) return null;
    const i = x.i as number;
    const s = x.s as number;
    const e = x.e as number;
    if (i < 0 || i >= wordCount || i <= lastI) return null; // order and range
    if (s < -50 || s > lenMs + 50 || e < s - 1) return null; // inside the window
    if (s < last - 1) return null; // monotonic
    last = s;
    lastI = i;
    out[i] = { start: win.startSec + Math.max(0, s) / 1000, end: win.startSec + Math.min(lenMs, Math.max(s + 40, e)) / 1000 };
  }
  const found = out.filter(Boolean).length;
  if (found < Math.max(1, Math.ceil(wordCount * 0.7))) return null;
  // consistent with the first pass: the line may move, but not jump to another phrase
  const devs: number[] = [];
  out.forEach((t, k) => {
    if (t && first.words[k] && Number.isFinite(first.words[k].start)) devs.push(Math.abs(t.start - first.words[k].start));
  });
  devs.sort((a, b) => a - b);
  if (devs.length && devs[Math.floor(devs.length / 2)] > 1.2) return null;
  return out;
}

/**
 * Merge accepted window answers into the lines. Words the window missed are interpolated between
 * their neighbours (first-pass spacing kept), order is kept across lines.
 */
export function mergeWindowTimes(lines: WindowLine[], answers: Map<number, Array<{ start: number; end: number } | null>>): { lines: WindowLine[]; refinedLines: number } {
  let refined = 0;
  const out = lines.map((l, li) => {
    const ans = answers.get(li);
    if (!ans) return l;
    const n = l.words.length;
    const st = l.words.map((w, k) => (ans[k] ? ans[k]!.start : Number.NaN));
    const en = l.words.map((w, k) => (ans[k] ? ans[k]!.end : Number.NaN));
    // fill gaps by shifting the first-pass times with the nearest known neighbour's offset
    for (let k = 0; k < n; k++) {
      if (Number.isFinite(st[k])) continue;
      let p = k - 1;
      while (p >= 0 && !Number.isFinite(st[p])) p--;
      let q = k + 1;
      while (q < n && !Number.isFinite(st[q])) q++;
      const off = p >= 0 ? st[p] - l.words[p].start : q < n ? st[q] - l.words[q].start : 0;
      st[k] = l.words[k].start + off;
      en[k] = l.words[k].end + off;
    }
    for (let k = 1; k < n; k++) if (st[k] < st[k - 1]) st[k] = st[k - 1];
    const words = l.words.map((w, k) => ({ ...w, start: st[k], end: Math.max(st[k] + 0.04, Math.min(en[k], k + 1 < n ? Math.max(st[k + 1], st[k] + 0.04) : en[k])) }));
    refined++;
    return { ...l, words, start: words[0].start, end: Math.max(words[n - 1].end, words[0].start + 0.1) };
  });
  // never let a refined line start before the previous line's first word
  for (let i = 1; i < out.length; i++) {
    const prev = out[i - 1];
    const cur = out[i];
    if (cur.words.length && prev.words.length && cur.words[0].start < prev.words[0].start) out[i] = lines[i];
  }
  return { lines: out, refinedLines: refined };
}
