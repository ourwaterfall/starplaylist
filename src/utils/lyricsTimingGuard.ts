/**
 * Timing-only guard (2026-12-26, the user: "'improve lyrics sync' doesn't always work: it either
 * removes all of the lyrics or just doesn't work at all").
 *
 * Re-sync / Improve sync may only move words in time. Whatever a model, the server or the vote
 * hands back, the user's lines, words, ids, sections and locks stay exactly as they were:
 *
 *   - the candidate's words are aligned onto the user's words in order (fuzzy, so misheard or
 *     respelled words still match; heard-but-not-written words are ignored),
 *   - every line where enough of its words matched takes the candidate's times (unmatched words
 *     are spread between their matched neighbours); every other line keeps its old timing,
 *   - when too few words match overall (default under 50%), or the candidate is empty, nothing
 *     changes at all and the caller tells the user the old timing was kept.
 *
 * Alignment is by word order, not by time, so a sped-up / slowed edit (tempo mismatch between the
 * official timing and the clip) or a partial match (the clip sings only part of the song) still
 * transfers the times that did match. Pure: node:test runs it.
 */
import { normToken, tokenizeLine } from './syncCore';

export interface GuardWord {
  text: string;
  start: number;
  end: number;
}

export interface GuardLine {
  id?: string;
  text: string;
  start: number;
  end: number;
  words?: GuardWord[];
  section?: string;
  locked?: boolean;
}

export interface RetimeOptions {
  durationSec?: number;
  /** Share of the user's words the candidate must match, or nothing changes (default 0.5). */
  minMatch?: number;
  /** Share of a line's words that must match for that line to take the new timing (default 0.5). */
  minLineMatch?: number;
}

export interface RetimeReport {
  /** True when at least one line took new timing. */
  applied: boolean;
  /** 0..1 share of the user's words the candidate matched. */
  matched: number;
  wordsTotal: number;
  wordsMatched: number;
  linesRetimed: number;
  linesKept: number;
  /** Why nothing was applied ('empty' | 'low-match' | 'unchanged'). */
  reason?: 'empty' | 'low-match' | 'unchanged';
}

