/**
 * Lyric alignment helpers (Dec 2026) for the case the rest of the sync engine could not fix:
 * the import's words are WRONG for part of the song (the AI misheard / made up an intro) and no
 * official lyrics were found.
 *
 * Why: the user's sped-up clip (recording 1000033236) opened with 7 s of words nobody sings, 24
 * words flashing by in 6.5 s, and Improve sync could not help: it never changes words, so the made-up
 * words matched nothing any timing model heard and kept their rushed times (shifted by the first
 * heard word), and a sung line the AI had skipped could never come back. Whisper's word stamps of the
 * same audio were within ~0.2 s of the voice the whole way.
 *
 *   repairTextFromTranscripts  lines the timing models clearly did not hear are replaced by what
 *                              they heard there (sequence alignment of the lyric words onto the
 *                              transcript, two models must agree on a word when two listened); lines
 *                              they heard are kept as written; a sung stretch between two heard
 *                              lines that no line covers is added. The timing vote then places
 *                              every word on the transcript times.
 *   placeLinesOnVoice          no transcript at all: lines are laid on the voiced parts of the
 *                              audio (vocal-band energy), starting at the first vocal onset, so an
 *                              intro or an instrumental break is never filled with words.
 *   relaxRushedOnVoice         no transcript, existing timing: runs of lines whose words flash by
 *                              (faster than anyone sings) are re-spread over the voiced time they
 *                              sit in, so the opening no longer "speeds up".
 *
 * Pure and deterministic. Measured on the user's clip by scripts/sync-eval/clipSyncEval.ts.
 */
import type { VocalAnalysis } from './audioRefine';
import { alignTokenSequences, tokenMatch } from './lyricReconcile';
import { estimateSyllables, tokenizeLine } from './syncCore';
import { SOURCE_WEIGHT, cleanCandidateWords, type ImproveLine, type SyncCandidate } from './improveSync';

export type TimedWord = { text: string; start: number; end: number };
export type TimedLine = { text: string; start: number; end: number; words: TimedWord[] };

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const syllables = (t: string) => Math.max(1, estimateSyllables(t));

/* ------------------------------------------------------------------------------------------ */
/* Transcript -> lines                                                                         */
/* ------------------------------------------------------------------------------------------ */

/** A pause at least this long between two heard words starts a new line. */
export const LINE_GAP_SEC = 0.45;
export const MAX_LINE_WORDS = 8;

/** Heard words grouped into display lines: at pauses, sentence ends, and at most MAX_LINE_WORDS. */
export function linesFromTranscript(words: TimedWord[]): TimedLine[] {
  const ws = words.filter((w) => w && w.text && w.text.trim() && Number.isFinite(w.start) && Number.isFinite(w.end));
  const lines: TimedWord[][] = [];
  let cur: TimedWord[] = [];
  ws.forEach((w) => {
    if (cur.length) {
      const prev = cur[cur.length - 1];
      const gap = w.start - prev.end;
      const sentenceEnd = /[.?!]$/.test(prev.text);
      const comma = /[,;:]$/.test(prev.text);
      if (gap >= LINE_GAP_SEC || (sentenceEnd && cur.length >= 2) || cur.length >= MAX_LINE_WORDS || (cur.length >= 5 && (comma || gap >= 0.25))) {
        lines.push(cur);
        cur = [];
      }
    }
    cur.push({ text: w.text.trim(), start: w.start, end: Math.max(w.end, w.start + 0.06) });
  });
  if (cur.length) lines.push(cur);
  return lines.map((l) => ({ text: l.map((w) => w.text).join(' '), start: r3(l[0].start), end: r3(l[l.length - 1].end), words: l.map((w) => ({ text: w.text, start: r3(w.start), end: r3(w.end) })) }));
}

/** Sources run without the project's lyrics as a prompt: they cannot copy wrong words back. */
const UNPROMPTED = /-(plain|focus)$/;

/**
 * The transcript to take words from: the candidate the others agree with most (sound-alike words
 * within 0.7 s), unprompted sources and word-stamp models first.
 */
export function pickTranscript(cands: SyncCandidate[]): { source: string; words: TimedWord[] } | null {
  const usable = cands.map((c) => ({ source: c.source, weight: c.weight, words: cleanCandidateWords(c.words) })).filter((c) => c.words.length > 0);
  if (!usable.length) return null;
  let best: { source: string; words: TimedWord[]; score: number } | null = null;
  for (const c of usable) {
    let agree = 0;
    for (const o of usable) {
      if (o === c) continue;
      agree += c.words.filter((w) => o.words.some((x) => Math.abs(x.start - w.start) <= 0.7 && tokenMatch(x.text, w.text) >= 0.7)).length / c.words.length;
    }
    const w = c.weight ?? SOURCE_WEIGHT[c.source] ?? 0.8;
    const gemini = /^gemini/.test(c.source) ? 0.5 : 1;
    const score = (agree + 0.25) * w * gemini * (UNPROMPTED.test(c.source) ? 1.15 : 1) + 1e-4 * c.words.length;
    if (!best || score > best.score) best = { ...c, score };
  }
  return best ? { source: best.source, words: best.words } : null;
}

/** For each transcript word: did another source hear it too (sound-alike within 0.7 s)? */
function confirmedBy(words: TimedWord[], source: string, cands: SyncCandidate[]): boolean[] {
  // confirmation must come from another model (not the same one run again, not the sheet's own timing)
  const fam = modelFamily(source);
  const others = cands.filter((c) => modelFamily(c.source) !== fam && !/^gemini-(words|closeup)/.test(c.source) && c.words?.length).map((c) => cleanCandidateWords(c.words));
  if (!others.length) return words.map(() => true);
  return words.map((w) => others.some((o) => o.some((x) => Math.abs(x.start - w.start) <= 0.7 && tokenMatch(x.text, w.text) >= 0.6)));
}

