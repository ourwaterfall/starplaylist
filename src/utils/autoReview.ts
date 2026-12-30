/**
 * Automatic review of a song's timed lyrics, run after every import (2026-12-27).
 *
 * The user: "add where the ai agent automatically reviews the videos and watches it and defines all
 * the problems and fixes them automatically, missing lyrics, timing, word accuracy and everything".
 *
 * Checks, in order, and the fix each one makes:
 *   empty        lines / words with no text                     -> removed
 *   words        words that differ from the official lyrics    -> official spelling, heard timing kept
 *   missing-line official lines inside the sung part with no line -> added in the gap (or the time
 *                                                                    shared with the line next to it)
 *   heard-gap    singing heard (3+ words) with no line at all    -> the heard words added as a line
 *                (only when no official lyrics are known for the clip)
 *   duplicate    the same line twice on top of itself           -> merged
 *   order        words / lines out of order or overlapping      -> sorted, each starts after the last ends
 *   crammed      words squeezed into tiny windows (rapid text)  -> line widened into free time, words
 *                                                                    spread evenly by syllables
 *   short        a line or last word shown too briefly          -> held at least MIN_VISIBLE_SEC
 *   long         lines over 12 words or 7 s                     -> split at the biggest pause
 *   clamp        times outside the audio                        -> clamped
 *
 * The result is always monotonic: every word starts at or after the previous word's end, every
 * line after the previous line's end, words are at least MIN_WORD_SEC long, and each line stays on
 * screen at least MIN_VISIBLE_SEC after its last word starts (when the next line leaves room).
 * Pure and deterministic.
 */
import { lineTokens, localAlign, syllableWeight, type TimedWordIn } from './excerptAlign';
import { tokenMatch } from './lyricReconcile';

export const MIN_WORD_SEC = 0.12;
/** Below this average per word a line reads as "rapid text". */
export const CRAMMED_WORD_SEC = 0.14;
export const MIN_VISIBLE_SEC = 0.35;
export const MAX_LINE_WORDS = 16;
export const MAX_LINE_SEC = 9;
/** Natural pace used to decide how many words fit at a clip edge. */
export const NATURAL_WORD_SEC = 0.22;

export interface ReviewWord {
  text: string;
  start: number;
  end: number;
}
export interface ReviewLine {
  id?: string;
  text: string;
  start: number;
  end: number;
  words: ReviewWord[];
  locked?: boolean;
}

export type ReviewFixKind = 'empty' | 'words' | 'missing-line' | 'heard-gap' | 'duplicate' | 'order' | 'crammed' | 'short' | 'long' | 'clamp';

export interface ReviewFix {
  kind: ReviewFixKind;
  /** Where (s), for the note / the timeline. */
  at: number;
  detail: string;
}

export interface ReviewResult<L extends ReviewLine> {
  lines: L[];
  fixes: ReviewFix[];
  /** "Auto-review: 4 fixes (2 timing, 1 missing line, 1 word)" or "Auto-review: no problems found". */
  note: string;
}

export interface ReviewInput<L extends ReviewLine> {
  lines: L[];
  durationSec: number;
  /** The official lines of the part the clip sings, in order (when known). */
  reference?: string[] | null;
  /** Every word the speech models heard (for heard-gap). */
  heardWords?: TimedWordIn[] | null;
  /** Makes a new line id (inserted lines). */
  newId?: () => string;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const norm = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}']+/gu, '');

function lineText(ws: ReviewWord[]): string {
  return ws.map((w) => w.text).join(' ');
}

function spread(tokens: string[], start: number, end: number): ReviewWord[] {
  const wts = tokens.map(syllableWeight);
  const tot = wts.reduce((a, b) => a + b, 0) || 1;
  const span = Math.max(MIN_WORD_SEC * tokens.length, end - start);
  let acc = 0;
  return tokens.map((t, k) => {
    const s = start + (span * acc) / tot;
    acc += wts[k];
    return { text: t, start: r3(s), end: r3(start + (span * acc) / tot) };
  });
}

/** Line-level similarity of two token lists (share of matched tokens, in order). */
function lineSim(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const { pairs } = localAlign(a, b);
  const s = pairs.reduce((x, p) => x + p.sim, 0);
  return s / Math.max(a.length, b.length);
}

