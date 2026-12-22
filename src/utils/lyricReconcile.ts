/**
 * Lyric reconciliation: make the AI's timed lines complete by lining them up with the song's real
 * lyrics (LRCLIB / verified lyrics), word by word.
 *
 * Why: the AI's own line text decides which words exist. When it skips a repeated chorus line,
 * drops a short word ("to" in "eye to eye") or mishears one, nothing downstream ever put the word
 * back: LRCLIB was only used for line START times and for same-word-count respellings.
 *
 * What it does (pure, deterministic):
 *  1. global word alignment (semi-global DP: the clip is a window of the song) between the AI's
 *     words and the reference words; fuzzy token match handles spelling / contractions,
 *  2. the reference window the clip covers becomes the line list (human line breaks, long
 *     reference lines split where the AI heard phrase breaks),
 *  3. every reference word keeps the AI time of the word it matched; misheard words take the
 *     reference spelling with the AI time; missing words are placed between their timed
 *     neighbours by syllables, borrowing time from a neighbour that runs over them,
 *  4. whole lines the AI skipped get their LRC line time (when synced lyrics located the clip)
 *     or sit between their neighbours,
 *  5. ad-libs / backing vocals the reference does not have ("(yeah)", "[ayy]") and whole AI lines
 *     with no reference match are kept: what was heard is never thrown away,
 *  6. nothing happens when the AI's words do not really match the reference (wrong song).
 */
import {
  backingVocalFlags,
  distributeBySyllables,
  enforceTimingConstraints,
  normToken,
  tokenizeLine,
  wordWeight,
  type SyncLine,
  type SyncWord,
} from './syncCore.ts';

export interface RefLine {
  text: string;
  /** Start on the CLIP's timeline (seconds) when synced lyrics located the clip; else undefined. */
  start?: number;
}

export interface ReconcileOptions {
  durationSec: number;
  /** Share of the AI's words that must match the reference before anything changes (default 0.5). */
  minMatchRatio?: number;
  /** Reference lines longer than this are split at the AI's phrase breaks (default 8 words). */
  maxLineWords?: number;
  /** Shortest word the reconciler places (seconds, default 0.12: a word a viewer can read). */
  minPlacedWordSec?: number;
  /** 0..1 share of [t0, t1] where a voice is heard (audio analysis); guards lines added at the clip edges. */
  voicedShare?: (t0: number, t1: number) => number;
  /** Sound-alike / merged-word matching (default on; false = the pre-Dec-2026 spelling-only match). */
  fuzzy?: boolean;
}

/** Sung fillers official sheets often leave out; kept when heard inside a matched line. */
export const INTERJECTION = /^(oh|ooh|oo|ah|aah|yeah|yea|hey|woah|whoa|uh|huh|mm|mmm|la|na|da|ha|ay|ayy|yo)$/;

export interface ReconcileReport {
  applied: boolean;
  /** Matched AI words / AI words. */
  matchRatio: number;
  wordsAdded: number;
  wordsRespelled: number;
  linesAdded: number;
  extraLinesKept: number;
  /** Heard repeats / interjections the reference does not write, kept in their line. */
  wordsKept?: number;
  /** Reference line range used [first, last], inclusive. */
  refWindow: [number, number] | null;
}

export interface ReconciledLine extends SyncLine {
  /** 0..1 per word: 1 = timed by the AI, lower = placed by the reconciler. */
  confidence: number[];
  /** Reference line this came from (-1: an AI line the reference does not have). Pieces of one long reference line share it. */
  refLine?: number;
}

/* ------------------------------------------------------------------------------------------ */
/* Token similarity + alignment                                                                */
/* ------------------------------------------------------------------------------------------ */

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = new Array<number>(b.length + 1);
  let cur = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    [prev, cur] = [cur, prev];
  }
  return prev[b.length];
}

/** Common sung / written variants that mean the same word. */
const SAME_WORD: Record<string, string> = {
  wanna: 'wantto',
  gonna: 'goingto',
  gotta: 'gotto',
  cause: 'because',
  cuz: 'because',
  coz: 'because',
  til: 'until',
  till: 'until',
  em: 'them',
  ya: 'you',
  yall: 'youall',
  imma: 'imgonna',
  nothin: 'nothing',
  somethin: 'something',
  tryna: 'tryingto',
  aint: 'isnt',
};

