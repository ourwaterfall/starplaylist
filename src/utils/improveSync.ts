/**
 * Improve sync (2026-12-22): re-times a whole song from SEVERAL independent timings of the vocals
 * and keeps only what they agree on.
 *
 * Why: an export of a sped-up edit was 1.2 - 3.5 s early for the first 21 s, right in the middle and
 * 0.5 - 1.7 s late at the end (measured against two Whisper models). One timing source plus one
 * tempo fit had been trusted; a 6 % wrong tempo plus rushed lines moved every word. Improve sync
 * never trusts one source:
 *
 *   1. Votes: every candidate (Groq Whisper large-v3, WhisperX, Gemini Transcribe 1, Gemini word
 *      passes on two different chunkings, Gemini close-up windows) is aligned onto the project's own
 *      words in order (alignTokenSequences, so repeats like "run run run" stay in order).
 *   2. Consensus per word: weighted median of the votes, outliers (> OUTLIER_SEC from it) dropped,
 *      weighted mean of the rest. A word heard by one source only counts as a weak anchor.
 *   3. Order: anchors that break the word order are dropped (heaviest increasing chain).
 *   4. Fill: words nobody heard keep their own rhythm between the anchors around them (piecewise
 *      map from the old times onto the anchors) - a sectional offset (whole lines early / late)
 *      is removed rather than copied; words before the first / after the last anchor are shifted
 *      by the nearest anchor's offset.
 *   5. Polish: ordered, minimum / maximum word lengths, a line ends where its last word stops
 *      (so a line never hangs on after the voice), lines never overlap, locked lines untouched.
 *
 * Words and lines are never added, removed or renamed: only times change. Pure and deterministic.
 */
import { tokenSimilarity, alignTokenSequences } from './lyricReconcile';
import { estimateSyllables, honestWordEnd, naturalWordSec, tokenizeLine } from './syncCore';
export { honestWordEnd, naturalWordSec };

/** One source's vote for one word: its start / end and how sure the text match is (q, 0..1). */
export type Vote = { start: number; end: number; q?: number } | null;

export interface CandidateWord {
  text: string;
  start: number;
  end: number;
}

/** One complete timing of the song from one source. */
export interface SyncCandidate {
  /** 'groq-whisper', 'whisperx', 'gemini-transcribe-1', 'gemini-words', 'gemini-words-b', 'gemini-closeup', ... */
  source: string;
  words: CandidateWord[];
  /** Timing trust (default by source, see SOURCE_WEIGHT). */
  weight?: number;
}

export interface ImproveLine {
  id?: string;
  text: string;
  section?: string;
  start: number;
  end: number;
  words: Array<{ text: string; start: number; end: number }>;
  locked?: boolean;
}