/** Official words onto a heard line: matched words keep their time, the rest are spread between. */
function officialOnto(words: ReviewWord[], refTokens: string[]): { words: ReviewWord[]; changed: number } {
  const start = words[0].start;
  const end = words[words.length - 1].end;
  const { pairs } = localAlign(
    words.map((w) => w.text),
    refTokens
  );
  const at: Array<ReviewWord | null> = refTokens.map(() => null);
  for (const p of pairs) at[p.r] = { ...words[p.h], text: refTokens[p.r] };
  // fill unmatched official words between their matched neighbours
  const out: ReviewWord[] = [];
  let i = 0;
  while (i < refTokens.length) {
    if (at[i]) {
      out.push(at[i] as ReviewWord);
      i++;
      continue;
    }
    let j = i;
    while (j < refTokens.length && !at[j]) j++;
    const from = out.length ? out[out.length - 1].end : start;
    const to = j < refTokens.length ? (at[j] as ReviewWord).start : end;
    out.push(...spread(refTokens.slice(i, j), from, Math.max(from + MIN_WORD_SEC * (j - i), to)));
    i = j;
  }
  let changed = 0;
  const heardNorm = words.map((w) => norm(w.text)).join(' ');
  const refNorm = refTokens.map(norm).join(' ');
  if (heardNorm !== refNorm) {
    // count word differences (substitutions + insertions + deletions, roughly)
    const matchedSame = pairs.filter((p) => norm(words[p.h].text) === norm(refTokens[p.r])).length;
    changed = Math.max(words.length, refTokens.length) - matchedSame;
  }
  return { words: out, changed };
}

