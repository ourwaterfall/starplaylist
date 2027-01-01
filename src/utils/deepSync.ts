/**
 * Deep sync (Dec 2026): the strongest lyric pipeline, used by Improve sync AND after every import
 * when the server has any timing model. It answers two questions with every source it has:
 *
 *   1. WHICH words are sung (lyric check). The official lyrics (LRCLIB synced / plain, the verified
 *      sheet) are aligned with every model's transcript (sound-alike matching, words heard in
 *      pieces - see alignTokenSequences `fuzzy`). The sung stretch of the lyrics is the part the
 *      models agree they heard, in the lyrics' order and official spelling; a word the singer
 *      repeats that the sheet writes once is added when most sources heard it, and a repeated word
 *      the sheet has but nobody sang (both neighbours heard back to back) is dropped. The current
 *      lines count as one more voter, so a good sheet is never replaced by a worse one: the lines
 *      only change when the lyric check is clearly better supported.
 *   2. WHEN (timing): improveSyncLines - per-word weighted consensus of every source, per-source
 *      offset removal, ordered anchors, rhythm-keeping fill. Then words that fewer than two
 *      sources confirmed are pulled onto a strong vocal onset of the vocal-focus audio nearby
 *      (onsets from src/utils/vocalFocus.ts + analyzeVocalOnsets), never words the sources agree on.
 *
 * Locked lines keep their words and times. Pure and deterministic; measured offline by
 * scripts/sync-eval/lyricAccuracyEval.ts.
 */
import { grewPastHeard } from './sungSection';
import { dropHallucinatedWords, isHallucinationText } from './whisperHallucination';
import { alignTokenSequences, tokenMatch } from './lyricReconcile';
import { estimateSyllables, normToken, parseSyncedLrc, tokenizeLine } from './syncCore';
import { cleanCandidateWords, improveSyncLines, flattenWords, honestWordEnd, type ImproveLine, type ImproveReport, type SyncCandidate } from './improveSync';
import { forceAlignLyrics, relaxRushedOnVoice, repairTextFromTranscripts, type ForceAlignReport, type RefLyricLine, type TextRepairReport } from './lyricAlign';
import type { VocalAnalysis } from './audioRefine';

export interface DeepReference {
  lrclib?: { syncedLyrics?: string | null; plainLyrics?: string | null } | null;
  /** The verified / official sheet (Genius, Shazam, Gemini web search…). */
  referenceText?: string | null;
}

export interface OnsetLike {
  t: number;
  strength: number;
  silenceBefore?: number;
}

export interface DeepSyncInput<T extends ImproveLine> {
  lines: T[];
  candidates: SyncCandidate[];
  durationSec: number;
  reference?: DeepReference | null;
  /** Vocal onsets of the vocal-focus audio (optional). */
  onsets?: OnsetLike[] | null;
  /** Let the lyric check change words (default true when a reference is given). */
  fixWords?: boolean;
  /**
   * Replace lines no timing model heard with what they heard, when there are no official lyrics
   * (default: same as fixWords, else true).
   */
  repairText?: boolean;
  /** Vocal-band analysis of the track: lets rushed lines be re-laid on the voice when no source answered. */
  analysis?: Pick<VocalAnalysis, 'energy' | 'hopSec' | 'activeThreshold'> | null;
}

export interface LyricCheckReport {
  applied: boolean;
  reason: string;
  reference: 'lrclib-synced' | 'lrclib-plain' | 'sheet' | 'none';
  /** Share of the sung stretch's words some source heard. */
  heardShare: number;
  wordsAdded: number;
  wordsRemoved: number;
  wordsRespelled: number;
  repeatsAdded: number;
  unsungRemoved: number;
  linesBefore: number;
  linesAfter: number;
}

export interface DeepSyncReport {
  lyricCheck: LyricCheckReport;
  timing: ImproveReport;
  snapped: number;
  /** The official lyrics forced-aligned onto the heard words (replaces the lyric check when applied). */
  forced?: ForceAlignReport;
  /** Lines nobody heard replaced by what the timing models heard (no official lyrics). */
  textRepair?: TextRepairReport;
  /** Rushed lines re-laid on the voice (no timing source answered). */
  relaxed?: number;
}