/* ------------------------------------------------------------------------------------------ */
/* Text repair from the transcripts                                                            */
/* ------------------------------------------------------------------------------------------ */

export interface TextRepairReport {
  applied: boolean;
  reason: string;
  source?: string;
  /** Lines whose words were replaced by what the models heard there. */
  linesReplaced: number;
  /** New lines (sung, but no line covered them). */
  linesAdded: number;
  linesBefore: number;
  linesAfter: number;
}

/** A line counts as heard when at least this share of its words matched the transcript. */
export const HEARD_LINE_SHARE = 0.6;

/**
 * Replace the lines the timing models clearly did not hear with what they heard there. Lines they
 * heard keep their words (the user's spelling, ids and locks); locked lines are never touched.
 * Needs a real disagreement: at least 3 heard words in the replaced stretch, most of them confirmed
 * by a second source when two or more listened.
 */
/** groq-whisper-plain → groq-whisper; gemini-words-b → gemini-words. */
export function modelFamily(source: string): string {
  const base = String(source || '').replace(/^(gemini-words)-[a-z]\d*$/i, '$1').replace(/-(plain|focus|b|c|retry)$/i, '');
  // the same Whisper large-v3 weights on another host hear the same made-up words (2026-12-23)
  return /^(groq|openrouter|ovh)-whisper$/i.test(base) ? 'whisper-large-v3' : base;
}

export function repairTextFromTranscripts<T extends ImproveLine>(lines: T[], cands: SyncCandidate[], durationSec: number): { lines: Array<T | ImproveLine>; report: TextRepairReport } {
  const none = (reason: string, source?: string) => ({ lines: lines as Array<T | ImproveLine>, report: { applied: false, reason, source, linesReplaced: 0, linesAdded: 0, linesBefore: lines.length, linesAfter: lines.length } });
  const pick = pickTranscript(cands);
  if (!pick) return none('no transcript');
  const tw = pick.words.filter((w) => w.start < durationSec + 0.5);
  if (tw.length < 3) return none('transcript too short', pick.source);
  // independent LISTENERS: the same model run twice (groq-whisper, -plain, -focus) hears the same
  // made-up words, and Gemini word sync only times the current sheet - neither confirms new text
  // (2026-12-23: three Groq passes "agreed" on a hallucinated caption and replaced the lyrics)
  const sources = new Set(cands.filter((c) => c.words?.length && !/^gemini-(words|closeup)/.test(c.source)).map((c) => modelFamily(c.source)));
  const multi = sources.size >= 2;
  if (!multi) return none('one timing model only', pick.source);
  const ok = confirmedBy(tw, pick.source, cands);

  const flat: Array<{ text: string; line: number }> = [];
  lines.forEach((l, li) => {
    const toks = l.words?.length ? l.words.map((w) => w.text) : tokenizeLine(l.text);
    toks.forEach((t) => flat.push({ text: t, line: li }));
  });
  if (!flat.length) return none('no words', pick.source);
  const { ops } = alignTokenSequences(
    tw.map((w) => w.text),
    flat.map((w) => w.text),
    undefined,
    { fuzzy: true }
  );
  const tOf = new Array<number>(flat.length).fill(-1);
  for (const o of ops) if (o.a >= 0 && o.r >= 0 && (o.sim ?? 0) > 0.5 && tOf[o.r] < 0) tOf[o.r] = o.a;
  // a line is heard when half its words matched the transcript, in a tight time window
  const lineIdx = lines.map((_, li) => flat.map((w, k) => (w.line === li ? k : -1)).filter((k) => k >= 0));
  const heard = lines.map((l, li) => {
    if (l.locked) return true;
    const idx = lineIdx[li];
    if (!idx.length) return true;
    const m = idx.filter((k) => tOf[k] >= 0).length;
    return m >= Math.max(1, Math.ceil(idx.length * HEARD_LINE_SHARE));
  });
  // the transcript range each heard line owns
  const lo = lines.map((_, li) => {
    const ts = lineIdx[li].map((k) => tOf[k]).filter((a) => a >= 0);
    return ts.length ? Math.min(...ts) : -1;
  });
  const hi = lines.map((_, li) => {
    const ts = lineIdx[li].map((k) => tOf[k]).filter((a) => a >= 0);
    return ts.length ? Math.max(...ts) : -1;
  });
  // a locked line without matches: the transcript words inside its time own nothing new
  lines.forEach((l, li) => {
    if (l.locked && lo[li] < 0) {
      const inside = tw.map((w, a) => (w.start >= l.start - 0.1 && w.start <= l.end ? a : -1)).filter((a) => a >= 0);
      if (inside.length) {
        lo[li] = inside[0];
        hi[li] = inside[inside.length - 1];
      }
    }
  });

  const out: Array<T | ImproveLine> = [];
  let replaced = 0;
  let added = 0;
  /** Lines built from transcript words (from, to) exclusive, when they are trustworthy. */
  const fromTranscript = (from: number, to: number, badLines: number): ImproveLine[] | null => {
    const ws = tw.slice(from + 1, Math.max(from + 1, to));
    // only transcript words in time order with the kept neighbours
    if (ws.length < (badLines ? 2 : 3)) return null;
    const conf = ok.slice(from + 1, Math.max(from + 1, to));
    const share = conf.filter(Boolean).length / ws.length;
    // replacing lines nobody heard needs less agreement than adding a line
    // one model alone never rewrites lines (it may be the one that misheard)
    if (!multi || share < (badLines ? 0.4 : 0.6)) return null;
    // drop unconfirmed words cut off from the rest by a pause (a hallucinated tail in a quiet passage)
    let a = 0;
    let b = ws.length;
    if (multi) {
      while (a < b - 1 && !conf[a] && ws[a + 1].start - ws[a].end >= 1) a++;
      while (b > a + 1 && !conf[b - 1] && ws[b - 1].start - ws[b - 2].end >= 1) b--;
    }
    const keep = ws.slice(a, b);
    if (keep.length < 2) return null;
    return linesFromTranscript(keep);
  };

  let li = 0;
  let prevHi = -1;
  while (li < lines.length) {
    if (heard[li]) {
      // sung words between the previous heard line and this one that no line covers
      if (lo[li] > prevHi + 1 && li > 0 && heard[li - 1]) {
        const extra = fromTranscript(prevHi, lo[li], 0);
        if (extra && extra.length) {
          out.push(...extra);
          added += extra.length;
        }
      }
      out.push(lines[li]);
      if (hi[li] >= 0) prevHi = Math.max(prevHi, hi[li]);
      li++;
      continue;
    }
    // a run of unheard lines
    let e = li;
    while (e < lines.length && !heard[e]) e++;
    const nextLo = e < lines.length ? (lo[e] >= 0 ? lo[e] : tw.length) : tw.length;
    // at the ends, only transcript words inside the clip near the run's own time
    let from = prevHi;
    let to = nextLo;
    if (li === 0) {
      // the run opens the song: transcript words up to the next heard line
      from = -1;
    }
    if (e === lines.length) {
      // the run closes the song: transcript words up to the end of the clip
      to = tw.length;
    }
    const rep = fromTranscript(from, to, e - li);
    if (rep && rep.length) {
      out.push(...rep);
      replaced += e - li;
      prevHi = Math.max(prevHi, to - 1);
    } else {
      for (let k = li; k < e; k++) out.push(lines[k]);
    }
    li = e;
  }
  if (!replaced && !added) return none('the timing models heard the current words', pick.source);
  return {
    lines: out,
    report: { applied: true, reason: 'unheard lines replaced by what the timing models heard', source: pick.source, linesReplaced: replaced, linesAdded: added, linesBefore: lines.length, linesAfter: out.length },
  };
}

