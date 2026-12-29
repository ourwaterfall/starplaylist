/**
 * Display-time line splitting (2026-12-20 request): in every style an on-screen lyric line shows
 * at most DISPLAY_MAX_WORDS (6) words. A longer line is cut into balanced chunks (the fewest that
 * fit, preferring cuts after a comma / full stop or at a pause in the singing), and each chunk is
 * shown from its first word's start until the next chunk starts, so the screen moves on with the
 * words' own timing. The lyric data itself is never changed: renderers get a derived array.
 *
 * This generalises the old kinetic-flip half split (lyrics.ts splitKineticMatch), which stays in
 * place for short-word-count lines that are still very long in characters.
 */
import type { LyricLine, LyricWord } from '../types/studio';

export const DISPLAY_MAX_WORDS = 6;

export interface DisplayChunkMeta {
  /** Index of the source line in the original lyrics. */
  sourceIndex: number;
  /** Chunk number inside the source line (0-based) and how many chunks it was cut into. */
  chunk: number;
  chunks: number;
}

const META = new WeakMap<LyricLine, DisplayChunkMeta>();

/** Where a display line came from (null for a line that was not derived by splitDisplayLyrics). */
export function displayChunkMeta(line: LyricLine | null | undefined): DisplayChunkMeta | null {
  return line ? META.get(line) ?? null : null;
}

/** A derived copy of a display line (same words, other times) keeps where it came from. */
export function copyDisplayChunkMeta(from: LyricLine, to: LyricLine): void {
  const m = META.get(from);
  if (m) META.set(to, m);
}

