/**
 * Excerpt alignment (Dec 2026, lyrics accuracy overhaul).
 *
 * Why: the user's four newest exports showed the wrong part of the song (the intro / first chorus
 * on a clip that sings the second verse or the outro), whole lines missing, and misheard words
 * ("shake your warm mood" for "say you want the moon") even when the song and its lyrics were
 * known. Three causes:
 *   - the clip was located in the song by whole-LINE text similarity (fitLrcToClip,
 *     findSungSection): a line heard with two wrong words, or cut at another place, matched no
 *     official line, so the song's lyrics were not used at all, and repeated sections (choruses)
 *     went to their FIRST occurrence;
 *   - with no usable transcript, the synced lyrics were laid on the clip from the song's own start
 *     (lrcEntriesToRawLines), so a clip from the middle of a song got the intro;
 *   - lines inside the sung part that the AI did not hear were never added.
 *
 * This module aligns the heard WORDS (any model, any line breaks) to the official lyrics' words with
 * a local sequence alignment (Smith-Waterman with spelling + sound-alike similarity), considers every
 * repeat of a section, and checks each candidate against the heard times (clip = scale * song +
 * offset, the tempo of sped-up / slowed edits included). The winning part of the song becomes the
 * clip's lines: every official word of every line inside it (nothing dropped, nothing invented),
 * timed from the heard words where they match and from the LRC line times (mapped onto the clip)
 * in between. Pure and deterministic.
 */
import { tokenMatch, tokenSimilarity } from './lyricReconcile';
import type { LrcEntry } from './syncCore';
import type { VocalAnalysis } from './audioRefine';

export interface TimedWordIn {
  text: string;
  start: number;
  end: number;
}

export interface RefWord {
  text: string;
  /** Index of the official line (0-based, text lines only). */
  line: number;
  /** Song time of the word (LRC line time + syllable share of the line), when synced. */
  t: number | null;
}

export interface RefLineInfo {
  text: string;
  /** LRC time of the line (song time), null for plain lyrics. */
  time: number | null;
  /** Song time at which the next line starts (or a guess), null for plain lyrics. */
  next: number | null;
}

export interface ExcerptCandidate {
  /** Official line range sung in the clip (inclusive), by text-line index. */
  firstLine: number;
  lastLine: number;
  /** clip = scale * song + offset (only meaningful when `timeTrusted`). */
  scale: number;
  offset: number;
  /** Heard word -> official word pairs (in order). */
  pairs: Array<{ h: number; r: number; sim: number }>;
  textScore: number;
  /** Share of the heard words that matched an official word. */
  heardCoverage: number;
  /** Matched official words / official words in the matched range. */
  refCoverage: number;
  /** Median |heard start - fitted time| of the matched words (s). */
  residual: number;
  inliers: number;
  /** The heard times agree with one tempo + offset well enough to place unheard lines by the LRC. */
  timeTrusted: boolean;
}

export interface ExcerptLine {
  text: string;
  start: number;
  end: number;
  refLine: number;
  words: Array<{ text: string; start: number; end: number; heard: boolean }>;
}

export interface ExcerptResult {
  candidate: ExcerptCandidate;
  lines: ExcerptLine[];
  /** All candidates that were weighed (best first), for reports / tests. */
  alternatives: ExcerptCandidate[];
  /** Words of the result whose time came from a heard word. */
  heardWords: number;
  /** 0..1: how sure the match is (text coverage and timing agreement). */
  confidence: number;
  /** Speed of the upload vs the song (1 / scale), when the timing is trusted. */
  speed?: number;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Rough syllable count (vowel groups), at least 1. */
export function syllableWeight(word: string): number {
  const w = String(word || '')
    .toLowerCase()
    .replace(/[^a-z]/g, '');
  if (!w) return 1;
  const groups = w.replace(/e$/, '').match(/[aeiouy]+/g);
  return Math.max(1, Math.min(5, groups ? groups.length : 1));
}

/** Tokens of an official line (brackets / punctuation kept on the word, empty pieces dropped). */
export function lineTokens(text: string): string[] {
  return String(text || '')
    .trim()
    .split(/\s+/)
    .filter((t) => /[\p{L}\p{N}]/u.test(t));
}

/** Official lines from LRC entries (text lines only) with their song times. */
export function refLinesFromEntries(entries: LrcEntry[]): RefLineInfo[] {
  const out: RefLineInfo[] = [];
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (!e.text || !lineTokens(e.text).length) continue;
    const nextEntry = entries.slice(i + 1).find((x) => x.time > e.time + 0.05);
    out.push({ text: e.text.trim(), time: e.time, next: nextEntry ? nextEntry.time : null });
  }
  return out;
}

/** Official words with song times: each line's words spread over the line by syllables. */
export function refWordsOf(lines: RefLineInfo[]): RefWord[] {
  const out: RefWord[] = [];
  lines.forEach((l, li) => {
    const toks = lineTokens(l.text);
    if (!toks.length) return;
    if (l.time === null) {
      for (const t of toks) out.push({ text: t, line: li, t: null });
      return;
    }
    const weights = toks.map(syllableWeight);
    const total = weights.reduce((a, b) => a + b, 0);
    // a sung syllable takes ~0.28 s; a line never runs past the next line
    const natural = total * 0.28 + 0.3;
    const room = l.next !== null ? Math.max(0.3, l.next - l.time) : natural;
    // the voice usually fills most of the line's room (held notes); never less than a natural pace
    const span = Math.min(room * 0.85, Math.max(natural * 1.15, room * 0.7));
    let acc = 0;
    toks.forEach((t, k) => {
      out.push({ text: t, line: li, t: (l.time as number) + (acc / total) * span });
      acc += weights[k];
    });
  });
  return out;
}