/** Word-timestamp ASR models place words best; Gemini passes are good at WHICH word, less at WHEN. */
export const SOURCE_WEIGHT: Record<string, number> = {
  'groq-whisper': 1.2,
  whisperx: 1.3,
  // the same models on the vocal-focus audio (src/utils/vocalFocus.ts) and Groq without the lyrics
  // prompt (a prompted Whisper can copy the prompt instead of listening): independent votes
  'groq-whisper-focus': 1.2,
  'whisperx-focus': 1.2,
  'groq-whisper-plain': 1.0,
  // 2026-12-25/26: free & keyed word-timestamp ASR models; the forced aligner times the official
  // words themselves, so it places words best of all
  'groq-whisper-turbo': 1.1,
  'cf-whisper-turbo': 1.2,
  'cf-whisper-turbo-focus': 1.2,
  'cf-nova-3': 1.25,
  'cf-nova-3-focus': 1.25,
  'cf-whisper': 0.75,
  'ovh-whisper': 1.15,
  'ovh-whisper-turbo': 1.15,
  'ovh-whisper-turbo-focus': 1.15,
  'ovh-whisper-v3': 1.2,
  'ovh-whisper-v3-focus': 1.2,
  'hf-crisper-whisper-2': 1.2,
  'hf-qwen3-asr': 1.25,
  'local-whisper': 0.95,
  'stt-ensemble': 1.15,
  deepgram: 1.2,
  'elevenlabs-scribe': 1.25,
  assemblyai: 1.15,
  gladia: 1.15,
  speechmatics: 1.15,
  'cohere-transcribe': 1.25,
  'gpu-whisper': 1.2,
  'gpu-cohere': 1.25,
  'gpu-align': 1.4,
  'hf-whisper-large-v3-turbo': 1.1,
  'gemini-transcribe-1': 1,
  'gemini-closeup': 0.9,
  'gemini-words': 0.7,
  'gemini-words-b': 0.7,
  // Powerful / Ultra Max extra windowings (server geminiWordPasses)
  'gemini-words-c': 0.7,
  'gemini-words-d': 0.7,
  'gemini-words-e': 0.7,
  'gemini-words-f': 0.7,
};
/**
 * 5x effort (2026-12-24): Powerful / Ultra Max now send up to 24 Gemini word passes. Counted one
 * by one they would outvote the word-timestamp models (Whisper, WhisperX) that place words best,
 * so the passes of one family share their say: each pass weighs base x sqrt(2 / passes) (2 passes:
 * as before; 24 passes: about 3.5x the say of 2, not 12x). Weights set by the caller are kept.
 */
export function balanceSourceWeights<C extends { source: string; weight?: number }>(cands: C[]): C[] {
  const familyOf = (s: string) => (/^gemini-words(?:-[a-z]\d*)?$/i.test(s) ? 'gemini-words' : null);
  const count = new Map<string, number>();
  for (const c of cands) {
    const f = familyOf(c.source);
    if (f) count.set(f, (count.get(f) || 0) + 1);
  }
  return cands.map((c) => {
    const f = familyOf(c.source);
    const n = f ? count.get(f) || 1 : 1;
    if (c.weight !== undefined || n <= 2) return c;
    const base = SOURCE_WEIGHT[c.source] ?? SOURCE_WEIGHT['gemini-words'] ?? 0.7;
    return { ...c, weight: Number((base * Math.sqrt(2 / n)).toFixed(3)) };
  });
}

/** A vote further than this from the weighted median is an outlier. */
export const OUTLIER_SEC = 0.35;
/** Shortest / longest a word is shown as sung. */
export const MIN_WORD_SEC = 0.06;
export const MAX_WORD_SEC = 2.5;
/** A line stays at most this long after its last word stops (the display hold covers the rest). */
export const LINE_TAIL_SEC = 0.25;

export interface WordConsensus {
  /** Consensus start (s) or null when nobody heard the word. */
  start: number | null;
  end: number | null;
  /** Sources whose vote agreed. */
  agree: number;
  /** Sources that voted at all. */
  votes: number;
  /** 0..1: agreeing weight / (all weight + a prior), lower with fewer sources. */
  confidence: number;
}

export interface OffsetSection {
  from: number;
  to: number;
  /** Median old - consensus (s): negative = the words used to show early. */
  offsetSec: number;
  words: number;
}

export interface ImproveReport {
  sources: string[];
  words: number;
  /** Words with a consensus time (two or more agreeing sources). */
  confirmed: number;
  /** Words with only one source. */
  single: number;
  /** Words nobody heard (kept in rhythm between their neighbours). */
  unheard: number;
  /** Share of anchored words within 0.2 s of the consensus, before and after. */
  before: { within200: number; meanAbsSec: number };
  after: { within200: number; meanAbsSec: number };
  /** 0..1 confidence of the old and the new timing. */
  confidenceBefore: number;
  confidenceAfter: number;
  /** Parts of the song that were systematically early / late (|median| >= 0.3 s over 4+ words). */
  offsetSections: OffsetSection[];
  lockedLines: number;
  /** Lines none of whose words any source heard (e.g. a duplicated line): kept, flagged. */
  unheardLines: number[];
}