const BREAK_AFTER = /[,;:!?.\u2014\u2013)]["'\u201d\u2019]?$/;
const STARTS_CLAUSE = /^(and|but|or|so|cause|'cause|cuz|because|when|while|if|that|then|til|till|until|like|just)$/i;

/**
 * Chunk sizes for `words` (texts) with optional start times: the fewest chunks of ≤ maxWords,
 * as even as possible, nudged toward punctuation, pauses and clause starts. Returns the start index
 * of every chunk (first is always 0).
 */
export function chunkStarts(words: string[], starts: Array<number | undefined> = [], ends: Array<number | undefined> = [], maxWords = DISPLAY_MAX_WORDS): number[] {
  const n = words.length;
  const max = Math.max(1, Math.floor(maxWords));
  if (n <= max) return [0];
  const k = Math.ceil(n / max);
  const ideal = n / k;
  // bonus for cutting BEFORE word i (1..n-1)
  const bonus = (i: number) => {
    let b = 0;
    if (BREAK_AFTER.test(words[i - 1] ?? '')) b += 2.2;
    const s = starts[i];
    const e = ends[i - 1];
    if (Number.isFinite(s) && Number.isFinite(e)) {
      const gap = (s as number) - (e as number);
      if (gap >= 0.25) b += Math.min(3, 1.2 + 1.5 * gap);
    }
    if (STARTS_CLAUSE.test((words[i] ?? '').replace(/[^\w']/g, ''))) b += 0.4;
    return b;
  };
  // dp[c][i]: best cost covering words[0..i) with c chunks
  const INF = Number.POSITIVE_INFINITY;
  const dp: number[][] = Array.from({ length: k + 1 }, () => new Array<number>(n + 1).fill(INF));
  const from: number[][] = Array.from({ length: k + 1 }, () => new Array<number>(n + 1).fill(-1));
  dp[0][0] = 0;
  for (let c = 1; c <= k; c++) {
    for (let i = 1; i <= n; i++) {
      for (let len = 1; len <= max && len <= i; len++) {
        const j = i - len;
        if (dp[c - 1][j] === INF) continue;
        const d = len - ideal;
        let cost = dp[c - 1][j] + d * d;
        if (j > 0) cost -= bonus(j);
        if (cost < dp[c][i] - 1e-9) {
          dp[c][i] = cost;
          from[c][i] = j;
        }
      }
    }
  }
  const out: number[] = [];
  let i = n;
  for (let c = k; c >= 1; c--) {
    const j = from[c][i];
    if (j < 0) return Array.from({ length: k }, (_, q) => Math.round(q * ideal));
    out.push(j);
    i = j;
  }
  return out.reverse();
}

/** Timed words of a line: its own word timings when usable, else spread over the line by characters. */
function timedWords(line: LyricLine): LyricWord[] {
  const s = Number.isFinite(line.start) ? line.start : 0;
  const e = Number.isFinite(line.end) && line.end > s ? line.end : s + 0.5;
  const ws = Array.isArray(line.words) ? line.words.filter((w) => w && String(w.text ?? '').trim()) : [];
  if (ws.length && ws.every((w) => Number.isFinite(w.start) && Number.isFinite(w.end))) {
    return ws.map((w) => ({ text: String(w.text).trim(), start: w.start, end: Math.max(w.start, w.end) }));
  }
  const parts = String(line.text ?? '').trim().split(/\s+/).filter(Boolean);
  const total = parts.reduce((a, p) => a + p.length + 1, 0) || 1;
  let acc = 0;
  return parts.map((p) => {
    const start = s + (acc / total) * (e - s);
    acc += p.length + 1;
    return { text: p, start, end: s + (acc / total) * (e - s) };
  });
}

/** Split one line into display chunks (the line itself when it already fits). */
export function splitDisplayLine(line: LyricLine, sourceIndex: number, maxWords = DISPLAY_MAX_WORDS): LyricLine[] {
  const words = timedWords(line);
  if (words.length <= maxWords) {
    META.set(line, { sourceIndex, chunk: 0, chunks: 1 });
    return [line];
  }
  const cuts = chunkStarts(
    words.map((w) => w.text),
    words.map((w) => w.start),
    words.map((w) => w.end),
    maxWords
  );
  const bounds = [...cuts, words.length];
  const out: LyricLine[] = [];
  for (let c = 0; c < cuts.length; c++) {
    const part = words.slice(bounds[c], bounds[c + 1]);
    const start = c === 0 ? Math.min(line.start, part[0].start) : part[0].start;
    const nextStart = c < cuts.length - 1 ? words[bounds[c + 1]].start : Math.max(line.end, part[part.length - 1].end);
    const sub: LyricLine = {
      ...line,
      id: `${line.id}#c${c}`,
      text: part.map((w) => w.text).join(' '),
      words: part,
      start,
      end: Math.max(start + 0.05, nextStart),
    };
    META.set(sub, { sourceIndex, chunk: c, chunks: cuts.length });
    out.push(sub);
  }
  return out;
}

const CACHE = new WeakMap<LyricLine[], { sig: string; out: LyricLine[] }>();

function signature(lines: LyricLine[]): string {
  let s = `${lines.length}`;
  for (const l of lines) {
    if (!l) {
      s += '|x';
      continue;
    }
    const w = Array.isArray(l.words) ? l.words : [];
    s += `|${l.start},${l.end},${(l.text ?? '').length},${w.length},${w.length ? w[w.length - 1]?.start : ''}`;
  }
  return s;
}

/**
 * The lyrics as they are shown: every line of more than `maxWords` words cut into chunks. Cached
 * per lyrics array (and re-derived if the array was edited in place), so renderers that key their
 * own caches on the array identity keep working.
 */
export function splitDisplayLyrics(lines: LyricLine[] | null | undefined, maxWords = DISPLAY_MAX_WORDS): LyricLine[] {
  if (!Array.isArray(lines) || !lines.length) return Array.isArray(lines) ? lines : [];
  const sig = `${maxWords}#${signature(lines)}`;
  const hit = CACHE.get(lines);
  if (hit && hit.sig === sig) return hit.out;
  let changed = false;
  const out: LyricLine[] = [];
  lines.forEach((l, i) => {
    if (!l || typeof l !== 'object') {
      out.push(l);
      return;
    }
    const parts = splitDisplayLine(l, i, maxWords);
    if (parts.length > 1) changed = true;
    out.push(...parts);
  });
  const result = changed ? out : lines;
  CACHE.set(lines, { sig, out: result });
  return result;
}