const MATCH = 2;
const MISMATCH = -1.1;
const GAP_HEARD = -0.75; // a heard word that is not in the lyrics (misheard / ad-lib)
const GAP_REF = -0.55; // an official word the AI did not hear
const MIN_SIM = 0.5;

function simOf(a: string, b: string): number {
  const s = tokenMatch(a, b);
  return s >= MIN_SIM ? s : 0;
}

/**
 * Local alignment of heard tokens `h` onto reference tokens `r` (Smith-Waterman). `blocked` marks
 * reference words already used by a better candidate (they cannot be matched again). Returns the
 * matched pairs of the best local alignment and its score.
 */
export function localAlign(h: string[], r: string[], blocked?: Uint8Array): { pairs: Array<{ h: number; r: number; sim: number }>; score: number } {
  const n = h.length;
  const m = r.length;
  if (!n || !m) return { pairs: [], score: 0 };
  const W = m + 1;
  const S = new Float64Array((n + 1) * W);
  const B = new Uint8Array((n + 1) * W); // 0 stop, 1 diag, 2 up (heard gap), 3 left (ref gap)
  const sims = new Float32Array(n * m);
  for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) sims[i * m + j] = blocked && blocked[j] ? 0 : simOf(h[i], r[j]);
  let best = 0;
  let bi = 0;
  let bj = 0;
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const s = sims[(i - 1) * m + (j - 1)];
      const diag = S[(i - 1) * W + j - 1] + (s > 0 ? MATCH * s : MISMATCH);
      const up = S[(i - 1) * W + j] + GAP_HEARD;
      const left = S[i * W + j - 1] + GAP_REF;
      let v = 0;
      let b = 0;
      if (diag > v) {
        v = diag;
        b = 1;
      }
      if (up > v) {
        v = up;
        b = 2;
      }
      if (left > v) {
        v = left;
        b = 3;
      }
      S[i * W + j] = v;
      B[i * W + j] = b;
      if (v > best) {
        best = v;
        bi = i;
        bj = j;
      }
    }
  }
  const pairs: Array<{ h: number; r: number; sim: number }> = [];
  let i = bi;
  let j = bj;
  while (i > 0 && j > 0 && B[i * W + j] !== 0) {
    const b = B[i * W + j];
    if (b === 1) {
      const s = sims[(i - 1) * m + (j - 1)];
      if (s > 0) pairs.push({ h: i - 1, r: j - 1, sim: s });
      i--;
      j--;
    } else if (b === 2) i--;
    else j--;
  }
  pairs.reverse();
  return { pairs, score: best };
}

const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const k = Math.floor(s.length / 2);
  return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2;
};

/** Robust straight-line fit y = scale * x + offset (Theil-Sen), scale limited to [minS, maxS]. */
export function robustLineFit(pts: Array<[number, number]>, minS = 0.6, maxS = 1.6): { scale: number; offset: number; residual: number; inliers: number } | null {
  if (pts.length < 2) return null;
  const slopes: number[] = [];
  const step = Math.max(1, Math.floor(pts.length / 60));
  for (let a = 0; a < pts.length; a += step) {
    for (let b = a + 1; b < pts.length; b += step) {
      const dx = pts[b][0] - pts[a][0];
      if (dx > 1.0) slopes.push((pts[b][1] - pts[a][1]) / dx);
    }
  }
  let scale = slopes.length >= 3 ? median(slopes) : 1;
  if (!(scale >= minS && scale <= maxS)) scale = Math.min(maxS, Math.max(minS, scale));
  // a normal-speed clip: snap to exactly 1 when within 2.5 %
  if (Math.abs(scale - 1) < 0.025) scale = 1;
  const offset = median(pts.map(([x, y]) => y - scale * x));
  const res = pts.map(([x, y]) => Math.abs(y - (scale * x + offset)));
  return { scale, offset, residual: median(res), inliers: res.filter((r) => r <= 0.6).length };
}

/** Common edit speeds (upload vs song): normal, sped-up / nightcore, slowed. clip = song / speed. */
// (0.95x / 1.05x are left out: within LRC timing noise, they only ever "won" by accident)
export const EDIT_SPEEDS = [1, 1.1, 1.15, 1.2, 1.25, 1.3, 1.35, 1.4, 1.5, 0.9, 0.85, 0.8];

/**
 * Tempo + offset of the heard times against the song times. A free fit over a short stretch is
 * noisy (a 3 s phrase can "prove" any tempo), so the common edit speeds are tried too and the
 * simplest one that fits about as well wins; normal speed first. Evaluates both median residual
 * and upper-quartile (p80) residual so mild speed-ups (e.g. 1.08x) whose drift builds up at the
 * ends of a 25 s clip are caught cleanly.
 */
export function bestTempoFit(pts: Array<[number, number]>): { scale: number; offset: number; residual: number; inliers: number } | null {
  if (pts.length < 2) return null;
  const evalAt = (scale: number) => {
    const offset = median(pts.map(([x, y]) => y - scale * x));
    const res = pts.map(([x, y]) => Math.abs(y - (scale * x + offset)));
    const sorted = [...res].sort((a, b) => a - b);
    const p80 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.8))];
    return { scale, offset, residual: median(res), p80, inliers: res.filter((r) => r <= 0.6).length };
  };
  const freeRaw = robustLineFit(pts);
  const free = freeRaw ? evalAt(freeRaw.scale) : null;
  const xs = pts.map((p) => p[0]);
  const spread = Math.max(...xs) - Math.min(...xs);
  // normal speed unless another speed clearly fits better over a long enough stretch
  let best = evalAt(1);
  if (spread >= 6) {
    const speeds = spread >= 15 ? [...EDIT_SPEEDS, 1.05, 0.95] : EDIT_SPEEDS;
    for (const sp of speeds) {
      if (sp === 1) continue;
      const e = evalAt(1 / sp);
      const medWin = e.residual < best.residual * 0.6 && e.residual < best.residual - 0.1;
      const driftWin = spread >= 14 && e.p80 < best.p80 * 0.55 && e.p80 < best.p80 - 0.22 && e.residual <= best.residual + 0.04;
      if (medWin || driftWin) best = e;
    }
  }
  // the free fit wins over a long stretch when it clearly removes residual / end-to-end drift
  if (free && spread >= 12 && Math.abs(free.scale - 1) >= 0.035) {
    const strongMed = spread >= 15 && free.residual < best.residual * 0.5 && free.residual < best.residual - 0.15;
    const strongDrift = free.residual < best.residual * 0.72 && free.residual < best.residual - 0.08 && free.p80 < best.p80 * 0.65 && free.p80 < best.p80 - 0.18;
    if (strongMed || strongDrift) return { scale: free.scale, offset: free.offset, residual: free.residual, inliers: free.inliers };
  }
  return { scale: best.scale, offset: best.offset, residual: best.residual, inliers: best.inliers };
}