/** Backing-vocal ad-libs in brackets ("(ooh)", "(light me up)") are not part of the lead line. */
export function stripAdlibs(text: string): string {
  return String(text || '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The reference as lines for forced alignment: synced LRC (with times) first, then plain sheets. */
export function forceAlignReferences(ref: DeepReference | null | undefined): RefLyricLine[][] {
  const out: RefLyricLine[][] = [];
  if (ref?.lrclib?.syncedLyrics) {
    const ls = parseSyncedLrc(ref.lrclib.syncedLyrics)
      .map((e) => ({ text: stripAdlibs(e.text), time: e.time }))
      .filter((e) => e.text);
    if (ls.length) out.push(ls);
  }
  for (const t of [ref?.lrclib?.plainLyrics, ref?.referenceText]) {
    if (!t) continue;
    const ls = referenceLines(t)
      .map((text) => ({ text: stripAdlibs(text) }))
      .filter((l) => l.text);
    if (ls.length) out.push(ls);
  }
  return out;
}

type Tok = { text: string; line: number };

/* ------------------------------------------------------------------------------------------ */
/* References                                                                                  */
/* ------------------------------------------------------------------------------------------ */

/** "(x2)", "x3", "[Chorus x2]" style repeat markers expanded; section headers dropped. */
export function referenceLines(text: string): string[] {
  const out: string[] = [];
  for (const raw0 of String(text || '').split(/\r?\n/)) {
    const raw = raw0.replace(/^\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]\s*/, '').trim();
    if (!raw || /^\[[^\]]*\]$/.test(raw) || /^\([^)]*\)$/.test(raw) && /chorus|verse|bridge|intro|outro|hook/i.test(raw)) continue;
    const m = raw.match(/^(.*?)[\s,]*[([]?\s*[x×]\s*(\d)\s*[)\]]?$/i) || raw.match(/^(.*?)[\s,]*[([]\s*(\d)\s*[x×]\s*[)\]]$/i);
    if (m && m[1].trim() && Number(m[2]) >= 2 && Number(m[2]) <= 8) {
      for (let k = 0; k < Number(m[2]); k++) out.push(m[1].trim());
    } else out.push(raw);
  }
  return out;
}

function referenceOptions(ref: DeepReference | null | undefined): Array<{ kind: LyricCheckReport['reference']; lines: string[] }> {
  const out: Array<{ kind: LyricCheckReport['reference']; lines: string[] }> = [];
  if (ref?.lrclib?.syncedLyrics) {
    const ls = parseSyncedLrc(ref.lrclib.syncedLyrics)
      .map((e) => e.text.trim())
      .filter(Boolean);
    if (ls.length) out.push({ kind: 'lrclib-synced', lines: ls });
  }
  if (ref?.lrclib?.plainLyrics) {
    const ls = referenceLines(ref.lrclib.plainLyrics);
    if (ls.length) out.push({ kind: 'lrclib-plain', lines: ls });
  }
  if (ref?.referenceText) {
    const ls = referenceLines(ref.referenceText);
    if (ls.length) out.push({ kind: 'sheet', lines: ls });
  }
  return out;
}

/* ------------------------------------------------------------------------------------------ */
/* Lyric check                                                                                 */
/* ------------------------------------------------------------------------------------------ */

interface Heard {
  /** Per reference token: heard (matched by text or sound), with the candidate word index range. */
  hit: Array<{ from: number; to: number; sim: number } | null>;
  /** Extra heard tokens after reference token r (r = -1: before the first). */
  extras: Map<number, number[]>;
  first: number;
  last: number;
  matched: number;
  words: Array<{ text: string; start: number; end: number }>;
}

function hearOn(ref: Tok[], words: Array<{ text: string; start: number; end: number }>): Heard {
  const ws = cleanCandidateWords(words);
  const hit: Heard['hit'] = ref.map(() => null);
  const extras = new Map<number, number[]>();
  if (!ws.length) return { hit, extras, first: -1, last: -1, matched: 0, words: ws };
  const { ops } = alignTokenSequences(
    ws.map((w) => w.text),
    ref.map((t) => t.text),
    undefined,
    { fuzzy: true }
  );
  let lastR = -1;
  let matched = 0;
  for (const o of ops) {
    if (o.r >= 0 && o.a >= 0) {
      const sim = o.sim ?? 0;
      const cur = hit[o.r];
      if (cur) cur.to = Math.max(cur.to, o.a);
      else hit[o.r] = { from: o.a, to: o.a, sim };
      if (sim > 0 && !cur) matched++;
      lastR = o.r;
    } else if (o.r >= 0) lastR = o.r;
    else if (o.a >= 0) {
      const l = extras.get(lastR) || [];
      l.push(o.a);
      extras.set(lastR, l);
    }
  }
  let first = -1;
  let last = -1;
  hit.forEach((h, r) => {
    if (h && h.sim > 0) {
      if (first < 0) first = r;
      last = r;
    }
  });
  return { hit, extras, first, last, matched, words: ws };
}

const median = (v: number[]) => {
  const s = v.slice().sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : NaN;
};

interface SungWord {
  text: string;
  refLine: number;
  /** Heard by how many voters. */
  heardBy: number;
  repeat?: boolean;
}

/**
 * The sung words, from the reference in `refLines`, decided by `voters` (each a transcript with
 * times; the current lines are one of them). Null when the voters do not really cover the reference.
 */