export function autoReviewLyrics<L extends ReviewLine>(input: ReviewInput<L>): ReviewResult<L> {
  const dur = Math.max(0.5, input.durationSec);
  const fixes: ReviewFix[] = [];
  let idSeq = 0;
  const newId = input.newId || (() => `rv_${Date.now().toString(36)}_${idSeq++}`);
  const mk = (base: Partial<L>, words: ReviewWord[]): L =>
    ({ ...(base as object), id: (base as ReviewLine).id || newId(), text: lineText(words), start: words[0].start, end: words[words.length - 1].end, words } as unknown as L);

  // --- empty + normalise words (words missing on a line with text: spread over the line)
  let lines: L[] = [];
  for (const l of input.lines) {
    let ws = (Array.isArray(l.words) ? l.words : [])
      .filter((w) => w && String(w.text || '').trim() && Number.isFinite(w.start))
      .map((w) => ({ ...w, text: String(w.text).trim(), end: Number.isFinite(w.end) ? w.end : w.start + 0.25 }));
    if (!ws.length) {
      const toks = lineTokens(l.text || '');
      if (!toks.length || !Number.isFinite(l.start)) {
        fixes.push({ kind: 'empty', at: Number(l.start) || 0, detail: 'removed an empty line' });
        continue;
      }
      ws = spread(toks, l.start, Number.isFinite(l.end) && l.end > l.start ? l.end : l.start + 0.3 * toks.length);
    }
    lines.push({ ...l, words: ws, text: lineText(ws) });
  }
  lines.sort((a, b) => a.words[0].start - b.words[0].start);

  // --- words + missing lines vs the official lyrics
  const ref = (input.reference || []).map((t) => lineTokens(t)).filter((t) => t.length);
  if (ref.length) {
    // match each line to an official line, in order (greedy with a small look-ahead)
    const matchOf: number[] = lines.map(() => -1);
    let cursor = 0;
    lines.forEach((l, li) => {
      if (l.locked) return;
      const toks = l.words.map((w) => w.text);
      let best = -1;
      let bestSim = 0;
      for (let k = Math.max(0, cursor - 1); k < Math.min(ref.length, cursor + 4); k++) {
        const s = lineSim(toks, ref[k]);
        if (s > bestSim + 0.02) {
          bestSim = s;
          best = k;
        }
      }
      if (best >= 0 && bestSim >= 0.45) {
        matchOf[li] = best;
        cursor = best + 1;
      }
    });
    // official words onto matched lines
    lines = lines.map((l, li) => {
      const k = matchOf[li];
      if (k < 0) return l;
      const { words, changed } = officialOnto(l.words, ref[k]);
      if (!changed) return l;
      fixes.push({ kind: 'words', at: l.words[0].start, detail: `${changed} word${changed === 1 ? '' : 's'} → official lyrics` });
      return mk(l, words);
    });
    // official lines with no line, between matched ones (the part the clip sings)
    const matched = matchOf.filter((k) => k >= 0);
    if (matched.length) {
      const first = Math.min(...matched);
      const last = Math.max(...matched);
      const have = new Set(matched);
      const inserts: L[] = [];
      for (let k = first + 1; k < last; k++) {
        if (have.has(k)) continue;
        // neighbours: the line matched to the closest official line before / after
        const prevLi = matchOf.reduce((b, m, i) => (m >= 0 && m < k && (b < 0 || m > matchOf[b]) ? i : b), -1);
        const nextLi = matchOf.reduce((b, m, i) => (m > k && (b < 0 || m < matchOf[b]) ? i : b), -1);
        if (prevLi < 0 || nextLi < 0) continue;
        // missing lines in a row share the gap
        let runEnd = k;
        while (runEnd + 1 < last && !have.has(runEnd + 1)) runEnd++;
        const run = ref.slice(k, runEnd + 1);
        const prev = lines[prevLi];
        const next = lines[nextLi];
        let from = prev.words[prev.words.length - 1].end;
        let to = next.words[0].start;
        const need = run.reduce((n, t) => n + t.length, 0) * 0.22;
        if (to - from < Math.min(need, 0.8)) {
          // no free time: take a share from the line before (its words are re-spread tighter)
          const pS = prev.words[0].start;
          const pTok = prev.words.length;
          const share = need / (need + pTok * 0.22);
          const cut = pS + (prev.words[prev.words.length - 1].end - pS) * (1 - share);
          lines[prevLi] = mk(prev, spread(prev.words.map((w) => w.text), pS, cut));
          from = cut;
          to = Math.max(to, from + need * 0.6);
        }
        let t = from;
        const slot = (to - from) / run.length;
        for (const toks of run) {
          const ws = spread(toks, t + 0.02, t + slot - 0.02);
          inserts.push(mk({} as Partial<L>, ws));
          fixes.push({ kind: 'missing-line', at: r3(t), detail: `added "${toks.join(' ').slice(0, 40)}"` });
          t += slot;
        }
        for (let x = k; x <= runEnd; x++) have.add(x);
        k = runEnd;
      }
      if (inserts.length) lines = [...lines, ...inserts].sort((a, b) => a.words[0].start - b.words[0].start);
    }
  } else if (input.heardWords?.length) {
    // --- heard words with no line (only without official lyrics: with them, heard extras are ad-libs)
    const covered = (t: number) => lines.some((l) => t >= l.words[0].start - 0.15 && t <= l.words[l.words.length - 1].end + 0.15);
    const loose = input.heardWords.filter((w) => w.text && Number.isFinite(w.start) && !covered(w.start)).sort((a, b) => a.start - b.start);
    let group: TimedWordIn[] = [];
    const flush = () => {
      if (group.length >= 3) {
        const ws = group.map((w) => ({ text: w.text.trim(), start: w.start, end: Math.max(w.start + MIN_WORD_SEC, w.end) }));
        lines.push(mk({} as Partial<L>, ws));
        fixes.push({ kind: 'heard-gap', at: r3(ws[0].start), detail: `added heard words "${lineText(ws).slice(0, 40)}"` });
      }
      group = [];
    };
    for (const w of loose) {
      if (group.length && w.start - group[group.length - 1].end > 0.8) flush();
      group.push(w);
    }
    flush();
    lines.sort((a, b) => a.words[0].start - b.words[0].start);
  }

  // --- duplicates: the same words laid twice on top of each other
  for (let i = 1; i < lines.length; i++) {
    const a = lines[i - 1];
    const b = lines[i];
    const aEnd = a.words[a.words.length - 1].end;
    if (b.words[0].start < aEnd - 0.1 && norm(a.text) === norm(b.text)) {
      fixes.push({ kind: 'duplicate', at: r3(b.words[0].start), detail: `merged a repeated "${a.text.slice(0, 30)}"` });
      lines.splice(i, 1);
      i--;
    }
  }

  // --- long lines: split at the biggest pause in the middle part
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.locked) continue;
    const ws = l.words;
    const span = ws[ws.length - 1].end - ws[0].start;
    if (ws.length <= MAX_LINE_WORDS && !(span > MAX_LINE_SEC && ws.length >= 6)) continue;
    const lo = Math.max(3, Math.floor(ws.length / 3));
    const hi = Math.min(ws.length - 3, Math.ceil((2 * ws.length) / 3));
    if (hi < lo) continue;
    let cut = Math.round(ws.length / 2);
    let gap = -1;
    for (let k = lo; k <= hi; k++) {
      const g = ws[k].start - ws[k - 1].end;
      if (g > gap) {
        gap = g;
        cut = k;
      }
    }
    fixes.push({ kind: 'long', at: r3(ws[cut].start), detail: `split a ${ws.length}-word line` });
    lines.splice(i, 1, mk(l, ws.slice(0, cut)), mk({} as Partial<L>, ws.slice(cut)));
    i--;
  }

  // --- timing: order, overlaps, crammed words, short display, clamp
  lines.sort((a, b) => a.words[0].start - b.words[0].start);
  let clamped = 0;
  let ordered = 0;
  lines = lines
    .map((l) => {
      // words that start after the audio ends are dropped (never piled up at the last frame)
      const ws = l.words
        .filter((w) => {
          if (w.start < dur - 0.05) return true;
          clamped++;
          return false;
        })
        .map((w) => {
          let s = w.start;
          let e = w.end;
          if (s < 0 || e > dur) clamped++;
          s = Math.max(0, s);
          e = Math.max(s, Math.min(dur, e));
          return { ...w, start: s, end: e };
        });
      const sorted = ws.slice().sort((a, b) => a.start - b.start);
      if (sorted.some((w, k) => w !== ws[k])) ordered++;
      return { ...l, words: sorted };
    })
    .filter((l) => l.words.length);
  if (clamped) fixes.push({ kind: 'clamp', at: 0, detail: `${clamped} time${clamped === 1 ? '' : 's'} outside the audio` });

  // piles of words at the clip's start / end, across lines (the user's recording, 2026-12-27:
  // nine words in the first 0.57 s, fourteen in the last 1.3 s): only what fits at a natural pace
  // stays - the last words of a start pile (the clip came in mid-line; the rest were made-up
  // repeats), the first words of an end pile (the clip cut the line)
  lines = fitEdgePiles(lines, dur, fixes);

  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const prevEnd = i > 0 ? lines[i - 1].end : 0;
    const nextStart = i + 1 < lines.length ? lines[i + 1].words[0].start : dur;
    let ws = l.words.map((w) => ({ ...w }));
    // overlap with the previous line: start after it
    if (ws[0].start < prevEnd - 1e-3) {
      ordered++;
      const shift = prevEnd - ws[0].start;
      ws = ws.map((w) => ({ ...w, start: w.start + shift, end: w.end + shift }));
    }
    // inside the line: each word after the last one ends
    let t = ws[0].start;
    let overlapFixed = false;
    for (const w of ws) {
      if (w.start < t - 1e-3) {
        overlapFixed = true;
        const len = Math.max(MIN_WORD_SEC, w.end - w.start);
        w.start = t;
        w.end = t + len;
      }
      if (w.end - w.start < MIN_WORD_SEC) w.end = w.start + MIN_WORD_SEC;
      t = w.end;
    }
    if (overlapFixed) ordered++;
    // a long hold followed by rushed words ("rage," held 3.6 s then "love, lust, on" rushed):
    // the line keeps its start and end, the words share it by syllables
    if (!l.locked && ws.length >= 3) {
      const durs = ws.map((w) => w.end - w.start);
      const longest = Math.max(...durs);
      const k = durs.indexOf(longest);
      const others = ws.length - 1;
      const restSec = durs.reduce((a, b) => a + b, 0) - longest;
      const rest = durs.filter((_, j) => j !== k).sort((a, b) => a - b);
      const median = rest[Math.floor(rest.length / 2)] || 0;
      const rushedAfter = durs.slice(k + 1).some((d) => d < CRAMMED_WORD_SEC);
      if (longest > 1.4 && others > 0 && k < ws.length - 1 && (restSec / others < CRAMMED_WORD_SEC || (longest > 6 * median && rushedAfter))) {
        const re = spread(ws.map((w) => w.text), ws[0].start, ws[ws.length - 1].end);
        ws = ws.map((w, j) => ({ ...w, start: re[j].start, end: re[j].end }));
        fixes.push({ kind: 'crammed', at: r3(ws[0].start), detail: `evened a ${longest.toFixed(1)} s hold followed by rushed words` });
      }
    }
    // a line squeezed against the clip's start or end: the clip cuts it, so only the words that
    // fit at a natural pace stay (the last ones at the start, the first ones at the end) - no
    // pile of words in the first / last half second, no made-up repeats at the clip start
    if (!l.locked && ws.length >= 2) {
      const span0 = ws[ws.length - 1].end - ws[0].start;
      const atStart = i === 0 && ws[0].start < 0.6;
      const atEnd = i === lines.length - 1 && ws[ws.length - 1].end > dur - 0.6;
      if ((atStart || atEnd) && span0 / ws.length < CRAMMED_WORD_SEC) {
        const winStart = atStart ? 0 : Math.max(prevEnd, ws[0].start);
        const winEnd = atEnd ? dur : Math.min(Math.max(0, nextStart - 0.02), ws[ws.length - 1].end);
        // collapse stuttered repeats first ("don't don't don't", "let let")
        let kept = ws.filter((w, j) => j === 0 || norm(w.text) !== norm(ws[j - 1].text));
        const fit = Math.max(1, Math.floor((winEnd - winStart) / NATURAL_WORD_SEC));
        if (kept.length > fit) kept = atStart ? kept.slice(kept.length - fit) : kept.slice(0, fit);
        if (kept.length < ws.length) {
          const re = spread(kept.map((w) => w.text), winStart, Math.max(winStart + kept.length * MIN_WORD_SEC, winEnd - (atEnd ? 0.02 : 0)));
          ws = kept.map((w, j) => ({ ...w, start: re[j].start, end: re[j].end }));
          fixes.push({ kind: 'crammed', at: r3(winStart), detail: `kept the ${kept.length} word${kept.length === 1 ? '' : 's'} that fit at the clip ${atStart ? 'start' : 'end'}` });
        }
      }
    }
    // crammed (rapid text) or pushed past the next line: widen into free time, spread evenly
    const lineStart = ws[0].start;
    const lineEnd = ws[ws.length - 1].end;
    const room = Math.max(0, nextStart - 0.02);
    const avg = (lineEnd - lineStart) / ws.length;
    const tooFast = !l.locked && ws.length >= 2 && avg < CRAMMED_WORD_SEC;
    if (tooFast || lineEnd > room + 1e-3) {
      const n = ws.length;
      const want = Math.max(n * 0.2, Math.min(lineEnd - lineStart, Math.max(n * 0.2, room - lineStart)));
      // never before the line's own first word (clip 1000040070: `room - want` reached back before
      // it and showed the line ahead of its voice, over the line before it)
      let begin = lineStart;
      let end = begin + want;
      if (end > room) {
        end = room;
        begin = Math.max(lineStart, prevEnd, room - want);
      }
      if (end - begin < n * MIN_WORD_SEC) {
        // no free time around: the line takes the minimum and the lines after it move on
        begin = Math.max(lineStart, prevEnd);
        end = begin + n * MIN_WORD_SEC;
      }
      const re = spread(ws.map((w) => w.text), begin, end);
      ws = ws.map((w, k) => ({ ...w, start: re[k].start, end: re[k].end }));
      if (tooFast) fixes.push({ kind: 'crammed', at: r3(begin), detail: `${n} words spread over ${(end - begin).toFixed(2)} s` });
      else ordered++;
    }
    // keep the last word on screen long enough (line end), as far as the next line allows
    let end = ws[ws.length - 1].end;
    const minEnd = Math.min(room, ws[ws.length - 1].start + MIN_VISIBLE_SEC, dur);
    if (end < minEnd - 1e-3) {
      fixes.push({ kind: 'short', at: r3(ws[0].start), detail: 'held longer on screen' });
      end = minEnd;
    }
    const lineEndOut = Math.max(end, ws[ws.length - 1].end);
    lines[i] = { ...l, words: ws.map((w) => ({ ...w, start: r3(w.start), end: r3(w.end) })), text: lineText(ws), start: r3(ws[0].start), end: r3(Math.min(dur, lineEndOut)) };
  }
  if (ordered) fixes.push({ kind: 'order', at: 0, detail: `${ordered} overlap${ordered === 1 ? '' : 's'} / order fix${ordered === 1 ? '' : 'es'}` });
  lines = lines.filter((l) => l.words.length && l.end > l.start);
  return { lines, fixes, note: describeFixes(fixes) };
}