/**
 * Find where the heard words sit in the official lyrics. Every repeat of a section is a candidate;
 * candidates are ranked by text agreement, then by how well the heard times fit one tempo.
 */
export function locateExcerpt(heard: TimedWordIn[], refLines: RefLineInfo[], opts: { maxCandidates?: number } = {}): ExcerptCandidate[] {
  const ref = refWordsOf(refLines);
  const h = heard.filter((w) => w && String(w.text || '').trim());
  if (h.length < 2 || ref.length < 2) return [];
  const hTok = h.map((w) => w.text);
  const rTok = ref.map((w) => w.text);
  const blocked = new Uint8Array(rTok.length);
  const out: ExcerptCandidate[] = [];
  const K = opts.maxCandidates ?? 6;
  let bestScore = 0;
  for (let k = 0; k < K; k++) {
    const { pairs, score } = localAlign(hTok, rTok, blocked);
    if (pairs.length < 2 || score <= 0) break;
    if (k === 0) bestScore = score;
    else if (score < bestScore * 0.5) break;
    const r0 = pairs[0].r;
    const r1 = pairs[pairs.length - 1].r;
    for (let j = r0; j <= r1; j++) blocked[j] = 1;
    const firstLine = ref[r0].line;
    const lastLine = ref[r1].line;
    const refWordsInRange = ref.filter((w) => w.line >= firstLine && w.line <= lastLine).length;
    let scale = 1;
    let offset = 0;
    let residual = Number.POSITIVE_INFINITY;
    let inliers = 0;
    let lineResidual: number | null = null;
    // timing evidence: spelled-alike or strong phonetic pairs (a weak sound-alike like "i've"/"if" is excluded)
    const timed = pairs.filter((p) => ref[p.r].t !== null && (p.sim >= 0.8 || (p.sim >= 0.7 && tokenSimilarity(hTok[p.h], rTok[p.r]) >= 0.85)) && Number.isFinite(h[p.h].start));
    if (timed.length >= 2) {
      // prefer exact line starts (k === 0) when they span most of the matched excerpt; otherwise use
      // all matched timed words (including later-line words whose LRC times span the full clip)
      const exactLinePts: Array<[number, number]> = [];
      const firstOf = new Map<number, { p: (typeof timed)[number]; k: number }>();
      for (const p of timed) {
        const line = ref[p.r].line;
        const k = p.r - ref.findIndex((w) => w.line === line);
        if (k === 0 && !firstOf.has(line)) exactLinePts.push([ref[p.r].t as number, h[p.h].start]);
        if (k <= 1 && !firstOf.has(line)) firstOf.set(line, { p, k });
      }
      const linePts: Array<[number, number]> = [...firstOf.values()].map(({ p }) => [ref[p.r].t as number, h[p.h].start]);
      const allPts: Array<[number, number]> = timed.map((p) => [ref[p.r].t as number, h[p.h].start]);
      const spanOf = (pts: Array<[number, number]>) => (pts.length >= 2 ? Math.max(...pts.map((x) => x[0])) - Math.min(...pts.map((x) => x[0])) : 0);
      const allSpan = spanOf(allPts);
      const exactSpan = spanOf(exactLinePts);
      const lineSpan = spanOf(linePts);
      // Choose the widest clean point set for tempo fitting so a missing first word on late lines
      // (e.g. a misheard proper noun) never hides a real tempo change.
      const tempoPts =
        exactLinePts.length >= 4 && exactSpan >= allSpan * 0.7
          ? exactLinePts
          : linePts.length >= 4 && lineSpan >= allSpan * 0.75
            ? linePts
            : allPts.length >= 4
              ? allPts
              : linePts.length >= 3
                ? linePts
                : allPts;
      const tempo = tempoPts.length >= 3 ? bestTempoFit(tempoPts) : null;
      scale = tempo ? tempo.scale : 1;
      const base = exactLinePts.length >= 2 && exactSpan >= allSpan * 0.6 ? exactLinePts : linePts.length >= 2 && lineSpan >= allSpan * 0.5 ? linePts : allPts;
      offset = median(base.map(([x, y]) => y - scale * x));
      const res = allPts.map(([x, y]) => Math.abs(y - (scale * x + offset)));
      residual = median(res);
      inliers = res.filter((r) => r <= 0.8).length;
      lineResidual = exactLinePts.length >= 3 ? median(exactLinePts.map(([x, y]) => Math.abs(y - (scale * x + offset)))) : linePts.length >= 3 ? median(linePts.map(([x, y]) => Math.abs(y - (scale * x + offset)))) : null;
    }
    const songSpan = timed.length >= 2 ? (ref[timed[timed.length - 1].r].t as number) - (ref[timed[0].r].t as number) : 0;
    const timeTrusted = timed.length >= 4 && inliers >= Math.max(4, timed.length * 0.6) && songSpan >= 3 && (lineResidual !== null ? lineResidual <= 0.45 && residual <= 0.9 : residual <= 0.65);
    out.push({
      firstLine,
      lastLine,
      scale,
      offset,
      pairs,
      textScore: score,
      heardCoverage: new Set(pairs.map((p) => p.h)).size / h.length,
      refCoverage: pairs.length / Math.max(1, refWordsInRange),
      residual,
      inliers,
      timeTrusted,
    });
  }
  // text first; among near-ties (repeated choruses) the one whose heard times fit best wins
  out.sort((a, b) => {
    const near = Math.abs(a.textScore - b.textScore) <= Math.max(2, 0.08 * Math.max(a.textScore, b.textScore));
    if (near && a.timeTrusted !== b.timeTrusted) return a.timeTrusted ? -1 : 1;
    if (near && a.timeTrusted && b.timeTrusted && Math.abs(a.residual - b.residual) > 0.1) return a.residual - b.residual;
    return b.textScore - a.textScore;
  });
  return out;
}