export function sungWordsFrom(
  refLines: string[],
  voters: Array<Array<{ text: string; start: number; end: number }>>,
  opts: { durationSec?: number; listeners?: number } = {}
): { words: SungWord[]; heardShare: number; repeatsAdded: number; unsungRemoved: number; coverage: number; heardWords: number } | null {
  const ref: Tok[] = [];
  refLines.forEach((l, li) => tokenizeLine(l).forEach((t) => ref.push({ text: t, line: li })));
  if (!ref.length) return null;
  const all = voters.map((v) => hearOn(ref, v));
  // voters [0, listeners) are the models that listened; the rest (the current lines) only vote on words
  const listeners = opts.listeners ?? voters.length;
  const heard = all.filter((h) => h.matched >= 4 && h.first >= 0);
  const ears = all.slice(0, listeners).filter((h) => h.matched >= 4 && h.first >= 0);
  if (!heard.length || !ears.length) return null;
  // the sung stretch: every reference line some model clearly heard (half its words), first to last
  const lineCount = refLines.length;
  const lineToks: number[][] = Array.from({ length: lineCount }, () => []);
  ref.forEach((t, r) => lineToks[t.line].push(r));
  const lineHeard = lineToks.map((toks) => toks.length > 0 && ears.some((h) => toks.filter((r) => h.hit[r] && h.hit[r]!.sim > 0).length >= Math.max(1, Math.ceil(toks.length / 2))));
  const firstLine = lineHeard.indexOf(true);
  const lastLine = lineHeard.lastIndexOf(true);
  if (firstLine < 0) return null;
  let from = lineToks[firstLine][0];
  let to = lineToks[lastLine][lineToks[lastLine].length - 1];
  // a clip that starts / ends mid-line keeps only the sung part of that line
  const dur = opts.durationSec ?? Infinity;
  const heardAt = (r: number) => ears.map((h) => h.hit[r]).filter((x): x is NonNullable<typeof x> => Boolean(x && x.sim > 0));
  const earliest = Math.min(...ears.map((h) => (h.first >= 0 ? h.words[h.hit[h.first]!.from].start : Infinity)));
  const latest = Math.max(...ears.map((h) => (h.last >= 0 ? h.words[h.hit[h.last]!.to].end : -Infinity)));
  if (earliest < 0.5) while (from < to && !heardAt(from).length && ref[from + 1].line === ref[from].line && !heard.some((h) => h.hit[from])) from++;
  if (latest > dur - 0.5) while (to > from && !heardAt(to).length && ref[to - 1].line === ref[to].line && !heard.some((h) => h.hit[to])) to--;
  const window = ref.slice(from, to + 1);
  const heardCount = window.map((_, k) => heard.filter((h) => h.hit[from + k] && h.hit[from + k]!.sim > 0).length);
  const coverage = heardCount.filter((c) => c > 0).length / window.length;
  const half = Math.max(1, Math.ceil(heard.length / 2));
  const words: SungWord[] = [];
  let repeatsAdded = 0;
  let unsungRemoved = 0;
  for (let k = 0; k < window.length; k++) {
    const r = from + k;
    const t = ref[r];
    // a repeated word (same as a neighbour on its line) nobody heard, while 2+ voters heard both
    // neighbours back to back: not sung in this version
    const dupPrev = k > 0 && ref[r - 1].line === t.line && tokenMatch(ref[r - 1].text, t.text) >= 0.85;
    const dupNext = r + 1 < ref.length && ref[r + 1].line === t.line && tokenMatch(ref[r + 1].text, t.text) >= 0.85;
    if ((dupPrev || dupNext) && heardCount[k] === 0 && heard.length >= 2) {
      const a = dupPrev ? r - 1 : r - 1;
      const b = r + 1;
      const backToBack = heard.filter((h) => {
        const ha = a >= 0 ? h.hit[a] : null;
        const hb = b < ref.length ? h.hit[b] : null;
        return ha && hb && ha.sim > 0 && hb.sim > 0 && hb.from - ha.to === 1;
      }).length;
      if (backToBack >= 2 && backToBack >= half) {
        unsungRemoved++;
        continue;
      }
    }
    words.push({ text: t.text, refLine: t.line, heardBy: heardCount[k] });
    // a word heard again right after this one (the singer repeats it)
    if (r < to && ref[r + 1].line === t.line) {
      // the extra copy may sit right after this word or right before it (the aligner picks one)
      const near = (h: Heard) => [...(h.extras.get(r) || []), ...(h.extras.get(r - 1) || [])];
      const reps = heard.filter((h) => h.hit[r] && h.hit[r]!.sim > 0 && near(h).some((ai) => tokenMatch(h.words[ai].text, t.text) >= 0.85)).length;
      if (reps >= half && heard.length >= 1 && (heard.length >= 2 || reps >= 1)) {
        words.push({ text: t.text.replace(/[,;.!?]+$/, ''), refLine: t.line, heardBy: reps, repeat: true });
        repeatsAdded++;
      }
    }
  }
  const heardShare = words.filter((w) => w.heardBy > 0).length / Math.max(1, words.length);
  return { words, heardShare, repeatsAdded, unsungRemoved, coverage, heardWords: words.filter((w) => w.heardBy > 0).length };
}