/* ------------------------------------------------------------------------------------------ */
/* Voice activity                                                                              */
/* ------------------------------------------------------------------------------------------ */

export interface VoicedSegment {
  start: number;
  end: number;
}

/**
 * Voiced stretches of the vocal-band energy: frames above the analysis' active threshold, lightly
 * smoothed, gaps shorter than `bridgeSec` bridged, stretches shorter than `minSec` dropped.
 */
export function voicedSegments(a: Pick<VocalAnalysis, 'energy' | 'hopSec' | 'activeThreshold'>, opts: { bridgeSec?: number; minSec?: number } = {}): VoicedSegment[] {
  const bridge = opts.bridgeSec ?? 0.3;
  const minLen = opts.minSec ?? 0.2;
  const n = a.energy.length;
  if (!n || !(a.hopSec > 0)) return [];
  const half = Math.max(1, Math.round(0.03 / a.hopSec));
  const on = new Array<boolean>(n);
  for (let f = 0; f < n; f++) {
    let s = 0;
    let c = 0;
    for (let k = Math.max(0, f - half); k <= Math.min(n - 1, f + half); k++) {
      s += a.energy[k];
      c++;
    }
    on[f] = s / c >= a.activeThreshold;
  }
  const segs: VoicedSegment[] = [];
  let f = 0;
  while (f < n) {
    if (!on[f]) {
      f++;
      continue;
    }
    let g = f;
    while (g < n && on[g]) g++;
    segs.push({ start: f * a.hopSec, end: g * a.hopSec });
    f = g;
  }
  const merged: VoicedSegment[] = [];
  for (const s of segs) {
    const last = merged[merged.length - 1];
    if (last && s.start - last.end < bridge) last.end = s.end;
    else merged.push({ ...s });
  }
  return merged.filter((s) => s.end - s.start >= minLen).map((s) => ({ start: r3(s.start), end: r3(s.end) }));
}

/** Seconds per syllable a singer plausibly takes (fast rap .. held ballad). */
const MIN_SYL_SEC = 0.1;
const MAX_SYL_SEC = 0.6;
/** Typical sung pace used to lay words inside a line (s per syllable). */
const WORD_PACE_SEC = 0.24;

export interface PhraseStart {
  t: number;
  /** 0..1: a voiced stretch starting after a pause is strong, an onset inside a phrase weaker. */
  strength: number;
}

/** Candidate line starts: starts of voiced stretches (strong) and onsets after a short breath. */
export function phraseStarts(analysis: Pick<VocalAnalysis, 'energy' | 'hopSec' | 'activeThreshold'> & { onsets?: Array<{ t: number; strength: number; silenceBefore?: number }> }, from = 0, to = Infinity): PhraseStart[] {
  const segs = voicedSegments(analysis);
  const out: PhraseStart[] = segs.map((s, i) => ({ t: s.start, strength: i === 0 ? 1 : Math.min(1, Math.max(0.3, (s.start - segs[i - 1].end) / 0.8)) }));
  for (const o of analysis.onsets || []) {
    if ((o.silenceBefore ?? 0) < 0.1 || o.strength < 0.3) continue;
    if (out.some((p) => Math.abs(p.t - o.t) < 0.2)) continue;
    out.push({ t: o.t, strength: 0.25 * Math.min(1, o.strength) });
  }
  return out.filter((p) => p.t >= from - 1e-6 && p.t < to).sort((x, y) => x.t - y.t);
}