/** Is a located excerpt good enough to replace what the AI wrote with the official words? */
export function excerptConfident(c: ExcerptCandidate | undefined | null, heardCount: number): boolean {
  if (!c) return false;
  const matched = c.pairs.length;
  if (matched < 3) return false;
  // enough of what was heard is in the lyrics, or enough lyric words were heard in order
  return (c.heardCoverage >= 0.4 && matched >= Math.min(6, heardCount)) || (matched >= 8 && c.refCoverage >= 0.3) || (c.timeTrusted && matched >= 4);
}

/**
 * The clip's lines: every official word of the located part (extended over the clip by the LRC
 * when the heard times are trusted), timed from the heard words that matched and from the mapped
 * LRC times in between.
 */
export function buildExcerptLines(
  heard: TimedWordIn[],
  refLines: RefLineInfo[],
  cand: ExcerptCandidate,
  durationSec: number,
  opts: { extendToClip?: boolean; maxAnchorDevSec?: number } = {}
): ExcerptLine[] {
  const dur = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : Number.POSITIVE_INFINITY;
  const h = heard.filter((w) => w && String(w.text || '').trim());
  const ref = refWordsOf(refLines);
  const synced = refLines.some((l) => l.time !== null);
  const map = (t: number) => cand.scale * t + cand.offset;
  // 1. the official lines in the clip
  let first = cand.firstLine;
  let last = cand.lastLine;
  // A single trailing syllable right at the clip's end can match word 1 of the NEXT unsung line,
  // dragging all its words in and crushing the previous line backwards. Drop that edge line when
  // only one word matched and most of the line falls past the clip end.
  if (synced && cand.timeTrusted && Number.isFinite(dur) && last > first && refLines[last].time !== null) {
    let trimmedEdge = false;
    while (last > first && refLines[last].time !== null) {
      const ws = ref.filter((w) => w.line === last);
      const linePairs = cand.pairs.filter((p) => ref[p.r].line === last);
      const fit = ws.filter((w) => w.t !== null && map(w.t) <= dur - 0.25).length;
      const lineStart = map(refLines[last].time as number);
      const earliestHeard = linePairs.length ? Math.min(...linePairs.map((p) => h[p.h].start)) : Infinity;
      const pairMatch = trimmedEdge ? linePairs.length <= 1 : linePairs.length === 1;
      const edgeOnly = ws.length >= 3 && pairMatch && fit < Math.ceil(ws.length / 2) && (lineStart >= dur - 1.1 || earliestHeard >= dur - 0.9);
      if (edgeOnly) {
        last--;
        trimmedEdge = true;
      } else break;
    }
  }
  if (synced && cand.timeTrusted && opts.extendToClip !== false) {
    const lineEnd = (li: number) => {
      const l = refLines[li];
      const ws = ref.filter((w) => w.line === li);
      const lastT = ws.length ? (ws[ws.length - 1].t as number) : (l.time as number);
      return Math.min(l.next ?? lastT + 1.5, lastT + 1.2);
    };
    while (first > 0 && refLines[first - 1].time !== null) {
      const s = map(refLines[first - 1].time as number);
      const e = map(lineEnd(first - 1));
      // sung inside the clip: it starts in it, or the clip cuts into it (started at most 1.5 s
      // before) with most of its words still to come
      const ws = ref.filter((w) => w.line === first - 1);
      const inside = ws.filter((w) => map(w.t as number) >= 0).length;
      if (s >= 0.1 || (s >= -1.5 && e - Math.max(0, s) >= 0.8 && inside >= Math.ceil(ws.length / 2))) first--;
      else break;
    }
    while (last + 1 < refLines.length && refLines[last + 1].time !== null) {
      const s = map(refLines[last + 1].time as number);
      // a line nobody heard at the very end: only when at least half of it fits before the clip ends
      const ws = ref.filter((w) => w.line === last + 1);
      const fit = ws.filter((w) => map(w.t as number) <= dur - 0.25).length;
      // (LRC stamps of a repeat are often a little early: an unheard line starting in the last second
      // or so is more likely a held note of the line before)
      const natural = ws.reduce((n, w) => n + syllableWeight(w.text), 0) * 0.28 + 0.3;
      if (s <= dur - (1 + 0.3 * natural) && fit >= Math.ceil(ws.length / 2)) last++;
      else break;
    }
  }
  const idx: number[] = [];
  ref.forEach((w, j) => {
    if (w.line < first || w.line > last) return;
    // words of a line added from the LRC alone that would be sung after the clip ends
    if (w.line > cand.lastLine && synced && cand.timeTrusted && w.t !== null && map(w.t) > dur - 0.2) return;
    idx.push(j);
  });
  if (!idx.length) return [];
  // 2. anchors: heard words that matched these official words, in time order, near the mapped time
  //    (or locally consistent with adjacent matched pairs when the LRC itself drifts slightly)
  const maxDev = opts.maxAnchorDevSec ?? (cand.timeTrusted ? Math.max(1.2, cand.residual * 4) : Number.POSITIVE_INFINITY);
  const inRangePairs = cand.pairs.filter((p) => p.r >= idx[0] && p.r <= idx[idx.length - 1] && Number.isFinite(h[p.h].start));
  const anchorOf = new Map<number, { start: number; end: number }>();
  const anchorHOf = new Map<number, number>();
  for (let pi = 0; pi < inRangePairs.length; pi++) {
    const p = inRangePairs[pi];
    const w = h[p.h];
    if (synced && cand.timeTrusted && ref[p.r].t !== null) {
      const dev = Math.abs(w.start - map(ref[p.r].t as number));
      if (dev > maxDev) {
        // Keep a monotonic match whose local LRC offset agrees with its immediate neighbours (human
        // LRC files routinely drift by 1-1.5 s in one section without the heard word being wrong).
        const prevP = pi > 0 ? inRangePairs[pi - 1] : null;
        const nextP = pi + 1 < inRangePairs.length ? inRangePairs[pi + 1] : null;
        const monoOk = (!prevP || w.start >= h[prevP.h].start) && (!nextP || w.start <= h[nextP.h].start);
        const nearOff = (q: (typeof inRangePairs)[number] | null) =>
          q && ref[q.r].t !== null ? (h[q.h].start - map(ref[q.r].t as number)) : null;
        const myOff = w.start - map(ref[p.r].t as number);
        const localOk =
          monoOk &&
          dev <= maxDev * 2.2 &&
          ((nearOff(prevP) !== null && Math.abs(myOff - (nearOff(prevP) as number)) <= 0.9) ||
            (nearOff(nextP) !== null && Math.abs(myOff - (nearOff(nextP) as number)) <= 0.9));
        if (!localOk) continue;
      }
    }
    anchorOf.set(p.r, { start: w.start, end: Number.isFinite(w.end) && w.end > w.start ? w.end : w.start + 0.25 });
    anchorHOf.set(p.r, p.h);
  }
  // keep anchors increasing in time (longest increasing run by reference order)
  const aList = [...anchorOf.entries()].sort((a, b) => a[0] - b[0]);
  const keep = longestIncreasing(aList.map(([, v]) => v.start));
  const anchors = new Map<number, { start: number; end: number }>();
  keep.forEach((k) => anchors.set(aList[k][0], aList[k][1]));
  const usedH = new Set<number>([...anchors.keys()].map((j) => anchorHOf.get(j) as number));
  // 3. a time for every official word
  const est = (j: number): number | null => (synced && ref[j].t !== null && cand.timeTrusted ? map(ref[j].t as number) : null);
  const starts = new Map<number, number>();
  const ends = new Map<number, number>();
  for (const [j, a] of anchors) {
    starts.set(j, a.start);
    ends.set(j, a.end);
  }
  const weightOf = (j: number) => syllableWeight(ref[j].text);
  for (let k = 0; k < idx.length; ) {
    const j = idx[k];
    if (starts.has(j)) {
      k++;
      continue;
    }
    let e = k;
    while (e < idx.length && !starts.has(idx[e])) e++;
    const run = idx.slice(k, e);
    const prevJ = k > 0 ? idx[k - 1] : null;
    const nextJ = e < idx.length ? idx[e] : null;
    const prevEnd = prevJ !== null ? (ends.get(prevJ) as number) : null;
    const nextStart = nextJ !== null ? (starts.get(nextJ) as number) : null;
    const ests = run.map(est);
    const haveEst = ests.every((x) => x !== null);
    // heard words between the two anchors that matched nothing are most likely these official words
    // misheard ("Terranova" heard as "There ain't no bar out"): their times place the run
    const hLo = prevJ !== null ? (anchorHOf.get(prevJ) as number) : -1;
    const hHi = nextJ !== null ? (anchorHOf.get(nextJ) as number) : h.length;
    const gapHeard: TimedWordIn[] = [];
    for (let q = hLo + 1; q < hHi; q++) {
      const w = h[q];
      if (usedH.has(q) || !Number.isFinite(w.start)) continue;
      if (prevEnd !== null && w.start < prevEnd - 0.05) continue;
      if (nextStart !== null && w.start > nextStart - 0.06) continue;
      gapHeard.push(w);
    }
    const firstEst = ests[0];
    const runSyl = run.reduce((s, jj) => s + weightOf(jj), 0);
    const maxGapWords = Math.max(3 * run.length, runSyl + 2);
    const gapNear =
      gapHeard.length > 0 &&
      nextJ !== null &&
      (prevJ !== null || first === cand.firstLine) &&
      gapHeard.length <= maxGapWords &&
      (firstEst === null || Math.abs(gapHeard[0].start - firstEst) <= Math.min(1.5, Number.isFinite(maxDev) ? maxDev : 1.5));
    const gapStarts = new Map<number, number>();
    if (gapNear) {
      if (gapHeard.length === run.length) run.forEach((jj, q) => gapStarts.set(jj, gapHeard[q].start));
      else {
        const lastH = gapHeard[gapHeard.length - 1];
        const a = gapHeard[0].start;
        const endH = Number.isFinite(lastH.end) && lastH.end > lastH.start ? lastH.end : lastH.start + 0.25;
        const b = Math.max(a + 0.08 * run.length, nextStart !== null ? Math.min(endH, nextStart) : endH);
        const w = run.map(weightOf);
        const tot = w.reduce((x, y) => x + y, 0) || 1;
        let acc = 0;
        run.forEach((jj, q) => {
          gapStarts.set(jj, a + ((b - a) * acc) / tot);
          acc += w[q];
        });
      }
    }
    if (gapStarts.size) run.forEach((jj) => starts.set(jj, gapStarts.get(jj) as number));
    else if (haveEst && prevJ !== null && nextJ !== null && est(prevJ) !== null && est(nextJ) !== null) {
      // warp the LRC times between the two anchors
      const e0 = est(prevJ) as number;
      const e1 = est(nextJ) as number;
      const t0 = starts.get(prevJ) as number;
      const t1 = nextStart as number;
      const span = e1 - e0;
      run.forEach((jj, q) => {
        const x = span > 0.05 ? ((ests[q] as number) - e0) / span : (q + 1) / (run.length + 1);
        starts.set(jj, t0 + Math.min(0.98, Math.max(0.02, x)) * (t1 - t0));
      });
    } else if (haveEst) {
      // before the first / after the last anchor: the LRC time shifted by the nearest anchor's deviation
      const nearJ = nextJ !== null && (prevJ === null || run.length <= 0) ? nextJ : prevJ !== null ? prevJ : nextJ;
      const nearEst = nearJ !== null ? est(nearJ) : null;
      const dev = nearJ !== null && nearEst !== null ? (starts.get(nearJ) as number) - nearEst : 0;
      // a deviation is only carried over within a few seconds; further away the LRC map rules
      run.forEach((jj, q) => {
        const ej = ests[q] as number;
        const dist = nearEst !== null ? Math.abs(ej - nearEst) : 99;
        const carry = dist < 4 ? dev * (1 - dist / 4) : 0;
        starts.set(jj, ej + carry);
      });
      if (nextStart !== null) {
        // never run into the next anchor
        const lastS = starts.get(run[run.length - 1]) as number;
        if (lastS > nextStart - 0.06) {
          const firstS = Math.min(starts.get(run[0]) as number, nextStart - 0.06 * run.length);
          run.forEach((jj, q) => starts.set(jj, firstS + ((nextStart - 0.06 - firstS) * q) / Math.max(1, run.length)));
        }
      }
    } else {
      // plain lyrics / untrusted times: spread by syllables between the neighbours (~0.3 s per syllable at edges)
      const w = run.map(weightOf);
      const tot = w.reduce((a, b) => a + b, 0);
      let a: number;
      let b: number;
      if (prevEnd !== null && nextStart !== null) {
        a = prevEnd;
        b = Math.max(nextStart, prevEnd + 0.08 * run.length);
      } else if (nextStart !== null) {
        b = nextStart;
        a = Math.max(0, nextStart - 0.3 * tot);
      } else {
        a = prevEnd ?? 0;
        b = a + 0.3 * tot;
      }
      let acc = 0;
      run.forEach((jj, q) => {
        starts.set(jj, a + ((b - a) * acc) / tot);
        acc += w[q];
      });
    }
    k = e;
  }
  // 4. order, minimum durations, ends, clip bounds
  const MIN_WORD = 0.08;
  // Each word's own time (its heard anchor, or the LRC-mapped estimate), before spacing / clamping.
  const intended = new Map(starts);
  let floor = -Infinity;
  for (const j of idx) {
    let s = starts.get(j) as number;
    if (!Number.isFinite(s)) s = floor + MIN_WORD;
    if (s < floor + MIN_WORD) s = floor + MIN_WORD;
    starts.set(j, s);
    floor = s;
  }
  // clip bounds: the clip can end in the middle of a line, so only the words that are actually sung
  // inside it stay. A word with no heard time whose own (mapped) time falls past the clip end, or
  // inside its last 0.12 s (too little time to read it), is not in this clip and is dropped. The old
  // clamp squeezed the whole tail into the last frames at ~0.08 s a word, which played as rapid
  // untimed lyrics (clip 1000040070: "...I don't know, don't know, so don't ask me why" and the next
  // two lines were stacked into the last 2.2 s). A heard word is kept only when it really sits in
  // the clip; nothing is ever moved earlier to make room.
  const TAIL_KEEP = 0.12;
  if (Number.isFinite(dur)) {
    while (idx.length) {
      const j = idx[idx.length - 1];
      const t = intended.get(j);
      const tOk = Number.isFinite(t);
      const cut = anchors.has(j) ? (tOk ? (t as number) > dur - 0.03 : false) : tOk ? (t as number) > dur - TAIL_KEEP : (starts.get(j) as number) > dur - TAIL_KEEP;
      if (!cut) break;
      idx.pop();
    }
    // the spacing floor can still push the last unanchored words past the clip end: drop them too
    while (idx.length) {
      const j = idx[idx.length - 1];
      if (anchors.has(j)) break;
      if ((starts.get(j) as number) <= dur - TAIL_KEEP) break;
      idx.pop();
    }
  }
  if (!idx.length) return [];
  const lines: ExcerptLine[] = [];
  for (let li = first; li <= last; li++) {
    const js = idx.filter((j) => ref[j].line === li);
    if (!js.length) continue;
    const words = js.map((j, q) => {
      const s = Math.max(0, starts.get(j) as number);
      const nextS = q + 1 < js.length ? Math.max(0, starts.get(js[q + 1]) as number) : null;
      const natural = 0.22 + 0.2 * syllableWeight(ref[j].text);
      let e = anchors.has(j) ? (ends.get(j) as number) : s + natural;
      if (nextS !== null) e = Math.min(e, nextS);
      else {
        const nextLineFirst = idx.find((x) => ref[x].line > li);
        if (nextLineFirst !== undefined) e = Math.min(e, Math.max(0, starts.get(nextLineFirst) as number));
      }
      e = Math.min(dur, Math.max(e, s + 0.05), s + 2.5);
      return { text: ref[j].text, start: r3(s), end: r3(Math.max(e, s + 0.05)), heard: anchors.has(j) };
    });
    // the text is the words that are really in the clip (a line cut by the clip end keeps its prefix)
    lines.push({ text: words.map((w) => w.text).join(' '), start: words[0].start, end: words[words.length - 1].end, refLine: li, words });
  }
  // drop lines that ended up entirely outside the clip (a wrong extension)
  return lines.filter((l) => l.end > 0.05 && l.start < dur - 0.05);
}