/** 0..1 similarity of two lyric tokens (1 = same word). */
export function tokenSimilarity(a: string, b: string): number {
  const x = normToken(a);
  const y = normToken(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  if ((SAME_WORD[x] || x) === (SAME_WORD[y] || y)) return 0.95;
  // "goin" / "going", "lovin" / "loving"
  if (x + 'g' === y || y + 'g' === x) return 0.95;
  const longest = Math.max(x.length, y.length);
  if (longest < 3) return 0;
  const sim = 1 - levenshtein(x, y) / longest;
  return sim >= 0.7 ? sim : 0;
}

/* ------------------------------------------------------------------------------------------ */
/* Phonetic similarity (Dec 2026): ASR models hear sung words as other words that SOUND alike    */
/* ("Terranova" -> "there I'm over" / "there are no va", "di" -> "dee"). A consonant skeleton     */
/* with voicing collapsed catches these; short words must also share their vowel sound.          */
/* ------------------------------------------------------------------------------------------ */

const VOWEL_CLASS: Array<[RegExp, string]> = [
  [/^(ee|ea|ie|ey|i|y)/, 'I'],
  [/^(oo|ou|ew|ue|u)/, 'U'],
  [/^(ow|oa|oe|o)/, 'O'],
  [/^(ai|ay|ei|e)/, 'E'],
  [/^(au|aw|a)/, 'A'],
];

function lettersOf(token: string): string {
  return String(token || '')
    .toLowerCase()
    .replace(/[\u2018\u2019`']/g, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z]/g, '');
}

/** Consonant skeleton of a word as it sounds: "terranova" -> "trnf", "there are no va" -> "trnf". */
export function phoneticKey(token: string): string {
  let s = lettersOf(token);
  if (!s) return '';
  s = s
    .replace(/^kn/, 'n')
    .replace(/^wr/, 'r')
    .replace(/^wh/, 'w')
    .replace(/mb$/, 'm')
    .replace(/tch/g, 'ch')
    .replace(/ph/g, 'f')
    .replace(/gh(?![aeiou])/g, '')
    .replace(/th/g, 't')
    .replace(/ck/g, 'k')
    .replace(/qu/g, 'kw')
    .replace(/x/g, 'ks')
    .replace(/c(?=[eiy])/g, 's')
    .replace(/[cq]/g, 'k')
    .replace(/z/g, 's')
    .replace(/dg/g, 'j');
  const first = s[0];
  // voicing and nasals collapse: sung consonants are blurred (d/t, b/p, g/k, v/f, m/n)
  const body = s
    .replace(/d/g, 't')
    .replace(/b/g, 'p')
    .replace(/g/g, 'k')
    .replace(/v/g, 'f')
    .replace(/m/g, 'n');
  let out = /[aeiou]/.test(first) ? 'a' : '';
  for (let k = 0; k < body.length; k++) {
    const c = body[k];
    if (/[aeiouyhw]/.test(c) && !(k === 0 && /[hw]/.test(c))) continue;
    if (out[out.length - 1] !== c) out += c;
  }
  return out;
}

/** First vowel sound of a word (I E A O U), '' when it has none. */
function vowelSound(token: string): string {
  const s = lettersOf(token);
  const m = s.match(/[aeiouy]+[a-z]?/);
  if (!m) return '';
  const v = s.slice(m.index ?? 0);
  for (const [re, cls] of VOWEL_CLASS) if (re.test(v)) return cls;
  return '';
}

/** 0..1 sound-alike similarity (0 = not alike). Short words must sound the same; long ones may differ by one sound in five. */
export function phoneticSimilarity(a: string, b: string): number {
  const ka = phoneticKey(a);
  const kb = phoneticKey(b);
  if (!ka || !kb) return 0;
  const longest = Math.max(ka.length, kb.length);
  if (longest <= 2) {
    if (ka !== kb) return 0;
    if (vowelSound(a) === vowelSound(b) && vowelSound(a) !== '') return 1;
    // two matching consonants with another vowel ("dam" / "down") is a likely mishearing
    return ka.length === 2 && ka[0] !== 'a' ? 0.7 : 0;
  }
  const sim = 1 - levenshtein(ka, kb) / longest;
  return sim >= 0.75 ? sim : 0;
}

/** Spelling OR sound match (sound-only matches count a bit less than spelling matches). */
export function tokenMatch(a: string, b: string): number {
  const s = tokenSimilarity(a, b);
  if (s >= 0.85) return s;
  return Math.max(s, 0.85 * phoneticSimilarity(a, b));
}

/** Several heard tokens against one written word (or one heard token against several written words). */
export function mergedMatch(parts: string[], whole: string): number {
  const joined = parts.join('');
  const lw = normToken(whole).length;
  const lj = normToken(joined).length;
  if (lw < 4 || lj < 4 || lj > lw * 1.7 || lw > lj * 1.7) return 0;
  // a piece that is the word by itself is a plain match plus an extra word, not a merge
  if (parts.some((p) => tokenMatch(p, whole) >= 0.5)) return 0;
  return Math.max(tokenSimilarity(joined, whole), 0.9 * phoneticSimilarity(joined, whole));
}

/**
 * Alignment step. `part` marks a merge: several AI tokens heard for ONE reference word
 * ('merge', every piece shares `r`, the first piece starts the word, the last ends it) or one AI
 * token covering several reference words ('split', every reference word shares `a`).
 */
export type AlignOp = ({ a: number; r: number } | { a: number; r: -1 } | { a: -1; r: number }) & { part?: 'merge' | 'split'; sim?: number };

export interface AlignOptions {
  /** Sound-alike matching plus 2-3 heard tokens for one written word and one heard token for two written words. */
  fuzzy?: boolean;
}

/**
 * Semi-global alignment of AI tokens `a` onto reference tokens `r` (the AI is a window of the
 * reference: reference words before / after it are free). `bonus(i, j)` can favour pairs (used to
 * prefer the chorus repeat whose LRC time agrees with the AI time). Returns the path in order,
 * with r = -1 for AI-only words and a = -1 for reference-only words inside the window.
 * With `fuzzy`, sound-alike words match and merged / split words are matched as one (see AlignOp).
 */
export function alignTokenSequences(
  a: string[],
  r: string[],
  bonus?: (i: number, j: number) => number,
  opts: AlignOptions = {}
): { ops: AlignOp[]; matched: number } {
  const n = a.length;
  const m = r.length;
  const MATCH = 2;
  const SUB = -1.2;
  const GAP_A = -0.55; // reference word the AI did not give
  const GAP_R = -0.9; // AI word not in the reference
  const fuzzy = Boolean(opts.fuzzy);
  const simOf = fuzzy ? tokenMatch : tokenSimilarity;
  const W = m + 1;
  const score = new Float64Array((n + 1) * W);
  // 0 diag, 1 up (AI-only), 2 left (ref-only), 3 free start, 4/5 AI merge of 2/3 tokens, 6 ref split of 2 words
  const back = new Uint8Array((n + 1) * W);
  const mergeSim = fuzzy ? new Float32Array((n + 1) * W) : null;
  for (let j = 0; j <= m; j++) {
    score[j] = 0; // free leading reference words
    back[j] = 3;
  }
  for (let i = 1; i <= n; i++) {
    score[i * W] = score[(i - 1) * W] + GAP_R;
    back[i * W] = 1;
    for (let j = 1; j <= m; j++) {
      const sim = simOf(a[i - 1], r[j - 1]);
      const diag = score[(i - 1) * W + j - 1] + (sim > 0 ? MATCH * sim + (bonus ? bonus(i - 1, j - 1) : 0) : SUB);
      const up = score[(i - 1) * W + j] + GAP_R;
      const left = score[i * W + j - 1] + GAP_A;
      let best = diag;
      let b = 0;
      if (up > best) {
        best = up;
        b = 1;
      }
      if (left > best) {
        best = left;
        b = 2;
      }
      if (fuzzy && sim < 0.9) {
        for (const k of [2, 3]) {
          if (i - k < 0) continue;
          const ms = mergedMatch(a.slice(i - k, i), r[j - 1]);
          // no sound match: still one misheard word sung as k pieces (cheaper than k-1 extra words)
          const v = score[(i - k) * W + j - 1] + (ms > 0 ? MATCH * 0.9 * ms + (bonus ? bonus(i - k, j - 1) : 0) : SUB - 0.35 * (k - 1));
          if (v > best) {
            best = v;
            b = k === 2 ? 4 : 5;
            mergeSim![i * W + j] = ms;
          }
        }
        if (j >= 2) {
          const ms = mergedMatch([r[j - 2], r[j - 1]], a[i - 1]);
          const v = ms > 0 ? score[(i - 1) * W + j - 2] + MATCH * 0.9 * ms * 1.5 + (bonus ? bonus(i - 1, j - 2) : 0) : -Infinity;
          if (v > best) {
            best = v;
            b = 6;
            mergeSim![i * W + j] = ms;
          }
        }
      }
      score[i * W + j] = best;
      back[i * W + j] = b;
    }
  }
  // free trailing reference words: best end column on the last row
  let jEnd = 0;
  for (let j = 1; j <= m; j++) if (score[n * W + j] > score[n * W + jEnd]) jEnd = j;
  const ops: AlignOp[] = [];
  let i = n;
  let j = jEnd;
  let matched = 0;
  while (i > 0) {
    const b = back[i * W + j];
    if (b === 0 && j > 0) {
      // a match, or a substitution (a misheard word sung where the reference word is)
      const sim = simOf(a[i - 1], r[j - 1]);
      if (sim > 0) matched++;
      ops.push(fuzzy ? { a: i - 1, r: j - 1, sim } : { a: i - 1, r: j - 1 });
      i--;
      j--;
    } else if ((b === 4 || b === 5) && j > 0) {
      const k = b === 4 ? 2 : 3;
      const ms = mergeSim![i * W + j];
      for (let q = 1; q <= k; q++) ops.push({ a: i - q, r: j - 1, part: 'merge', sim: ms });
      if (ms > 0) matched += k;
      i -= k;
      j--;
    } else if (b === 6 && j > 1) {
      const ms = mergeSim![i * W + j];
      ops.push({ a: i - 1, r: j - 1, part: 'split', sim: ms }, { a: i - 1, r: j - 2, part: 'split', sim: ms });
      matched++;
      i--;
      j -= 2;
    } else if (b === 2 && j > 0) {
      ops.push({ a: -1, r: j - 1 });
      j--;
    } else {
      ops.push({ a: i - 1, r: -1 });
      i--;
    }
  }
  ops.reverse();
  return { ops, matched };
}

/* ------------------------------------------------------------------------------------------ */
/* Reconcile                                                                                   */
/* ------------------------------------------------------------------------------------------ */

const r3 = (x: number) => Math.round(x * 1000) / 1000;
const isBracketed = (t: string) => /^[[(]|[\])]$/.test(t);

interface Slot {
  text: string;
  start: number;
  end: number;
  conf: number;
  /** AI line index this word came from (-1 for reference-only words). */
  aiLine: number;
}

/**
 * Place untimed slots (NaN start) between their timed neighbours. A run of missing words between
 * two timed words gets the gap between them; when the gap is too small (the previous word was
 * stretched over the missing ones) the previous word's time is shared out by syllables.
 */
function placeMissing(slots: Slot[], lineStart: number, lineEnd: number, minW: number): void {
  let j = 0;
  while (j < slots.length) {
    if (Number.isFinite(slots[j].start)) {
      j++;
      continue;
    }
    let b = j;
    while (b < slots.length && !Number.isFinite(slots[b].start)) b++;
    const run = slots.slice(j, b);
    const need = run.reduce((s, w) => s + Math.max(minW, wordWeight(w.text) * 0.2), 0);
    const prev = j > 0 ? slots[j - 1] : null;
    const next = b < slots.length ? slots[b] : null;
    let from: number;
    let to: number;
    if (prev) {
      from = Number.isFinite(prev.end) ? prev.end : prev.start + minW;
      to = next ? next.start : Math.max(from + need, lineEnd);
      if (to - from < Math.min(need, run.length * minW * 1.5) && prev) {
        // share the previous word's time with the missing ones, by syllables
        const tokens = [prev.text, ...run.map((w) => w.text)];
        const seg = distributeBySyllables(tokens, prev.start, Math.max(to, prev.start + minW * tokens.length));
        prev.end = seg[0].end;
        run.forEach((w, k) => {
          w.start = seg[k + 1].start;
          w.end = seg[k + 1].end;
        });
        j = b;
        continue;
      }
    } else if (!next) {
      // a whole line nobody timed: it starts at its line start (LRC time or between neighbours)
      from = lineStart;
      to = Math.max(lineEnd, lineStart + need);
    } else {
      to = next.start;
      from = Math.min(to - Math.min(need, run.length * 0.3), Math.max(lineStart, to - need));
      if (!Number.isFinite(from)) from = lineStart;
      from = Math.max(0, Math.min(from, to - minW * run.length));
    }
    const seg = distributeBySyllables(
      run.map((w) => w.text),
      from,
      Math.max(to, from + minW * run.length)
    );
    run.forEach((w, k) => {
      w.start = seg[k].start;
      w.end = seg[k].end;
    });
    j = b;
  }
}

/**
 * Reconcile AI-timed lines with reference lyric lines. `ref[i].start` (clip time) is used for
 * lines the AI skipped and to decide whether edge lines are inside the clip.
 */
export function reconcileWithReference<T extends SyncLine>(
  lines: T[],
  ref: RefLine[],
  opts: ReconcileOptions
): { lines: ReconciledLine[]; report: ReconcileReport } {
  const dur = Math.max(0.5, opts.durationSec);
  const minW = opts.minPlacedWordSec ?? 0.12;
  const maxLineWords = opts.maxLineWords ?? 8;
  const report: ReconcileReport = {
    applied: false,
    matchRatio: 0,
    wordsAdded: 0,
    wordsRespelled: 0,
    linesAdded: 0,
    extraLinesKept: 0,
    refWindow: null,
  };
  const passThrough = () => ({
    lines: lines.map((l) => ({ ...l, words: l.words.map((w) => ({ ...w })), confidence: l.words.map(() => 1) })),
    report,
  });

  // Flatten.
  const aTok: string[] = [];
  const aWord: SyncWord[] = [];
  const aLine: number[] = [];
  lines.forEach((l, li) => {
    l.words.forEach((w) => {
      aTok.push(w.text);
      aWord.push(w);
      aLine.push(li);
    });
  });
  const refTokLines = ref.map((l) => tokenizeLine(l.text));
  const rTok: string[] = [];
  const rLine: number[] = [];
  refTokLines.forEach((toks, li) =>
    toks.forEach((t) => {
      rTok.push(t);
      rLine.push(li);
    })
  );
  if (aTok.length === 0 || rTok.length === 0) return passThrough();

  // Prefer the reference repeat whose LRC time agrees with the AI time (repeated choruses).
  const hasTimes = ref.some((l) => Number.isFinite(l.start));
  const bonus = hasTimes
    ? (i: number, j: number) => {
        const t = ref[rLine[j]].start;
        if (!Number.isFinite(t)) return 0;
        const d = Math.abs((aWord[i].start as number) - (t as number));
        return d < 3 ? 0.15 : d < 8 ? 0.05 : 0;
      }
    : undefined;
  // fuzzy: sound-alike words ("dee" / "di") and words heard in pieces ("there I'm over" = one
  // written word) still match, so a misheard clip is reconciled instead of passed through
  const { ops, matched } = alignTokenSequences(aTok, rTok, bonus, { fuzzy: opts.fuzzy !== false });
  report.matchRatio = matched / aTok.length;
  const opSim = (o: AlignOp) => (o.sim !== undefined ? o.sim : o.a >= 0 && o.r >= 0 ? tokenSimilarity(aTok[o.a], rTok[o.r]) : 0);
  const matchedOps = ops.filter((o): o is { a: number; r: number } => o.a >= 0 && o.r >= 0 && opSim(o) > 0);
  if (matched < Math.min(4, aTok.length) || !matchedOps.length) return passThrough();
  if (report.matchRatio < (opts.minMatchRatio ?? 0.5)) {
    // A badly misheard clip of the RIGHT song still covers most of its stretch of the lyrics in
    // order (a wrong song does not): accept it when 8+ words match and they cover 55% of the
    // reference words between the first and the last match.
    const refHit = new Set(matchedOps.map((o) => o.r));
    const span = matchedOps[matchedOps.length - 1].r - matchedOps[0].r + 1;
    if (opts.minMatchRatio !== undefined || refHit.size < 8 || refHit.size / span < 0.55) return passThrough();
  }

  // Reference window: from the first to the last matched reference word.
  const rFirst = matchedOps[0].r;
  const rLast = matchedOps[matchedOps.length - 1].r;
  let lFirst = rLine[rFirst];
  let lLast = rLine[rLast];

  // Is the first / last reference line wholly inside the clip, or was it cut by the clip edge?
  const firstAiStart = aWord[matchedOps[0].a].start;
  const lastAiEnd = aWord[matchedOps[matchedOps.length - 1].a].end;
  const firstLineStartsInClip = Number.isFinite(ref[lFirst].start)
    ? (ref[lFirst].start as number) >= -0.15
    : firstAiStart > 1.0;
  const lastLineEndsInClip = Number.isFinite(ref[lLast + 1]?.start)
    ? (ref[lLast + 1].start as number) <= dur + 0.15
    : lastAiEnd < dur - 1.0;
  // Whole reference lines the AI skipped at the clip edges (only with LRC times to prove they are in).
  if (hasTimes) {
    while (lFirst > 0 && Number.isFinite(ref[lFirst - 1].start) && (ref[lFirst - 1].start as number) >= 0 && (ref[lFirst - 1].start as number) < firstAiStart - 0.3 && (!opts.voicedShare || opts.voicedShare(ref[lFirst - 1].start as number, Math.min(dur, (ref[lFirst - 1].start as number) + 1.5)) >= 0.35)) {
      lFirst--;
      report.linesAdded++;
    }
    while (
      lLast < ref.length - 1 &&
      Number.isFinite(ref[lLast + 1].start) &&
      (ref[lLast + 1].start as number) > lastAiEnd - 0.3 &&
      (ref[lLast + 1].start as number) < dur - 0.6 &&
      (!opts.voicedShare || opts.voicedShare(ref[lLast + 1].start as number, Math.min(dur, (ref[lLast + 1].start as number) + 1.5)) >= 0.35)
    ) {
      lLast++;
      report.linesAdded++;
    }
  }
  report.refWindow = [lFirst, lLast];
  // First / last reference token index to keep.
  const lineTokStart = (li: number) => rLine.indexOf(li);
  const lineTokEnd = (li: number) => rLine.lastIndexOf(li);
  const keepFrom = lFirst < rLine[rFirst] || firstLineStartsInClip ? lineTokStart(lFirst) : rFirst;
  const keepTo = lLast > rLine[rLast] || lastLineEndsInClip ? lineTokEnd(lLast) : rLast;

  // Map: reference token -> the AI tokens heard for it (one, or the pieces of a merged word; a
  // split AI word serves two reference words), AI tokens not on the reference.
  const refToAi = new Map<number, { ai: number[]; sim: number; split?: { of: number; k: number } }>();
  const aiOnly: number[] = [];
  const splitCount = new Map<number, number>();
  for (const o of ops) if (o.part === 'split' && o.a >= 0) splitCount.set(o.a, (splitCount.get(o.a) || 0) + 1);
  const splitSeen = new Map<number, number>();
  for (const o of ops) {
    if (o.a >= 0 && o.r >= 0) {
      const cur = refToAi.get(o.r);
      if (cur) cur.ai.push(o.a);
      else if (o.part === 'split') {
        const k = splitSeen.get(o.a) || 0;
        splitSeen.set(o.a, k + 1);
        refToAi.set(o.r, { ai: [o.a], sim: opSim(o), split: { of: splitCount.get(o.a) || 1, k } });
      } else refToAi.set(o.r, { ai: [o.a], sim: opSim(o) });
    } else if (o.a >= 0) aiOnly.push(o.a);
  }
  // A heard word the sheet has once but the singer repeats ("so far, far away" written as "so far
  // away"), or a sung interjection, sits between two reference words: it is kept (official spelling
  // of the word it repeats). Keyed by the reference token it follows.
  const heardRepeats = new Map<number, number[]>();
  {
    let lastR = -1;
    for (const o of ops) {
      if (o.r >= 0) {
        lastR = o.r;
        continue;
      }
      if (o.a < 0 || lastR < 0) continue;
      const t = aTok[o.a];
      const prevRef = rTok[lastR];
      const nextOp = ops.slice(ops.indexOf(o) + 1).find((x) => x.r >= 0);
      const nextRef = nextOp ? rTok[nextOp.r] : '';
      const repeats = tokenMatch(t, prevRef) >= 0.85 || (nextRef && tokenMatch(t, nextRef) >= 0.85);
      const sameLine = nextOp && rLine[nextOp.r] === rLine[lastR];
      if ((repeats && sameLine) || (INTERJECTION.test(normToken(t)) && sameLine)) {
        const list = heardRepeats.get(lastR) || [];
        list.push(o.a);
        heardRepeats.set(lastR, list);
      }
    }
  }
  const usedAsRepeat = new Set<number>(Array.from(heardRepeats.values()).flat());

  // Build output lines from reference lines, one slot per reference token in the window.
  type OutLine = { text?: string; slots: Slot[]; refLine: number; aiLine?: number };
  const out: OutLine[] = [];
  for (let li = lFirst; li <= lLast; li++) {
    const slots: Slot[] = [];
    const toks = refTokLines[li];
    const base = lineTokStart(li);
    toks.forEach((t, k) => {
      const rIdx = base + k;
      if (rIdx < keepFrom || rIdx > keepTo) return;
      const hit = refToAi.get(rIdx);
      if (hit !== undefined) {
        const first = aWord[hit.ai[0]];
        const last = aWord[hit.ai[hit.ai.length - 1]];
        let start = first.start;
        let end = Math.max(last.end, last.start + 0.02);
        if (hit.split && hit.split.of > 1) {
          // one heard word covering several written ones: its time is shared by syllables
          const seg = distributeBySyllables(
            Array.from({ length: hit.split.of }, (_, q) => rTok[rIdx - hit.split!.k + q] || t),
            first.start,
            Math.max(first.end, first.start + 0.06 * hit.split.of)
          );
          start = seg[hit.split.k].start;
          end = seg[hit.split.k].end;
        }
        const heardText = hit.ai.map((q) => aTok[q]).join(' ');
        if (normToken(heardText) !== normToken(t)) report.wordsRespelled++;
        slots.push({ text: t, start, end, conf: hit.sim >= 0.85 ? 1 : hit.sim > 0 ? 0.9 : 0.7, aiLine: aLine[hit.ai[0]] });
      } else {
        slots.push({ text: t, start: NaN, end: NaN, conf: 0.3, aiLine: -1 });
        report.wordsAdded++;
      }
      for (const q of heardRepeats.get(rIdx) || []) {
        const w = aWord[q];
        const rep = tokenMatch(aTok[q], t) >= 0.85 ? t : INTERJECTION.test(normToken(aTok[q])) ? aTok[q] : rTok[rIdx + 1] || aTok[q];
        slots.push({ text: rep, start: w.start, end: w.end, conf: 0.9, aiLine: aLine[q] });
        report.wordsKept = (report.wordsKept || 0) + 1;
      }
    });
    if (slots.length) out.push({ slots, refLine: li });
  }

  // AI words the reference does not have: bracketed ad-libs ride along in their line; a whole AI
  // line that matched nothing is kept as its own line (a repeat / ad-lib line the reference lacks).
  const aiLineMatched = new Map<number, number>();
  for (const o of matchedOps) aiLineMatched.set(aLine[o.a], (aiLineMatched.get(aLine[o.a]) || 0) + 1);
  const extraLines = new Set<number>();
  for (const ai of aiOnly) {
    const li = aLine[ai];
    if (!aiLineMatched.get(li)) extraLines.add(li);
  }
  const adlibs = aiOnly.filter((ai) => !usedAsRepeat.has(ai) && !extraLines.has(aLine[ai]) && (isBracketed(aWord[ai].text) || backingVocalFlags(lines[aLine[ai]].words.map((w) => w.text))[lines[aLine[ai]].words.indexOf(aWord[ai])]));
  for (const ai of adlibs) {
    const w = aWord[ai];
    // the output line whose timed span holds it (or the nearest before it)
    let target = -1;
    for (let k = 0; k < out.length; k++) {
      const timed = out[k].slots.filter((s) => Number.isFinite(s.start));
      if (timed.length && timed[0].start <= w.start) target = k;
    }
    if (target < 0) continue;
    const slots = out[target].slots;
    let pos = slots.length;
    for (let k = 0; k < slots.length; k++) {
      if (Number.isFinite(slots[k].start) && slots[k].start > w.start) {
        pos = k;
        break;
      }
    }
    slots.splice(pos, 0, { text: w.text, start: w.start, end: w.end, conf: 1, aiLine: aLine[ai] });
  }
  for (const li of extraLines) {
    const l = lines[li];
    const first = l.words[0]?.start ?? l.start;
    let pos = out.length;
    for (let k = 0; k < out.length; k++) {
      const s = out[k].slots.find((x) => Number.isFinite(x.start));
      if (s && s.start > first) {
        pos = k;
        break;
      }
    }
    out.splice(pos, 0, { slots: l.words.map((w) => ({ text: w.text, start: w.start, end: w.end, conf: 1, aiLine: li })), refLine: -1, aiLine: li, text: l.text });
    report.extraLinesKept++;
  }

  // Split long reference lines where the AI heard a phrase break (natural display phrases).
  const split: OutLine[] = [];
  for (const ol of out) {
    if (ol.slots.length <= maxLineWords || ol.refLine < 0) {
      split.push(ol);
      continue;
    }
    let cur: Slot[] = [];
    let lastAi = -2;
    for (const s of ol.slots) {
      if (cur.length >= 2 && s.aiLine >= 0 && lastAi >= 0 && s.aiLine !== lastAi && ol.slots.length - cur.length >= 2) {
        split.push({ slots: cur, refLine: ol.refLine });
        cur = [];
      }
      cur.push(s);
      if (s.aiLine >= 0) lastAi = s.aiLine;
    }
    if (cur.length) split.push({ slots: cur, refLine: ol.refLine });
  }

  // Line bounds: timed words, else the LRC line time, else between neighbours.
  const bounds = split.map((ol) => {
    const timed = ol.slots.filter((s) => Number.isFinite(s.start));
    if (timed.length) return { start: Math.min(...timed.map((s) => s.start)), end: Math.max(...timed.map((s) => s.end)), anchored: true };
    const t = ol.refLine >= 0 ? ref[ol.refLine].start : undefined;
    return Number.isFinite(t) ? { start: t as number, end: NaN, anchored: true } : { start: NaN, end: NaN, anchored: false };
  });
  for (let k = 0; k < split.length; k++) {
    const b = bounds[k];
    const prevEnd = k > 0 && Number.isFinite(bounds[k - 1].end) ? bounds[k - 1].end : k > 0 ? bounds[k - 1].start : 0;
    let nextStart = dur;
    for (let q = k + 1; q < split.length; q++) {
      if (Number.isFinite(bounds[q].start)) {
        nextStart = bounds[q].start;
        break;
      }
    }
    const need = split[k].slots.reduce((s, w) => s + Math.max(minW, wordWeight(w.text) * 0.22), 0) + 0.1;
    if (!Number.isFinite(b.start)) {
      const room = nextStart - prevEnd;
      b.start = room > need ? prevEnd + Math.min(0.25, (room - need) / 2) : prevEnd;
    }
    // A line nobody timed fills most of its slot (singers stretch a line to the next one), but
    // never runs into the next line.
    if (!Number.isFinite(b.end)) b.end = Math.min(nextStart - 0.05, b.start + Math.max(need, 0.85 * (nextStart - b.start)));
    if (b.end <= b.start) b.end = b.start + need;
  }

  const result: ReconciledLine[] = split.map((ol, k) => {
    placeMissing(ol.slots, bounds[k].start, bounds[k].end, minW);
    const words = ol.slots.map((s) => ({ text: s.text, start: r3(s.start), end: r3(Math.max(s.start + 0.02, s.end)) }));
    return {
      text: words.map((w) => w.text).join(' '),
      start: words[0].start,
      end: words[words.length - 1].end,
      words,
      confidence: ol.slots.map((s) => s.conf),
      refLine: ol.refLine,
    };
  });
  result.sort((x, y) => x.start - y.start);
  const enforced = enforceTimingConstraints(result, { durationSec: dur, minWordSec: 0.06 }).map((l, i) => ({ ...l, refLine: result[i].refLine }));
  report.applied = true;
  return { lines: enforced as ReconciledLine[], report };
}

/** Reference lines from LRCLIB synced lyrics mapped onto the clip (clip = scale * lrc + offset). */
export function refLinesFromLrc(entries: Array<{ time: number; text: string }>, fit?: { scale: number; offset: number } | null): RefLine[] {
  return entries
    .filter((e) => e.text.trim())
    .map((e) => ({ text: e.text.trim(), ...(fit ? { start: r3(fit.scale * e.time + fit.offset) } : {}) }));
}

/** Reference lines from plain lyrics (section headers like "[Chorus]" dropped). */
export function refLinesFromPlain(text: string): RefLine[] {
  return String(text || '')
    .split(/\r?\n/)
    .map((l) => l.replace(/^\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]\s*/, '').trim())
    .filter((l) => l && !/^\[[^\]]*\]$/.test(l))
    .map((text) => ({ text }));
}