/**
 * Plain lyric lines (no times) laid on the voice by dynamic programming: every line starts on a
 * phrase start of the vocals (a voiced stretch after a pause, or an onset after a breath), in order,
 * so that each line gets at least the time its syllables need (no rushing) and phrase starts are
 * not skipped; a line holds through a pause until the next line's phrase. The first line starts
 * at the first vocal onset (an intro stays empty) and an instrumental break gets no words.
 */
export function placeLinesOnVoice(
  texts: string[],
  analysis: (Pick<VocalAnalysis, 'energy' | 'hopSec' | 'activeThreshold'> & { onsets?: Array<{ t: number; strength: number; silenceBefore?: number }> }) | null | undefined,
  durationSec: number,
  window?: { from: number; to: number }
): { lines: TimedLine[]; voiced: VoicedSegment[] } {
  const dur = Math.max(0.1, durationSec);
  const from = Math.max(0, window?.from ?? 0);
  const to = Math.min(dur, window?.to ?? dur);
  const toks = texts.map((t) => tokenizeLine(t)).filter((l) => l.length > 0);
  if (!toks.length) return { lines: [], voiced: [] };
  const segsAll = analysis ? voicedSegments(analysis) : [];
  const segs = segsAll.map((s) => ({ start: Math.max(s.start, from), end: Math.min(s.end, to) })).filter((s) => s.end - s.start > 0.05);
  const voiced = segs.length ? segs : [{ start: from, end: to }];
  const voiceEnd = voiced[voiced.length - 1].end;
  let cands = analysis ? phraseStarts(analysis, from, to) : [];
  if (!cands.length) cands = [{ t: voiced[0].start, strength: 1 }];
  // a fallback grid so a long phrase can still hold several lines
  const grid: PhraseStart[] = [];
  for (let t = voiced[0].start; t < voiceEnd; t += 0.25) if (!cands.some((c) => Math.abs(c.t - t) < 0.12)) grid.push({ t, strength: 0 });
  cands = [...cands, ...grid].sort((x, y) => x.t - y.t);
  const C = cands.length;
  const L = toks.length;
  const syl = toks.map((l) => l.reduce((a, w) => a + syllables(w), 0));
  const voicedBetween = (a: number, b: number) => voiced.reduce((acc, s) => acc + Math.max(0, Math.min(b, s.end) - Math.max(a, s.start)), 0);
  // the pace this song needs: voiced time per syllable
  const S = syl.reduce((a, b) => a + b, 0);
  const pace = Math.min(0.45, Math.max(0.16, voicedBetween(from, to) / Math.max(1, S)));
  // strong phrase starts between two times (a skipped phrase start is likely a missed line start)
  const strongIdx = cands.map((c, j) => (c.strength >= 0.5 ? j : -1)).filter((j) => j >= 0);
  const skipped = (j: number, k: number) => strongIdx.reduce((acc, q) => acc + (q > j && q < k ? cands[q].strength : 0), 0);
  const cost = (i: number, j: number, endT: number, k: number) => {
    const d = endT - cands[j].t;
    const sung = voicedBetween(cands[j].t, endT);
    const need = syl[i] * MIN_SYL_SEC * 1.6;
    const ideal = syl[i] * pace;
    let c = 0;
    if (d < need) c += 6 * (need - d) / need + 2;
    // rushing costs, holding a line through a long note or a pause costs little
    const ratio = Math.max(0.05, sung) / Math.max(0.05, ideal);
    c += ratio < 1 ? 1.5 * Math.log(1 / ratio) : 0.3 * Math.log(ratio);
    c -= 1.5 * cands[j].strength;
    c += 1.5 * skipped(j, k);
    return c;
  };
  const INF = 1e18;
  // dp[i][j]: best cost with line i starting at candidate j
  const dp: Float64Array[] = Array.from({ length: L }, () => new Float64Array(C).fill(INF));
  const back: Int32Array[] = Array.from({ length: L }, () => new Int32Array(C).fill(-1));
  const firstVoice = voiced[0].start;
  for (let j = 0; j < C; j++) {
    // the first line starts at the first vocal onset, or a little later
    const late = cands[j].t - firstVoice;
    dp[0][j] = late < -0.05 ? INF : 0.6 * Math.max(0, late) - 1.5 * cands[j].strength + 1.5 * strongIdx.filter((q) => q < j && cands[q].t >= firstVoice + 0.3).length;
  }
  const MAX_SPAN = 25;
  for (let i = 1; i < L; i++) {
    for (let k = 0; k < C; k++) {
      let best = INF;
      let arg = -1;
      for (let j = k - 1; j >= 0 && cands[k].t - cands[j].t <= MAX_SPAN; j--) {
        if (dp[i - 1][j] >= INF) continue;
        const v = dp[i - 1][j] + cost(i - 1, j, cands[k].t, k);
        if (v < best) {
          best = v;
          arg = j;
        }
      }
      dp[i][k] = best;
      back[i][k] = arg;
    }
  }
  // the last line runs to the end of the voice
  let bestK = -1;
  let bestV = INF;
  for (let k = 0; k < C; k++) {
    if (dp[L - 1][k] >= INF) continue;
    const v = dp[L - 1][k] + cost(L - 1, k, Math.max(voiceEnd, cands[k].t + 0.1), C);
    if (v < bestV) {
      bestV = v;
      bestK = k;
    }
  }
  const startsAt: number[] = new Array(L).fill(NaN);
  if (bestK >= 0) {
    let k = bestK;
    for (let i = L - 1; i >= 0; i--) {
      startsAt[i] = cands[k].t;
      k = back[i][k];
      if (k < 0 && i > 0) break;
    }
  }
  if (startsAt.some((t) => !Number.isFinite(t))) {
    // more lines than the clip can hold: syllable-proportional over the voiced span
    let acc = 0;
    toks.forEach((_, i) => {
      startsAt[i] = firstVoice + ((voiceEnd - firstVoice) * acc) / Math.max(1, S);
      acc += syl[i];
    });
  }
  const lines: TimedLine[] = toks.map((l, i) => {
    const s0 = startsAt[i];
    const next = i + 1 < L ? startsAt[i + 1] : Math.max(voiceEnd, s0 + 0.2);
    const span = Math.max(0.06 * l.length, next - s0);
    const per = Math.min(WORD_PACE_SEC, span / Math.max(1, syl[i]));
    let t = s0;
    const words = l.map((w) => {
      const st = t;
      t += syllables(w) * per;
      return { text: w, start: r3(st), end: r3(st) };
    });
    // a word holds until the next word; the last word holds through the pause (at most 2.5 s)
    words.forEach((w, k) => {
      w.end = r3(k + 1 < words.length ? words[k + 1].start : Math.max(w.start + 0.06, Math.min(next, w.start + syllables(l[k]) * per + 2.5)));
    });
    return { text: l.join(' '), start: words[0].start, end: words[words.length - 1].end, words };
  });
  return { lines, voiced };
}