/** Indices of the longest strictly increasing subsequence (stable, O(n^2) - n is small). */
function longestIncreasing(xs: number[]): number[] {
  const n = xs.length;
  if (!n) return [];
  const len = new Array<number>(n).fill(1);
  const prev = new Array<number>(n).fill(-1);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < i; j++) {
      if (xs[j] < xs[i] && len[j] + 1 > len[i]) {
        len[i] = len[j] + 1;
        prev[i] = j;
      }
    }
  }
  let best = 0;
  for (let i = 1; i < n; i++) if (len[i] > len[best]) best = i;
  const out: number[] = [];
  for (let i = best; i >= 0; i = prev[i]) out.push(i);
  return out.reverse();
}

/** Heard words out of timed lines (words when given, else the line spread by syllables). */
export function heardWordsOf(lines: unknown): TimedWordIn[] {
  const out: TimedWordIn[] = [];
  for (const raw of Array.isArray(lines) ? lines : []) {
    const l = raw as { text?: unknown; start?: unknown; end?: unknown; words?: unknown };
    if (!l) continue;
    const ws = Array.isArray(l.words) ? (l.words as Array<{ text?: unknown; word?: unknown; start?: unknown; end?: unknown }>) : [];
    const good = ws
      .map((w) => ({ text: String(w?.text ?? w?.word ?? '').trim(), start: Number(w?.start), end: Number(w?.end) }))
      .filter((w) => w.text && Number.isFinite(w.start));
    if (good.length) {
      for (const w of good) out.push({ text: w.text, start: w.start, end: Number.isFinite(w.end) ? w.end : w.start + 0.25 });
      continue;
    }
    const toks = lineTokens(String(l.text ?? ''));
    const s = Number(l.start);
    const e = Number(l.end);
    if (!toks.length || !Number.isFinite(s)) continue;
    const end = Number.isFinite(e) && e > s ? e : s + 0.35 * toks.length;
    const wts = toks.map(syllableWeight);
    const tot = wts.reduce((a, b) => a + b, 0);
    let acc = 0;
    toks.forEach((t, k) => {
      const ws0 = s + ((end - s) * acc) / tot;
      acc += wts[k];
      out.push({ text: t, start: ws0, end: s + ((end - s) * acc) / tot });
    });
  }
  return out.sort((a, b) => a.start - b.start);
}