function fitEdgePiles<L extends ReviewLine>(lines: L[], dur: number, fixes: ReviewFix[]): L[] {
  type Ref = { li: number; w: ReviewWord };
  const flat: Ref[] = [];
  lines.forEach((l, li) => l.words.forEach((w) => flat.push({ li, w })));
  if (flat.length < 4) return lines;
  const drop = new Set<ReviewWord>();
  const retime = new Map<ReviewWord, { start: number; end: number }>();
  const fitPile = (pile: Ref[], winStart: number, winEnd: number, keepLast: boolean, where: string) => {
    if (pile.length < 3 || pile.some((x) => lines[x.li].locked)) return;
    let kept = pile.filter((x, j) => j === 0 || norm(x.w.text) !== norm(pile[j - 1].w.text));
    const fit = Math.max(1, Math.floor((winEnd - winStart) / NATURAL_WORD_SEC));
    if (kept.length > fit) kept = keepLast ? kept.slice(kept.length - fit) : kept.slice(0, fit);
    if (kept.length === pile.length && (winEnd - winStart) / pile.length >= CRAMMED_WORD_SEC) return;
    const re = spread(kept.map((x) => x.w.text), winStart, Math.max(winStart + kept.length * MIN_WORD_SEC, winEnd));
    const keptSet = new Set(kept.map((x) => x.w));
    for (const x of pile) if (!keptSet.has(x.w)) drop.add(x.w);
    kept.forEach((x, j) => retime.set(x.w, { start: re[j].start, end: re[j].end }));
    fixes.push({ kind: 'crammed', at: r3(winStart), detail: `${pile.length} words piled at the clip ${where}: kept ${kept.length} at a natural pace` });
  };
  // start pile
  if (flat[0].w.start < 0.6) {
    let k = 0;
    while (k + 1 < flat.length && flat[k + 1].w.start - flat[k].w.start < CRAMMED_WORD_SEC) k++;
    const pile = flat.slice(0, k + 1);
    const winEnd = k + 1 < flat.length ? flat[k + 1].w.start - 0.02 : dur;
    fitPile(pile, 0, winEnd, true, 'start');
  }
  // end pile
  const last = flat[flat.length - 1];
  if (last.w.end > dur - 0.6 || last.w.start > dur - 1.5) {
    let j = flat.length - 1;
    while (j - 1 >= 0 && flat[j].w.start - flat[j - 1].w.start < CRAMMED_WORD_SEC) j--;
    const pile = flat.slice(j);
    if (!pile.some((x) => drop.has(x.w) || retime.has(x.w))) fitPile(pile, pile[0].w.start, dur - 0.02, false, 'end');
  }
  if (!drop.size && !retime.size) return lines;
  return lines
    .map((l) => {
      const ws = l.words.filter((w) => !drop.has(w)).map((w) => (retime.has(w) ? { ...w, ...retime.get(w)! } : w));
      return ws.length ? ({ ...l, words: ws, text: lineText(ws) } as L) : null;
    })
    .filter((l): l is L => Boolean(l));
}