/** Lines spread evenly over the clip from 0 s (what a text-only fallback without audio does). */
export function spreadLinesEvenly(texts: string[], durationSec: number): TimedLine[] {
  const toks = texts.map((t) => tokenizeLine(t)).filter((l) => l.length > 0);
  const per = durationSec / Math.max(1, toks.length);
  return toks.map((l, li) => {
    const s = li * per;
    const words = l.map((w, k) => ({ text: w, start: r3(s + (k * per) / l.length), end: r3(s + ((k + 1) * per) / l.length) }));
    return { text: l.join(' '), start: words[0].start, end: words[words.length - 1].end, words };
  });
}

/* ------------------------------------------------------------------------------------------ */
/* Rushed lines on the voice (no transcript)                                                   */
/* ------------------------------------------------------------------------------------------ */

/** Syllables per second above which a line flashes by (fast rap peaks around 7-8). */
export const RUSHED_SYL_PER_SEC = 7.5;
/** Pace a re-laid run of rushed lines needs room for. */
const RELAX_SYL_PER_SEC = 5;

/** Sung syllables per second over a line's words (0 for lines of fewer than 3 words). */
export function lineSyllableRate(l: ImproveLine): number {
  const ws = l.words || [];
  if (ws.length < 3) return 0;
  const span = ws[ws.length - 1].start - ws[0].start;
  const syl = ws.slice(0, -1).reduce((a, w) => a + syllables(w.text), 0);
  return syl / Math.max(0.01, span);
}

/**
 * Runs of rushed lines (words faster than anyone sings) are re-laid on the voiced time between the
 * line before the run and the line after it, by syllables; everything else is left exactly as it is.
 */
export function relaxRushedOnVoice<T extends ImproveLine>(lines: T[], analysis: Pick<VocalAnalysis, 'energy' | 'hopSec' | 'activeThreshold'> | null | undefined, durationSec: number): { lines: T[]; relaxed: number } {
  const rushed = lines.map((l) => !l.locked && lineSyllableRate(l) > RUSHED_SYL_PER_SEC);
  if (!rushed.some(Boolean)) return { lines, relaxed: 0 };
  const out = lines.slice();
  const segs = analysis ? voicedSegments(analysis) : [];
  let relaxed = 0;
  let i = 0;
  while (i < lines.length) {
    if (!rushed[i]) {
      i++;
      continue;
    }
    let e = i;
    // the run: rushed lines and the short lines squeezed between them
    while (e < lines.length && (rushed[e] || (e + 1 < lines.length && rushed[e + 1] && !lines[e].locked))) e++;
    const from = i > 0 ? lines[i - 1].words?.[lines[i - 1].words.length - 1]?.end ?? lines[i - 1].end : 0;
    // no room before the next line: take the following lines into the run until there is
    const sylOf = (l: ImproveLine) => (l.words?.length ? l.words : tokenizeLine(l.text).map((t) => ({ text: t }))).reduce((acc, w) => acc + syllables(w.text), 0);
    let need = 0;
    for (let k = i; k < e; k++) need += sylOf(lines[k]) / RELAX_SYL_PER_SEC;
    const room = (t: number) => (segs.length ? segs.reduce((acc, sg) => acc + Math.max(0, Math.min(t, sg.end) - Math.max(from, sg.start)), 0) : t - from);
    while (e < lines.length && !lines[e].locked && room(lines[e].start) < need) {
      need += sylOf(lines[e]) / RELAX_SYL_PER_SEC;
      e++;
    }
    const to = e < lines.length ? lines[e].start : durationSec;
    if (to - from > 0.3) {
      const texts = lines.slice(i, e).map((l) => (l.words?.length ? l.words.map((w) => w.text).join(' ') : l.text));
      const local = placeLinesOnVoice(texts, analysis, durationSec, { from, to }).lines;
      for (let k = i; k < e; k++) {
        const nl = local[k - i];
        if (!nl || nl.words.length !== (lines[k].words?.length || nl.words.length)) continue;
        const src = lines[k];
        const words = nl.words.map((w, j) => ({ ...(src.words?.[j] || {}), text: src.words?.[j]?.text ?? w.text, start: w.start, end: w.end }));
        out[k] = { ...src, start: nl.start, end: nl.end, words } as T;
      }
      relaxed += e - i;
    }
    i = e;
  }
  return { lines: out, relaxed };
}

