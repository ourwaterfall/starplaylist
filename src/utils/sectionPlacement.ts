/**
 * Which part of the song a clip sings (2026-12-27, the user: "it has the right songs but it sometimes
 * chooses the wrong song lyrics section even if the song is identified").
 *
 * Root cause this fixes: with no Shazam position (Shazam rate-limits the server after a few tags, so
 * in a batch most clips get none), the section was picked by TEXT alone - the best local alignment of
 * the heard words, then `estimateSongSecAtClipStart` took the FIRST occurrence of every matched line.
 * A clip from the 2nd / last chorus, a verse that shares words with the chorus, or a sped-up edit then
 * landed on the album's first occurrence (lab: 5 of 10 of the user's clips wrong without Shazam).
 *
 * Here every candidate position (song time at the clip's start) and edit speed is scored against the
 * heard words WITH their times: a heard word counts only where the synced lyrics put the same word
 * at that clip time (fuzzy spelling, rare words weigh more, filler "oh / yeah" little). Candidates
 * come from word-pair votes at each common edit speed (sped-up / slowed TikTok edits), the best are
 * refined (offset + free tempo fit) and ranked. Repeats of the same words (choruses) that tie are
 * broken by the prior (Shazam's position), then by normal speed, then by the lines around the clip.
 * Pure and deterministic.
 */
import { tokenMatch } from './lyricReconcile';
import { bestTempoFit, heardWordsOf, lineTokens, refLinesFromEntries, refWordsOf, type TimedWordIn } from './excerptAlign';
import type { LrcEntry } from './syncCore';

export interface SectionCandidate {
  /** Song time at the clip's first sample, s. */
  songSecAtClipStart: number;
  /** Clip speed vs this LRC's recording (1.25 = sped up). */
  speed: number;
  /** Time-aware word agreement (higher is better). */
  score: number;
  /** Heard words matched at their time. */
  matched: number;
  /** Official lines inside the clip at this position. */
  lineCount: number;
  /** First official line inside the clip (preview for the picker). */
  firstLine: string;
  /** Median |heard - synced| time of the matched words, s. */
  residual: number;
}

export interface SectionRanking {
  best: SectionCandidate | null;
  /** Distinct positions (> 2 s apart or another speed), best first. */
  candidates: SectionCandidate[];
  /** The best clearly beats every other distinct position that shows different words. */
  confident: boolean;
  /** Score of the prior's own position (when a prior was given). */
  priorScore: number | null;
}

/** Common edit speeds (clip vs release). */
export const SECTION_SPEEDS = [1, 1.25, 1.2, 1.3, 1.15, 1.35, 1.1, 0.8, 0.85, 0.9, 1.4, 1.5];