/**
 * How well lines sit on the singing: voiced audio covered by lines, line time that is voiced, and
 * the voice coming in at line starts. Used only to choose between repeats of the same words
 * (a chorus sung four times reads the same; where the clip's silences fall does not).
 */
export function audioFitOfLines(lines: Array<{ start: number; end: number }>, a: VocalAnalysis, durationSec: number): number {
  const hop = a.hopSec;
  const nF = Math.min(a.energy.length, Math.floor(durationSec / hop));
  if (nF < 10 || !lines.length) return 0;
  const inLine = new Uint8Array(nF);
  for (const l of lines) {
    const f0 = Math.max(0, Math.floor((l.start - 0.1) / hop));
    const f1 = Math.min(nF, Math.ceil((l.end + 0.35) / hop));
    for (let f = f0; f < f1; f++) inLine[f] = 1;
  }
  let voiced = 0;
  let voicedCovered = 0;
  let lineFrames = 0;
  let lineVoiced = 0;
  for (let f = 0; f < nF; f++) {
    const v = a.energy[f] >= a.activeThreshold;
    if (v) voiced++;
    if (v && inLine[f]) voicedCovered++;
    if (inLine[f]) {
      lineFrames++;
      if (v) lineVoiced++;
    }
  }
  const mean = (t0: number, t1: number) => {
    const f0 = Math.max(0, Math.floor(t0 / hop));
    const f1 = Math.min(nF, Math.ceil(t1 / hop));
    if (f1 <= f0) return 0;
    let x = 0;
    for (let f = f0; f < f1; f++) x += a.energy[f];
    return x / (f1 - f0);
  };
  let onset = 0;
  let n = 0;
  for (const l of lines) {
    if (l.start < 0.3 || l.start > durationSec - 0.3) continue;
    onset += mean(l.start, l.start + 0.3) - mean(l.start - 0.4, l.start - 0.05);
    n++;
  }
  const coverage = voiced ? voicedCovered / voiced : 0;
  const precision = lineFrames ? lineVoiced / lineFrames : 0;
  return 0.5 * coverage + 0.5 * precision + (n ? onset / n : 0);
}