/* ------------------------------------------------------------------------------------------ */
/* Forced alignment of the official lyrics onto the transcript                                 */
/* ------------------------------------------------------------------------------------------ */

export interface RefLyricLine {
  text: string;
  /** LRC time in the original song (s), when the reference is synced. */
  time?: number;
}

export interface ForceAlignReport {
  applied: boolean;
  reason: string;
  source?: string;
  reference: 'synced' | 'plain';
  /** clip = scale * lrc + offset (synced reference only). */
  scale?: number;
  offset?: number;
  /** Line-start pairs that agreed with the fit / all paired line starts. */
  inliers?: number;
  pairs?: number;
  /** Words of the sung stretch the transcript heard. */
  heardWords: number;
  words: number;
  lines: number;
  /** Line starts taken from a heard first word / from the LRC fit / interpolated. */
  startsHeard: number;
  startsLrc: number;
  startsGuessed: number;
}

/** Robust line fit clip = scale * lrc + offset from (lrc, clip) pairs (sped-up / slowed edits included). */
export function fitScaleOffset(pairs: Array<{ x: number; y: number }>, opts: { minScale?: number; maxScale?: number; tolSec?: number } = {}): { scale: number; offset: number; inliers: number } | null {
  const minS = opts.minScale ?? 0.6;
  const maxS = opts.maxScale ?? 1.7;
  const tol = opts.tolSec ?? 0.6;
  if (pairs.length < 2) return pairs.length === 1 ? { scale: 1, offset: pairs[0].y - pairs[0].x, inliers: 1 } : null;
  let best: { scale: number; offset: number; inliers: number; err: number } | null = null;
  const consider = (scale: number, offset: number) => {
    if (!(scale >= minS && scale <= maxS)) return;
    let inl = 0;
    let err = 0;
    for (const p of pairs) {
      const d = Math.abs(scale * p.x + offset - p.y);
      if (d <= tol) {
        inl++;
        err += d;
      }
    }
    if (!best || inl > best.inliers || (inl === best.inliers && err < best.err)) best = { scale, offset, inliers: inl, err };
  };
  for (let i = 0; i < pairs.length; i++) {
    consider(1, pairs[i].y - pairs[i].x);
    for (let j = i + 1; j < pairs.length; j++) {
      const dx = pairs[j].x - pairs[i].x;
      if (Math.abs(dx) < 1) continue;
      const s = (pairs[j].y - pairs[i].y) / dx;
      consider(s, pairs[i].y - s * pairs[i].x);
    }
  }
  if (!best) return null;
  const b = best as { scale: number; offset: number; inliers: number };
  // least squares on the inliers
  const inl = pairs.filter((p) => Math.abs(b.scale * p.x + b.offset - p.y) <= tol);
  if (inl.length >= 3) {
    const mx = inl.reduce((a, p) => a + p.x, 0) / inl.length;
    const my = inl.reduce((a, p) => a + p.y, 0) / inl.length;
    let sxx = 0;
    let sxy = 0;
    for (const p of inl) {
      sxx += (p.x - mx) ** 2;
      sxy += (p.x - mx) * (p.y - my);
    }
    const s = sxx > 1 ? sxy / sxx : b.scale;
    if (s >= minS && s <= maxS) return { scale: s, offset: my - s * mx, inliers: inl.length };
  }
  return { scale: b.scale, offset: b.offset, inliers: b.inliers };
}

/**
 * The official lyrics placed on the clip by a word-timestamp transcript (forced alignment): the
 * lyric words are aligned onto the heard words in order (Needleman-Wunsch with sound-alike matching,
 * alignTokenSequences), the sung stretch is the part the transcript heard, each word takes the time
 * it was heard and the rest are spread by syllables between heard neighbours inside their line.
 * With synced (LRC) times, the clip is located in the song (scale + offset, so sped-up and slowed
 * edits fit) and a line whose first word was not heard starts at its LRC time, so lines hold
 * through gaps and start where the singing does instead of being squeezed or spread evenly.
 * Returns null when there is no usable transcript; `report.applied` is false when it does not
 * really cover the lyrics.
 */