/** Sung words -> lines (the reference's line breaks; lines over 8 words split near the middle). */
function toLines(words: SungWord[]): string[][] {
  const lines: string[][] = [];
  let cur: string[] = [];
  let curLine = -1;
  for (const w of words) {
    if (cur.length && w.refLine !== curLine) {
      lines.push(cur);
      cur = [];
    }
    cur.push(w.text);
    curLine = w.refLine;
  }
  if (cur.length) lines.push(cur);
  return lines.flatMap((l) => {
    if (l.length <= 8) return [l];
    const mid = Math.ceil(l.length / 2);
    // prefer a break after a comma near the middle
    let cut = mid;
    for (let d = 0; d <= 2; d++) {
      if (/[,;]$/.test(l[mid - 1 + d] || '')) {
        cut = mid + d;
        break;
      }
      if (/[,;]$/.test(l[mid - 1 - d] || '')) {
        cut = mid - d;
        break;
      }
    }
    return [l.slice(0, cut), l.slice(cut)];
  });
}

const looseKey = (t: string) => normToken(t);

/** Edit-distance counts between two word lists: words added to / removed from `a`, and changed. */
export function wordDiffCounts(a: string[], b: string[]): { added: number; removed: number; respelled: number } {
  const n = a.length;
  const m = b.length;
  const d: Uint16Array[] = Array.from({ length: n + 1 }, (_, i) => {
    const row = new Uint16Array(m + 1);
    row[0] = i;
    if (i === 0) for (let j = 0; j <= m; j++) row[j] = j;
    return row;
  });
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  let i = n;
  let j = m;
  let added = 0;
  let removed = 0;
  let respelled = 0;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && d[i][j] === d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)) {
      if (a[i - 1] !== b[j - 1]) respelled++;
      i--;
      j--;
    } else if (j > 0 && d[i][j] === d[i][j - 1] + 1) {
      added++;
      j--;
    } else {
      removed++;
      i--;
    }
  }
  return { added, removed, respelled };
}

/**
 * Place new line texts on the old timing: each new word takes the time of the old word it aligns
 * with (text or sound); the rest are spread by syllables between their timed neighbours.
 */
function timeNewLines(texts: string[][], old: Array<{ text: string; start: number; end: number }>, durationSec: number): ImproveLine[] {
  const flat: Array<{ text: string; line: number }> = [];
  texts.forEach((l, li) => l.forEach((t) => flat.push({ text: t, line: li })));
  const starts = new Array<number>(flat.length).fill(NaN);
  const ends = new Array<number>(flat.length).fill(NaN);
  if (old.length) {
    const { ops } = alignTokenSequences(
      old.map((w) => w.text),
      flat.map((w) => w.text),
      undefined,
      { fuzzy: true }
    );
    for (const o of ops) {
      if (o.a < 0 || o.r < 0) continue;
      if (!Number.isFinite(starts[o.r])) starts[o.r] = old[o.a].start;
      ends[o.r] = old[o.a].end;
    }
  }
  // ordered, and fill the gaps by syllables
  let lastT = -Infinity;
  for (let j = 0; j < flat.length; j++) {
    if (Number.isFinite(starts[j]) && starts[j] < lastT) starts[j] = NaN;
    if (Number.isFinite(starts[j])) lastT = starts[j];
  }
  const syl = flat.map((w) => Math.max(1, estimateSyllables(w.text)));
  let j = 0;
  while (j < flat.length) {
    if (Number.isFinite(starts[j])) {
      j++;
      continue;
    }
    let b = j;
    while (b < flat.length && !Number.isFinite(starts[b])) b++;
    const need = syl.slice(j, b).reduce((x, y) => x + y, 0) * 0.22;
    const from = j > 0 ? Math.max(starts[j - 1] + 0.12, Number.isFinite(ends[j - 1]) ? Math.min(ends[j - 1], starts[j - 1] + 0.6) : starts[j - 1] + 0.25) : Math.max(0, (b < flat.length ? starts[b] : durationSec) - need - 0.1);
    const to = b < flat.length ? starts[b] : Math.min(durationSec, from + need + 0.2);
    const span = Math.max(0.06 * (b - j), to - from);
    const tot = syl.slice(j, b).reduce((x, y) => x + y, 0);
    let acc = 0;
    for (let k = j; k < b; k++) {
      starts[k] = from + (span * acc) / tot;
      acc += syl[k];
      ends[k] = from + (span * acc) / tot;
    }
    j = b;
  }
  return texts.map((l, li) => {
    const idx = flat.map((w, k) => (w.line === li ? k : -1)).filter((k) => k >= 0);
    const words = idx.map((k) => ({ text: flat[k].text, start: Math.max(0, starts[k]), end: Math.max(starts[k] + 0.06, Number.isFinite(ends[k]) ? ends[k] : starts[k] + 0.25) }));
    return { text: l.join(' '), start: words[0].start, end: words[words.length - 1].end, words };
  });
}