const FILLER = new Set(['oh', 'ooh', 'ah', 'yeah', 'uh', 'mm', 'la', 'na', 'hey', 'yo', 'ay', 'woah', 'whoa', 'ha', 'huh', 'eh', 'da', 'do', 'ooh-ooh']);
const key = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '').replace(/'/g, '');

interface RefW {
  k: string;
  t: number;
  line: number;
  idf: number;
}

function refWords(entries: LrcEntry[]): { words: RefW[]; lines: Array<{ text: string; time: number }> } {
  const lines = refLinesFromEntries(entries).filter((l) => Number.isFinite(l.time as number));
  const rw = refWordsOf(lines);
  const df = new Map<string, Set<number>>();
  for (const w of rw) {
    const k = key(w.text);
    if (!k) continue;
    if (!df.has(k)) df.set(k, new Set());
    df.get(k)!.add(w.line);
  }
  const words: RefW[] = [];
  for (const w of rw) {
    const k = key(w.text);
    if (!k || w.t == null) continue;
    const n = df.get(k)!.size;
    // a word in one line places the clip exactly; one in every line hardly at all
    const idf = (FILLER.has(k) ? 0.25 : 1) / Math.sqrt(n);
    words.push({ k, t: w.t, line: w.line, idf });
  }
  return { words, lines: lines.map((l) => ({ text: l.text, time: l.time as number })) };
}

/** Line starts every N s exactly (a made-up even spread of whole lines). */
function evenGaps(starts: TimedWordIn[]): boolean {
  if (starts.length < 4) return false;
  const g: number[] = [];
  for (let i = 1; i < starts.length; i++) g.push(starts[i].start - starts[i - 1].start);
  const m = g.reduce((a, b) => a + b, 0) / g.length;
  return g.every((x) => Math.abs(x - m) < 0.08);
}

/** Heard words whose times were made up (even spacing): only their order means anything. */
function synthetic(h: TimedWordIn[]): boolean {
  if (h.length < 8) return false;
  const gaps: number[] = [];
  for (let i = 1; i < h.length; i++) gaps.push(Math.round((h[i].start - h[i - 1].start) * 50) / 50);
  const c = new Map<number, number>();
  for (const g of gaps) if (g > 0.05) c.set(g, (c.get(g) || 0) + 1);
  return Math.max(0, ...c.values()) >= gaps.length * 0.45;
}

const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/**
 * Rank where the clip sits in the song (one synced LRC). `heard` are the transcribed words with clip
 * times; `prior` is Shazam's position for THIS recording when it has one.
 */
export function rankSections(p: {
  entries: LrcEntry[];
  heard: TimedWordIn[];
  durationSec: number;
  prior?: { songSecAtClipStart: number; speed?: number | null } | null;
  speeds?: number[];
}): SectionRanking {
  const none: SectionRanking = { best: null, candidates: [], confident: false, priorScore: null };
  const dur = p.durationSec;
  if (!(dur > 0)) return none;
  const { words: R, lines: L } = refWords(p.entries);
  const firstOfLine = new Set<RefW>();
  R.forEach((r, i) => {
    if (i === 0 || R[i - 1].line !== r.line) firstOfLine.add(r);
  });
  const H = p.heard.filter((w) => w && key(w.text) && Number.isFinite(w.start) && w.start < dur + 0.5).map((w) => ({ k: key(w.text), s: w.start, first: Boolean((w as TimedWordIn & { lineStart?: boolean }).lineStart) }));
  if (R.length < 3 || H.length < 3) return none;
  // word times made up by spreading each line evenly (common: the pipeline's lines, the song agent's):
  // only the line starts are real; when the line starts are evenly spaced too, only the order counts
  const wordsMadeUp = synthetic(p.heard);
  const starts = p.heard.filter((w) => (w as { lineStart?: boolean }).lineStart);
  const madeUp = wordsMadeUp && (starts.length < 3 || evenGaps(starts));
  const loose = Math.max(3, dur * 0.35);
  // a heard word may sit this far from the synced time
  // (a word spread inside a line is still somewhere in that line: ~2.5 s)
  const tolOf = (h: { first: boolean }) => (madeUp ? loose : wordsMadeUp && !h.first ? 2.5 : 1.3);
  const tol = madeUp ? loose : 1.3;
  // similarity of every heard word to every official word (fuzzy: misheard spellings, sound-alikes)
  const simCache = new Map<string, number>();
  const sim = (a: string, b: string) => {
    if (a === b) return 1;
    const ck = a < b ? `${a}|${b}` : `${b}|${a}`;
    let v = simCache.get(ck);
    if (v === undefined) {
      const s = tokenMatch(a, b);
      v = s >= 0.7 ? s : 0;
      simCache.set(ck, v);
    }
    return v;
  };
  const priorSpeed = p.prior?.speed && p.prior.speed > 0.5 && p.prior.speed < 2 ? p.prior.speed : 1;
  const speeds = [...new Set([...(p.speeds || SECTION_SPEEDS), ...(p.prior ? [Math.round(priorSpeed * 1000) / 1000] : [])])];

  /** Time-aware monotone alignment of the heard words onto the LRC words at (start, speed). */
  const evaluate = (start: number, sp: number) => {
    const ct = (t: number) => (t - start) / sp;
    const win: RefW[] = [];
    for (const r of R) {
      const c = ct(r.t);
      if (c > -tol - 0.5 && c < dur + tol) win.push(r);
    }
    const n = H.length;
    const m = win.length;
    if (!m) return { score: 0, matched: 0, pairs: [] as Array<[number, number]>, residual: 9, lineCount: 0, firstLine: '' };
    const W = m + 1;
    const S = new Float64Array((n + 1) * W);
    const B = new Uint8Array((n + 1) * W);
    for (let i = 1; i <= n; i++) {
      for (let j = 1; j <= m; j++) {
        let v = S[(i - 1) * W + j];
        let b = 1;
        if (S[i * W + j - 1] > v) {
          v = S[i * W + j - 1];
          b = 2;
        }
        const s = sim(H[i - 1].k, win[j - 1].k);
        if (s > 0) {
          const dt = Math.abs(H[i - 1].s - ct(win[j - 1].t));
          const tl = tolOf(H[i - 1]);
          if (dt < tl) {
            // a heard line's first word on an official line's first word, at its time: the line starts
            // are the most reliable times a transcript has (word times inside a line are often spread)
            const lineBonus = !madeUp && H[i - 1].first && firstOfLine.has(win[j - 1]) && dt < 0.9 ? 0.6 * (1 - dt / 0.9) : 0;
            const g = S[(i - 1) * W + j - 1] + s * win[j - 1].idf * (tl > 2 ? 1 : 1 - (dt / tl) * 0.6) + lineBonus;
            if (g > v) {
              v = g;
              b = 3;
            }
          }
        }
        S[i * W + j] = v;
        B[i * W + j] = b;
      }
    }
    const pairs: Array<[number, number]> = [];
    let matchedN = 0;
    const used = new Set<number>();
    for (let i = n, j = m; i > 0 && j > 0; ) {
      const b = B[i * W + j];
      if (b === 3) {
        if (!wordsMadeUp || H[i - 1].first) pairs.push([win[j - 1].t, H[i - 1].s]);
        matchedN++;
        used.add(win[j - 1].line);
        i--;
        j--;
      } else if (b === 1) i--;
      else j--;
    }
    pairs.reverse();
    // official lines well inside the clip that nothing heard supports: the clip probably isn't there
    // (only with enough heard words: a sparse transcript misses lines anyway)
    const inside = new Map<number, number>();
    for (const r of R) {
      const c = ct(r.t);
      if (c > 0.6 && c < dur - 1.6) inside.set(r.line, (inside.get(r.line) || 0) + 1);
    }
    let miss = 0;
    if (H.length >= 8) for (const [li] of inside) if (!used.has(li)) miss++;
    const residual = pairs.length ? median(pairs.map(([t, h]) => Math.abs(h - ct(t)))) : 9;
    // line starts that land seconds away from the synced line starts: the wrong place, however many words "fit"
    const off = !madeUp && pairs.length >= 2 ? Math.max(0, residual - 0.8) * 1.5 : 0;
    const score = S[n * W + m] - miss * 0.35 - off;
    const linesIn = L.filter((l) => ct(l.time) > -1 && ct(l.time) < dur - 0.35);
    return { score, matched: matchedN, pairs, residual, lineCount: linesIn.length, firstLine: linesIn[0]?.text || '' };
  };

  // candidate positions: votes of (official word time - heard time * speed), 0.25 s bins
  const raw: Array<{ start: number; sp: number }> = [];
  for (const sp of speeds) {
    const votes = new Map<number, number>();
    for (const h of H) {
      for (const r of R) {
        const s = sim(h.k, r.k);
        if (!s) continue;
        const b = Math.round(((r.t - h.s * sp) / 0.25)) * 0.25;
        votes.set(b, (votes.get(b) || 0) + s * r.idf);
      }
    }
    // smoothed peaks, at least 2 s apart
    const keys = [...votes.keys()].sort((a, b) => a - b);
    const smooth = keys.map((k) => ({ k, v: [-0.5, -0.25, 0, 0.25, 0.5].reduce((acc, d) => acc + (votes.get(k + d) || 0) * (d === 0 ? 1 : Math.abs(d) < 0.3 ? 0.7 : 0.4), 0) }));
    smooth.sort((a, b) => b.v - a.v);
    const picked: number[] = [];
    for (const c of smooth) {
      if (picked.length >= (madeUp ? 10 : 6)) break;
      if (picked.some((x) => Math.abs(x - c.k) < 2)) continue;
      picked.push(c.k);
    }
    for (const k of picked) raw.push({ start: k, sp });
  }
  if (p.prior && Number.isFinite(p.prior.songSecAtClipStart)) raw.push({ start: p.prior.songSecAtClipStart, sp: priorSpeed });

  // score, then refine each: offset to the median lag of its matched words, and a free tempo fit
  const scored: SectionCandidate[] = [];
  for (const c of raw) {
    let best = { start: c.start, sp: c.sp, e: evaluate(c.start, c.sp) };
    for (let it = 0; it < 2 && !madeUp; it++) {
      // (with only line starts timed, each line start is one point)
      if (best.e.pairs.length < 2) break;
      const lag = median(best.e.pairs.map(([t, h]) => h - (t - best.start) / best.sp));
      const st = best.start - lag * best.sp;
      const e = evaluate(st, best.sp);
      if (e.score > best.e.score + 1e-6) best = { start: st, sp: best.sp, e };
      else break;
    }
    if (!madeUp && best.e.pairs.length >= (wordsMadeUp ? 4 : 6)) {
      const fit = bestTempoFit(best.e.pairs);
      if (fit && fit.scale > 0.6 && fit.scale < 1.7) {
        const sp = 1 / fit.scale;
        const st = -fit.offset / fit.scale;
        // only refines an edit speed (1.25 -> 1.27); a normal-speed candidate stays at 1 (noise "proved" 1.05)
        if (Math.abs(best.sp - 1) > 0.02 && Math.abs(sp - best.sp) < 0.05 && (Math.abs(sp - best.sp) > 0.005 || Math.abs(st - best.start) > 0.05)) {
          const e = evaluate(st, sp);
          if (e.score > best.e.score + 0.05) best = { start: st, sp, e };
        }
      }
    }
    // a non-normal speed has to earn it (a short phrase can "fit" any tempo)
    const span = best.e.pairs.length >= 2 ? (best.e.pairs[best.e.pairs.length - 1][1] - best.e.pairs[0][1]) : 0;
    const pen = Math.abs(best.sp - 1) < 0.02 || (p.prior && Math.abs(best.sp - priorSpeed) < 0.02) ? 0 : span >= 10 ? Math.max(0.8, 0.08 * best.e.score) : Math.max(1.2, 0.14 * best.e.score);
    scored.push({
      songSecAtClipStart: Math.round(best.start * 1000) / 1000,
      speed: Math.round(best.sp * 10000) / 10000,
      score: Math.round((best.e.score - pen) * 1000) / 1000,
      matched: best.e.matched,
      lineCount: best.e.lineCount,
      firstLine: best.e.firstLine,
      residual: Math.round(best.e.residual * 1000) / 1000,
    });
  }
  const distance = (a: SectionCandidate, b: SectionCandidate) => Math.abs(a.songSecAtClipStart - b.songSecAtClipStart) > 2 || Math.abs(a.speed / b.speed - 1) > 0.04;
  const nearPrior = (c: SectionCandidate) => (p.prior ? Math.abs(c.songSecAtClipStart - p.prior.songSecAtClipStart) + 8 * Math.abs(c.speed - priorSpeed) : 0);
  scored.sort((a, b) => {
    const tie = Math.abs(a.score - b.score) <= Math.max(0.35, 0.05 * Math.max(a.score, b.score));
    if (tie) {
      // repeats of the same words: Shazam's position, then normal speed, then the earlier occurrence
      if (p.prior && Math.abs(nearPrior(a) - nearPrior(b)) > 1) return nearPrior(a) - nearPrior(b);
      const s1 = Math.abs(a.speed - 1) < 0.02 ? 0 : 1;
      const s2 = Math.abs(b.speed - 1) < 0.02 ? 0 : 1;
      if (s1 !== s2) return s1 - s2;
      if (Math.abs(a.residual - b.residual) > 0.15) return a.residual - b.residual;
    }
    return b.score - a.score;
  });
  const candidates: SectionCandidate[] = [];
  for (const c of scored) if (c.score > 0 && candidates.every((x) => distance(x, c))) candidates.push(c);
  const best = candidates[0] || null;
  let priorScore: number | null = null;
  if (p.prior && Number.isFinite(p.prior.songSecAtClipStart)) priorScore = evaluate(p.prior.songSecAtClipStart, priorSpeed).score;
  // confident: enough heard words at their times, and no other position reading DIFFERENT words scores close
  const linesAt = (c: SectionCandidate) =>
    L.filter((l) => (l.time - c.songSecAtClipStart) / c.speed > -0.5 && (l.time - c.songSecAtClipStart) / c.speed < dur - 0.5).map((l) => lineTokens(l.text).map(key).join(' '));
  // same words (a repeat of the chorus) or the same part shifted by a line: not a rival
  const sameWords = (a: string[], b: string[]) => {
    if (!a.length || !b.length) return a.length === b.length;
    const bb = b.slice();
    let m = 0;
    for (const x of a) {
      const i = bb.indexOf(x);
      if (i >= 0) {
        m++;
        bb.splice(i, 1);
      }
    }
    return (2 * m) / (a.length + b.length) >= 0.6;
  };
  const bestLines = best ? linesAt(best) : [];
  const confident = Boolean(
    best &&
      !madeUp &&
      best.matched >= 4 &&
      best.residual <= 0.9 &&
      candidates.slice(1).every((c) => c.score < best.score * 0.85 || c.score < best.score - 1 || sameWords(linesAt(c), bestLines))
  );
  return { best, candidates: candidates.slice(0, 8), confident, priorScore };
}

/** "1:42–2:05" for a song span. */
export function formatSection(fromSec: number, toSec: number): string {
  const f = (s: number) => {
    const t = Math.max(0, Math.round(s));
    return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
  };
  return `${f(fromSec)}–${f(toSec)}`;
}

/** Heard words of timed lines, each line's first word marked (`lineStart`) for rankSections. */
export function heardWordsWithLineStarts(lines: unknown): Array<TimedWordIn & { lineStart?: boolean }> {
  const out: Array<TimedWordIn & { lineStart?: boolean }> = [];
  for (const l of Array.isArray(lines) ? lines : []) {
    const ws = heardWordsOf([l]);
    ws.forEach((w, k) => out.push(k === 0 ? { ...w, lineStart: true } : w));
  }
  return out.sort((a, b) => a.start - b.start);
}