const KIND_LABEL: Record<ReviewFixKind, [string, string]> = {
  empty: ['empty line', 'empty lines'],
  words: ['word fix', 'word fixes'],
  'missing-line': ['missing line', 'missing lines'],
  'heard-gap': ['missing lyric', 'missing lyrics'],
  duplicate: ['duplicate', 'duplicates'],
  order: ['timing', 'timing'],
  crammed: ['timing', 'timing'],
  short: ['timing', 'timing'],
  long: ['line split', 'line splits'],
  clamp: ['timing', 'timing'],
};

export function describeFixes(fixes: ReadonlyArray<ReviewFix>): string {
  if (!fixes.length) return 'Auto-review: no problems found';
  const counts = new Map<string, number>();
  for (const f of fixes) {
    const lbl = KIND_LABEL[f.kind];
    const key = lbl[1];
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const parts = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => {
    const lbl = Object.values(KIND_LABEL).find((x) => x[1] === k) as [string, string];
    return `${n} ${n === 1 ? lbl[0] : lbl[1]}`;
  });
  return `Auto-review: ${fixes.length} fix${fixes.length === 1 ? '' : 'es'} (${parts.join(', ')})`;
}

/** Problems that remain (for tests / a final check): overlaps, out of order, too-short words. */
export function timingProblems(lines: ReadonlyArray<ReviewLine>, durationSec: number): string[] {
  const out: string[] = [];
  let t = 0;
  lines.forEach((l, i) => {
    l.words.forEach((w, k) => {
      if (w.start < t - 1e-3) out.push(`line ${i} word ${k} starts before the previous word ends`);
      if (w.end - w.start < MIN_WORD_SEC - 1e-3) out.push(`line ${i} word ${k} is shorter than ${MIN_WORD_SEC}s`);
      if (w.start < 0 || w.end > durationSec + 1e-3) out.push(`line ${i} word ${k} outside the audio`);
      t = Math.max(t, w.end);
    });
    if (l.end < l.start) out.push(`line ${i} ends before it starts`);
  });
  return out;
}

// re-exported for callers that only need the token matcher
export { tokenMatch };