/**
 * Lyric check: the lines' words as actually sung, or the same lines when the check is not clearly
 * better supported than the current words.
 */
export function lyricCheck<T extends ImproveLine>(lines: T[], candidates: SyncCandidate[], durationSec: number, reference: DeepReference | null | undefined): { lines: Array<T | ImproveLine>; report: LyricCheckReport } {
  const none = (reason: string, kind: LyricCheckReport['reference'] = 'none'): { lines: T[]; report: LyricCheckReport } => ({
    lines,
    report: { applied: false, reason, reference: kind, heardShare: 0, wordsAdded: 0, wordsRemoved: 0, wordsRespelled: 0, repeatsAdded: 0, unsungRemoved: 0, linesBefore: lines.length, linesAfter: lines.length },
  });
  const refs = referenceOptions(reference);
  if (!refs.length) return none('no official lyrics');
  if (lines.some((l) => l.locked)) return none('locked lines: words left as they are');
  const heardWords = candidates.filter((c) => c.words.length).map((c) => c.words);
  if (!heardWords.length) return none('no transcript');
  const current = flattenWords(lines).map((w) => ({ text: w.text, start: w.start, end: w.end }));
  // the current lines vote too (the import's own words)
  const voters = [...heardWords, current];
  // pick the reference the voters support best
  let best: { kind: LyricCheckReport['reference']; res: NonNullable<ReturnType<typeof sungWordsFrom>>; score: number } | null = null;
  for (const r of refs) {
    const res = sungWordsFrom(r.lines, voters, { durationSec, listeners: heardWords.length });
    if (!res) continue;
    // best covered, then the one whose words were heard most (a sheet missing a sung repeat loses)
    const score = res.coverage * 2 + res.heardShare + 0.01 * res.heardWords;
    if (!best || score > best.score + 1e-9) best = { kind: r.kind, res, score };
  }
  if (!best) return none('the transcripts do not match the official lyrics', refs[0].kind);
  const { res } = best;
  if (res.words.length < 4 || res.coverage < 0.5) return none(`official lyrics only ${Math.round(res.coverage * 100)}% heard`, best.kind);
  const texts = toLines(res.words);
  const newFlat = texts.flat();
  // how well do the heard transcripts support the new words vs the current words?
  const support = (toks: string[]) => {
    const ref = toks.map((t, k) => ({ text: t, line: k }));
    const hs = heardWords.map((w) => hearOn(ref, w));
    const n = ref.filter((_, r) => hs.some((h) => h.hit[r] && h.hit[r]!.sim > 0)).length;
    return { n, share: toks.length ? n / toks.length : 0 };
  };
  const curToks = current.map((w) => w.text);
  const same = curToks.length === newFlat.length && curToks.every((t, k) => t === newFlat[k]);
  if (same) return { lines, report: { ...none('already as sung', best.kind).report, heardShare: res.heardShare } };
  const sNew = support(newFlat);
  const sCur = support(curToks);
  // words the current lines have that the sung stretch does not, and the other way round
  const { added, removed, respelled } = wordDiffCounts(curToks, newFlat);
  // only when the sung words are at least as well heard as the current ones (a misheard import
  // gets fixed; a good sheet is not swapped for a worse one)
  // more heard words, with at most 10 points lower share (the sung stretch may add hard-to-hear
  // words the current lines skipped), or as many heard words at no lower share
  const better = sNew.n > sCur.n ? sNew.share >= sCur.share - 0.1 : sNew.n === sCur.n && sNew.share >= sCur.share;
  if (!better) return none(`current words better supported (${sCur.n} heard words, ${Math.round(sCur.share * 100)}% vs ${sNew.n}, ${Math.round(sNew.share * 100)}%)`, best.kind);
  const timed = timeNewLines(texts, current, durationSec);
  return {
    lines: timed,
    report: {
      applied: true,
      reason: 'official lyrics, as sung',
      reference: best.kind,
      heardShare: res.heardShare,
      wordsAdded: added,
      wordsRemoved: removed,
      wordsRespelled: respelled,
      repeatsAdded: res.repeatsAdded,
      unsungRemoved: res.unsungRemoved,
      linesBefore: lines.length,
      linesAfter: timed.length,
    },
  };
}

/* ------------------------------------------------------------------------------------------ */
/* Onset snap for weakly supported words                                                       */
/* ------------------------------------------------------------------------------------------ */