export interface RetimeResult<L extends GuardLine> {
  lines: L[];
  report: RetimeReport;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = new Array(b.length + 1).fill(0).map((_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

/** Fuzzy word match: same normalised token, or close spelling for words of 4+ letters. */
export function guardWordsMatch(a: string, b: string): boolean {
  const x = normToken(a);
  const y = normToken(b);
  if (!x || !y) return false;
  if (x === y) return true;
  // a hyphen-ended sung fragment ("ki-", "ta-", "abduct-") matches the word it starts
  // (2026-12-31: the guard rejected them, so a line full of stutters kept its old timing)
  const frag = (raw: string) => /^-|-$/.test(String(raw).trim()) && Math.min(x.length, y.length) >= 2 && (x.startsWith(y) || y.startsWith(x));
  if (frag(a) || frag(b)) return true;
  const n = Math.max(x.length, y.length);
  if (n < 4) return false;
  if ((x.startsWith(y) || y.startsWith(x)) && Math.min(x.length, y.length) >= 3) return true;
  return levenshtein(x, y) / n <= 0.34;
}

/** The words of a line with times (derived from its text and span when it has no words). */
export function lineWords(l: GuardLine): GuardWord[] {
  const ws = (l.words || []).filter((w) => w && String(w.text || '').trim());
  if (ws.length) return ws.map((w) => ({ text: String(w.text), start: Number(w.start) || 0, end: Number(w.end) || 0 }));
  const toks = tokenizeLine(l.text);
  const s = Number(l.start) || 0;
  const e = Math.max(s + 0.05, Number(l.end) || s + 0.5);
  const per = (e - s) / Math.max(1, toks.length);
  return toks.map((t, k) => ({ text: t, start: r3(s + k * per), end: r3(s + (k + 1) * per) }));
}

/**
 * Longest common subsequence of two word lists under guardWordsMatch: index pairs (a, b), in order.
 * Long songs are matched in overlapping blocks to keep memory small on budget phones.
 */
export function alignWordSequences(a: ReadonlyArray<string>, b: ReadonlyArray<string>): Array<[number, number]> {
  const n = a.length;
  const m = b.length;
  if (!n || !m) return [];
  if (n * m > 4_000_000) {
    // block-wise: proportional windows (works for partial clips as long as the order holds)
    const out: Array<[number, number]> = [];
    const block = 600;
    let bi = 0;
    for (let ai = 0; ai < n; ai += block) {
      const aEnd = Math.min(n, ai + block);
      const bEnd = Math.min(m, Math.max(bi + block, Math.round((aEnd / n) * m) + block / 2));
      const sub = alignWordSequences(a.slice(ai, aEnd), b.slice(bi, bEnd));
      for (const [x, y] of sub) out.push([ai + x, bi + y]);
      if (sub.length) bi = bi + sub[sub.length - 1][1] + 1;
      if (bi >= m) break;
    }
    return out;
  }
  const W = m + 1;
  const dp = new Uint16Array((n + 1) * W);
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const k = i * W + j;
      if (guardWordsMatch(a[i - 1], b[j - 1])) dp[k] = dp[(i - 1) * W + (j - 1)] + 1;
      else dp[k] = Math.max(dp[(i - 1) * W + j], dp[i * W + (j - 1)]);
    }
  }
  const pairs: Array<[number, number]> = [];
  let i = n;
  let j = m;
  while (i > 0 && j > 0) {
    if (guardWordsMatch(a[i - 1], b[j - 1]) && dp[i * W + j] === dp[(i - 1) * W + (j - 1)] + 1) {
      pairs.push([i - 1, j - 1]);
      i--;
      j--;
    } else if (dp[(i - 1) * W + j] >= dp[i * W + (j - 1)]) i--;
    else j--;
  }
  return pairs.reverse();
}

/**
 * The user's lines with the candidate's timing where it is trustworthy. Text, ids, sections and
 * locks are never changed, no line is ever removed or added.
 */
export function retimeKeepingText<L extends GuardLine>(before: ReadonlyArray<L>, candidate: ReadonlyArray<GuardLine> | null | undefined, opts: RetimeOptions = {}): RetimeResult<L> {
  const minMatch = opts.minMatch ?? 0.5;
  const minLineMatch = opts.minLineMatch ?? 0.5;
  const dur = Number(opts.durationSec) > 0 ? Number(opts.durationSec) : Infinity;
  const keep = (reason: RetimeReport['reason'], matched = 0, wordsMatched = 0, wordsTotal = 0): RetimeResult<L> => ({
    lines: before.slice(),
    report: { applied: false, matched, wordsTotal, wordsMatched, linesRetimed: 0, linesKept: before.length, reason },
  });
  const oldWords = before.map((l) => lineWords(l));
  const flat: Array<{ li: number; wi: number; text: string }> = [];
  oldWords.forEach((ws, li) => {
    if (before[li].locked) return;
    ws.forEach((w, wi) => flat.push({ li, wi, text: w.text }));
  });
  const total = flat.length;
  const cand = (candidate || [])
    .flatMap((l) => lineWords(l))
    .filter((w) => Number.isFinite(w.start) && Number.isFinite(w.end))
    .sort((x, y) => x.start - y.start);
  if (!before.length || !total) return keep('empty');
  if (!cand.length) return keep('empty', 0, 0, total);

  const pairs = alignWordSequences(
    flat.map((f) => f.text),
    cand.map((c) => c.text)
  );
  const matchedShare = pairs.length / total;
  if (matchedShare < minMatch) return keep('low-match', matchedShare, pairs.length, total);

  const timeOf = new Map<string, GuardWord>();
  for (const [x, y] of pairs) timeOf.set(`${flat[x].li}:${flat[x].wi}`, cand[y]);

  let retimed = 0;
  // the order guard looks at the previous line's last word START: a stretched end (a word held
  // across a gap) must not reject a corrected line that now lands earlier (2026-12-31)
  let prevEnd = -Infinity;
  const out = before.map((line, li) => {
    const ws = oldWords[li];
    if (line.locked || !ws.length) {
      if (ws.length) prevEnd = Math.max(prevEnd, ws[ws.length - 1].start);
      return line;
    }
    const got = ws.map((_, wi) => timeOf.get(`${li}:${wi}`) || null);
    const hits = got.filter(Boolean).length;
    if (hits / ws.length < minLineMatch || hits === 0) {
      prevEnd = Math.max(prevEnd, ws[ws.length - 1].start);
      return line;
    }
    // matched words take the heard times; the rest are spread between matched neighbours
    const next: GuardWord[] = ws.map((w, wi) => {
      const g = got[wi];
      return g ? { text: w.text, start: g.start, end: Math.max(g.start + 0.02, g.end) } : { text: w.text, start: NaN, end: NaN };
    });
    const avg = (() => {
      const ds = next.filter((w) => Number.isFinite(w.start)).map((w) => w.end - w.start);
      return Math.max(0.12, Math.min(0.6, ds.reduce((a, b) => a + b, 0) / Math.max(1, ds.length)));
    })();
    for (let k = 0; k < next.length; k++) {
      if (Number.isFinite(next[k].start)) continue;
      let a = k - 1;
      while (a >= 0 && !Number.isFinite(next[a].start)) a--;
      let b = k + 1;
      while (b < next.length && !Number.isFinite(next[b].start)) b++;
      const runLen = b - a - 1;
      const from = a >= 0 ? next[a].end : b < next.length ? next[b].start - runLen * avg : 0;
      const to = b < next.length ? next[b].start : from + runLen * avg;
      const per = Math.max(0.02, (to - from) / Math.max(1, runLen));
      for (let q = a + 1; q < b; q++) next[q] = { text: next[q].text, start: r3(from + (q - a - 1) * per), end: r3(from + (q - a) * per) };
      k = b - 1;
    }
    // words in order, inside the clip
    let t = 0;
    for (const w of next) {
      w.start = Math.max(t, Math.min(dur, w.start));
      w.end = Math.max(w.start + 0.02, Math.min(dur, w.end));
      if (w.end > dur) w.end = dur;
      t = w.start;
    }
    // a line that would jump before the previous line's last word is not trusted: it keeps its timing
    if (next[0].start < prevEnd - 0.5) {
      prevEnd = Math.max(prevEnd, ws[ws.length - 1].start);
      return line;
    }
    const moved = next.some((w, k) => Math.abs(w.start - ws[k].start) >= 0.01 || Math.abs(w.end - ws[k].end) >= 0.01);
    prevEnd = next[next.length - 1].start;
    if (!moved) return line;
    retimed++;
    const words = next.map((w, k) => ({ ...(line.words?.[k] || {}), text: ws[k].text, start: r3(w.start), end: r3(w.end) }));
    return { ...line, words, start: words[0].start, end: words[words.length - 1].end } as L;
  });
  return {
    lines: out,
    report: {
      applied: retimed > 0,
      matched: matchedShare,
      wordsTotal: total,
      wordsMatched: pairs.length,
      linesRetimed: retimed,
      linesKept: before.length - retimed,
      ...(retimed ? {} : { reason: 'unchanged' as const }),
    },
  };
}

/** Text fingerprint of lyrics (ids ignored): the words in order, normalised. */
export function lyricsTextKey(lines: ReadonlyArray<GuardLine>): string {
  return lines.map((l) => tokenizeLine(l.text).map(normToken).join(' ')).join('\n');
}

/**
 * For actions that are allowed to edit words (Accuracy, Missing lines, AI Resync): refuse a result
 * that wipes the lyrics (empty, or loses most of the user's words / lines).
 */
export function wipesLyrics(before: ReadonlyArray<GuardLine>, after: ReadonlyArray<GuardLine> | null | undefined, opts: { minWordShare?: number; minLineShare?: number } = {}): boolean {
  if (!before.length) return false;
  if (!after || !after.length) return true;
  const bw = before.reduce((n, l) => n + tokenizeLine(l.text).length, 0);
  const aw = after.reduce((n, l) => n + tokenizeLine(l.text).length, 0);
  if (bw > 0 && aw < bw * (opts.minWordShare ?? 0.7)) return true;
  if (after.length < Math.floor(before.length * (opts.minLineShare ?? 0.6))) return true;
  // the user's words must still be there (in order) for the most part
  const kept = alignWordSequences(
    before.flatMap((l) => tokenizeLine(l.text)),
    after.flatMap((l) => tokenizeLine(l.text))
  ).length;
  return bw > 0 && kept < bw * 0.5;
}

/** One short line for the toast / status about what a guarded re-time did. */
export function describeRetime(r: RetimeReport): string {
  const pct = Math.round(r.matched * 100);
  if (r.reason === 'empty') return 'the new alignment came back empty, so your timing was kept';
  if (r.reason === 'low-match') return `the new alignment matched only ${pct}% of your words, so your timing was kept`;
  if (r.reason === 'unchanged') return 'the timing already matched: nothing to move';
  return `re-timed ${r.linesRetimed} of ${r.linesRetimed + r.linesKept} lines (${pct}% of words matched${r.linesKept ? `; ${r.linesKept} unsure ${r.linesKept === 1 ? 'line kept its' : 'lines kept their'} timing` : ''}), your words unchanged`;
}