export interface ImproveResult<T extends ImproveLine> {
  lines: T[];
  report: ImproveReport;
  consensus: WordConsensus[];
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** The project's words, flattened (line words when they match the text, else the text spread over the line). */
export function flattenWords(lines: ImproveLine[]): Array<{ line: number; k: number; text: string; start: number; end: number }> {
  const out: Array<{ line: number; k: number; text: string; start: number; end: number }> = [];
  lines.forEach((l, li) => {
    const toks = tokenizeLine(l.text);
    const ws = Array.isArray(l.words) && l.words.length && l.words.every((w) => w && finite(w.start)) ? l.words : null;
    if (ws && (ws.length === toks.length || !toks.length)) {
      ws.forEach((w, k) => out.push({ line: li, k, text: String(w.text || toks[k] || ''), start: w.start, end: finite(w.end) && w.end > w.start ? w.end : w.start + 0.2 }));
      return;
    }
    const n = Math.max(1, toks.length);
    const s0 = finite(l.start) ? l.start : 0;
    const s1 = finite(l.end) && l.end > s0 ? l.end : s0 + n * 0.3;
    toks.forEach((t, k) => out.push({ line: li, k, text: t, start: s0 + ((s1 - s0) * k) / n, end: s0 + ((s1 - s0) * (k + 1)) / n }));
  });
  return out;
}

/**
 * Align one candidate's words onto the project's words (in order). Returns, per project word, the
 * candidate word's start / end (and how sure the match is), or null. `near` (optional) favours
 * pairs close in time when the text alone is ambiguous (repeated chorus words), but never decides
 * alone.
 *
 * Dec 2026: sound-alike words match ("dee" for "di"), a word heard in pieces ("there I'm over" for
 * "Terranova") votes with its first piece's start and last piece's end, one heard word covering
 * two written ones is shared by syllables, and a misheard word sandwiched between two matched
 * words still votes for its time (weakly): ASR mishears sung words but rarely mistimes them.
 */
/**
 * A transcript's words without the ones whose times cannot be trusted: Whisper's hallucination
 * loops end in a clump of words all stamped at the same instant ("I'll find you away There I'm over"
 * at 17.84 s on the example clip). Three or more words starting within 20 ms of each other are dropped.
 */
export function cleanCandidateWords<W extends CandidateWord>(cand: W[]): W[] {
  const words = cand.filter((w) => w && typeof w.text === 'string' && w.text.trim() && finite(w.start)).slice().sort((a, b) => a.start - b.start);
  const drop = new Set<number>();
  let k = 0;
  while (k < words.length) {
    let e = k + 1;
    while (e < words.length && words[e].start - words[k].start <= 0.02) e++;
    if (e - k >= 3) for (let q = k; q < e; q++) drop.add(q);
    k = e;
  }
  return drop.size ? words.filter((_, i) => !drop.has(i)) : words;
}

export function alignCandidate(target: Array<{ text: string; start: number }>, cand: CandidateWord[], nearSec = 6): Vote[] {
  const words = cleanCandidateWords(cand);
  const out: Vote[] = target.map(() => null);
  if (!words.length || !target.length) return out;
  // candidate = "a" (the AI side), target = reference "r"
  const a = words.map((w) => w.text);
  const r = target.map((w) => w.text);
  const bonus = (i: number, j: number) => {
    const dt = Math.abs(words[i].start - target[j].start);
    return dt < nearSec ? 0.25 * (1 - dt / nearSec) : 0;
  };
  const { ops } = alignTokenSequences(a, r, bonus, { fuzzy: true });
  const endOf = (w: CandidateWord) => (finite(w.end) && w.end > w.start ? w.end : w.start + 0.2);
  const byR = new Map<number, { ai: number[]; sim: number; split: boolean }>();
  for (const op of ops) {
    if (op.a < 0 || op.r < 0) continue;
    const sim = op.sim ?? tokenSimilarity(a[op.a], r[op.r]);
    const cur = byR.get(op.r);
    if (cur) cur.ai.push(op.a);
    else byR.set(op.r, { ai: [op.a], sim, split: op.part === 'split' });
  }
  const matched = (j: number) => (byR.get(j)?.sim ?? 0) > 0;
  // split words: the heard word's time shared by syllables over the written words it covers
  const splitGroups = new Map<number, number[]>();
  byR.forEach((v, j) => {
    if (v.split) splitGroups.set(v.ai[0], [...(splitGroups.get(v.ai[0]) || []), j].sort((x, y) => x - y));
  });
  byR.forEach((v, j) => {
    const first = words[v.ai[0]];
    const last = words[v.ai[v.ai.length - 1]];
    if (v.sim <= 0) {
      // misheard: only with matched neighbours on both sides (or the clip edge) it still votes, weakly
      const left = j === 0 || matched(j - 1);
      const right = j === target.length - 1 || matched(j + 1);
      if (!(left && right)) return;
      out[j] = { start: first.start, end: endOf(last), q: 0.5 };
      return;
    }
    const q = v.sim >= 0.85 ? 1 : 0.8;
    if (v.split) {
      const group = splitGroups.get(v.ai[0]) || [j];
      const k = group.indexOf(j);
      const syl = group.map((g) => Math.max(1, estimateSyllables(r[g])));
      const tot = syl.reduce((x, y) => x + y, 0);
      const span = endOf(first) - first.start;
      const before = syl.slice(0, k).reduce((x, y) => x + y, 0);
      out[j] = { start: first.start + (span * before) / tot, end: first.start + (span * (before + syl[k])) / tot, q: q * 0.9 };
      return;
    }
    out[j] = { start: first.start, end: endOf(last), q };
  });
  return dropImplausibleVotes(target, out);
}

/**
 * A vote whose offset from the word's current time disagrees by more than `maxSec` with the
 * offsets of the votes around it (the 6 nearest by word index) is a text match in the wrong place
 * (a hallucinated tail, a repeated chorus word): dropped. A whole section shifted together keeps
 * its votes (that is what Improve sync fixes).
 */
export function dropImplausibleVotes(target: Array<{ start: number }>, votes: Vote[], maxSec = 4, k = 6): Vote[] {
  const idx = votes.map((v, j) => (v ? j : -1)).filter((j) => j >= 0);
  if (idx.length < 4) return votes;
  const off = (j: number) => votes[j]!.start - target[j].start;
  return votes.map((v, j) => {
    if (!v) return v;
    const pos = idx.indexOf(j);
    const near: number[] = [];
    for (let d = 1; near.length < k && (pos - d >= 0 || pos + d < idx.length); d++) {
      if (pos - d >= 0) near.push(off(idx[pos - d]));
      if (pos + d < idx.length && near.length < k) near.push(off(idx[pos + d]));
    }
    near.sort((a, b) => a - b);
    const med = near[Math.floor(near.length / 2)];
    return Math.abs(off(j) - med) > maxSec ? null : v;
  });
}

function weightedMedian(v: Array<{ t: number; w: number }>): number {
  const s = v.slice().sort((x, y) => x.t - y.t);
  const total = s.reduce((a, x) => a + x.w, 0);
  let acc = 0;
  for (const x of s) {
    acc += x.w;
    if (acc >= total / 2 - 1e-9) return x.t;
  }
  return s[s.length - 1].t;
}


function consensusFrom(target: unknown[], aligned: Array<{ w: number; times: Vote[] }>): WordConsensus[] {
  return target.map((_, j) => {
    const votes = aligned.filter((a) => a.times[j]).map((a) => ({ t: a.times[j]!.start, e: a.times[j]!.end, w: a.w * (a.times[j]!.q ?? 1) }));
    if (!votes.length) return { start: null, end: null, agree: 0, votes: 0, confidence: 0 };
    const med = weightedMedian(votes);
    const inl = votes.filter((v) => Math.abs(v.t - med) <= OUTLIER_SEC);
    const wsum = inl.reduce((a, v) => a + v.w, 0);
    const start = inl.reduce((a, v) => a + v.t * v.w, 0) / wsum;
    const end = weightedMedian(inl.map((v) => ({ t: v.e, w: v.w })));
    const all = votes.reduce((a, v) => a + v.w, 0);
    // share of the voting weight that agrees; a word only one source heard is a weaker anchor
    const confidence = Math.min(1, (wsum / all) * (inl.length >= 2 ? 1 : 0.7));
    return { start, end: Math.max(end, start + MIN_WORD_SEC), agree: inl.length, votes: votes.length, confidence };
  });
}

/** Local bias of one source vs the words two or more OTHER sources agree on (s, per word; 0 = none found). */
export function sourceBias(times: Vote[], strong: Array<number | null>, radiusSec = 8, k = 6): number[] {
  const pts: Array<{ t: number; r: number }> = [];
  times.forEach((v, j) => {
    if (v && strong[j] !== null) pts.push({ t: strong[j]!, r: v.start - strong[j]! });
  });
  return times.map((v) => {
    if (!v || pts.length < 3) return 0;
    const near = pts
      .map((p) => ({ d: Math.abs(p.t - v.start), r: p.r }))
      .filter((p) => p.d <= radiusSec)
      .sort((a, b) => a.d - b.d)
      .slice(0, k)
      .map((p) => p.r)
      .sort((a, b) => a - b);
    if (near.length < 3) return 0;
    const med = near[Math.floor(near.length / 2)];
    return Math.abs(med) >= 0.15 ? med : 0;
  });
}

/**
 * Per-word consensus of all candidates (see the file comment). Two passes: after the first, each
 * source's systematic offset (a whole section early / late against what the OTHER sources agree
 * on) is measured and taken out of its votes, so a source that is 1.5 s early in a verse cannot
 * drag the words only it heard.
 */
export function buildConsensus(target: Array<{ text: string; start: number; line?: number }>, candidates: SyncCandidate[], lines?: ImproveLine[]): WordConsensus[] {
  const aligned = candidates.map((c) => ({ w: c.weight ?? SOURCE_WEIGHT[c.source] ?? 0.8, times: alignCandidate(target, c.words) }));
  if (lines) for (const a of aligned) preferFirstCopy(lines, target, a.times);
  if (aligned.length < 2) return consensusFrom(target, aligned);
  const debiased = aligned.map((a, ai) => {
    // measured only against sources trusted at least as much (a weak pass never moves a strong one)
    const others = aligned.filter((b, bi) => bi !== ai && b.w >= a.w);
    // one other source only judges this one when it is trusted MORE (two equal sources cannot
    // tell which of them is off: each would be shifted by the other's errors)
    if (!others.length || (others.length === 1 && others[0].w <= a.w)) return a;
    const oc = consensusFrom(target, others);
    const strong = oc.map((c) => (c.agree >= 2 || (others.length === 1 && c.votes === 1) ? c.start : null));
    const bias = sourceBias(a.times, strong);
    return { w: a.w, times: a.times.map((v, j) => (v && bias[j] ? { ...v, start: v.start - bias[j], end: v.end - bias[j] } : v)) };
  });
  return consensusFrom(target, debiased);
}

const normLine = (t: string) => tokenizeLine(t).map((x) => x.toLowerCase().replace(/[^a-z0-9\u00c0-\u024f]/g, '')).join(' ');

/**
 * A line the sheet has twice in a row but a source heard once (a duplicated line): that source's
 * words go to the FIRST copy, so the line never shows before it is sung; the second copy then
 * follows right after it (and is flagged when no source heard it).
 */
export function preferFirstCopy(lines: ImproveLine[], flat: Array<{ line?: number }>, times: Vote[]): void {
  const idxOf = (li: number) => flat.map((w, j) => (w.line === li ? j : -1)).filter((j) => j >= 0);
  for (let li = 0; li + 1 < lines.length; li++) {
    if (lines[li].locked || lines[li + 1].locked) continue;
    if (normLine(lines[li].text) !== normLine(lines[li + 1].text)) continue;
    const a = idxOf(li);
    const b = idxOf(li + 1);
    if (a.length !== b.length || !a.length) continue;
    if (a.some((j) => times[j]) || !b.some((j) => times[j])) continue;
    a.forEach((j, k) => {
      times[j] = times[b[k]];
      times[b[k]] = null;
    });
  }
}

/** Heaviest chain of anchors whose times increase with the word index (drops out-of-order votes). */
export function orderedAnchors(cons: WordConsensus[], minConfidence = 0.3): number[] {
  const idx = cons.map((c, j) => j).filter((j) => cons[j].start !== null && cons[j].confidence >= minConfidence);
  const n = idx.length;
  const best = new Float64Array(n);
  const prev = new Int32Array(n).fill(-1);
  let top = -1;
  for (let a = 0; a < n; a++) {
    const ta = cons[idx[a]].start!;
    best[a] = cons[idx[a]].confidence;
    for (let b = Math.max(0, a - 400); b < a; b++) {
      // later word must not start before an earlier one (a tiny tolerance for words sung together)
      if (cons[idx[b]].start! <= ta + 0.02 && best[b] + cons[idx[a]].confidence > best[a]) {
        best[a] = best[b] + cons[idx[a]].confidence;
        prev[a] = b;
      }
    }
    if (top < 0 || best[a] > best[top]) top = a;
  }
  const chain: number[] = [];
  for (let k = top; k >= 0; k = prev[k]) chain.push(idx[k]);
  return chain.reverse();
}

/** Parts of the song whose old times sat systematically off the consensus. */
export function detectOffsetSections(oldStarts: number[], cons: WordConsensus[], anchors: number[], minWords = 4, minOffset = 0.3): OffsetSection[] {
  const d = anchors.map((j) => ({ j, t: cons[j].start!, off: oldStarts[j] - cons[j].start! }));
  const out: OffsetSection[] = [];
  let k = 0;
  while (k < d.length) {
    // grow a run while the offsets stay on the same side and within 0.8 s of the run's median
    let e = k + 1;
    const sign = Math.sign(d[k].off);
    while (e < d.length && Math.sign(d[e].off) === sign && Math.abs(d[e].off) >= minOffset * 0.5) e++;
    const run = d.slice(k, e);
    const offs = run.map((x) => x.off).sort((a, b) => a - b);
    const med = offs[Math.floor(offs.length / 2)];
    if (run.length >= minWords && Math.abs(med) >= minOffset) out.push({ from: run[0].t, to: run[run.length - 1].t, offsetSec: Math.round(med * 100) / 100, words: run.length });
    k = e;
  }
  return out;
}

function score(starts: number[], cons: WordConsensus[], anchors: number[]): { within200: number; meanAbsSec: number } {
  if (!anchors.length) return { within200: 0, meanAbsSec: 0 };
  let ok = 0;
  let sum = 0;
  for (const j of anchors) {
    const e = Math.abs(starts[j] - cons[j].start!);
    if (e <= 0.2) ok++;
    sum += e;
  }
  return { within200: ok / anchors.length, meanAbsSec: sum / anchors.length };
}

/**
 * Re-time `lines` from `candidates`. Locked lines keep their words and times exactly (and act as
 * firm anchors for their neighbours). The result has the same lines, ids, texts and word counts.
 */
export function improveSyncLines<T extends ImproveLine>(lines: T[], candidates: SyncCandidate[], opts: { durationSec: number }): ImproveResult<T> {
  const dur = Math.max(0.1, opts.durationSec);
  const flat = flattenWords(lines);
  const usable = candidates.filter((c) => c && Array.isArray(c.words) && c.words.length > 0);
  const cons = buildConsensus(flat, usable, lines);
  const locked = flat.map((w) => Boolean(lines[w.line]?.locked));
  // locked words are certain: they anchor their neighbours
  flat.forEach((w, j) => {
    if (locked[j]) cons[j] = { start: w.start, end: w.end, agree: 99, votes: 99, confidence: 1 };
  });
  const anchors = orderedAnchors(cons);
  const anchorSet = new Set(anchors);
  const old = flat.map((w) => w.start);

  // 4. fill: piecewise map of the old times between anchors
  const starts = new Array<number>(flat.length);
  const syl = flat.map((w) => Math.max(1, estimateSyllables(w.text)));
  /** Syllables of words [from, to). */
  const sylBetween = (from: number, to: number) => {
    let n = 0;
    for (let k = from; k < to; k++) n += syl[k];
    return n;
  };
  for (const j of anchors) starts[j] = cons[j].start!;
  const fillRange = (from: number, to: number) => {
    // words strictly between anchors `from` and `to` (either may be -1 / flat.length for the ends)
    const a = from >= 0 ? from : -1;
    const b = to < flat.length ? to : -1;
    for (let j = from + 1; j < to; j++) {
      const lj = flat[j].line;
      if (a >= 0 && b >= 0 && flat[b].line === lj && flat[a].line !== lj) {
        // first words of a line before its first heard word: the line's own spacing, back from it
        // (at most ~0.42 s per sung syllable, so a long word like "Terranova" keeps its length)
        const even = starts[a] + ((starts[b] - starts[a]) * (j - a)) / (b - a);
        starts[j] = Math.max(even, starts[b] - Math.min(old[b] - old[j], 0.15 + 0.42 * sylBetween(j, b)));
      } else if (a >= 0 && b >= 0 && flat[a].line === lj && flat[b].line !== lj) {
        // last words of a line after its last heard word: its own spacing, on from it
        const even = starts[a] + ((starts[b] - starts[a]) * (j - a)) / (b - a);
        starts[j] = Math.min(even, starts[a] + Math.min(old[j] - old[a], 0.15 + 0.42 * sylBetween(a, j)));
      } else if (a >= 0 && b >= 0) {
        const oa = old[a];
        const ob = old[b];
        const na = starts[a];
        const nb = starts[b];
        if (ob - oa > 0.05 && old[j] >= oa && old[j] <= ob) starts[j] = na + ((old[j] - oa) / (ob - oa)) * (nb - na);
        else {
          // old times out of order here: spread by syllables between the anchors
          let tot = 0;
          const syl: number[] = [];
          for (let k = a; k < b; k++) {
            syl.push(Math.max(1, estimateSyllables(flat[k].text)));
            tot += syl[syl.length - 1];
          }
          let acc = 0;
          for (let k = a; k < j; k++) acc += syl[k - a];
          starts[j] = na + (acc / tot) * (nb - na);
        }
      } else if (a >= 0) starts[j] = old[j] + (starts[a] - old[a]);
      else if (b >= 0) starts[j] = old[j] + (starts[b] - old[b]);
      else starts[j] = old[j];
    }
  };
  let prevA = -1;
  for (const j of anchors) {
    fillRange(prevA, j);
    prevA = j;
  }
  fillRange(prevA, flat.length);

  // 5. polish: ordered, inside the clip, locked words exact
  for (let j = 0; j < flat.length; j++) {
    if (locked[j]) {
      starts[j] = flat[j].start;
      continue;
    }
    let v = Math.min(dur - MIN_WORD_SEC, Math.max(0, starts[j]));
    if (j > 0 && v < starts[j - 1] + 0.01) v = Math.min(dur - MIN_WORD_SEC, starts[j - 1] + 0.01);
    starts[j] = v;
  }
  // a locked word later in the song may not be passed: squeeze the words before it
  for (let j = flat.length - 2; j >= 0; j--) {
    if (locked[j]) continue;
    if (starts[j] > starts[j + 1] - 0.01) starts[j] = Math.max(0, starts[j + 1] - 0.01);
  }
  const ends = flat.map((w, j) => {
    if (locked[j]) return w.end;
    const next = j + 1 < flat.length ? starts[j + 1] : dur;
    const sameLine = j + 1 < flat.length && flat[j + 1].line === w.line;
    const heard = cons[j].end !== null && anchorSet.has(j) ? cons[j].end! - cons[j].start! + starts[j] : null;
    // ends are estimated from the word itself, never stretched to a far-away next word / next line
    // (2026-12-31: "ALL" hung for 6 s because its end ran to the next line's start; MAX_WORD_SEC
    // still let a word stretch to 2.5 s)
    const e = honestWordEnd(starts[j], heard, sameLine ? next : Number.POSITIVE_INFINITY, w.text, !sameLine);
    return Math.min(e, starts[j] + MAX_WORD_SEC, Number.isFinite(next) ? Math.max(next, starts[j] + MIN_WORD_SEC) : e);
  });

  const outLines = lines.map((l, li) => {
    if (l.locked) return l;
    const idx = flat.map((w, j) => (w.line === li ? j : -1)).filter((j) => j >= 0);
    if (!idx.length) return l;
    const toks = tokenizeLine(l.text);
    const words = idx.map((j, k) => ({ ...(l.words?.[k] || {}), text: flat[j].text || toks[k], start: r3(starts[j]), end: r3(ends[j]) }));
    const start = words[0].start;
    const lastEnd = words[words.length - 1].end;
    const nextStart = idx[idx.length - 1] + 1 < flat.length ? starts[idx[idx.length - 1] + 1] : dur;
    const end = r3(Math.max(lastEnd, Math.min(lastEnd + LINE_TAIL_SEC, nextStart, dur)));
    return { ...l, start, end, words } as T;
  });

  const unheardLines: number[] = [];
  lines.forEach((l, li) => {
    if (l.locked) return;
    const idx = flat.map((w, j) => (w.line === li ? j : -1)).filter((j) => j >= 0);
    if (idx.length && idx.every((j) => cons[j].votes === 0)) unheardLines.push(li);
  });
  const scored = anchors.filter((j) => !locked[j]);
  const before = score(old, cons, scored);
  const after = score(starts, cons, scored);
  const conf = (s: { within200: number }) => {
    const heardShare = flat.length ? flat.filter((_, j) => cons[j].votes > 0).length / flat.length : 0;
    return Math.round(s.within200 * (0.5 + 0.5 * heardShare) * 100) / 100;
  };
  const report: ImproveReport = {
    sources: usable.map((c) => c.source),
    words: flat.length,
    confirmed: cons.filter((c, j) => !locked[j] && c.agree >= 2).length,
    single: cons.filter((c, j) => !locked[j] && c.agree === 1).length,
    unheard: cons.filter((c, j) => !locked[j] && c.votes === 0).length,
    before,
    after,
    confidenceBefore: conf(before),
    confidenceAfter: conf(after),
    offsetSections: detectOffsetSections(old, cons, scored),
    lockedLines: lines.filter((l) => l.locked).length,
    unheardLines,
  };
  return { lines: outLines, report, consensus: cons };
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** Lines timed by a candidate (for the close-up pass): the project's lines at the consensus times. */
export function consensusLines(lines: ImproveLine[], candidates: SyncCandidate[], durationSec: number): ImproveLine[] {
  return improveSyncLines(lines, candidates, { durationSec }).lines;
}

/** Plain-English one-liner for the toast. */
export function describeImprove(r: ImproveReport): string {
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  const parts = [`confidence ${pct(r.confidenceBefore)} → ${pct(r.confidenceAfter)}`, `${r.confirmed}/${r.words} words confirmed by 2+ models`];
  const worst = r.offsetSections.slice().sort((a, b) => Math.abs(b.offsetSec) - Math.abs(a.offsetSec))[0];
  if (worst) parts.push(`fixed ${Math.abs(worst.offsetSec).toFixed(1)} s ${worst.offsetSec < 0 ? 'early' : 'late'} at ${fmt(worst.from)}–${fmt(worst.to)}`);
  if (r.lockedLines) parts.push(`${r.lockedLines} locked kept`);
  return parts.join(' · ');
}

function fmt(t: number): string {
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}