/** Window (s) around a word's start in which a vocal onset may take it. */
export const SNAP_BEFORE_SEC = 0.25;
export const SNAP_AFTER_SEC = 0.3;

function snapWeakWords<T extends ImproveLine>(lines: T[], weak: boolean[], onsets: OnsetLike[], durationSec: number): { lines: T[]; snapped: number } {
  const strong = onsets.filter((o) => Number.isFinite(o.t) && o.strength >= 0.25).sort((a, b) => a.t - b.t);
  if (!strong.length) return { lines, snapped: 0 };
  let j = -1;
  let snapped = 0;
  const flatStarts: number[] = [];
  lines.forEach((l) => l.words.forEach((w) => flatStarts.push(w.start)));
  const out = lines.map((l) => {
    if (l.locked) {
      j += l.words.length;
      return l;
    }
    const words = l.words.map((w) => {
      j++;
      if (!weak[j]) return w;
      const prev = j > 0 ? flatStarts[j - 1] : -Infinity;
      const next = j + 1 < flatStarts.length ? flatStarts[j + 1] : durationSec;
      let best = w.start;
      let bs = -Infinity;
      for (const o of strong) {
        const dt = o.t - w.start;
        if (dt < -SNAP_BEFORE_SEC) continue;
        if (dt > SNAP_AFTER_SEC) break;
        if (o.t <= prev + 0.05 || o.t >= next - 0.05) continue;
        const sc = o.strength + 0.5 * (o.silenceBefore ?? 0) - 3 * Math.abs(dt);
        if (sc > bs) {
          bs = sc;
          best = o.t;
        }
      }
      if (best === w.start) return w;
      snapped++;
      flatStarts[j] = best;
      return { ...w, start: Math.round(best * 1000) / 1000, end: Math.max(w.end, best + 0.06) };
    });
    // keep the line ordered and honest: a word reaches the next word's start when it is sung
    // straight on, never stretched across a gap to a far-away next word (improveSync.honestWordEnd)
    for (let k = 0; k + 1 < words.length; k++) {
      const e = honestWordEnd(words[k].start, words[k].end, words[k + 1].start, words[k].text);
      if (Math.abs(e - words[k].end) > 1e-9) words[k] = { ...words[k], end: e };
    }
    return { ...l, words, start: words[0]?.start ?? l.start, end: Math.max(l.end, words[words.length - 1]?.end ?? l.end) };
  });
  return { lines: out, snapped };
}

/* ------------------------------------------------------------------------------------------ */
/* Deep sync                                                                                   */
/* ------------------------------------------------------------------------------------------ */

/**
 * How well timed lines agree with what the timing models heard (0..1, F1): a shown word counts
 * when some model heard a sound-alike word within `tolSec` of its start, a heard word (one two
 * models agree on, or any when one model listened) counts when a shown word sits on it. Wrong words
 * and words at the wrong time both lower it; it needs no ground truth.
 */
export function heardAgreement(lines: ImproveLine[], cands: SyncCandidate[], tolSec = 0.35): number {
  const shown = flattenWords(lines);
  const heard = cands.filter((c) => c.words?.length).map((c) => cleanCandidateWords(c.words));
  if (!shown.length || !heard.length) return 0;
  const near = (w: { text: string; start: number }, list: Array<{ text: string; start: number }>) => list.some((x) => Math.abs(x.start - w.start) <= tolSec && tokenMatch(x.text, w.text) >= 0.7);
  const precision = shown.filter((w) => heard.some((h) => near(w, h))).length / shown.length;
  // the heard words: those a second model confirms (all of them with one model)
  const all = heard.flat();
  const confirmed = heard.length >= 2 ? heard[0].filter((w) => heard.slice(1).some((h) => near(w, h))) : heard[0];
  const ref = confirmed.length ? confirmed : all;
  const recall = ref.filter((w) => near(w, shown)).length / ref.length;
  return precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
}

/** Lines of `want` none of whose words-in-order show up in `have` (half the line's words, in order). */
export function linesMissingFrom(want: ImproveLine[], have: ImproveLine[]): number {
  const flat = flattenWords(have).map((w) => normToken(w.text));
  let missing = 0;
  let from = 0;
  for (const l of want) {
    const toks = tokenizeLine(l.text).map(normToken).filter(Boolean);
    if (!toks.length) continue;
    // greedy in-order match from where the previous line was found
    let k = from;
    let hit = 0;
    let firstHit = -1;
    for (const t of toks) {
      let q = k;
      while (q < flat.length && q < k + 6 && flat[q] !== t) q++;
      if (q < flat.length && flat[q] === t) {
        hit++;
        if (firstHit < 0) firstHit = q;
        k = q + 1;
      }
    }
    if (hit >= Math.ceil(toks.length / 2)) from = k;
    else missing++;
  }
  return missing;
}