/**
 * One call: heard lines + the song's lyrics (synced entries or plain lines) -> the clip's official
 * lines. Null when the heard words cannot be placed in these lyrics with confidence (another song,
 * another version, or too little heard): callers keep their own result then.
 */
export function alignExcerpt(p: {
  heardLines: unknown;
  durationSec: number;
  entries?: LrcEntry[] | null;
  plainLines?: string[] | null;
  /** Vocal energy of the clip: picks between repeats of the same words (choruses). */
  analysis?: VocalAnalysis | null;
}): ExcerptResult | null {
  const refLines: RefLineInfo[] = p.entries && p.entries.some((e) => e.text) ? refLinesFromEntries(p.entries) : (p.plainLines || []).filter((l) => lineTokens(l).length).map((text) => ({ text, time: null, next: null }));
  if (refLines.length < 1) return null;
  const heard = heardWordsOf(p.heardLines);
  if (heard.length < 3) return null;
  const cands = locateExcerpt(heard, refLines);
  let best = cands[0];
  if (!excerptConfident(best, heard.length)) return null;
  let lines = buildExcerptLines(heard, refLines, best, p.durationSec);
  // repeats of the same words (a chorus): the clip's own audio decides which one it is
  const rivals = cands.slice(1).filter((c) => c.textScore >= best.textScore * 0.92 && excerptConfident(c, heard.length));
  if (rivals.length && p.analysis && best.timeTrusted) {
    let bestFit = audioFitOfLines(lines, p.analysis, p.durationSec);
    for (const c of rivals) {
      if (!c.timeTrusted) continue;
      const ls = buildExcerptLines(heard, refLines, c, p.durationSec);
      if (!ls.length) continue;
      const fit = audioFitOfLines(ls, p.analysis, p.durationSec);
      if (fit > bestFit + 0.03) {
        bestFit = fit;
        best = c;
        lines = ls;
      }
    }
  }
  if (!lines.length) return null;
  const heardWords = lines.reduce((n, l) => n + l.words.filter((w) => w.heard).length, 0);
  const confidence = Math.max(0, Math.min(1, 0.45 * Math.min(1, best.heardCoverage / 0.7) + 0.25 * Math.min(1, best.refCoverage / 0.6) + (best.timeTrusted ? 0.3 * Math.max(0, 1 - best.residual / 0.6) : 0)));
  return {
    candidate: best,
    lines,
    alternatives: cands,
    heardWords,
    confidence: r3(confidence),
    ...(best.timeTrusted ? { speed: r3(1 / best.scale) } : {}),
  };
}