export function forceAlignLyrics(ref: RefLyricLine[], cands: SyncCandidate[], durationSec: number): { lines: TimedLine[]; report: ForceAlignReport } | null {
  const dur = Math.max(0.1, durationSec);
  const pick = pickTranscript(cands);
  const synced = ref.length > 0 && ref.every((l) => Number.isFinite(l.time));
  const report: ForceAlignReport = { applied: false, reason: '', reference: synced ? 'synced' : 'plain', heardWords: 0, words: 0, lines: 0, startsHeard: 0, startsLrc: 0, startsGuessed: 0 };
  if (!pick || pick.words.length < 4) return null;
  report.source = pick.source;
  const tw = pick.words;
  const ok = confirmedBy(tw, pick.source, cands);
  const multi = new Set(cands.filter((c) => c.words?.length).map((c) => c.source)).size >= 2;
  const toks: Array<{ text: string; line: number }> = [];
  ref.forEach((l, li) => tokenizeLine(l.text).forEach((t) => toks.push({ text: t, line: li })));
  if (toks.length < 4) return null;

  const align = (bonus?: (i: number, j: number) => number) => {
    const { ops } = alignTokenSequences(
      tw.map((w) => w.text),
      toks.map((t) => t.text),
      bonus,
      { fuzzy: true }
    );
    const at = new Array<number>(toks.length).fill(-1);
    for (const o of ops) if (o.a >= 0 && o.r >= 0 && (o.sim ?? 0) > 0.5 && at[o.r] < 0) at[o.r] = o.a;
    return at;
  };
  let at = align();
  const lineFirstTok = ref.map((_, li) => toks.findIndex((t) => t.line === li));
  let fit: { scale: number; offset: number; inliers: number } | null = null;
  if (synced) {
    const pairsFor = (a: number[]) => {
      const out: Array<{ x: number; y: number }> = [];
      ref.forEach((l, li) => {
        const k = lineFirstTok[li];
        if (k < 0) return;
        // the first heard word among the line's first two words
        for (let q = k; q < Math.min(k + 2, toks.length) && toks[q].line === li; q++) {
          if (a[q] >= 0 && (!multi || ok[a[q]])) {
            out.push({ x: l.time!, y: tw[a[q]].start - (q - k) * 0.25 });
            break;
          }
        }
      });
      return out;
    };
    const p1 = pairsFor(at);
    fit = fitScaleOffset(p1);
    if (fit) {
      // second pass: prefer the chorus copy whose LRC time agrees with the heard time
      const f = fit;
      at = align((i, j) => {
        const t = f.scale * ref[toks[j].line].time! + f.offset;
        return Math.abs(tw[i].start - t) <= 3 ? 0.6 : -0.6;
      });
      const p2 = pairsFor(at);
      fit = fitScaleOffset(p2) || fit;
      report.pairs = p2.length;
    }
    if (!fit || fit.inliers < 2) {
      report.reason = 'the transcript does not locate the clip in the synced lyrics';
      return { lines: [], report };
    }
    report.scale = Math.round(fit.scale * 1000) / 1000;
    report.offset = Math.round(fit.offset * 1000) / 1000;
    report.inliers = fit.inliers;
  }
  const lrcAt = (li: number) => (fit && synced ? fit.scale * ref[li].time! + fit.offset : NaN);
  // drop heard words whose time contradicts the fit (a match on the wrong chorus copy)
  if (fit) {
    for (let r = 0; r < toks.length; r++) {
      if (at[r] < 0) continue;
      const li = toks[r].line;
      const t0 = lrcAt(li);
      const t1 = li + 1 < ref.length ? lrcAt(li + 1) : t0 + 8;
      const t = tw[at[r]].start;
      if (t < t0 - 1.2 || t > Math.max(t1, t0 + 1) + 1.2) at[r] = -1;
    }
  }
  // the sung stretch: lines heard (half their words, one confirmed when 2+ models listened), first
  // to last; with LRC also a partly heard line right before / after it that the LRC puts in the clip
  const lineToks = ref.map((_, li) => toks.map((t, r) => (t.line === li ? r : -1)).filter((r) => r >= 0));
  const lineHeard = lineToks.map((rs) => rs.length > 0 && rs.filter((r) => at[r] >= 0).length >= Math.max(1, Math.ceil(rs.length / 2)) && (!multi || rs.some((r) => at[r] >= 0 && ok[at[r]])));
  let first = lineHeard.indexOf(true);
  let last = lineHeard.lastIndexOf(true);
  if (first < 0) {
    report.reason = 'the transcript does not match the lyrics';
    return { lines: [], report };
  }
  if (fit) {
    while (first > 0 && lrcAt(first - 1) >= -0.3 && lrcAt(first - 1) < dur && lrcAt(first) - lrcAt(first - 1) < 12 && lineToks[first - 1].some((r) => at[r] >= 0)) first--;
    while (last + 1 < ref.length && lrcAt(last + 1) < dur - 0.5 && lineToks[last + 1].some((r) => at[r] >= 0)) last++;
  }
  const win = toks.map((_, r) => r).filter((r) => toks[r].line >= first && toks[r].line <= last);
  const heardInWin = win.filter((r) => at[r] >= 0).length;
  report.words = win.length;
  report.heardWords = heardInWin;
  if (heardInWin < 4 || heardInWin / win.length < 0.45) {
    report.reason = `the transcript heard only ${Math.round((100 * heardInWin) / Math.max(1, win.length))}% of the lyrics`;
    return { lines: [], report };
  }
  // a clip that starts / ends mid-line keeps only the sung part of that line
  let from = win[0];
  let to = win[win.length - 1];
  const firstHeardT = tw[at[win.find((r) => at[r] >= 0)!]].start;
  if (firstHeardT < 1.0) while (from < to && at[from] < 0 && toks[from + 1].line === toks[from].line) from++;
  const lastHeardT = tw[at[[...win].reverse().find((r) => at[r] >= 0)!]].end;
  if (lastHeardT > dur - 1.0) while (to > from && at[to] < 0 && toks[to - 1].line === toks[to].line) to--;

  // heard words keep the transcript time (ordered)
  const n = to - from + 1;
  const st = new Array<number>(n).fill(NaN);
  const en = new Array<number>(n).fill(NaN);
  let lastT = -Infinity;
  for (let k = 0; k < n; k++) {
    const a = at[from + k];
    if (a < 0) continue;
    if (tw[a].start < lastT + 0.02) continue;
    st[k] = tw[a].start;
    en[k] = tw[a].end;
    lastT = st[k];
  }
  // line starts not heard: the LRC time when it fits between the heard neighbours
  for (let k = 0; k < n; k++) {
    const r = from + k;
    const li = toks[r].line;
    const isFirst = k === 0 || toks[r - 1].line !== li;
    if (!isFirst) continue;
    if (Number.isFinite(st[k])) {
      report.startsHeard++;
      continue;
    }
    if (fit) {
      const t = Math.max(0, lrcAt(li));
      let prev = -Infinity;
      for (let q = k - 1; q >= 0; q--)
        if (Number.isFinite(st[q])) {
          prev = st[q];
          break;
        }
      let next = Infinity;
      for (let q = k + 1; q < n; q++)
        if (Number.isFinite(st[q])) {
          next = st[q];
          break;
        }
      if (t > prev + 0.05 && t < next - 0.05 && t < dur) {
        st[k] = t;
        report.startsLrc++;
        continue;
      }
    }
    report.startsGuessed++;
  }
  // the rest: by syllables between timed neighbours, at a singable pace next to the line's own timed
  // words (a line never stretches over an instrumental gap)
  const syl = Array.from({ length: n }, (_, k) => syllables(toks[from + k].text));
  const PACE = 0.22;
  let k = 0;
  while (k < n) {
    if (Number.isFinite(st[k])) {
      k++;
      continue;
    }
    let b = k;
    while (b < n && !Number.isFinite(st[b])) b++;
    const prevT = k > 0 ? st[k - 1] : NaN;
    const prevE = k > 0 ? (Number.isFinite(en[k - 1]) ? en[k - 1] : st[k - 1] + PACE * syl[k - 1]) : NaN;
    const nextT = b < n ? st[b] : NaN;
    const need = syl.slice(k, b).reduce((x, y) => x + y, 0) * PACE;
    const sameLineBefore = k > 0 && toks[from + k - 1].line === toks[from + k].line;
    const sameLineAfter = b < n && toks[from + b].line === toks[from + b - 1].line;
    let a0: number;
    let a1: number;
    if (Number.isFinite(prevT) && Number.isFinite(nextT)) {
      if (sameLineAfter && !sameLineBefore) {
        // first words of a line before its first heard word: back from it
        a1 = nextT;
        a0 = Math.max(prevE, nextT - Math.max(need, 0.12 * (b - k)) - 0.05);
      } else if (sameLineBefore && !sameLineAfter) {
        a0 = Math.max(prevT + 0.06, Math.min(prevE, prevT + 0.8));
        a1 = Math.min(nextT, a0 + need + 0.15);
      } else {
        a0 = Math.max(prevT + 0.06, Math.min(prevE, prevT + 0.8));
        a1 = nextT;
        if (!sameLineBefore && !sameLineAfter) a1 = Math.min(nextT, a0 + need + 0.3);
      }
    } else if (Number.isFinite(prevT)) {
      a0 = Math.max(prevT + 0.06, Math.min(prevE, prevT + 0.8));
      a1 = Math.min(dur, a0 + need + 0.15);
    } else if (Number.isFinite(nextT)) {
      a1 = nextT;
      a0 = Math.max(0, nextT - need - 0.05);
    } else {
      a0 = 0;
      a1 = dur;
    }
    if (a1 - a0 < 0.06 * (b - k)) a1 = Math.min(dur, a0 + 0.06 * (b - k));
    const tot = syl.slice(k, b).reduce((x, y) => x + y, 0);
    let acc = 0;
    for (let q = k; q < b; q++) {
      st[q] = a0 + ((a1 - a0) * acc) / tot;
      acc += syl[q];
      en[q] = a0 + ((a1 - a0) * acc) / tot;
    }
    k = b;
  }
  // lines: ordered, inside the clip, a word holds until the next word of its line
  const lines: TimedLine[] = [];
  let prevStart = -Infinity;
  for (let q = 0; q < n; q++) {
    const r = from + q;
    let s = Math.min(dur - 0.06, Math.max(0, st[q]));
    if (s < prevStart + 0.01) s = Math.min(dur - 0.06, prevStart + 0.01);
    prevStart = s;
    st[q] = s;
    if (q === 0 || toks[r - 1].line !== toks[r].line) lines.push({ text: '', start: s, end: s, words: [] });
    lines[lines.length - 1].words.push({ text: toks[r].text, start: r3(s), end: r3(s) });
  }
  let q = 0;
  for (const line of lines) {
    const ws = line.words;
    for (let j = 0; j < ws.length; j++, q++) {
      const nextInLine = j + 1 < ws.length ? ws[j + 1].start : NaN;
      const nextAny = q + 1 < n ? st[q + 1] : dur;
      const own = Number.isFinite(en[q]) ? en[q] : ws[j].start + PACE * syl[q];
      const e = Number.isFinite(nextInLine) ? nextInLine : Math.min(nextAny, Math.max(own, ws[j].start + 0.06) + 0.25, ws[j].start + MAX_SYL_SEC * syl[q] + 0.6);
      ws[j].end = r3(Math.max(ws[j].start + 0.06, Math.min(e, dur)));
    }
    line.text = ws.map((w) => w.text).join(' ');
    line.start = ws[0].start;
    line.end = ws[ws.length - 1].end;
  }
  report.lines = lines.length;
  report.applied = true;
  report.reason = synced ? 'official synced lyrics placed on the heard words' : 'official lyrics placed on the heard words';
  return { lines, report };
}