/** Forced alignment must agree with the models clearly better than the lyric check to replace it. */
export const FORCED_MARGIN = 0.03;

export function deepSyncLines<T extends ImproveLine>(input: DeepSyncInput<T>): { lines: Array<T | ImproveLine>; report: DeepSyncReport } {
  const dur = Math.max(0.1, input.durationSec);
  // made-up captions ("Subtítulos por la comunidad…", "thank you for listening") never vote (2026-12-23)
  const cands = input.candidates
    .filter((c) => c && Array.isArray(c.words))
    .map((c) => ({ ...c, words: dropHallucinatedWords(c.words) }))
    .filter((c) => c.words.length > 0);
  const fix = input.fixWords ?? Boolean(input.reference);
  const noCheck = lyricCheck([], [], dur, null).report;
  const locked = input.lines.some((l) => l.locked);
  // No timing source answered: keep the words, re-lay lines whose words flash by on the voice.
  if (!cands.length) {
    const r = relaxRushedOnVoice(input.lines, input.analysis, dur);
    return { lines: r.lines, report: { lyricCheck: noCheck, timing: improveSyncLines(r.lines as ImproveLine[], [], { durationSec: dur }).report, snapped: 0, relaxed: r.relaxed } };
  }
  const sources = new Set(cands.map((c) => c.source));
  const snap = (timed: ReturnType<typeof improveSyncLines>, ls: Array<T | ImproveLine>) => {
    if (!(input.onsets && input.onsets.length && sources.size >= 2)) return { lines: ls, snapped: 0 };
    // only words fewer than two sources confirmed: what the sources agree on is never moved
    const weak = timed.consensus.map((c) => !(c.agree >= 2 && c.confidence >= 0.75));
    return snapWeakWords(ls as ImproveLine[], weak, input.onsets, dur);
  };

  // A. Lyric check against the official words (when there are any), else lines no model heard
  //    replaced by what they heard there; then the per-word vote.
  const checked = fix ? lyricCheck(input.lines, cands, dur, input.reference) : { lines: input.lines as Array<T | ImproveLine>, report: noCheck };
  let checkedLines = checked.lines;
  let textRepair: TextRepairReport | undefined;
  // (not when the official lyrics confirm the current words)
  if ((input.repairText ?? input.fixWords ?? true) && !checked.report.applied && checked.report.reason !== 'already as sung') {
    const rep = repairTextFromTranscripts(checkedLines as ImproveLine[], cands, dur);
    textRepair = rep.report;
    if (rep.report.applied) checkedLines = rep.lines;
  }
  const timedA = improveSyncLines(checkedLines as ImproveLine[], cands, { durationSec: dur });
  const a = snap(timedA, timedA.lines as Array<T | ImproveLine>);
  const reportA: DeepSyncReport = { lyricCheck: checked.report, timing: timedA.report, snapped: a.snapped, ...(textRepair ? { textRepair } : {}) };

  // B. The official lyrics forced-aligned onto the heard words (synced LRC keeps its line times),
  //    the vote only fine-tuning. Kept when the models agree with it clearly better than with A.
  let forced: ForceAlignReport | undefined;
  if (fix && !locked && input.reference) {
    for (const ref of forceAlignReferences(input.reference)) {
      const r = forceAlignLyrics(ref, cands, dur);
      if (!r) continue;
      if (!forced || r.report.applied) forced = r.report;
      if (!r.report.applied || !r.lines.length) continue;
      const timedB = improveSyncLines(r.lines, cands, { durationSec: dur });
      const linesB = keepNear(r.lines, timedB.lines, FORCED_HOLD_SEC, dur);
      const scoreA = heardAgreement(a.lines as ImproveLine[], cands);
      const scoreB = heardAgreement(linesB, cands);
      // human line times (synced LRC located on the heard words) win unless the lyric check
      // clearly agrees better; a plain sheet must clearly beat the lyric check
      // Synced lyrics located on the heard words (human line times) also win when the lyric check
      // could not run or left out sung lines they have; otherwise B must clearly agree better.
      const synced = r.report.reference === 'synced' && (r.report.inliers ?? 0) >= 3;
      const missing = linesMissingFrom(r.lines, a.lines as ImproveLine[]);
      const preferB = synced && (!checked.report.applied || missing > 0) && scoreB >= scoreA - FORCED_MARGIN;
      forced = { ...r.report, applied: preferB || scoreB > scoreA + FORCED_MARGIN };
      if (!forced.applied) {
        forced.reason = `the lyric check agrees as well with the heard words (${Math.round(scoreA * 100)}% vs ${Math.round(scoreB * 100)}%)`;
        break;
      }
      return { lines: linesB, report: { lyricCheck: noCheck, timing: timedB.report, snapped: 0, forced } };
    }
  }
  const out = { lines: a.lines, report: { ...reportA, ...(forced ? { forced } : {}) } };
  return keepTheLyrics(input.lines, out, cands, dur);
}

