/**
 * Display-time line splitting (2026-12-20 request): in every style an on-screen lyric line shows
 * at most DISPLAY_MAX_WORDS (6) words. A longer line is cut into balanced chunks (the fewest that
 * fit, preferring cuts after a comma / full stop or at a pause in the singing), and each chunk is
 * shown from its first word's start until the next chunk starts, so the screen moves on with the
 * words' own timing. The lyric data itself is never changed: renderers get a derived array.
 *
 * This generalises the old kinetic-flip half split (lyrics.ts splitKineticMatch), which stays in
 * place for short-word-count lines that are still very long in characters.
 *
 * Stutters / stretched syllables written with hyphens ("tha-tha-tha-tha-tha-that", "s-s-s-star",
 * "b-b-b-baby") are expanded into their sung pieces ("tha-", "tha-", ..., "that") and shown a couple
 * of pieces per line, each line timed to the syllable it sings (2026-12-29 request: the stutter
 * should be on more lines, not one long overflowing line, and match the vocals). Ordinary hyphenated
 * words ("twenty-one", "good-bye", "rock-and-roll", "bye-bye") are left whole.
 */
import type { LyricLine, LyricWord } from '../types/studio';
import { syllableSteps, syllableTimingKey } from './syllableTiming';

export const DISPLAY_MAX_WORDS = 6;

/** Most pieces of one stuttered word shown on a single display line. */
export const STUTTER_MAX_PER_LINE = 2;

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

/** Longest repeated syllable a stutter is recognised from ("tha", "yeah", "s"). */
const STUTTER_MAX_SYLLABLE = 4;
/** Fewest hyphen-separated parts a stutter has ("bye-bye" stays a word, "la-la-la" is a stutter). */
const STUTTER_MIN_PARTS = 3;

const stutterCore = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/**
 * Pieces of a hyphenated stutter / stretched syllable, hyphen kept at the end of every piece but the
 * last: "tha-tha-tha-that" -> ["tha-", "tha-", "tha-", "that"], "s-s-s-star" -> ["s-", "s-", "s-",
 * "star"]. Null for anything else, including ordinary hyphenated words ("twenty-one", "good-bye",
 * "rock-and-roll", "bye-bye"): a stutter repeats the same short syllable at least twice in a row at
 * the start of a 3+ part hyphenated word.
 */
export function stutterPieces(text: string): string[] | null {
  const t = String(text ?? '').trim();
  if (t.indexOf('-') < 0) return null;
  const parts = t.split('-');
  if (parts.length < STUTTER_MIN_PARTS || parts.some((p) => !p)) return null;
  const first = stutterCore(parts[0]);
  if (!first || first.length > STUTTER_MAX_SYLLABLE) return null;
  let run = 1;
  while (run < parts.length && stutterCore(parts[run]) === first) run++;
  if (run < 2) return null;
  return parts.map((p, i) => (i < parts.length - 1 ? p + '-' : p));
}

interface ExpandedWords {
  words: LyricWord[];
  /** True for every word that is a piece of an expanded stutter (false for ordinary words). */
  stutter: boolean[];
  changed: boolean;
}

/**
 * Splits every stuttered word into the pieces the voice sings, each with its own start / end from
 * the shared syllable timing inside the word's sung span (syllableTiming.ts), so each piece appears
 * when its syllable is sung. Pieces the voice sings too fast for their own step ride in with the
 * next one shown (as in ririStyle.ts buildRiriUnits), keeping the word's own spelling.
 */
export function expandStutterWords(words: LyricWord[]): ExpandedWords {
  const out: LyricWord[] = [];
  const flags: boolean[] = [];
  let changed = false;
  for (const w of words) {
    const pieces = stutterPieces(w.text);
    if (!pieces) {
      out.push(w);
      flags.push(false);
      continue;
    }
    const start = w.start;
    const sungEnd = Number.isFinite(w.sungEnd) && (w.sungEnd as number) > start ? (w.sungEnd as number) : w.end;
    const cum: string[] = [];
    pieces.reduce((acc, p) => {
      cum.push(acc + p);
      return acc + p;
    }, '');
    const st = syllableSteps(cum, start, sungEnd);
    if (st.idx.length < 2) {
      out.push(w);
      flags.push(false);
      continue;
    }
    changed = true;
    let from = 0;
    st.idx.forEach((ci, k) => {
      const text = pieces.slice(from, ci + 1).join('');
      from = ci + 1;
      const pStart = k === 0 ? start : st.times[k];
      const next = k + 1 < st.times.length ? st.times[k + 1] : undefined;
      const pSungEnd = next !== undefined ? next : Math.max(sungEnd, pStart);
      const pEnd = next !== undefined ? next : Math.max(w.end, pSungEnd);
      const piece: LyricWord = { text, start: pStart, end: Math.max(pStart, pEnd), sungEnd: pSungEnd };
      if (w.backing) piece.backing = true;
      out.push(piece);
      flags.push(true);
    });
  }
  return { words: out, stutter: flags, changed };
}

/**
 * Chunk starts for a line whose words include expanded stutter pieces: each stutter run is cut
 * into groups of at most STUTTER_MAX_PER_LINE pieces (as even as possible) on display lines of its
 * own, and the ordinary words around it are chunked by chunkStarts as before.
 */
function stutterChunkCuts(words: string[], starts: number[], ends: number[], stutter: boolean[], maxWords: number): number[] {
  const n = words.length;
  const cuts: number[] = [];
  let i = 0;
  while (i < n) {
    let j = i;
    while (j < n && stutter[j] === stutter[i]) j++;
    if (i > 0) cuts.push(i);
    const len = j - i;
    if (stutter[i]) {
      const k = Math.ceil(len / STUTTER_MAX_PER_LINE);
      const base = Math.floor(len / k);
      const extra = len % k;
      let at = i;
      for (let c = 0; c < k; c++) {
        if (c > 0) cuts.push(at);
        at += base + (c < extra ? 1 : 0);
      }
    } else {
      const sub = chunkStarts(words.slice(i, j), starts.slice(i, j), ends.slice(i, j), maxWords);
      for (const c of sub) if (c > 0) cuts.push(i + c);
    }
    i = j;
  }
  const uniq = Array.from(new Set(cuts.filter((c) => c > 0 && c < n))).sort((a, b) => a - b);
  return [0, ...uniq];
}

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
  const timed = timedWords(line);
  const exp = expandStutterWords(timed);
  const words = exp.words;
  if (!exp.changed && words.length <= maxWords) {
    META.set(line, { sourceIndex, chunk: 0, chunks: 1 });
    return [line];
  }
  const texts = words.map((w) => w.text);
  const starts = words.map((w) => w.start);
  const ends = words.map((w) => w.end);
  const cuts = exp.changed ? stutterChunkCuts(texts, starts, ends, exp.stutter, maxWords) : chunkStarts(texts, starts, ends, maxWords);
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
  const sig = `${maxWords}#${syllableTimingKey()}#${signature(lines)}`;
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