export interface ClipPlacement {
  lines: Array<{ text: string; start: number; end: number; words: Array<{ text: string; start: number; end: number }> }>;
  how: 'shazam' | 'heard-text' | 'whole-song';
}

/**
 * The synced lyrics placed on a clip WITHOUT a timed transcript (the AI could not listen: quota,
 * outage). Before (Dec 2026) the LRC was laid from the song's own start, so any clip cut from the
 * middle of a song showed the intro's lines. Now, in order of trust:
 *   1. Shazam's match position (where the clip starts in the song, and its speed);
 *   2. the words heard while finding the song (untimed) locate the part, the vocal energy the start;
 *   3. a whole-song upload (about the song's length) keeps the song's own times.
 * Null when none applies: showing another verse is worse than asking to retry.
 */
export function placeLrcOnClip(p: {
  entries: LrcEntry[];
  durationSec: number;
  songSecAtClipStart?: number | null;
  speed?: number | null;
  heardText?: string | null;
  analysis?: VocalAnalysis | null;
}): ClipPlacement | null {
  const refLines = refLinesFromEntries(p.entries);
  if (!refLines.length || !(p.durationSec > 0)) return null;
  const dur = p.durationSec;
  const speed = p.speed && p.speed > 0.5 && p.speed < 2 ? p.speed : 1;
  const build = (scale: number, offset: number, how: ClipPlacement['how']): ClipPlacement | null => {
    const cand: ExcerptCandidate = { firstLine: 0, lastLine: 0, scale, offset, pairs: [], textScore: 0, heardCoverage: 0, refCoverage: 0, residual: 0, inliers: 0, timeTrusted: true };
    // the lines whose time falls in the clip
    const inside = refLines.map((l, i) => ({ i, s: scale * (l.time as number) + offset })).filter((x) => x.s > -1.5 && x.s < dur - 0.35);
    if (!inside.length) return null;
    cand.firstLine = inside[0].i;
    cand.lastLine = inside[inside.length - 1].i;
    const lines = buildExcerptLines([], refLines, cand, dur);
    return lines.length ? { lines: lines.map((l) => ({ text: l.text, start: l.start, end: l.end, words: l.words.map((w) => ({ text: w.text, start: w.start, end: w.end })) })), how } : null;
  };
  if (Number.isFinite(p.songSecAtClipStart as number)) {
    const scale = 1 / speed;
    const offset = -scale * (p.songSecAtClipStart as number);
    // (a vocal-energy search around this position was tried and moved 2 of 4 test clips the wrong
    // way: the full mix's energy does not tell lines apart well enough; Shazam's position is kept)
    return build(scale, offset, 'shazam');
  }
  const heardToks = lineTokens(String(p.heardText || '').replace(/\n/g, ' '));
  if (heardToks.length >= 6) {
    // untimed words: their order locates the part; the audio picks the start within a few seconds
    const heard = heardToks.map((t, i) => ({ text: t, start: i * 0.4, end: i * 0.4 + 0.3 }));
    const c = locateExcerpt(heard, refLines)[0];
    if (c && c.pairs.length >= 5 && c.heardCoverage >= 0.4) {
      const t0 = refLines[c.firstLine].time as number;
      const scale = 1 / speed;
      let best: { off: number; fit: number } | null = null;
      for (let lead = -1; lead <= 10; lead += 0.1) {
        const offset = lead - scale * t0;
        const spans = refLines
          .map((l) => ({ start: scale * (l.time as number) + offset, end: scale * Math.min(l.next ?? (l.time as number) + 4, (l.time as number) + 6) + offset }))
          .filter((x) => x.end > 0.2 && x.start < dur - 0.2);
        const fit = p.analysis ? audioFitOfLines(spans, p.analysis, dur) : -Math.abs(lead - 0.5);
        if (!best || fit > best.fit) best = { off: offset, fit };
      }
      if (best) return build(scale, best.off, 'heard-text');
    }
  }
  const last = refLines[refLines.length - 1];
  const songLen = Math.max(last.next ?? 0, (last.time as number) + 4);
  if (dur * speed >= songLen * 0.7) return build(1 / speed, 0, 'whole-song');
  return null;
}