/**
 * Improve sync never loses the lyrics (2026-12-23, the user: it "removes all the words" instead of
 * improving them). When the result dropped many of the words, or shows a made-up caption, the
 * user's own words are kept and only their timing is improved.
 */
export function keepTheLyrics<T extends ImproveLine>(
  before: T[],
  result: { lines: Array<T | ImproveLine>; report: DeepSyncReport },
  cands: SyncCandidate[],
  durationSec: number
): { lines: Array<T | ImproveLine>; report: DeepSyncReport } {
  const count = (ls: ReadonlyArray<ImproveLine>) => ls.reduce((n, l) => n + (l.words?.length || String(l.text || '').split(/\s+/).filter(Boolean).length), 0);
  const nBefore = count(before);
  const nAfter = count(result.lines as ImproveLine[]);
  const fake = (result.lines as ImproveLine[]).some((l) => isHallucinationText(l.text)) && !before.some((l) => isHallucinationText(l.text));
  const lost = nBefore >= 6 && nAfter < nBefore * 0.7;
  // only what is sung (2026-12-23): a result far longer than the lines it started from means the
  // song's other lyrics were pulled into the clip
  const grew = grewPastHeard(before as ImproveLine[], result.lines as ImproveLine[]);
  if (!fake && !lost && !grew) return result;
  const timed = improveSyncLines(before as ImproveLine[], cands, { durationSec });
  return {
    lines: timed.lines,
    report: { lyricCheck: { ...result.report.lyricCheck, applied: false, reason: 'kept your lyrics: the models did not hear them clearly' }, timing: timed.report, snapped: 0 },
  };
}

/**
 * After forced alignment the vote may only fine-tune: a word the vote moved further than `maxSec`
 * from its aligned time goes back (the aligned time came from a heard word or the synced line time;
 * a far move is a vote matched onto the wrong word). Words stay ordered.
 */
export const FORCED_HOLD_SEC = 0.25;

function keepNear(aligned: ImproveLine[], voted: ImproveLine[], maxSec: number, durationSec: number): ImproveLine[] {
  let prev = -Infinity;
  const out = voted.map((l, li) => {
    const a = aligned[li];
    if (!a || a.words.length !== l.words.length) return l;
    const words = l.words.map((w, k) => {
      const t = Math.abs(w.start - a.words[k].start) > maxSec ? a.words[k] : w;
      let s = Math.max(t.start, prev + 0.01);
      s = Math.min(s, durationSec - 0.06);
      prev = s;
      return { ...w, start: s, end: t.end };
    });
    for (let k = 0; k < words.length; k++) {
      const last = k + 1 >= words.length;
      const next = last ? Infinity : words[k + 1].start;
      const e = honestWordEnd(words[k].start, last ? Math.min(words[k].end, durationSec) : words[k].end, next, words[k].text, last);
      words[k] = { ...words[k], end: Math.min(durationSec, e) };
    }
    return { ...l, words, start: words[0]?.start ?? l.start, end: Math.max(words[words.length - 1]?.end ?? l.end, Math.min(l.end, durationSec)) };
  });
  // lines never overlap
  for (let i = 0; i + 1 < out.length; i++) if (out[i].end > out[i + 1].start) out[i] = { ...out[i], end: Math.max(out[i].words[out[i].words.length - 1]?.start + 0.06, out[i + 1].start) };
  return out;
}

/** Plain-English one-liner for the toast. */
export function describeDeepSync(r: DeepSyncReport): string {
  const parts: string[] = [];
  const lc = r.lyricCheck;
  if (r.forced?.applied) parts.push(r.forced.reference === 'synced' ? 'lines placed on the official synced lyrics and the heard words' : 'official lyrics placed on the heard words');
  if (r.textRepair?.applied) parts.push(`${r.textRepair.linesReplaced + r.textRepair.linesAdded} unheard line${r.textRepair.linesReplaced + r.textRepair.linesAdded === 1 ? '' : 's'} replaced by what was sung`);
  if (r.relaxed) parts.push(`${r.relaxed} rushed line${r.relaxed === 1 ? '' : 's'} spread over the singing`);
  if (lc.applied) {
    const bits = [
      lc.wordsRespelled ? `${lc.wordsRespelled} respelled` : '',
      lc.wordsAdded ? `${lc.wordsAdded} added` : '',
      lc.wordsRemoved ? `${lc.wordsRemoved} removed` : '',
    ].filter(Boolean);
    parts.push(`lyrics checked against the official words${bits.length ? ` (${bits.join(', ')})` : ''}`);
  }
  if (r.snapped) parts.push(`${r.snapped} unsure words placed on the voice`);
  return parts.join(' · ');
}


